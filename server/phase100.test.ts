import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { RUNTIME_VERSION } from "../shared/codeFrame";

const twod = readFileSync("client/src/runtime/twod.ts", "utf8");
const chrome = readFileSync("server/gameQa/chrome.ts", "utf8");

describe("Phase 100 — fast mode-7 and honest QA frame rates", () => {
  it("drawMode7 samples a cached, size-capped texel buffer with a scale factor", () => {
    expect(twod).toMatch(/const mode7TexCache = new WeakMap/);
    expect(twod).toMatch(/1024 \/ Math\.max\(w0, h0\)/);
    expect(twod).toMatch(/Math\.floor\(wx \* tk\)/);
    expect(twod).toMatch(/floor texture is not readable/);
  });
  it("exports a mode-7 sky helper", () => {
    expect(twod).toMatch(/export function drawMode7Sky/);
  });
  it("QA browser rasterises 2D canvas on the CPU (SwiftShader only for WebGL)", () => {
    expect(chrome).toContain("--disable-accelerated-2d-canvas");
    expect(chrome).toContain("--use-angle=swiftshader");
  });
  it("runtime version bumped", () => {
    expect(Number(RUNTIME_VERSION)).toBeGreaterThanOrEqual(60);
  });
});
