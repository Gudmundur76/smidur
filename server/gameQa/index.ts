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
}): Promise<GameQaResult> {
  const report = await playtestGame({ bundle: input.bundle, css: input.css, title: input.title }, { origin: qaOrigin() });
  let review: PlaytestReview | null = null;
  if (report.ran && input.review !== false && report.shots.length > 0) {
    const shots = report.shots.map(shot => ({ label: shot.label, dataUrl: `data:image/jpeg;base64,${shot.jpeg.toString("base64")}` }));
    review = await reviewGamePlaytest(input.brief, shots, facts(report), input.ownerOpenId, input.usage);
  }
  return { report, review, summary: summarize(report, review) };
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
  return (b.score ?? 0) > (a.score ?? 0);
}
