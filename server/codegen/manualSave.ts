import { z } from "zod";
import { appSpecSchema } from "../../shared/appSpec";
import { getProjectCodeFiles, getProjectSpecForVersion, saveManualCodeVersion } from "../db";
import { compileProject, type CompileResult } from "./compile";
import { checkSubmitContract } from "./contract";
import { assertValidProject, CODE_LIMITS, CODE_PATH, CodeOutputError, type CodeFile } from "./files";
import { codegenContextFromSpec } from "./generate";
import { changedFiles, emptyProgress } from "./progress";

/** Hand edits from the code tab: whole project (all files) as the editor sees it, saved against the version it was opened from. */
export const manualSaveInputSchema = z.object({
  projectId: z.number().int().positive(),
  baseVersion: z.number().int().positive(),
  files: z.array(z.object({
    path: z.string().regex(CODE_PATH, "Óleyfileg skráarslóð."),
    content: z.string().max(CODE_LIMITS.maxFileBytes, "Skráin er of stór."),
  })).min(1).max(CODE_LIMITS.maxFiles, "Of margar skrár."),
  summary: z.string().trim().max(300).optional(),
});
export type ManualSaveInput = z.infer<typeof manualSaveInputSchema>;

export type ManualSaveResult =
  | { ok: true; version: number; buildId: number; changed: number; warnings: string[] }
  | { ok: false; errors: string[] };

export class ManualSaveRateLimitError extends Error {
  constructor() {
    super("Of margar vistanir á stuttum tíma. Bíddu í smástund og reyndu aftur.");
    this.name = "ManualSaveRateLimitError";
  }
}

const SAVE_WINDOW_MS = 60_000;
const SAVE_MAX_PER_WINDOW = 12;
const saveWindows = new Map<string, { start: number; count: number }>();

/** Each save runs esbuild on the server: at most 12 per minute per user. */
export function enforceManualSaveRateLimit(identity: string, now = Date.now()) {
  const entry = saveWindows.get(identity);
  if (!entry || now - entry.start >= SAVE_WINDOW_MS) {
    saveWindows.set(identity, { start: now, count: 1 });
    if (saveWindows.size > 10_000) {
      for (const [key, value] of saveWindows) if (now - value.start >= SAVE_WINDOW_MS) saveWindows.delete(key);
    }
    return;
  }
  if (entry.count >= SAVE_MAX_PER_WINDOW) throw new ManualSaveRateLimitError();
  entry.count += 1;
}

export function resetManualSaveRateLimitForTests() {
  saveWindows.clear();
}

function utf8Bytes(value: string) {
  return Buffer.byteLength(value, "utf8");
}

/** Pure validation (paths, duplicates, sizes, entry file). Returns user-facing Icelandic errors. */
export function validateManualFiles(files: CodeFile[]): string[] {
  const errors: string[] = [];
  const seen = new Set<string>();
  for (const file of files) {
    if (seen.has(file.path)) errors.push(`Skráin ${file.path} kemur oftar en einu sinni fyrir.`);
    seen.add(file.path);
    if (utf8Bytes(file.content) > CODE_LIMITS.maxFileBytes) errors.push(`Skráin ${file.path} er stærri en ${Math.round(CODE_LIMITS.maxFileBytes / 1000)} kB.`);
  }
  if (errors.length) return errors;
  try {
    assertValidProject(files);
  } catch (error) {
    if (error instanceof CodeOutputError) return [error.message];
    throw error;
  }
  return [];
}

export type ManualSaveDeps = {
  getFiles: typeof getProjectCodeFiles;
  getSpec: typeof getProjectSpecForVersion;
  compile: (files: CodeFile[]) => Promise<CompileResult>;
  save: typeof saveManualCodeVersion;
};

const defaultDeps: ManualSaveDeps = { getFiles: getProjectCodeFiles, getSpec: getProjectSpecForVersion, compile: compileProject, save: saveManualCodeVersion };

/**
 * Validates, compiles and stores a hand edit as a new code version. No model call and no charge.
 * Compile errors are returned (nothing is saved) so the editor can show them next to the code.
 */
export async function saveManualCode(actorOpenId: string, input: ManualSaveInput, deps: ManualSaveDeps = defaultDeps): Promise<ManualSaveResult> {
  const files = input.files.map(file => ({ path: file.path, content: file.content.replace(/\r\n/g, "\n") })).sort((a, b) => a.path.localeCompare(b.path));
  const invalid = validateManualFiles(files);
  if (invalid.length) return { ok: false, errors: invalid };

  const base = await deps.getFiles(actorOpenId, input.projectId, input.baseVersion);
  if (!base || base.kind !== "code") return { ok: false, errors: ["Útgáfan sem þú opnaðir er ekki lengur til eða er ekki kóðaútgáfa."] };
  const diff = changedFiles(base.files ?? [], files);
  if (!diff.length) return { ok: false, errors: ["Engar breytingar til að vista."] };

  const compiled = await deps.compile(files);
  if (!compiled.ok) return { ok: false, errors: compiled.errors.slice(0, 12) };

  const spec = await deps.getSpec(input.projectId, input.baseVersion);
  const warnings = spec ? checkSubmitContract(files, codegenContextFromSpec(appSpecSchema.parse(spec)).entities).slice(0, 6) : [];
  const summary = input.summary?.trim() || (diff.length === 1 ? `Handvirk breyting á ${diff[0].path}.` : `Handvirk breyting á ${diff.length} skrám.`);
  const progress = { ...emptyProgress("writing"), plan: summary, files: diff };
  const saved = await deps.save({ actorOpenId, projectId: input.projectId, baseVersion: input.baseVersion, files, bundle: compiled.bundle, css: compiled.css, summary, progress });
  return { ok: true, version: saved.version, buildId: saved.buildId, changed: diff.length, warnings };
}
