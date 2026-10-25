import { transform } from "esbuild";
import { describe, expect, it } from "vitest";
import { MATCH3_CORE_SOURCE } from "./match3";
import { enforceTemplate, templateFor, GAME_TEMPLATES } from "./index";
async function load() {
  const out = await transform(MATCH3_CORE_SOURCE, { loader: "ts", format: "esm" });
  return (await import(`data:text/javascript;base64,${Buffer.from(out.code).toString("base64")}`)) as any;
}
const lcg = (seed: number) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
describe("match-3 core", () => {
  it("creates boards with no ready matches and at least one move", async () => {
    const m = await load();
    for (let s = 1; s <= 120; s++) {
      const b = m.createBoard(8, 8, 3 + (s % 4), lcg(s));
      expect(m.findMatches(b)).toEqual([]);
      expect(m.hasMove(b)).toBe(true);
    }
  });
  it("rejects invalid swaps (and undoes them) and accepts valid ones", async () => {
    const m = await load();
    const b = m.createBoard(8, 8, 5, lcg(9));
    const [a, c] = m.findHint(b);
    const snapshot = b.map((r: any[]) => r.map(x => x.id).join()).join("|");
    expect(m.trySwap(b, { r: 0, c: 0 }, { r: 2, c: 2 })).toBeNull();
    expect(b.map((r: any[]) => r.map(x => x.id).join()).join("|")).toBe(snapshot);
    const ms = m.trySwap(b, a, c);
    expect(ms && ms.length).toBeGreaterThan(0);
  });
  it("resolves a full cascade to a stable, full board with sane points and animation data", async () => {
    const m = await load();
    for (let s = 1; s <= 60; s++) {
      const rng = lcg(s * 7);
      const b = m.createBoard(8, 8, 5, rng);
      const [a, c] = m.findHint(b);
      const ms = m.trySwap(b, a, c);
      const steps = m.resolveAll(b, ms, 5, rng);
      expect(steps.length).toBeGreaterThan(0);
      expect(m.findMatches(b)).toEqual([]);
      expect(b.flat().every((x: any) => x && x.t >= 0 && x.t < 5)).toBe(true);
      expect(new Set(b.flat().map((x: any) => x.id)).size).toBe(64);
      steps.forEach((st: any, i: number) => { expect(st.chain).toBe(i + 1); expect(st.points).toBeGreaterThanOrEqual(30); expect(st.clearedCells.length).toBe(st.cleared.length); });
      expect(m.pointsFor(3, 2)).toBeGreaterThan(m.pointsFor(3, 1));
    }
  });
  it("shuffles a dead board into a playable one", async () => {
    const m = await load();
    const rng = lcg(3);
    const b = m.createBoard(6, 6, 6, rng);
    const out = m.shuffleBoard(b, rng);
    expect(m.findMatches(out)).toEqual([]);
    expect(m.hasMove(out)).toBe(true);
  });
});
describe("template registry", () => {
  it("selects match-3 for match-3 briefs only", () => {
    expect(templateFor("A match-3 game with Norse runes")?.id).toBe("match3");
    expect(templateFor("Candy Crush style gem puzzle")?.id).toBe("match3");
    expect(templateFor("A side-scrolling platformer")?.id).toBe("platformer");
    expect(templateFor(null)).toBeNull();
  });
  it("restores a locked file that the model changed or removed", () => {
    const t = GAME_TEMPLATES[0];
    const same = enforceTemplate([...t.locked, { path: "src/App.tsx", content: "x" }], t);
    expect(same.restored).toEqual([]);
    const changed = enforceTemplate([{ path: t.locked[0].path, content: "// hacked" }, { path: "src/App.tsx", content: "x" }], t);
    expect(changed.restored).toEqual([t.locked[0].path]);
    expect(changed.files.find(f => f.path === t.locked[0].path)!.content).toBe(t.locked[0].content);
    expect(enforceTemplate([{ path: "src/App.tsx", content: "x" }], t).files.length).toBe(2);
  });
});
