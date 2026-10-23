import { describe, expect, it } from "vitest";
import { gameRandom } from "../client/src/runtime/twod";
describe("gameRandom", () => {
  it("replays the same sequence after reseed and stays in range", () => {
    gameRandom.reseed(7);
    const a = Array.from({ length: 6 }, () => gameRandom());
    gameRandom.reseed(7);
    const b = Array.from({ length: 6 }, () => gameRandom());
    expect(a).toEqual(b);
    expect(a.every(x => x >= 0 && x < 1)).toBe(true);
    expect(new Set(a).size).toBeGreaterThan(4);
  });
  it("int and pick stay in bounds", () => {
    gameRandom.reseed(3);
    for (let i = 0; i < 200; i++) { const n = gameRandom.int(5); expect(n >= 0 && n < 5).toBe(true); }
    expect(["a", "b"]).toContain(gameRandom.pick(["a", "b"]));
  });
});
