import { analyzeGameFeel, type FeelFile } from "./juice";
import { pointerBrief, qaModeFor } from "./deep";
import { runnerSourceIssues, taflSourceIssues } from "./runnerQa";
/**
 * Phase 97 — the game QA gate: automatic playtest + rubric review → one verdict per build.
 * Used by the build worker (before the user sees a game) and by the benchmark script.
 */
import { reviewGamePlaytest, type PlaytestReview } from "../ai";
import { playtestGame, type PlaytestReport } from "./playtest";

export type GameQaSummary = {
  ran: boolean;
  skipped?: string;
  /** 0–10 rubric score, null without a review. */
  score: number | null;
  phase: PlaytestReview["phase"] | null;
  started: boolean;
  fps: { desktop: number | null; mobile: number | null };
  hard: string[];
  issues: string[];
  /** Phase 113: gameplay-bot findings for the polish round (game over too soon, no score, off-track drift). */
  gameplayIssues?: string[];
  /** Soft layout findings (small overlaps, UI near the edge) — they never block, but they trigger a polish round. */
  layoutWarnings?: string[];
  /** Static audit of the source: game-feel techniques the code does not use yet (only when two or more are missing). */
  feelGaps?: string[];
  warnings: string[];
  repaired?: boolean;
  durationMs: number;
};
export type GameQaResult = { report: PlaytestReport; review: PlaytestReview | null; summary: GameQaSummary };

export function qaOrigin(env: NodeJS.ProcessEnv = process.env) {
  const port = Number(env.PORT) > 0 ? Number(env.PORT) : 3000;
  return `http://127.0.0.1:${port}`;
}

export function qaEnabled(env: NodeJS.ProcessEnv = process.env) {
  return env.GAME_QA !== "off";
}

function facts(report: PlaytestReport) {
  return [
    `started: ${report.started} (screen change ${report.changed}/255)`,
    `runtime errors: ${report.errors.length ? report.errors.slice(0, 3).join(" | ") : "none"}`,
    `fps desktop (headless, software rendering): ${report.fps.desktop ?? "n/a"}`,
    `fps phone (throttled): ${report.fps.mobile ?? "n/a"}`,
    `failed assets: ${report.missingAssets.length ? report.missingAssets.slice(0, 3).join(" | ") : "none"}`,
    ...(report.gameplay ? report.gameplay.facts.map(line => `gameplay bot — ${line}`) : []),
  ].join("\n");
}

/** Combines the bot's hard failures with the reviewer's verdict (a title-stuck review is hard too). */
export function summarize(report: PlaytestReport, review: PlaytestReview | null): GameQaSummary {
  const hard = [...report.hard];
  if (review && report.ran && (review.phase === "title" || review.phase === "menu") && report.started === false && !hard.some(line => /did not visibly react/.test(line))) {
    hard.push("The bot could not get past the title/menu screen; make Play (click/tap), Enter and Space start the game.");
  }
  if (review && (review.phase === "error" || review.phase === "blank") && !report.blank && hard.length === 0) {
    hard.push("The gameplay view shows an error or an empty scene after starting; make sure the scene renders.");
  }
  return {
    ran: report.ran,
    ...(report.skipped ? { skipped: report.skipped } : {}),
    score: review ? review.score : null,
    phase: review ? review.phase : null,
    started: report.started,
    fps: report.fps,
    hard: hard.slice(0, 5),
    issues: review ? review.issues.slice(0, 4) : [],
    gameplayIssues: report.gameplay ? report.gameplay.issues.slice(0, 5) : [],
    layoutWarnings: report.layout ? report.layout.warnings.slice(0, 3) : [],
    warnings: report.warnings.slice(0, 5),
    durationMs: report.durationMs,
  };
}

