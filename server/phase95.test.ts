import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import * as twod from "../client/src/runtime/twod";
import { RUNTIME_VERSION } from "../shared/codeFrame";

describe("Phase 95 — 2D set dressing (textured tiles, caps, rays, mist, prop layers, rim)", () => {
  it("exports the new 2D depth helpers from the runtime", () => {
    for (const name of ["drawLightRays", "drawGroundMist", "drawPropLayer", "drawTilemap", "createPuppet"]) {
      expect(typeof (twod as Record<string, unknown>)[name]).toBe("function");
    }
  });
  it("documents them for the game model in the 2D graphics block", () => {
    const games = readFileSync("shared/games.ts", "utf8");
    for (const s of ["drawLightRays(stage", "drawGroundMist(ctx, stage", "drawPropLayer(stage", "textureScale", "capHeight", "rimAlpha"]) {
      expect(games).toContain(s);
    }
  });
  it("tile style type supports textures and modelled cap strips", () => {
    const src = readFileSync("client/src/runtime/twod.ts", "utf8");
    expect(src).toMatch(/texture\?: Drawable \| null/);
    expect(src).toMatch(/cap\?:/);
    expect(src).toMatch(/depthShade\?:/);
  });
  it("bumps the runtime cache version", () => {
    expect(Number(RUNTIME_VERSION)).toBeGreaterThanOrEqual(57);
  });
});

describe("Phase 96 — mobile low-power tier", () => {
  it("stage exposes lowPower and caps DPR in low mode", () => {
    const src = readFileSync("client/src/runtime/twod.ts", "utf8");
    expect(typeof (twod as Record<string, unknown>).isLowPowerDevice).toBe("function");
    expect(src).toMatch(/quality\?: "auto" \| "high" \| "low"/);
    expect(src).toMatch(/lowPower \? options\.maxDprLow \?\? 1/);
    expect(src).toMatch(/if \(lowPowerMode\) \{/);
  });
  it("isLowPowerDevice is false without a browser", () => {
    expect(twod.isLowPowerDevice()).toBe(false);
  });
  it("documents low-power rules for generated 2D games", () => {
    expect(readFileSync("shared/games.ts", "utf8")).toContain("stage.lowPower");
  });
});
