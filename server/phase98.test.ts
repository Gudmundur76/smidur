import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { improveWithQa, needsPolish, qaPolishRequest, QA_TARGET_SCORE, type GameQaSummary } from "./gameQa";

function summary(over: Partial<GameQaSummary>): GameQaSummary {
  return {
    ran: true, ok: true, score: 6, hard: [], issues: ["Increase contrast between enemies and background"], warnings: [],
    fps: { desktop: 30, mobile: 30 }, started: true,
    ...over,
  } as GameQaSummary;
}

describe("Phase 98 — QA improvement loop", () => {
  it("polishes clean builds below the target score, not ones at or above it", () => {
    expect(QA_TARGET_SCORE).toBe(9);
    expect(needsPolish(summary({ score: 6 }))).toBe(true);
    expect(needsPolish(summary({ score: 9 }))).toBe(false);
    expect(needsPolish(summary({ score: 6, hard: ["crash"] }))).toBe(false);
    expect(needsPolish(summary({ score: 6, issues: [] }))).toBe(false);
  });

  it("polish request carries the issues, the quality bar and English-only text", () => {
    const text = qaPolishRequest(summary({ score: 6 }));
    expect(text).toContain("scored this game 6/10");
    expect(text).toContain("Increase contrast between enemies and background");
    expect(text).toContain("painted sprites");
    expect(text).toContain("English");
  });

  it("repairs, then polishes, and keeps the best attempt", async () => {
    const scores = [summary({ score: 5, hard: [] }), summary({ score: 9 })];
    const requests: string[] = [];
    const out = await improveWithQa({
      result: "v0",
      first: { summary: summary({ score: 4, hard: ["Fix this runtime error"] }) },
      edit: async (request, current) => { requests.push(request); return `${current}+`; },
      playtest: async () => ({ summary: scores.shift()! }),
    });
    expect(requests[0]).toContain("Fix this runtime error");
    expect(requests[1]).toContain("scored this game 5/10");
    expect(out.result).toBe("v0++");
    expect(out.qa.summary.score).toBe(9);
    expect(out.rounds).toBe(2);
    expect(out.improved).toBe(true);
  });

  it("stops after a polish that did not help and keeps the original", async () => {
    let calls = 0;
    const out = await improveWithQa({
      result: "v0",
      first: { summary: summary({ score: 6 }) },
      edit: async current => { calls += 1; return `${current}+`; },
      playtest: async () => ({ summary: summary({ score: 5 }) }),
    });
    expect(calls).toBe(1);
    expect(out.result).toBe("v0");
    expect(out.improved).toBe(false);
  });

  it("worker and benchmark share the loop and the 2D art pass", () => {
    const worker = readFileSync("server/codegen/worker.ts", "utf8");
    const bench = readFileSync("scripts/game-bench.mts", "utf8");
    expect(worker).toContain("export async function buildGame2dArt(");
    expect(worker).toContain("await improveWithQa({");
    expect(bench).toContain("await buildGame2dArt(");
    expect(bench).toContain("await improveWithQa({");
  });
});
