import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
describe("runtime submitScore (frame to host)", () => {
  const sent: unknown[] = [];
  beforeEach(() => {
    vi.useFakeTimers(); vi.resetModules(); sent.length = 0;
    const parent = { postMessage: (m: unknown) => sent.push(m) };
    vi.stubGlobal("window", { parent, setTimeout: (f: () => void, ms: number) => setTimeout(f, ms) });
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
  it("debounces, sends the best only, and never repeats a lower score", async () => {
    const { submitScore } = await import("../../client/src/runtime/score");
    submitScore(10); submitScore(50); submitScore(30);
    expect(sent.length).toBe(0);
    vi.advanceTimersByTime(2600);
    expect(sent).toEqual([{ protocol: "amplify:v1", type: "amplify:score", payload: { score: 50, nick: undefined } }]);
    submitScore(40); vi.advanceTimersByTime(3000);
    expect(sent.length).toBe(1);
    submitScore(60.7); vi.advanceTimersByTime(3000);
    expect((sent[1] as { payload: { score: number } }).payload.score).toBe(60);
  });
  it("ignores junk and zero", async () => {
    const { submitScore } = await import("../../client/src/runtime/score");
    for (const v of [0, -3, NaN, Infinity, "x" as never]) submitScore(v as number);
    vi.advanceTimersByTime(3000);
    expect(sent.length).toBe(0);
  });
  it("is silent when not framed", async () => {
    const self: Record<string, unknown> = { setTimeout: (f: () => void, ms: number) => setTimeout(f, ms) }; self.parent = self;
    vi.stubGlobal("window", self);
    const { submitScore } = await import("../../client/src/runtime/score");
    submitScore(99); vi.advanceTimersByTime(3000);
    expect(sent.length).toBe(0);
  });
});
