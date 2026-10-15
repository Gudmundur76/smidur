import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { analyzeGameplay } from "./gameQa/gameplay";
import { GAME_RULES_2D } from "../shared/games";

const at = (t: number, x: number, extra: Record<string, unknown> = {}) => ({ t, state: "playing" as const, score: 0, player: { x, y: 400 }, alive: true, ...extra });

describe("Phase 115: playtest bot diagnoses why a game does not respond", () => {
  it("flags a reset effect that snaps the player back to spawn", () => {
    const samples = Array.from({ length: 40 }, (_, i) => at(1000 + i * 100, 270));
    const probes = [{ keys: "ArrowRight+KeyD", before: at(1000, 270), after: at(2100, 270), screenDiff: 0 }];
    const r = analyzeGameplay({ samples, calls: 400, playFrom: 1000, playTo: 6000, idleDiff: 0, probes, textAfter: "", started: true } as any);
    expect(r.hard.join(" ")).toMatch(/snapping back to the same spawn point/);
    expect(r.hard.join(" ")).toMatch(/\[runId\]/);
  });
  it("flags a start handler that never leaves the menu", () => {
    const m = (t: number) => ({ ...at(t, 270), state: "menu" as const });
    const samples = [m(1000), at(1100, 271), m(1200)];
    const probes = [{ keys: "ArrowRight+KeyD", before: m(1000), after: m(2100), screenDiff: 0 }];
    const r = analyzeGameplay({ samples, calls: 30, playFrom: 1000, playTo: 6000, idleDiff: 0, probes, textAfter: "", started: true } as any);
    expect(r.hard.join(" ")).toMatch(/still reported state 'menu'/);
  });
  it("finds start buttons by data-start, wider wording and a lone primary button (first round only)", () => {
    const src = readFileSync(new URL("./gameQa/playtest.ts", import.meta.url), "utf8");
    expect(src).toContain('querySelectorAll("[data-start]")');
    expect(src).toMatch(/engage\|launch\|deploy\|sortie/);
    expect(src).toContain("FIND_START_STRICT");
  });
  it("rules require data-start, unconditional start and runId-only resets", () => {
    expect(GAME_RULES_2D).toContain("<button data-start>");
    expect(GAME_RULES_2D).toContain("BYRJUN MÁ ALDREI BÍÐA");
    expect(GAME_RULES_2D).toContain("ENDURRÆSING EINGÖNGU Á runId");
  });
});
