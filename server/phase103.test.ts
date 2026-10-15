import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { RUNTIME_VERSION } from "../shared/codeFrame";
import { GAME_RULES_2D } from "../shared/games";

const src = readFileSync("client/src/runtime/twod.ts", "utf8");
describe("phase 103 — engine polish from bench #10", () => {
  it("bumps the runtime", () => expect(Number(RUNTIME_VERSION)).toBeGreaterThanOrEqual(64));
  it("colour tiles get procedural grain + bevel unless opted out", () => {
    expect(src).toContain("procedural?: boolean");
    expect(src).toContain("function tileGrain()");
    expect(src).toContain('globalCompositeOperation = "soft-light"');
  });
  it("mode-7 horizon fades into the sky's bottom colour", () => {
    expect(src).toContain("function skyBottomColor(");
    expect(src).toMatch(/stageSkyColor\.get\(stage\)/);
  });
  it("procedural puppets get the contrast outline and the canvas safety net exists", () => {
    expect(src).toMatch(/Phase 103: same contrast pass/);
    expect(src).toMatch(/Phase 103: canvas safety net/);
  });
  it("documents the defaults for the model", () => {
    const docs = readFileSync("shared/games.ts", "utf8");
    expect(docs).toContain("procedural: false = flatur litur");
    expect(typeof GAME_RULES_2D).toBe("string");
  });
});