export async function runGameQa(input: {
  bundle: string;
  css: string;
  title?: string;
  brief: string;
  ownerOpenId: string;
  usage?: { projectId?: number | null; projectBuildId?: number | null };
  review?: boolean;
  /** Source files of the candidate — enables the static game-feel audit. */
  files?: FeelFile[];
}): Promise<GameQaResult> {
  const mode = qaModeFor(input.brief);
  const report = await playtestGame({ bundle: input.bundle, css: input.css, title: input.title }, { origin: qaOrigin(), mode });
  let review: PlaytestReview | null = null;
  if (report.ran && input.review !== false && report.shots.length > 0) {
    const shots = report.shots.filter((shot): shot is typeof shot & { label: "title" | "play" | "mobile" } => shot.label === "title" || shot.label === "play" || shot.label === "mobile").map(shot => ({ label: shot.label, dataUrl: `data:image/jpeg;base64,${shot.jpeg.toString("base64")}` }));
    review = await reviewGamePlaytest(`${input.brief}${pointerBrief(mode) ? `\n\n${pointerBrief(mode)}` : ""}`, shots, facts(report), input.ownerOpenId, input.usage);
  }
  const summary = summarize(report, review);
  // Runner template: a source that draws with the wrong (world-space) helpers is a hard finding even when the playtest looked fine.
  const runnerIssues = [...runnerSourceIssues(input.files), ...taflSourceIssues(input.files)];
  if (runnerIssues.length) summary.hard = [...runnerIssues, ...summary.hard].slice(0, 5);
  const feel = analyzeGameFeel(input.files);
  if (feel.gaps.length) summary.feelGaps = feel.gaps.slice(0, 5);
  return { report, review, summary };
}

/** Should the worker spend one repair round on this result? Only for things a player hits at once. */
export function needsRepair(summary: GameQaSummary) {
  return summary.ran && summary.hard.length > 0;
}

/** English repair request for generateAppEdit (the game itself is English). */
export function qaRepairRequest(summary: GameQaSummary) {
  const lines = [
    "Automatic playtest found problems a player would hit immediately. Fix ALL of them without changing the game's design, art or features:",
    ...summary.hard.map(line => `- ${line}`),
    ...summary.issues.slice(0, 2).map(line => `- ${line}`),
  ];
  return lines.join("\n");
}

/** Is attempt B better than attempt A? Fewer hard failures first, then the rubric score. */
export function qaBetter(b: GameQaSummary, a: GameQaSummary) {
  if (b.hard.length !== a.hard.length) return b.hard.length < a.hard.length;
  if ((b.score ?? 0) !== (a.score ?? 0)) return (b.score ?? 0) > (a.score ?? 0);
  const lw = (b.layoutWarnings?.length ?? 0) - (a.layoutWarnings?.length ?? 0);
  if (lw !== 0) return lw < 0;
  return (b.feelGaps?.length ?? 0) < (a.feelGaps?.length ?? 0);
}

/** Phase 98: below this rubric score a clean build still gets a polish round (anchors: 7-8 polished indie, 9 = store-feature; quality-first since 2026-10, cost is secondary). */
export const QA_TARGET_SCORE = 9;
/** Extra edit+playtest rounds after the first playtest (repair or polish), best attempt kept. */
export const QA_MAX_ROUNDS = 3;

export function needsPolish(summary: GameQaSummary) {
  if (!summary.ran || summary.hard.length > 0) return false;
  const lowScore = summary.score != null && summary.score < QA_TARGET_SCORE && (summary.issues.length > 0 || (summary.gameplayIssues?.length ?? 0) > 0);
  return lowScore || (summary.layoutWarnings?.length ?? 0) > 0 || (summary.feelGaps?.length ?? 0) > 0;
}

