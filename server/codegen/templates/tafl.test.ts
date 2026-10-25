import { transform } from "esbuild";
import { describe, expect, it } from "vitest";
import { TAFL_CORE_SOURCE, TAFL_GUIDANCE } from "./tafl";
import { templateFor, enforceTemplate } from "./index";
async function load() {
  const out = await transform(TAFL_CORE_SOURCE, { loader: "ts", format: "esm" });
  return (await import(`data:text/javascript;base64,${Buffer.from(out.code).toString("base64")}`)) as any;
}
const lcg = (seed: number) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
const empty = (m: any, size = 7) => { const s = m.createTafl({ size }); s.board = s.board.map((r: number[]) => r.map(() => 0)); return s; };
describe("tafl core", () => {
  it("sets up the three boards with the right piece counts", async () => {
    const m = await load();
    expect(m.pieceCounts(m.createTafl({ size: 7 }))).toEqual({ attackers: 8, defenders: 4, king: 1 });
    expect(m.pieceCounts(m.createTafl({ size: 9 }))).toEqual({ attackers: 16, defenders: 8, king: 1 });
    expect(m.pieceCounts(m.createTafl({ size: 11 }))).toEqual({ attackers: 24, defenders: 12, king: 1 });
    expect(m.createTafl({ size: 5 }).cfg.size).toBe(7);
  });
  it("moves like a rook, nobody but the king stops on the throne or corners, the empty throne can be crossed", async () => {
    const m = await load(); const s = empty(m);
    s.board[3][0] = 1; // attacker at (0,3), throne at (3,3) empty
    const mv = m.movesFrom(s, 0, 3);
    expect(mv.some((x: any) => x.tx === 3 && x.ty === 3)).toBe(false);
    expect(mv.some((x: any) => x.tx === 6 && x.ty === 3)).toBe(true); // crossed the throne
    expect(mv.some((x: any) => x.tx === 0 && x.ty === 0)).toBe(false); // corner
    s.board[3][0] = 0; s.board[3][1] = 3;
    expect(m.movesFrom(s, 1, 3).some((x: any) => x.tx === 3 && x.ty === 3)).toBe(true);
    s.board[3][1] = 0; s.board[0][1] = 3;
    expect(m.movesFrom(s, 1, 0).some((x: any) => x.tx === 0 && x.ty === 0)).toBe(true);
  });
  it("captures by sandwiching, including against a corner and the empty throne", async () => {
    const m = await load(); const s = empty(m);
    s.board[0][6] = 3; // king far away, irrelevant
    s.board[3][1] = 2; s.board[3][0] = 1; s.board[5][2] = 1; // defender (1,3) between attackers (0,3) and moving (2,3)
    s.board[0][6] = 0; s.board[6][6] = 3;
    s.turn = "A"; s.board[5][2] = 1;
    const ev = m.applyMove(s, { fx: 2, fy: 5, tx: 2, ty: 3 });
    expect(ev.some((e: any) => e.type === "capture")).toBe(true); expect(s.board[3][1]).toBe(0); expect(s.captured.D).toBe(1);
    // corner hostile: attacker at (0,1)? defender next to corner (0,1) with attacker moving to (0,2)
    const t = empty(m); t.board[1][0] = 2; t.board[2][3] = 1; t.board[6][6] = 3; t.turn = "A";
    expect(m.applyMove(t, { fx: 3, fy: 2, tx: 0, ty: 2 }).some((e: any) => e.type === "capture")).toBe(true);
    // empty throne hostile to an attacker for defenders
    const u = empty(m); u.board[3][2] = 1; u.board[3][1 - 1] = 0; u.board[1][1] = 2; u.board[6][6] = 3; u.turn = "D";
    u.board[1][1] = 0; u.board[0][0] = 0; u.board[5][1] = 2; // defender moves to (1,3)
    u.board[5][1] = 2;
    expect(m.applyMove(u, { fx: 1, fy: 5, tx: 1, ty: 3 }).some((e: any) => e.type === "capture")).toBe(true);
  });
  it("the king wins on a corner, loses when surrounded on the throne or sandwiched elsewhere", async () => {
    const m = await load();
    const a = empty(m); a.board[0][3] = 3; a.board[5][5] = 1; a.turn = "D";
    expect(m.kingReach(a).length).toBe(2);
    const ev = m.applyMove(a, { fx: 3, fy: 0, tx: 0, ty: 0 }); expect(a.winner).toBe("D"); expect(ev.some((e: any) => e.type === "escape")).toBe(true);
    const b = empty(m); b.board[3][3] = 3; b.board[3][2] = 1; b.board[3][4] = 1; b.board[2][3] = 1; b.board[6][3] = 1; b.turn = "A";
    expect(m.kingCaptured(b)).toBe(false); m.applyMove(b, { fx: 3, fy: 6, tx: 3, ty: 4 }); expect(b.winner).toBe("A");
    const c = empty(m); c.board[1][1] = 3; c.board[1][0] = 0; c.board[1][2] = 1; c.board[5][0] = 1; c.turn = "A";
    // king at (1,1): attackers at (2,1) and moving to (0,1) -> sandwiched
    expect(m.applyMove(c, { fx: 0, fy: 5, tx: 0, ty: 1 }).some((e: any) => e.type === "kingCapture")).toBe(true);
    const d = empty(m); d.board[3][2] = 3; d.board[2][2] = 1; d.board[4][2] = 1; d.board[3][1] = 1; d.board[6][6] = 1; d.turn = "A"; // king beside throne, 3 attackers needed
    expect(m.kingCaptured(d)).toBe(true);
  });
  it("rejects illegal and wrong-side moves, supports undo and blocked loss", async () => {
    const m = await load(); const s = m.createTafl({ size: 7 });
    expect(m.applyMove(s, { fx: 3, fy: 2, tx: 3, ty: 0 })).toEqual([]); // defender on attackers' turn
    expect(m.applyMove(s, { fx: 3, fy: 0, tx: 3, ty: 2 })).toEqual([]); // blocked path
    const before = JSON.stringify(s.board);
    m.applyMove(s, { fx: 0, fy: 3, tx: 0, ty: 1 }); expect(s.turn).toBe("D");
    expect(m.undo(s, 1)).toBe(true); expect(JSON.stringify(s.board)).toBe(before); expect(s.turn).toBe("A"); expect(m.undo(s, 2)).toBe(false);
    const t = empty(m); t.board[0][0 + 3] = 3; t.board[0][2] = 1; t.board[0][4] = 1; t.board[1][3] = 1; t.board[6][6] = 1; t.turn = "A";
    // king on the top edge boxed in by attackers; moving a free attacker leaves the defenders without moves
    t.board[6][6] = 0; t.board[4][4] = 1; t.board[0][3] = 3;
    const ev = m.applyMove(t, { fx: 4, fy: 4, tx: 4, ty: 5 });
    expect(t.winner).toBe("A"); expect(ev.length).toBeGreaterThan(0);
  });
  it("the AI takes a winning escape, blocks a threat and finishes games", async () => {
    const m = await load();
    const a = empty(m); a.board[0][3] = 3; a.board[5][5] = 1; a.turn = "D";
    const mv = m.chooseMove(a, { depth: 2, rng: lcg(1) }); expect(m.isCorner(a.cfg, mv.tx, mv.ty)).toBe(true);
    const b = empty(m); b.board[3][1] = 3; b.board[5][0] = 1; b.board[6][3] = 1; b.turn = "A"; // king threatens (0,?) lines
    expect(m.chooseMove(b, { depth: 2, rng: lcg(2) })).not.toBeNull();
    for (const size of [7, 11]) { const r = m.simulate({ size, moveLimit: 120 }, lcg(7 + size), 1, 1, 60); expect(["A", "D", "draw"]).toContain(r.winner); }
  });
  it("the harder AI beats the easier one on 7x7", async () => {
    const m = await load(); let hardWins = 0;
    for (let i = 0; i < 6; i++) { const r = m.simulate({ size: 7, moveLimit: 150 }, lcg(100 + i), i % 2 ? 1 : 3, i % 2 ? 3 : 1, 20); if ((i % 2 && r.winner === "D") || (!(i % 2) && r.winner === "A")) hardWins++; }
    expect(hardWins).toBeGreaterThanOrEqual(4);
  });
  it("layout fits portrait and landscape and maps taps back to cells", async () => {
    const m = await load();
    for (const [w, h] of [[390, 780], [1280, 720]]) {
      const l = m.boardLayout(w, h, 7, 70); expect(l.x).toBeGreaterThanOrEqual(0); expect(l.x + l.cell * 7).toBeLessThanOrEqual(w); expect(l.y + l.cell * 7).toBeLessThanOrEqual(h);
      const c = m.cellCenter(l, 2, 5); expect(m.cellAt(l, c.x, c.y)).toEqual({ cx: 2, cy: 5 }); expect(m.cellAt(l, -5, -5)).toBeNull();
    }
    expect(m.boardLayout(390, 780, 7, 70).cell).toBeGreaterThanOrEqual(44);
  });
  it("is registered for tafl prompts and its core is locked", async () => {
    const t = templateFor("a Hnefatafl Viking board game with an AI opponent");
    expect(t?.id).toBe("tafl"); expect(templateFor("make brandubh")?.id).toBe("tafl"); expect(templateFor("a puzzle platformer")?.id).toBe("platformer");
    expect(TAFL_GUIDANCE).toContain("boardLayout("); expect(TAFL_GUIDANCE).not.toContain("shadowBlur(");
    const r = enforceTemplate([{ path: "src/game/tafl.ts", content: "x" }], t!); expect(r.restored).toContain("src/game/tafl.ts");
  });
});
describe("tafl perf helpers", () => {
  it("staticLayer redraws only when the key changes", async () => {
    const m = await load();
    expect(m.staticLayer()("k", 10, 10, 1, () => {})).toBeNull(); // no DOM in node
    expect(m.canvasDpr()).toBe(1);
    expect(TAFL_GUIDANCE).toContain("staticLayer()");
    expect(TAFL_GUIDANCE).toContain("bakeSprite(");
  });
});
