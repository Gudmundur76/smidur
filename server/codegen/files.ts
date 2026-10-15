export type CodeFile = { path: string; content: string };

export const CODE_LIMITS = {
  maxFiles: 30,
  maxFileBytes: 60_000,
  maxTotalBytes: 250_000,
} as const;

export const CODE_PATH = /^(?:src\/(?:[A-Za-z0-9_-]+\/){0,3}[A-Za-z0-9_-]+\.(?:tsx|ts|css)|src\/shop\.json)$/;
export const ENTRY_FILE = "src/App.tsx";

export class CodeOutputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CodeOutputError";
  }
}

/** Phase 70: targeted search/replace edit of an existing file. */
export type CodeEditBlock = { search: string; replace: string };
export type CodeFileEdit = { path: string; blocks: CodeEditBlock[] };

export type ParsedCodeOutput = {
  plan: string;
  files: CodeFile[];
  deletes: string[];
  /** Phase 70: optional so older callers/tests that build outputs by hand stay valid. */
  edits?: CodeFileEdit[];
  /** Phase 71: up to 3 suggested next prompts from `<next>` (one per line). */
  next?: string[];
};

/** Phase 71: parse `<next>` — one suggestion per line, bullets/numbering stripped, deduped, max 3. */
export function parseNextSuggestions(raw: string): string[] {
  const body = raw.match(/<next>([\s\S]*?)<\/next>/)?.[1] ?? "";
  const seen = new Set<string>();
  const out: string[] = [];
  for (const line of body.split(/\r?\n|\|/)) {
    const text = line.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, "").replace(/\s+/g, " ").trim().replace(/[<>]/g, "");
    if (text.length < 6 || seen.has(text.toLowerCase())) continue;
    seen.add(text.toLowerCase());
    out.push(text.length > 140 ? `${text.slice(0, 139)}…` : text);
    if (out.length === 3) break;
  }
  return out;
}

/** Thrown when an <edit> block cannot be applied exactly; the caller asks the model for the whole file. */
export class CodeEditApplyError extends CodeOutputError {
  constructor(message: string, readonly path: string) {
    super(message);
    this.name = "CodeEditApplyError";
  }
}

function stripFence(content: string) {
  const trimmed = content.replace(/^\s*\n/, "").replace(/\s+$/, "");
  const fenced = trimmed.match(/^```[a-zA-Z]*\n([\s\S]*?)\n```$/);
  return `${fenced ? fenced[1] : trimmed}\n`;
}

const byteLength = (value: string) => Buffer.byteLength(value, "utf8");

/** Parse `<plan>`, `<file path>` and `<delete path>` blocks from model output. Invalid paths are rejected, not rewritten. */
export function parseCodeOutput(raw: string): ParsedCodeOutput {
  const plan = raw.match(/<plan>([\s\S]*?)<\/plan>/)?.[1]?.trim().slice(0, 600) ?? "";
  const files = new Map<string, string>();
  for (const match of Array.from(raw.matchAll(/<file\s+path="([^"]+)"\s*>([\s\S]*?)<\/file>/g))) {
    const path = match[1].trim();
    if (!CODE_PATH.test(path)) throw new CodeOutputError(`Óleyfileg skráarslóð: ${path.slice(0, 80)}`);
    const content = stripFence(match[2]);
    if (byteLength(content) > CODE_LIMITS.maxFileBytes) throw new CodeOutputError(`Skráin ${path} er of stór.`);
    files.set(path, content);
  }
  const deletes = Array.from(raw.matchAll(/<delete\s+path="([^"]+)"\s*\/?>/g))
    .map(match => match[1].trim())
    .filter(path => CODE_PATH.test(path) && path !== ENTRY_FILE);
  const edits: CodeFileEdit[] = [];
  for (const match of Array.from(raw.matchAll(/<edit\s+path="([^"]+)"\s*>([\s\S]*?)<\/edit>/g))) {
    const path = match[1].trim();
    if (!CODE_PATH.test(path)) throw new CodeOutputError(`Óleyfileg skráarslóð: ${path.slice(0, 80)}`);
    const blocks = Array.from(match[2].matchAll(/<search>\n?([\s\S]*?)\n?<\/search>\s*<replace>\n?([\s\S]*?)\n?<\/replace>/g)).map(block => ({ search: block[1], replace: block[2] }));
    if (!blocks.length) throw new CodeEditApplyError(`Breytingin á ${path} hafði engar <search>/<replace> blokkir.`, path);
    if (blocks.some(block => !block.search.trim())) throw new CodeEditApplyError(`Tóm <search> blokk í ${path}.`, path);
    edits.push({ path, blocks });
  }
  return { plan, files: Array.from(files, ([path, content]) => ({ path, content })), deletes, edits, next: parseNextSuggestions(raw) };
}