/** English polish request: the reviewer's visible issues plus the quality bar, design locked. */
export function qaPolishRequest(summary: GameQaSummary) {
  return [
    `A playtest reviewer scored this game ${summary.score}/10. Raise it to polished, store-feature quality WITHOUT changing the concept, controls, features or art direction, and without breaking anything that works.`,
    "Fix these visible problems first:",
    ...summary.issues.slice(0, 4).map(line => `- ${line}`),
    ...(summary.gameplayIssues ?? []).slice(0, 5).map(line => `- ${line}`),
    ...(summary.layoutWarnings ?? []).slice(0, 3).map(line => `- ${line}`),
    ...summary.warnings.filter(line => /frame rate|fps|asset failed/i.test(line)).slice(0, 2).map(line => `- ${line}`),
    ...(summary.feelGaps?.length ? ["The source is missing these game-feel techniques; add them where they fit (reuse the runtime helpers, keep it cheap per frame):", ...summary.feelGaps.map(line => `- ${line}`)] : []),
    "Quality bar (apply where it is weak):",
    "- Every character, enemy, pickup and projectile must read instantly against the background: draw the provided painted sprites/atlases (never plain circles or polygons when a sprite exists), add a dark outline or rim light and a soft ground shadow, and keep the background darker/desaturated behind the play area.",
    "- Scenery must feel finished: layered parallax background from the key art, varied foreground props, no empty flat areas.",
    "- Juicy feedback on every hit and pickup: hit flash, particles, small screen shake, floating score text, sound.",
    "- HUD: compact, consistent panels in the corners; on phones (short side < 500 px) scale text down and keep the centre of the screen clear.",
    "- Game feel: hit-stop 60-80 ms on big hits, trauma-based screen shake (never constant), squash & stretch with ease-out-back, pooled particles, floating score numbers, 2-3 layered sounds with pitch jitter, 150-300 ms screen transitions, coyote time/input buffer where the game has jumps or timing.",
    "- First 30 seconds: playable within 3 s of pressing Play, controls taught by playing, first score/win within 30 s. Touch targets at least 44x44 px, respect safe areas.",
    "- Keep the frame rate high: no per-frame ctx.filter or large shadowBlur; cache static layers.",
    "All in-game text stays English.",
  ].join("\n");
}

export type QaAttempt = { summary: GameQaSummary; report?: { shots: { label: string; jpeg: Buffer }[] } };
/** Phase 99: the reviewer's screenshots (play + phone first) go to the editing model as images. */
export function qaShotImages(attempt: QaAttempt, max = 3) {
  const order = ["play", "mobile", "title"];
  return [...(attempt.report?.shots ?? [])]
    .sort((a, b) => (order.indexOf(a.label) + 99) % 99 - (order.indexOf(b.label) + 99) % 99)
    .slice(0, max)
    .map(shot => `data:image/jpeg;base64,${shot.jpeg.toString("base64")}`);
}
/**
 * Phase 98: shared QA improvement loop for the worker and the benchmark. Each round edits the code with
 * a repair (hard failures) or polish (score below target) request, playtests again and keeps the
 * better attempt; stops early when the target is reached or an edit fails.
 */
export async function improveWithQa<R, Q extends QaAttempt>(input: {
  result: R;
  first: Q;
  edit: (request: string, current: R, images: string[]) => Promise<R | null>;
  playtest: (candidate: R) => Promise<Q>;
  onStage?: (stage: "fixing" | "testing") => Promise<void> | void;
  log?: (message: string) => void;
  maxRounds?: number;
}): Promise<{ result: R; qa: Q; rounds: number; improved: boolean }> {
  let best = { result: input.result, qa: input.first };
  let improved = false;
  let rounds = 0;
  for (let round = 0; round < (input.maxRounds ?? QA_MAX_ROUNDS); round++) {
    const summary = best.qa.summary;
    const mode = needsRepair(summary) ? "repair" : needsPolish(summary) ? "polish" : null;
    if (!mode) break;
    rounds += 1;
    input.log?.(`QA round ${rounds}: ${mode} (score ${summary.score ?? "-"}, hard ${summary.hard.length})`);
    for (const line of summary.hard.slice(0, 4)) input.log?.(`QA hard: ${line.slice(0, 300)}`);
    await input.onStage?.("fixing");
    const edited = await input.edit(mode === "repair" ? qaRepairRequest(summary) : qaPolishRequest(summary), best.result, qaShotImages(best.qa)).catch(error => {
      input.log?.(`QA ${mode} edit failed: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    });
    if (!edited) break;
    await input.onStage?.("testing");
    const next = await input.playtest(edited);
    input.log?.(`QA round ${rounds}: score ${next.summary.score ?? "-"} hard ${next.summary.hard.length}`);
    if (qaBetter(next.summary, summary)) {
      best = { result: edited, qa: next };
      improved = true;
    } else if (mode === "polish") {
      break; // a polish that did not help will not help twice
    }
  }
  return { ...best, rounds, improved };
}
