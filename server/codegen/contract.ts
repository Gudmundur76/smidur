import type { CodeFile } from "./files";
import type { CodegenEntity } from "./prompt";

/**
 * Static contract check between generated forms and the project's data model.
 *
 * The server rejects a submission whose entity, field keys or select values do not match the
 * AppSpec, so a mismatch means a public form that silently fails for every visitor. This check
 * runs after compilation and feeds its findings into the existing repair pass.
 *
 * It is deliberately conservative: it only inspects `submit("<entity>", { ... })` calls whose
 * entity is a string literal and whose payload is an object literal, and it only judges values
 * that are plain string literals. Spread payloads skip key checks. Anything dynamic is left to the
 * server's validation (which also maps option labels to values).
 */

type Property = { key: string; value: string } | { spread: true };

const SUBMIT_CALL = /\bsubmit\s*\(\s*(["'`])([^"'`$\\]+)\1\s*,\s*/g;

export function normalizeOptionText(value: string) {
  return value.normalize("NFC").trim().toLocaleLowerCase("is").replace(/\s+/g, " ");
}

/** Index just after the closing bracket matching `source[start]` (`{`, `(` or `[`), or -1. */
function findClosing(source: string, start: number) {
  const stack: string[] = [];
  const pairs: Record<string, string> = { "{": "}", "(": ")", "[": "]" };
  let index = start;
  while (index < source.length) {
    const char = source[index];
    const next = source[index + 1];
    if (char === "/" && next === "/") {
      const end = source.indexOf("\n", index);
      index = end === -1 ? source.length : end + 1;
      continue;
    }
    if (char === "/" && next === "*") {
      const end = source.indexOf("*/", index + 2);
      index = end === -1 ? source.length : end + 2;
      continue;
    }
    if (char === "\"" || char === "'") {
      index = skipQuoted(source, index);
      continue;
    }
    if (char === "`") {
      index = skipTemplate(source, index);
      continue;
    }
    if (pairs[char]) stack.push(pairs[char]);
    else if (char === "}" || char === ")" || char === "]") {
      if (stack.pop() !== char) return -1;
      if (!stack.length) return index + 1;
    }
    index += 1;
  }
  return -1;
}

function skipQuoted(source: string, start: number) {
  const quote = source[start];
  let index = start + 1;
  while (index < source.length && source[index] !== quote) {
    if (source[index] === "\\") index += 1;
    if (source[index] === "\n") return index;
    index += 1;
  }
  return index + 1;
}

function skipTemplate(source: string, start: number) {
  let index = start + 1;
  while (index < source.length && source[index] !== "`") {
    if (source[index] === "\\") index += 2;
    else if (source[index] === "$" && source[index + 1] === "{") {
      const end = findClosing(source, index + 1);
      if (end === -1) return source.length;
      index = end;
    } else index += 1;
  }
  return index + 1;
}

/** Splits the body of an object literal into top-level properties. */
function splitProperties(body: string): Property[] {
  const parts: string[] = [];
  let depthStart = 0;
  let index = 0;
  while (index < body.length) {
    const char = body[index];
    if (char === "\"" || char === "'") index = skipQuoted(body, index);
    else if (char === "`") index = skipTemplate(body, index);
    else if (char === "{" || char === "(" || char === "[") {
      const end = findClosing(body, index);
      index = end === -1 ? body.length : end;
    } else if (char === "/" && (body[index + 1] === "/" || body[index + 1] === "*")) {
      const end = body[index + 1] === "/" ? body.indexOf("\n", index) : body.indexOf("*/", index) + 1;
      index = end <= 0 ? body.length : end + 1;
    } else if (char === ",") {
      parts.push(body.slice(depthStart, index));
      depthStart = index + 1;
      index += 1;
    } else index += 1;
  }
  parts.push(body.slice(depthStart));
  return parts
    .map(part => part.replace(/^\s*(\/\/[^\n]*\n|\/\*[\s\S]*?\*\/)\s*/g, "").trim())
    .filter(Boolean)
    .map(part => {
      if (part.startsWith("...")) return { spread: true as const };
      const match = /^(["']?)([A-Za-z_$][\w$]*)\1\s*(?::\s*([\s\S]*))?$/.exec(part);
      if (!match) return { spread: true as const };
      return { key: match[2], value: (match[3] ?? match[2]).trim() };
    });
}

function stringLiteral(expression: string): string | null {
  const quoted = /^(["'])((?:\\.|(?!\1)[^\\\n])*)\1$/.exec(expression);
  if (quoted) return quoted[2].replace(/\\(.)/g, "$1");
  const template = /^`([^`$\\]*)`$/.exec(expression);
  return template ? template[1] : null;
}

function describeAllowed(options: Array<{ label: string; value: string }>) {
  return options.map(option => `"${option.value}" (${option.label})`).join(", ");
}

export function checkSubmitContract(files: CodeFile[], entities: CodegenEntity[]): string[] {
  const issues: string[] = [];
  const entityMap = new Map(entities.map(entity => [entity.id, entity]));
  for (const file of files) {
    if (!/\.(t|j)sx?$/.test(file.path)) continue;
    const source = file.content;
    SUBMIT_CALL.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = SUBMIT_CALL.exec(source))) {
      const entityId = match[2];
      const where = `${file.path}: submit("${entityId}")`;
      const entity = entityMap.get(entityId);
      if (!entity) {
        const allowed = entities.map(item => `"${item.id}"`).join(", ") || "ekkert (ekki nota submit)";
        issues.push(`${where} notar óþekkt entity. Leyfð entity: ${allowed}.`);
        continue;
      }
      const payloadStart = SUBMIT_CALL.lastIndex;
      if (source[payloadStart] !== "{") continue;
      const payloadEnd = findClosing(source, payloadStart);
      if (payloadEnd === -1) continue;
      const properties = splitProperties(source.slice(payloadStart + 1, payloadEnd - 1));
      const hasSpread = properties.some(property => "spread" in property);
      const fieldMap = new Map(entity.fields.map(field => [field.id, field]));
      const keys = new Set<string>();
      for (const property of properties) {
        if ("spread" in property) continue;
        keys.add(property.key);
        const field = fieldMap.get(property.key);
        if (!field) {
          if (!hasSpread) issues.push(`${where} sendir óþekktan reit "${property.key}". Leyfðir reitir: ${entity.fields.map(item => `"${item.id}"`).join(", ")}.`);
          continue;
        }
        if (field.type !== "select" || !field.options?.length) continue;
        const literal = stringLiteral(property.value);
        if (literal === null) continue;
        const known = field.options.some(option => option.value === literal || normalizeOptionText(option.label) === normalizeOptionText(literal));
        if (!known) issues.push(`${where} sendir "${literal}" í select-reitinn "${field.id}". Sendu nákvæmlega eitt af gildunum ${describeAllowed(field.options)}.`);
      }
      if (!hasSpread) {
        const missing = entity.fields.filter(field => field.required && !keys.has(field.id)).map(field => `"${field.id}"`);
        if (missing.length) issues.push(`${where} vantar skyldureiti: ${missing.join(", ")}.`);
      }
    }
  }
  return issues;
}
