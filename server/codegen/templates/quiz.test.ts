import { transform } from "esbuild";
import { describe, expect, it } from "vitest";
import { QUIZ_CORE_SOURCE } from "./quiz";
import { templateFor, GAME_TEMPLATES } from "./index";
async function load() {
  const out = await transform(QUIZ_CORE_SOURCE, { loader: "ts", format: "esm" });
  return (await import(`data:text/javascript;base64,${Buffer.from(out.code).toString("base64")}`)) as any;
}
const lcg = (seed: number) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
const bank = (n: number) => Array.from({ length: n }, (_, i) => ({ id: "q" + i, q: "Question number " + i + "?", options: ["A" + i, "B" + i, "C" + i, "D" + i], answer: i % 4, explain: "Because " + i, category: i % 2 ? "odd" : "even" }));
describe("quiz core", () => {
  it("drops broken questions and never crashes", async () => {
    const m = await load();
    const good = bank(3);
    const bad = [
      { id: "e", q: " ", options: ["a", "b"], answer: 0 },
      { id: "o", q: "One option", options: ["a"], answer: 0 },
      { id: "d", q: "Dupes", options: ["a", "A ", "c"], answer: 0 },
      { id: "r", q: "Range", options: ["a", "b"], answer: 2 },
      { ...good[0] },
      { id: "x", q: "question number 1?", options: ["a", "b"], answer: 0 },
    ];
    const r = m.validateQuestions([...good, ...bad, null]);
    expect(r.valid.length).toBe(3);
    expect(r.problems.length).toBe(7);
  });
  it("shuffles answers but always marks the right one", async () => {
    const m = await load();
    for (let s = 1; s <= 50; s++) {
      const se = m.createSession(bank(20), { count: 10, rng: lcg(s) });
      expect(se.items.length).toBe(10);
      let guard = 0;
      while (!se.finished && guard++ < 50) {
        const cur = m.current(se);
        const right = cur.options.indexOf(cur.q.options[cur.q.answer]);
        const res = m.answer(se, right, 0.5);
        expect(res.correct).toBe(true);
        expect(res.correctDisplayIndex).toBe(right);
      }
      expect(se.score).toBeGreaterThan(0);
      expect(m.starsFor(se)).toBe(3);
      expect(se.bestStreak).toBe(10);
    }
  });
  it("scores streaks, speed, timeouts and lives", async () => {
    const m = await load();
    expect(m.pointsFor(0, 0)).toBe(100);
    expect(m.pointsFor(3, 1)).toBe(210);
    expect(m.pointsFor(99, 1)).toBe(250);
    const se = m.createSession(bank(12), { count: 10, lives: 2, rng: lcg(5), shuffleOptions: false });
    const first = m.answer(se, null, 0);
    expect(first.correct).toBe(false); expect(first.lostLife).toBe(true); expect(se.lives).toBe(1);
    m.answer(se, 3 - 0, 0);
    const wrongAgain = m.answer(se, 99, 0);
    expect(wrongAgain.finished).toBe(true); expect(se.lives).toBe(0);
    expect(m.starsFor(se)).toBeLessThanOrEqual(1);
    expect(m.answer(se, 0, 0).finished).toBe(true);
  });
  it("filters by category and handles an empty bank", async () => {
    const m = await load();
    const se = m.createSession(bank(20), { count: 50, rng: lcg(2), category: "odd" });
    expect(se.items.every((i: any) => i.q.category === "odd")).toBe(true);
    const empty = m.createSession([], { rng: lcg(1) });
    expect(empty.finished).toBe(true); expect(m.current(empty)).toBeNull();
  });
});
describe("registry has quiz", () => {
  it("matches quiz briefs and keeps match-3 separate", () => {
    expect(templateFor("A 2D Norse mythology quiz game")?.id).toBe("quiz");
    expect(templateFor("trivia night for Iceland")?.id).toBe("quiz");
    expect(templateFor("match-3 gem game")?.id).toBe("match3");
    expect(templateFor("a side-scrolling platformer")?.id).toBe("platformer");
    expect(GAME_TEMPLATES.map(t => t.id)).toEqual(["match3", "quiz", "td", "platformer", "runner", "tafl", "idle"]);
  });
});
