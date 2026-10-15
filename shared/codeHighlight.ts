/**
 * Small, dependency-free syntax highlighter for the builder's code view (TS/TSX and CSS).
 * It returns plain tokens that the client renders as React text nodes, so source code is never
 * injected as HTML. It favours readability over full grammar accuracy.
 */
export type CodeTokenType = "plain" | "comment" | "string" | "number" | "keyword" | "tag" | "attr" | "punct" | "property";
export type CodeToken = { type: CodeTokenType; text: string };

const TS_KEYWORDS = new Set([
  "import", "from", "export", "default", "const", "let", "var", "function", "return", "if", "else", "for", "while",
  "do", "switch", "case", "break", "continue", "new", "class", "extends", "type", "interface", "as", "async", "await",
  "try", "catch", "finally", "throw", "typeof", "instanceof", "in", "of", "true", "false", "null", "undefined", "void",
  "this", "super", "enum", "implements", "readonly", "keyof", "satisfies", "yield", "static", "public", "private",
]);

const TS_PATTERN = new RegExp(
  [
    String.raw`(\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$))`,
    String.raw`("(?:[^"\\\n]|\\.)*"?|'(?:[^'\\\n]|\\.)*'?|\x60(?:[^\x60\\]|\\[\s\S])*\x60?)`,
    String.raw`(<\/?[A-Za-z][\w.]*|\/?>)`,
    String.raw`(\b\d[\d_]*(?:\.\d+)?\b)`,
    String.raw`([A-Za-z_$][\w$]*)`,
    String.raw`([{}()[\];,.:?=<>+\-*/%!&|^~])`,
  ].join("|"),
  "g",
);

const CSS_PATTERN = new RegExp(
  [
    String.raw`(\/\*[\s\S]*?(?:\*\/|$))`,
    String.raw`("(?:[^"\\\n]|\\.)*"?|'(?:[^'\\\n]|\\.)*'?)`,
    String.raw`(@[\w-]+)`,
    String.raw`(#[0-9a-fA-F]{3,8}\b|-?\b\d[\d.]*(?:px|rem|em|%|vh|vw|s|ms|deg|fr)?\b)`,
    String.raw`([\w-]+)(?=\s*:)`,
    String.raw`([{}();,:])`,
  ].join("|"),
  "g",
);

function pushToken(tokens: CodeToken[], type: CodeTokenType, text: string) {
  if (!text) return;
  const last = tokens[tokens.length - 1];
  if (last && last.type === type) last.text += text;
  else tokens.push({ type, text });
}

function tokenizeTs(source: string): CodeToken[] {
  const tokens: CodeToken[] = [];
  let index = 0;
  let inTag = false;
  for (const match of source.matchAll(TS_PATTERN)) {
    const start = match.index ?? 0;
    pushToken(tokens, "plain", source.slice(index, start));
    const [text, comment, string, tag, number, word] = match;
    if (comment) pushToken(tokens, "comment", text);
    else if (string) pushToken(tokens, "string", text);
    else if (tag) {
      // `a < b` comparisons also match; only treat it as a tag when followed by a name.
      inTag = !tag.endsWith(">");
      pushToken(tokens, tag.startsWith("<") ? "tag" : "punct", text);
    } else if (number) pushToken(tokens, "number", text);
    else if (word) {
      const next = source[start + text.length];
      pushToken(tokens, TS_KEYWORDS.has(word) ? "keyword" : inTag && next === "=" ? "attr" : "plain", text);
    } else pushToken(tokens, "punct", text);
    index = start + text.length;
  }
  pushToken(tokens, "plain", source.slice(index));
  return tokens;
}

function tokenizeCss(source: string): CodeToken[] {
  const tokens: CodeToken[] = [];
  let index = 0;
  for (const match of source.matchAll(CSS_PATTERN)) {
    const start = match.index ?? 0;
    pushToken(tokens, "plain", source.slice(index, start));
    const [text, comment, string, atRule, number, property] = match;
    pushToken(tokens, comment ? "comment" : string ? "string" : atRule ? "keyword" : number ? "number" : property ? "property" : "punct", text);
    index = start + text.length;
  }
  pushToken(tokens, "plain", source.slice(index));
  return tokens;
}

/** Tokens grouped per line (newlines removed), ready to render with line numbers. */
export function highlightCode(source: string, path: string): CodeToken[][] {
  const tokens = path.endsWith(".css") ? tokenizeCss(source) : tokenizeTs(source);
  const lines: CodeToken[][] = [[]];
  for (const token of tokens) {
    const parts = token.text.split("\n");
    parts.forEach((part, partIndex) => {
      if (partIndex > 0) lines.push([]);
      if (part) lines[lines.length - 1].push({ type: token.type, text: part });
    });
  }
  return lines;
}

/** Same path rule as the server (server/codegen/files.ts CODE_PATH) for files created in the editor. */
export const EDITABLE_CODE_PATH = /^(?:src\/(?:[A-Za-z0-9_-]+\/){0,3}[A-Za-z0-9_-]+\.(?:tsx|ts|css)|src\/shop\.json)$/;
export const ENTRY_CODE_FILE = "src/App.tsx";
