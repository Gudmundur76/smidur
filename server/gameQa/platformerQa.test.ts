import { describe, expect, it } from "vitest";
import { analyzePlatformer, type PlatformerSample } from "./platformerQa";
import { qaModeFor } from "./deep";
const s = (o: Partial<PlatformerSample>): PlatformerSample => ({ t: 1, x: 100, col: 2, cols: 70, score: 10, coins: 0, coinTotal: 20, lives: 3, over: false, won: false, reason: "", ...o });
describe("platformer QA", () => {
  it("routes platformer briefs to the platformer mode", () => {
    expect(qaModeFor("A 2D platformer with a viking hero")).toBe("platformer");
    expect(qaModeFor("endless runner")).toBe("runner");
  });
  it("is quiet when the autopilot clears a level", () => {
    const r = analyzePlatformer([s({ t: 1 }), s({ t: 8, col: 40, coins: 10 }), s({ t: 14, col: 67, coins: 18, won: true })]);
    expect(r.hard).toEqual([]); expect(r.issues).toEqual([]); expect(r.facts[0]).toContain("level cleared");
  });
  it("hard-fails when the hero never moves", () => {
    const r = analyzePlatformer([s({ t: 1 }), s({ t: 6, col: 2 }), s({ t: 9, col: 2 })]);
    expect(r.hard.length).toBe(1);
  });
  it("flags lost lives, game over and late stalls as issues", () => {
    expect(analyzePlatformer([s({ lives: 3 }), s({ t: 9, col: 30, lives: 1 })]).issues.length).toBe(1);
    expect(analyzePlatformer([s({}), s({ t: 9, col: 30, lives: 0, over: true, reason: "spike" })]).issues[0]).toContain("spike");
    const stall = [s({ t: 1, col: 2 }), ...[2, 3, 4, 5, 6, 7].map(t => s({ t: t + 3, col: 20 }))];
    expect(analyzePlatformer(stall).issues.length).toBe(1);
  });
  it("reports a missing state as a fact only", () => {
    const r = analyzePlatformer([]); expect(r.hard).toEqual([]); expect(r.facts[0]).toContain("never exposed");
  });
});
