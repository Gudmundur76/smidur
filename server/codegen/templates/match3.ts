/** Locked match-3 core shipped into every match-3 game build. Pure logic (no DOM, no runtime imports) so it is unit-tested here. */
export const MATCH3_CORE_PATH = "src/game/match3.ts";
export const MATCH3_CORE_SOURCE = `// AMPLIFY MATCH-3 CORE — LOCKED. Pure board logic, tested. Import from "./match3"; never edit or rewrite this file.
export type Cell = { t: number; id: number };
export type Board = (Cell | null)[][];
export type Pos = { r: number; c: number };
export type Match = { cells: Pos[]; dir: "h" | "v" };
export type Rng = () => number;
export type Fall = { id: number; t: number; from: Pos; to: Pos };
export type Spawn = { id: number; t: number; to: Pos; fromRow: number };
export type Step = { cleared: Pos[]; clearedCells: Cell[]; falls: Fall[]; spawns: Spawn[]; points: number; chain: number };
let nextId = 1;
const newCell = (t: number): Cell => ({ t, id: nextId++ });
const pick = (rng: Rng, n: number) => Math.min(n - 1, Math.floor(rng() * n));
export function rows(b: Board) { return b.length; }
export function cols(b: Board) { return b[0]?.length ?? 0; }
export function inBounds(b: Board, p: Pos) { return p.r >= 0 && p.c >= 0 && p.r < rows(b) && p.c < cols(b); }
export function areAdjacent(a: Pos, b: Pos) { return Math.abs(a.r - b.r) + Math.abs(a.c - b.c) === 1; }
export function findMatches(b: Board): Match[] {
  const out: Match[] = [];
  const R = rows(b), C = cols(b);
  for (let r = 0; r < R; r++) {
    let start = 0;
    for (let c = 1; c <= C; c++) {
      const same = c < C && b[r][c] && b[r][start] && b[r][c]!.t === b[r][start]!.t;
      if (!same) {
        if (b[r][start] && c - start >= 3) out.push({ dir: "h", cells: Array.from({ length: c - start }, (_, i) => ({ r, c: start + i })) });
        start = c;
      }
    }
  }
  for (let c = 0; c < C; c++) {
    let start = 0;
    for (let r = 1; r <= R; r++) {
      const same = r < R && b[r][c] && b[start][c] && b[r][c]!.t === b[start][c]!.t;
      if (!same) {
        if (b[start][c] && r - start >= 3) out.push({ dir: "v", cells: Array.from({ length: r - start }, (_, i) => ({ r: start + i, c })) });
        start = r;
      }
    }
  }
  return out;
}
export function uniqueCells(ms: Match[]): Pos[] {
  const seen = new Set<string>();
  const out: Pos[] = [];
  for (const m of ms) for (const p of m.cells) { const k = p.r + "," + p.c; if (!seen.has(k)) { seen.add(k); out.push(p); } }
  return out;
}
export function swapCells(b: Board, a: Pos, c: Pos) { const t = b[a.r][a.c]; b[a.r][a.c] = b[c.r][c.c]; b[c.r][c.c] = t; }
/** Swaps two neighbours. Returns the matches it created and keeps the swap, or undoes it and returns null. */
export function trySwap(b: Board, a: Pos, c: Pos): Match[] | null {
  if (!inBounds(b, a) || !inBounds(b, c) || !areAdjacent(a, c) || !b[a.r][a.c] || !b[c.r][c.c]) return null;
  swapCells(b, a, c);
  const ms = findMatches(b);
  if (ms.length === 0) { swapCells(b, a, c); return null; }
  return ms;
}
export function findHint(b: Board): [Pos, Pos] | null {
  for (let r = 0; r < rows(b); r++) for (let c = 0; c < cols(b); c++) for (const [dr, dc] of [[0, 1], [1, 0]]) {
    const a = { r, c }, d = { r: r + dr, c: c + dc };
    if (!inBounds(b, d) || !b[a.r][a.c] || !b[d.r][d.c]) continue;
    swapCells(b, a, d);
    const ok = findMatches(b).length > 0;
    swapCells(b, a, d);
    if (ok) return [a, d];
  }
  return null;
}
export function hasMove(b: Board) { return findHint(b) !== null; }
function fill(b: Board, types: number, rng: Rng) {
  for (let r = 0; r < rows(b); r++) for (let c = 0; c < cols(b); c++) {
    let t = pick(rng, types), guard = 0;
    while (guard++ < 40 && ((c >= 2 && b[r][c - 1]!.t === t && b[r][c - 2]!.t === t) || (r >= 2 && b[r - 1][c]!.t === t && b[r - 2][c]!.t === t))) t = pick(rng, types);
    b[r][c] = newCell(t);
  }
}
/** A fresh board: no ready-made matches and at least one legal move. */
export function createBoard(nRows: number, nCols: number, types: number, rng: Rng): Board {
  const t = Math.max(3, Math.floor(types));
  for (let tries = 0; tries < 60; tries++) {
    const b: Board = Array.from({ length: nRows }, () => Array<Cell | null>(nCols).fill(null));
    fill(b, t, rng);
    if (findMatches(b).length === 0 && hasMove(b)) return b;
  }
  const b: Board = Array.from({ length: nRows }, () => Array<Cell | null>(nCols).fill(null));
  fill(b, t, rng);
  return shuffleBoard(b, rng);
}
/** Reshuffles the existing pieces until there is no match and a legal move exists (use when hasMove() is false). */
export function shuffleBoard(b: Board, rng: Rng): Board {
  const cells = b.flat().filter((x): x is Cell => !!x);
  const R = rows(b), C = cols(b);
  for (let tries = 0; tries < 200; tries++) {
    for (let i = cells.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [cells[i], cells[j]] = [cells[j], cells[i]]; }
    let k = 0;
    for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) b[r][c] = cells[k++] ?? null;
    if (findMatches(b).length === 0 && hasMove(b)) return b;
  }
  return b;
}
export function pointsFor(cleared: number, chain: number) { return (cleared * 10 + Math.max(0, cleared - 3) * 15) * Math.max(1, chain); }
/** Clears the matched cells, drops what is above, refills from the top. Returns animation data for ONE cascade step. */
export function resolveStep(b: Board, ms: Match[], chain: number, types: number, rng: Rng): Step {
  const cleared = uniqueCells(ms);
  const clearedCells: Cell[] = [];
  for (const p of cleared) { const cell = b[p.r][p.c]; if (cell) clearedCells.push(cell); b[p.r][p.c] = null; }
  const falls: Fall[] = [], spawns: Spawn[] = [];
  for (let c = 0; c < cols(b); c++) {
    let write = rows(b) - 1;
    for (let r = rows(b) - 1; r >= 0; r--) {
      const cell = b[r][c];
      if (!cell) continue;
      if (write !== r) { b[write][c] = cell; b[r][c] = null; falls.push({ id: cell.id, t: cell.t, from: { r, c }, to: { r: write, c } }); }
      write--;
    }
    for (let r = write, k = 0; r >= 0; r--, k++) {
      const cell = newCell(pick(rng, Math.max(3, Math.floor(types))));
      b[r][c] = cell;
      spawns.push({ id: cell.id, t: cell.t, to: { r, c }, fromRow: -1 - k });
    }
  }
  return { cleared, clearedCells, falls, spawns, points: pointsFor(cleared.length, chain), chain };
}
/** Resolves the whole cascade (all steps until the board is stable). Animate the returned steps one after another. */
export function resolveAll(b: Board, first: Match[], types: number, rng: Rng): Step[] {
  const steps: Step[] = [];
  let ms = first, chain = 1;
  while (ms.length > 0 && steps.length < 40) { steps.push(resolveStep(b, ms, chain, types, rng)); ms = findMatches(b); chain++; }
  return steps;
}
`;
export const MATCH3_GUIDANCE = `MATCH-3 TEMPLATE (LOCKED CORE). The file ${MATCH3_CORE_PATH} ALREADY EXISTS in the project and is tested: do NOT output, edit or reimplement it — import from "./match3" (adjust the relative path from your file).
API: createBoard(rows, cols, types, rng) → Board (no ready matches, ≥1 legal move) · trySwap(board, a, b) → Match[] | null (keeps the swap only if it makes a match; null = invalid, animate a swap-back) · resolveAll(board, matches, types, rng) → Step[] (the whole cascade; each Step has cleared, clearedCells, falls {id,from,to}, spawns {id,to,fromRow}, points, chain — animate steps one after another with tweens, add chain to the combo/score display) · hasMove / findHint (idle hint glow after ~5 s) / shuffleBoard (call when hasMove is false, show a "No moves — shuffling" toast) · areAdjacent, findMatches, uniqueCells, pointsFor.
Pass gameRandom from "@amplify/game/2d" as rng. Cell.t is the piece type index 0..types-1; Cell.id is stable across falls (key your sprites/tweens by id).
YOUR JOB (theme and feel, not rules): the 9 distinct piece designs (draw each type with a clearly different SILHOUETTE and colour, not just a hue shift), board frame, background and key art, level table (moves, target score, types 4-6; ramp difficulty), stars, HUD, win/lose/restart/pause screens, swipe AND tap-tap input (pointer events on the canvas, ≥44 px cells on phones), hint, juice (burst per cleared cell, shake and hit-stop on chain ≥3, floating score, pitch-rising sfx per chain step), save best/stars with localStorage. Block input while a cascade animates. Keep the frame rate high (cache the board layer).`;
