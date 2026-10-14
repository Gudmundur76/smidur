import { CODE_PATH, type CodeFile } from "./files";
import { designSkillIdSchema, type DesignSkillId } from "../../shared/designSkills";

/** One file the model is writing (or has written / deleted) in the current reply. */
export type BuildProgressFile = { path: string; state: "writing" | "done" | "deleted"; bytes: number };

/**
 * Live progress of a running build, stored in project_builds.progress and shown in the builder chat.
 * - planning: the request is being turned into a plan/spec (new projects started from one prompt)
 * - writing: the model is streaming `<plan>` and `<file>` blocks
 * - fixing: the first output did not compile; the repair reply is streaming
 * - compiling: the reply is complete and esbuild is running
 */
export type BuildProgress = {
  phase: "planning" | "writing" | "compiling" | "fixing";
  plan: string;
  files: BuildProgressFile[];
  fixFiles: BuildProgressFile[];
  /** Short brief of the approved plan for builds that started from one prompt. */
  brief?: string;
  /** 1 for the first model, 2+ when a fallback model took over. */
  attempt: number;
  /** Phase 71: suggested next prompts (from `<next>`), shown as chips after a successful build. */
  next?: string[];
  /** Phase 75: a second automatic-fix alternative is stored (build_candidates) for the builder to review. */
  alternate?: boolean;
  /** Phase 31: the design skill chosen for a new project (by the user or automatically). */
  design?: { skillId: DesignSkillId; name: string; chosenBy: "user" | "auto" | "import" };
  /**
   * Phase 31: optional Visual Kit hero image generated before the code is written.
   * Phase 33: `count` 3 = cinematic pack (hero + scene 2 + insert); `srcs` lists finished images in order.
   */
  visual?: { status: BuildVisualStatus; src?: string; label?: string; count?: number; srcs?: string[] };
  /** Phase 34: the existing website this build recreates, and the images copied from it. */
  source?: BuildSourceProgress;
  /** Phase 97: automatic playtest verdict for game builds. */
  qa?: BuildQaProgress;
};
export type BuildQaProgress = {
  ran: boolean;
  skipped?: string;
  score: number | null;
  phase: "title" | "menu" | "gameplay" | "error" | "blank" | null;
  started: boolean;
  fps: { desktop: number | null; mobile: number | null };
  hard: string[];
  issues: string[];
  warnings: string[];
  repaired?: boolean;
  durationMs: number;
};
const QA_PHASES = ["title", "menu", "gameplay", "error", "blank"] as const;
const qaLines = (value: unknown, max: number) => Array.isArray(value) ? value.filter((line): line is string => typeof line === "string").map(line => line.slice(0, 240)).slice(0, max) : [];
const qaNumber = (value: unknown) => typeof value === "number" && Number.isFinite(value) ? value : null;
export function sanitizeQa(value: unknown): BuildQaProgress | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  const fps = (raw.fps && typeof raw.fps === "object" ? raw.fps : {}) as Record<string, unknown>;
  const score = qaNumber(raw.score);
  return {
    ran: raw.ran === true,
    ...(typeof raw.skipped === "string" ? { skipped: raw.skipped.slice(0, 120) } : {}),
    score: score === null ? null : Math.max(0, Math.min(10, score)),
    phase: QA_PHASES.includes(raw.phase as (typeof QA_PHASES)[number]) ? raw.phase as BuildQaProgress["phase"] : null,
    started: raw.started === true,
    fps: { desktop: qaNumber(fps.desktop), mobile: qaNumber(fps.mobile) },
    hard: qaLines(raw.hard, 5),
    issues: qaLines(raw.issues, 4),
    warnings: qaLines(raw.warnings, 5),
    ...(raw.repaired === true ? { repaired: true } : {}),
    durationMs: qaNumber(raw.durationMs) ?? 0,
  };
}
export type BuildSourceStatus = "waiting" | "importing" | "done" | "failed" | "skipped";
export type BuildSourceProgress = { host: string; name: string; pages: number; status: BuildSourceStatus; images: number; imported: number; srcs?: string[] };
const SOURCE_STATUSES: BuildSourceStatus[] = ["waiting", "importing", "done", "failed", "skipped"];
export type BuildVisualStatus = "waiting" | "generating" | "done" | "skipped" | "failed";
const VISUAL_STATUSES: BuildVisualStatus[] = ["waiting", "generating", "done", "skipped", "failed"];

export const MAX_PROGRESS_FILES = 40;
const MAX_PLAN_CHARS = 600;
const MAX_BRIEF_CHARS = 420;

export function emptyProgress(phase: BuildProgress["phase"] = "writing"): BuildProgress {
  return { phase, plan: "", files: [], fixFiles: [], attempt: 1 };
}

const byteLength = (value: string) => Buffer.byteLength(value, "utf8");

