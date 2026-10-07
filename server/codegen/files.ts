export type CodeFile = { path: string; content: string };

export const CODE_LIMITS = {
  maxFiles: 30,
  maxFileBytes: 60_000,
  maxTotalBytes: 250_000,
} as const;

export const CODE_PATH = /^src\/(?:[A-Za-z0-9_-]+\/){0,3}[A-Za-z0-9_-]+\.(?:tsx|ts|css)$/;
export const ENTRY_FILE = "src/App.tsx";

export class CodeOutputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CodeOutputError";
  }
}

export type ParsedCodeOutput = {
  plan: string;
  files: CodeFile[];
  deletes: string[];
};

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
  return { plan, files: Array.from(files, ([path, content]) => ({ path, content })), deletes };
}

/** Apply an edit (changed files + deletes) on top of the base file set and validate the final project. */
export function mergeFiles(base: CodeFile[], output: ParsedCodeOutput): CodeFile[] {
  const merged = new Map(base.map(file => [file.path, file.content]));
  for (const path of output.deletes) merged.delete(path);
  for (const file of output.files) merged.set(file.path, file.content);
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
