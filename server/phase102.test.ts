import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { RUNTIME_VERSION } from "../shared/codeFrame";
import { GAME_RULES_2D } from "../shared/games";

const src = readFileSync(new URL("../client/src/runtime/twod.ts", import.meta.url), "utf8");

describe("Phase 102 — engine polish from bench #9", () => {
  it("bumps the runtime version", () => {
    expect(Number(RUNTIME_VERSION)).toBeGreaterThanOrEqual(63);
  });
  it("adaptive resolution is built into createStage2D", () => {
    expect(src).toMatch(/adaptive\?: boolean/);
    expect(src).toMatch(/get renderScale\(\)/);
    expect(src).toMatch(/get lowPower\(\)/);
    expect(src).toMatch(/Math\.max\(0\.6/);
    // Undo when the canvas has no CSS size (pixel size would change layout).
    expect(src).toMatch(/adaptive = false;/);
  });
  it("exports the new helpers", () => {
    for (const name of ["drawParallaxV", "hudInsets", "fitGrid", "drawMode7Sky"]) expect(src).toContain(`export function ${name}(`);
    expect(src).toMatch(/horizonBlend\?: number/);
    expect(src).toMatch(/outline\?: string \| false/);
  });
  it("bullets draw from a cached sprite (no per-bullet gradients)", () => {
    expect(src).toMatch(/bulletSprite/);
  });
  it("documents the new APIs for the model", () => {
    const all = GAME_RULES_2D + readFileSync(new URL("../shared/games.ts", import.meta.url), "utf8");
    for (const k of ["drawParallaxV", "hudInsets", "horizonBlend", "renderScale", "outline:"]) expect(all).toContain(k);
  });
});
