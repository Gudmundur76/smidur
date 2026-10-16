import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { analyzeGameplay, GAMEPLAY_LIMITS, type QaSample } from "./gameQa/gameplay";
import { needsPolish, qaPolishRequest, type GameQaSummary } from "./gameQa/index";
import { GAME_RULES_2D } from "../shared/games";
import { RUNTIME_VERSION } from "../shared/codeFrame";

const run = (n: number, f: (i: number) => Partial<QaSample>, t0 = 10_000) =>
  Array.from({ length: n }, (_, i) => ({ t: t0 + i * 100, state: "playing" as const, ...f(i) }));
const probe = (dx: number) => ({ keys: "ArrowRight+KeyD", before: { t: 1, player: { x: 0, y: 0 } }, after: { t: 2, player: { x: dx, y: 0 } }, screenDiff: 3 });
const base = { calls: 300, playFrom: 10_000, playTo: 25_000, idleDiff: 1, started: true };

describe("Phase 113 — gameplay bot", () => {
  it("passes a game where input moves the player, it stays on the track and scores", () => {
    const r = analyzeGameplay({ ...base, samples: run(150, i => ({ score: i, onPath: true, player: { x: i, y: 0 } })), probes: [probe(200), probe(-180)] });
    expect(r.hard).toEqual([]);
    expect(r.issues).toEqual([]);
    expect(r.moved).toBe(200);
    expect(r.offPathRatio).toBe(0);
    expect(r.scoreGain).toBe(149);
  });

  it("fails hard when holding movement keys does not move the player", () => {
    const r = analyzeGameplay({ ...base, samples: run(150, i => ({ score: i })), probes: [probe(0), probe(1)] });
    expect(r.hard.join(" ")).toMatch(/did not move the player/);
  });

  it("fails hard when the player is off the track most of the run (the Fjord Rally case)", () => {
    const r = analyzeGameplay({ ...base, samples: run(100, i => ({ onPath: i < 40 })), probes: [probe(50)] });
    expect(r.offPathRatio).toBe(0.6);
    expect(r.hard.join(" ")).toMatch(/off the track\/path 60%/);
    const mild = analyzeGameplay({ ...base, samples: run(100, i => ({ onPath: i >= 20 })), probes: [probe(50)] });
    expect(mild.hard).toEqual([]);
    expect(mild.issues.join(" ")).toMatch(/drifted off/);
  });

  it("asks for a gentler opening when the bot dies within seconds, and for reachable scoring", () => {
    const early = analyzeGameplay({ ...base, samples: [...run(30, () => ({ score: 0 })), { t: 13_100, state: "over" }], probes: [probe(50)] });
    expect(early.overAfterMs).toBe(3_100);
    expect(early.overAfterMs! < GAMEPLAY_LIMITS.earlyOverMs).toBe(true);
    expect(early.issues.join(" ")).toMatch(/game over after only 3.1 s/);
    const noScore = analyzeGameplay({ ...base, samples: run(150, i => ({ score: 0, player: { x: i, y: 0 } })), probes: [probe(50)] });
    expect(noScore.issues.join(" ")).toMatch(/score never changed/);
    const puzzle = analyzeGameplay({ ...base, samples: run(150, () => ({ score: 0 })), probes: [] });
    expect(puzzle.issues.join(" ")).not.toMatch(/score never changed/);
  });

  it("never fails a game without telemetry on screenshots alone", () => {
    const r = analyzeGameplay({ ...base, calls: 0, samples: [], probes: [{ keys: "x", before: null, after: null, screenDiff: 0.1 }, { keys: "y", before: null, after: null, screenDiff: 0.2 }] });
    expect(r.telemetry).toBe(false);
    expect(r.hard).toEqual([]);
    expect(r.issues.join(" ")).toMatch(/Call qaReport/);
  });

  it("feeds gameplay issues into the polish round", () => {
    const summary: GameQaSummary = { ran: true, score: 6, phase: "gameplay" as GameQaSummary["phase"], started: true, fps: { desktop: 50, mobile: 50 }, hard: [], issues: [], gameplayIssues: ["A simple bot reached game over after only 3.1 s; ease the start."], warnings: [], durationMs: 1 };
    expect(needsPolish(summary)).toBe(true);
    expect(qaPolishRequest(summary)).toContain("game over after only 3.1 s");
  });

  it("ships qaReport in the 2D runtime and requires it in the rules", () => {
    const runtime = readFileSync("client/src/runtime/twod.ts", "utf8");
    expect(runtime).toContain("export function qaReport(");
    expect(runtime).toContain("__AMPLIFY_QA_STATE__");
    expect(GAME_RULES_2D).toContain("SPILUNARMÆLING (Phase 113, SKYLDA)");
    expect(readFileSync("shared/games.ts", "utf8")).toContain("qaReport,\n      // Phase 117: survivors-like primitives");
    expect(Number(RUNTIME_VERSION)).toBeGreaterThanOrEqual(69);
  });
});