/**
 * Reads a partially streamed reply in the codegen output format: `<plan>`, `<file path>` and
 * `<delete path>` blocks. Unknown or unsafe paths are ignored (they would be rejected later anyway).
 */
export function extractDraftProgress(text: string): { plan: string; files: BuildProgressFile[] } {
  const planStart = text.indexOf("<plan>");
  let plan = "";
  if (planStart >= 0) {
    const bodyStart = planStart + "<plan>".length;
    const planEnd = text.indexOf("</plan>", bodyStart);
    plan = text.slice(bodyStart, planEnd >= 0 ? planEnd : undefined).trim().slice(0, MAX_PLAN_CHARS);
  }
  const files = new Map<string, BuildProgressFile>();
  // Phase 70: targeted <edit> blocks stream like whole files (bytes = size of the edit itself).
  const opener = /<(file|edit)\s+path="([^"]{1,160})"\s*>/g;
  let match: RegExpExecArray | null;
  while ((match = opener.exec(text)) !== null) {
    const closeTag = `</${match[1]}>`;
    const path = match[2].trim();
    const bodyStart = match.index + match[0].length;
    const close = text.indexOf(closeTag, bodyStart);
    const body = text.slice(bodyStart, close >= 0 ? close : undefined);
    if (CODE_PATH.test(path)) files.set(path, { path, state: close >= 0 ? "done" : "writing", bytes: byteLength(body) });
    if (close < 0) break;
    opener.lastIndex = close + closeTag.length;
  }
  for (const deletion of Array.from(text.matchAll(/<delete\s+path="([^"]{1,160})"\s*\/?>/g))) {
    const path = deletion[1].trim();
    if (CODE_PATH.test(path) && !files.has(path)) files.set(path, { path, state: "deleted", bytes: 0 });
  }
  return { plan, files: Array.from(files.values()).slice(0, MAX_PROGRESS_FILES) };
}

