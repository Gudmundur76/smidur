import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { createFx2D, forgiving } from "../client/src/runtime/twod";
import { wantsGame } from "../shared/games";
import { STAGE_SIZE_BUDGET } from "./codegen/generate";

describe("Phase 97b — engine hardening from the first benchmark", () => {
  it("unknown runtime methods become no-ops with one warning listing the real API", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const api = forgiving("demo", { a() { return 1; }, n: 3 });
    expect((api as any).missing()).toBeUndefined();
    (api as any).missing();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toMatch(/^\[amplify\/2d\] demo\.missing\(\) does not exist.*Available: a/);
    expect(api.a()).toBe(1);
    expect(api.n).toBe(3);
    expect((api as any).then).toBeUndefined(); // never looks like a promise
    warn.mockRestore();
  });
  it("fx has flash() and survives unknown calls", () => {
    const fx = createFx2D();
    expect(typeof fx.flash).toBe("function");
    fx.flash("#fff", { life: 0.2 });
    fx.update(0.1);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect(() => (fx as any).screenFlash()).not.toThrow();
    warn.mockRestore();
  });
  it("stage.begin leaves screen space and an untouched camera is screen-anchored", () => {
    const src = readFileSync("client/src/runtime/twod.ts", "utf8");
    expect(src).toMatch(/target\.restore\(\);\n\s+\/\/ Phase 97b[^\n]*\n[^\n]*\n\s+baseTransform\(target\);/);
    expect(src).toMatch(/get: \(\) => \(touched \? cx : width \/ 2\)/);
    expect(src).toContain('return forgiving("stage", stage);');
  });
  it("playtest treats React-boundary crashes and API misses as hard failures", () => {
    const qa = readFileSync("server/gameQa/playtest.ts", "utf8");
    expect(qa).toContain("window.__AMPLIFY_CRASH__");
    expect(qa).toContain("Use the real @amplify/game/2d API");
    const vendor = readFileSync("client/src/runtime/vendor.tsx", "utf8");
    expect(vendor).toContain('game ? "The game hit an error."');
  });
  it("detects shmup / bullet-hell / match-3 / kart prompts as games", () => {
    for (const t of ["A vertical scrolling shoot-'em-up", "bullet hell", "match-3 rune puzzle", "kart racer", "a shmup"]) expect(wantsGame(t)).toBe(true);
    expect(wantsGame("bókhaldskerfi fyrir lítil fyrirtæki")).toBe(false);
  });
  it("every staged game stage carries a size budget", () => {
    expect(STAGE_SIZE_BUDGET).toMatch(/600 línur/);
    expect(readFileSync("server/codegen/generate.ts", "utf8")).toMatch(/úttak of langt\/\.test\(lastReason\)/);
  });
});

describe("Phase 97b — bounded reasoning", () => {
  it("caps thinking for Claude/Gemini on OpenRouter only", async () => {
    const { openRouterReasoning, OPENROUTER_REASONING_BUDGET } = await import("./codegen/llm");
    expect(openRouterReasoning("anthropic/claude-sonnet-5.5")).toEqual({ max_tokens: OPENROUTER_REASONING_BUDGET });
    expect(openRouterReasoning("google/gemini-3-pro")).toEqual({ max_tokens: OPENROUTER_REASONING_BUDGET });
    expect(openRouterReasoning("openai/gpt-5.2")).toBeUndefined();
  });
});

describe("Phase 97b — fps gate", () => {
  it("slow headless desktop alone is a warning; hard only when the phone pass is slow too", async () => {
    const { QA_LIMITS } = await import("./gameQa/playtest");
    expect(QA_LIMITS.hardMobileFps).toBe(10);
    const src = readFileSync("server/gameQa/playtest.ts", "utf8");
    expect(src).toContain("QA_LIMITS.hardDesktopFps && phoneAlsoSlow) report.hard.push(");
  });
});