const trimLineEnds = (value: string) => value.replace(/[ \t]+$/gm, "");

/**
 * Apply search/replace blocks in order. Each search must match exactly once (or once after trailing
 * whitespace is ignored) — ambiguous or missing anchors fail loudly instead of guessing.
 */
export function applyEditBlocks(path: string, content: string, blocks: CodeEditBlock[]): string {
  let next = content;
  blocks.forEach((block, index) => {
    const label = `${path} (blokk ${index + 1})`;
    const exact = next.split(block.search).length - 1;
    if (exact === 1) {
      next = next.replace(block.search, () => block.replace);
      return;
    }
    if (exact > 1) throw new CodeEditApplyError(`Leitartextinn í ${label} kemur ${exact} sinnum fyrir — bættu við línum svo hann verði einkvæmur.`, path);
    const loose = trimLineEnds(next);
    const looseSearch = trimLineEnds(block.search);
    const looseCount = loose.split(looseSearch).length - 1;
    if (looseCount !== 1) throw new CodeEditApplyError(`Leitartextinn í ${label} fannst ekki í núverandi skrá.`, path);
    next = loose.replace(looseSearch, () => block.replace);
  });
  return next.endsWith("\n") ? next : `${next}\n`;
}

/** Apply an edit (changed files + deletes) on top of the base file set and validate the final project. */
export function mergeFiles(base: CodeFile[], output: ParsedCodeOutput): CodeFile[] {
  const merged = new Map(base.map(file => [file.path, file.content]));
  for (const path of output.deletes) merged.delete(path);
  for (const file of output.files) merged.set(file.path, file.content);
  for (const edit of output.edits ?? []) {
    const current = merged.get(edit.path);
    if (current === undefined) throw new CodeEditApplyError(`Skráin ${edit.path} er ekki til — notaðu <file> fyrir nýjar skrár.`, edit.path);
    const next = applyEditBlocks(edit.path, current, edit.blocks);
    if (byteLength(next) > CODE_LIMITS.maxFileBytes) throw new CodeOutputError(`Skráin ${edit.path} er of stór.`);
    merged.set(edit.path, next);
  }
  const files = Array.from(merged, ([path, content]) => ({ path, content })).sort((a, b) => a.path.localeCompare(b.path));
  assertValidProject(files);
  return files;
}

export function assertValidProject(files: CodeFile[]) {
  if (!files.some(file => file.path === ENTRY_FILE)) throw new CodeOutputError("src/App.tsx vantar.");
  if (files.length > CODE_LIMITS.maxFiles) throw new CodeOutputError(`Of margar skrár (${files.length}).`);
  const total = files.reduce((sum, file) => sum + byteLength(file.content), 0);
  if (total > CODE_LIMITS.maxTotalBytes) throw new CodeOutputError("Kóðinn í heild er of stór.");
  for (const file of files) {
    if (!CODE_PATH.test(file.path)) throw new CodeOutputError(`Óleyfileg skráarslóð: ${file.path.slice(0, 80)}`);
  }
}