export function briefFromSuggestion(suggestion: string) {
  // Keep the plan's line structure (headings, list items) but drop Markdown markers and blank lines.
  const compact = suggestion
    .split(/\r?\n/)
    .map(line => line.replace(/^\s*[#>]+\s*/, "").replace(/[*_`]+/g, "").replace(/^\s*[-•]\s+/, "• ").replace(/[ \t]+/g, " ").trim())
    .filter(Boolean)
    .join("\n");
  return compact.length > MAX_BRIEF_CHARS ? `${compact.slice(0, MAX_BRIEF_CHARS - 1).trimEnd()}…` : compact;
}

/** Validates progress read back from the database before it is sent to the browser. */
export function sanitizeProgress(value: unknown): BuildProgress | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Partial<BuildProgress>;
  const phases: BuildProgress["phase"][] = ["planning", "writing", "compiling", "fixing"];
  const phase = phases.includes(raw.phase as BuildProgress["phase"]) ? (raw.phase as BuildProgress["phase"]) : "writing";
  const files = (list: unknown): BuildProgressFile[] => Array.isArray(list)
    ? list.filter((item): item is BuildProgressFile => Boolean(item) && typeof item.path === "string" && CODE_PATH.test(item.path) && ["writing", "done", "deleted"].includes(item.state))
      .slice(0, MAX_PROGRESS_FILES)
      .map(item => ({ path: item.path, state: item.state, bytes: Math.max(0, Math.trunc(Number(item.bytes) || 0)) }))
    : [];
  return {
    phase,
    plan: typeof raw.plan === "string" ? raw.plan.slice(0, MAX_PLAN_CHARS) : "",
    files: files(raw.files),
    fixFiles: files(raw.fixFiles),
    brief: typeof raw.brief === "string" ? raw.brief.slice(0, MAX_BRIEF_CHARS) : undefined,
    attempt: Math.max(1, Math.trunc(Number(raw.attempt) || 1)),
    ...sanitizeDesignAndVisual(raw),
    ...sanitizeSource(raw.source),
    // Phase 75: `next` chips were dropped here before, so they never reached the builder chat.
    ...(Array.isArray(raw.next) ? { next: raw.next.filter((item): item is string => typeof item === "string" && item.trim().length > 0).map(item => item.trim().slice(0, 160)).slice(0, 3) } : {}),
    ...(raw.alternate === true ? { alternate: true } : {}),
    ...(sanitizeQa(raw.qa) ? { qa: sanitizeQa(raw.qa)! } : {}),
  };
}
const count = (value: unknown, max: number) => (typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.min(max, Math.round(value))) : 0);
function sanitizeSource(value: unknown): Pick<BuildProgress, "source"> {
  if (!value || typeof value !== "object") return {};
  const raw = value as Partial<BuildSourceProgress>;
  if (!SOURCE_STATUSES.includes(raw.status as BuildSourceStatus) || typeof raw.host !== "string" || !/^[a-z0-9.-]{1,253}$/i.test(raw.host)) return {};
  return {
    source: {
      host: raw.host.toLowerCase(),
      name: typeof raw.name === "string" ? raw.name.slice(0, 120) : raw.host,
      pages: count(raw.pages, 20),
      status: raw.status as BuildSourceStatus,
      images: count(raw.images, 20),
      imported: count(raw.imported, 20),
      ...(Array.isArray(raw.srcs) ? { srcs: raw.srcs.filter(isStoragePath).slice(0, 8) } : {}),
    },
  };
}
function isStoragePath(value: unknown): value is string {
  return typeof value === "string" && /^\/manus-storage\/[A-Za-z0-9._/-]{1,400}$/.test(value) && !value.includes("..");
}
function sanitizeDesignAndVisual(raw: Partial<BuildProgress>): Pick<BuildProgress, "design" | "visual"> {
  const out: Pick<BuildProgress, "design" | "visual"> = {};
  const design = raw.design as Partial<NonNullable<BuildProgress["design"]>> | undefined;
  const skill = designSkillIdSchema.safeParse(design?.skillId);
  if (design && skill.success && typeof design.name === "string") {
    out.design = { skillId: skill.data, name: design.name.slice(0, 60), chosenBy: design.chosenBy === "user" || design.chosenBy === "import" ? design.chosenBy : "auto" };
  }
  const visual = raw.visual as Partial<NonNullable<BuildProgress["visual"]>> | undefined;
  if (visual && VISUAL_STATUSES.includes(visual.status as BuildVisualStatus)) {
    out.visual = {
      status: visual.status as BuildVisualStatus,
      ...(isStoragePath(visual.src) ? { src: visual.src } : {}),
      ...(typeof visual.label === "string" ? { label: visual.label.slice(0, 80) } : {}),
      ...(typeof visual.count === "number" && Number.isFinite(visual.count) ? { count: Math.max(1, Math.min(3, Math.round(visual.count))) } : {}),
      ...(Array.isArray(visual.srcs) ? { srcs: visual.srcs.filter(isStoragePath).slice(0, 3) } : {}),
    };
  }
  return out;
}

/**
 * Throttles progress writes: at most one write per `intervalMs` and never two in flight.
 * The latest state always wins; `flush` writes it immediately (awaitable).
 */
export function createProgressReporter(write: (progress: BuildProgress) => Promise<void>, intervalMs = 1_200) {
  let latest: BuildProgress | null = null;
  let lastWrite = 0;
  let inFlight: Promise<void> | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let warned = false;

  const run = async () => {
    if (!latest) return;
    const snapshot = latest;
    latest = null;
    lastWrite = Date.now();
    try {
      await write(snapshot);
    } catch (error) {
      if (!warned) console.warn("[Codegen] progress write failed", error instanceof Error ? error.message : "unknown");
      warned = true;
    }
  };
  const pump = () => {
    if (inFlight || !latest) return;
    const wait = intervalMs - (Date.now() - lastWrite);
    if (wait > 0) {
      if (!timer) timer = setTimeout(() => { timer = null; pump(); }, wait);
      return;
    }
    inFlight = run().finally(() => { inFlight = null; pump(); });
  };
  return {
    update(progress: BuildProgress) {
      latest = progress;
      pump();
    },
    async flush() {
      if (timer) { clearTimeout(timer); timer = null; }
      while (inFlight) await inFlight;
      if (latest) await run();
    },
    dispose() {
      if (timer) { clearTimeout(timer); timer = null; }
      latest = null;
    },
  };
}

/** Files a finished build added, changed or removed compared with its base version (shown in the builder chat). */
export function changedFiles(base: CodeFile[], result: CodeFile[]): BuildProgressFile[] {
  const before = new Map(base.map(file => [file.path, file.content]));
  const after = new Set(result.map(file => file.path));
  const changed: BuildProgressFile[] = result
    .filter(file => before.get(file.path) !== file.content)
    .map(file => ({ path: file.path, state: "done", bytes: Buffer.byteLength(file.content, "utf8") }));
  const deleted: BuildProgressFile[] = base
    .filter(file => !after.has(file.path))
    .map(file => ({ path: file.path, state: "deleted", bytes: 0 }));
  return [...changed, ...deleted].slice(0, MAX_PROGRESS_FILES);
}

/** Images generated before the first code build: none, one hero, or the three-shot cinematic pack. */
export function startImageCount(pack: "none" | "hero" | "scenes" | undefined, withVisual: boolean | undefined) {
  if (pack === "scenes") return 3;
  if (pack === "hero") return 1;
  if (pack === "none") return 0;
  return withVisual ? 1 : 0;
}
export function startVisualLabel(count: number) {
  return count > 1 ? "Kvikmyndapakki" : "Hetjumynd";
}
