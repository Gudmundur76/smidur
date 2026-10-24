export const TAFL_CORE_PATH = "src/game/tafl.ts";
export const TAFL_CORE_SOURCE = String.raw`// AMPLIFY TAFL CORE - LOCKED. Deterministic Hnefatafl / Brandubh / Tablut rules, an alpha-beta AI and board layout helpers. Import from "./tafl"; never edit or rewrite this file.
export type Rng = () => number;
export type Side = "A" | "D"; // A = attackers (8 / 12 / 24), D = defenders + king
export type Cell = 0 | 1 | 2 | 3; // 0 empty, 1 attacker, 2 defender, 3 king
export type Move = { fx: number; fy: number; tx: number; ty: number };
export type TaflConfig = { size: 7 | 9 | 11; edgeEscape: boolean; kingArmed: boolean; moveLimit: number };
export type TaflEvent = { type: "move" | "capture" | "kingCapture" | "escape" | "blocked" | "draw" | "check"; x: number; y: number; side: Side };
export type Snapshot = { board: Cell[][]; turn: Side; last: Move | null; captured: { A: number; D: number } };
export type TaflState = {
  cfg: TaflConfig; board: Cell[][]; turn: Side; winner: Side | "draw" | null; reason: string;
  moves: number; last: Move | null; captured: { A: number; D: number }; history: Snapshot[];
};
const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const;
export function makeTaflConfig(c: Partial<TaflConfig> = {}): TaflConfig {
  const size = c.size === 9 || c.size === 11 ? c.size : 7;
  const ml = Number.isFinite(c.moveLimit) ? Math.round(c.moveLimit as number) : 200;
  return { size, edgeEscape: !!c.edgeEscape, kingArmed: c.kingArmed !== false, moveLimit: Math.max(40, Math.min(400, ml)) };
}
const SETUPS: Record<number, { A: number[][]; D: number[][] }> = {
  7: { A: [[3, 0], [3, 1], [3, 5], [3, 6], [0, 3], [1, 3], [5, 3], [6, 3]], D: [[3, 2], [3, 4], [2, 3], [4, 3]] },
  9: { A: [[3, 0], [4, 0], [5, 0], [4, 1], [3, 8], [4, 8], [5, 8], [4, 7], [0, 3], [0, 4], [0, 5], [1, 4], [8, 3], [8, 4], [8, 5], [7, 4]], D: [[4, 2], [4, 3], [4, 5], [4, 6], [2, 4], [3, 4], [5, 4], [6, 4]] },
  11: {
    A: [[3, 0], [4, 0], [5, 0], [6, 0], [7, 0], [5, 1], [3, 10], [4, 10], [5, 10], [6, 10], [7, 10], [5, 9], [0, 3], [0, 4], [0, 5], [0, 6], [0, 7], [1, 5], [10, 3], [10, 4], [10, 5], [10, 6], [10, 7], [9, 5]],
    D: [[5, 3], [4, 4], [5, 4], [6, 4], [3, 5], [4, 5], [6, 5], [7, 5], [4, 6], [5, 6], [6, 6], [5, 7]],
  },
};
export function createTafl(cfgIn: Partial<TaflConfig> = {}): TaflState {
  const cfg = makeTaflConfig(cfgIn), n = cfg.size, mid = (n - 1) / 2;
  const board: Cell[][] = Array.from({ length: n }, () => Array<Cell>(n).fill(0));
  const set = SETUPS[n];
  for (const [x, y] of set.A) board[y][x] = 1;
  for (const [x, y] of set.D) board[y][x] = 2;
  board[mid][mid] = 3;
  return { cfg, board, turn: "A", winner: null, reason: "", moves: 0, last: null, captured: { A: 0, D: 0 }, history: [] };
}
export const inb = (cfg: TaflConfig, x: number, y: number) => x >= 0 && y >= 0 && x < cfg.size && y < cfg.size;
export const isCorner = (cfg: TaflConfig, x: number, y: number) => (x === 0 || x === cfg.size - 1) && (y === 0 || y === cfg.size - 1);
export const isThrone = (cfg: TaflConfig, x: number, y: number) => x === (cfg.size - 1) / 2 && y === (cfg.size - 1) / 2;
export const isRestricted = (cfg: TaflConfig, x: number, y: number) => isCorner(cfg, x, y) || isThrone(cfg, x, y);
export const sideOf = (c: Cell): Side | null => (c === 1 ? "A" : c === 0 ? null : "D");
export function findKing(s: TaflState): { x: number; y: number } | null {
  for (let y = 0; y < s.cfg.size; y++) for (let x = 0; x < s.cfg.size; x++) if (s.board[y][x] === 3) return { x, y };
  return null;
}
/** Every legal destination of the piece standing on (x,y), regardless of whose turn it is. Rook moves; only the king may stop on the throne or a corner; an empty throne may be passed over. */
export function movesFrom(s: TaflState, x: number, y: number): Move[] {
  const c = s.board[y]?.[x]; if (!c) return [];
  const out: Move[] = [];
  for (const [dx, dy] of DIRS) {
    let nx = x + dx, ny = y + dy;
    while (inb(s.cfg, nx, ny) && s.board[ny][nx] === 0) {
      if (c === 3 || !isRestricted(s.cfg, nx, ny)) out.push({ fx: x, fy: y, tx: nx, ty: ny });
      nx += dx; ny += dy;
    }
  }
  return out;
}
export function legalMoves(s: TaflState, side: Side = s.turn): Move[] {
  const out: Move[] = [];
  for (let y = 0; y < s.cfg.size; y++) for (let x = 0; x < s.cfg.size; x++) if (sideOf(s.board[y][x]) === side) out.push(...movesFrom(s, x, y));
  return out;
}
function hostileTo(s: TaflState, x: number, y: number, victim: Side): boolean {
  if (!inb(s.cfg, x, y)) return false;
  const c = s.board[y][x];
  if (isCorner(s.cfg, x, y)) return true;
  if (isThrone(s.cfg, x, y) && c === 0) return true;
  if (victim === "D") return c === 1;
  return c === 2 || (c === 3 && s.cfg.kingArmed);
}
/** King rules: 4 attackers on the throne, 3 next to it, otherwise a normal two-sided sandwich (corners are hostile). */
export function kingCaptured(s: TaflState): boolean {
  const k = findKing(s); if (!k) return false;
  const { cfg, board } = s;
  const isA = (x: number, y: number) => inb(cfg, x, y) && board[y][x] === 1;
  const hostile = (x: number, y: number) => isA(x, y) || (inb(cfg, x, y) && isCorner(cfg, x, y));
  if (isThrone(cfg, k.x, k.y)) return isA(k.x + 1, k.y) && isA(k.x - 1, k.y) && isA(k.x, k.y + 1) && isA(k.x, k.y - 1);
  const nb = DIRS.map(([dx, dy]) => [k.x + dx, k.y + dy] as const);
  if (nb.some(([x, y]) => isThrone(cfg, x, y))) return nb.filter(([x, y]) => !isThrone(cfg, x, y)).every(([x, y]) => isA(x, y));
  return (hostile(k.x + 1, k.y) && hostile(k.x - 1, k.y)) || (hostile(k.x, k.y + 1) && hostile(k.x, k.y - 1));
}
function snap(s: TaflState): Snapshot { return { board: s.board.map(r => r.slice()) as Cell[][], turn: s.turn, last: s.last, captured: { ...s.captured } }; }
/** Plays a move for the side to move. Returns the events (empty array = the move was illegal and nothing changed). Pass record=false inside searches to skip undo history. */
export function applyMove(s: TaflState, m: Move, record = true): TaflEvent[] {
  if (s.winner) return [];
  const piece = s.board[m.fy]?.[m.fx] as Cell | undefined;
  if (!piece || sideOf(piece) !== s.turn) return [];
  if (!movesFrom(s, m.fx, m.fy).some(o => o.tx === m.tx && o.ty === m.ty)) return [];
  if (record) s.history.push(snap(s));
  const side = s.turn, enemy: Side = side === "A" ? "D" : "A", ev: TaflEvent[] = [];
  s.board[m.fy][m.fx] = 0; s.board[m.ty][m.tx] = piece; s.last = m;
  ev.push({ type: "move", x: m.tx, y: m.ty, side });
  for (const [dx, dy] of DIRS) {
    const nx = m.tx + dx, ny = m.ty + dy;
    if (!inb(s.cfg, nx, ny)) continue;
    const c = s.board[ny][nx];
    if (c === 0 || c === 3 || sideOf(c) !== enemy) continue;
    if (hostileTo(s, nx + dx, ny + dy, enemy)) {
      s.board[ny][nx] = 0; s.captured[enemy]++; ev.push({ type: "capture", x: nx, y: ny, side });
    }
  }
  if (side === "D" && piece === 3 && (isCorner(s.cfg, m.tx, m.ty) || (s.cfg.edgeEscape && (m.tx === 0 || m.ty === 0 || m.tx === s.cfg.size - 1 || m.ty === s.cfg.size - 1)))) {
    s.winner = "D"; s.reason = "escape"; ev.push({ type: "escape", x: m.tx, y: m.ty, side });
  } else if (side === "A" && kingCaptured(s)) {
    const k = findKing(s)!; s.board[k.y][k.x] = 0; s.winner = "A"; s.reason = "king captured"; ev.push({ type: "kingCapture", x: k.x, y: k.y, side });
  }
  s.moves++;
  if (!s.winner) {
    s.turn = enemy;
    if (!legalMoves(s, enemy).length) { s.winner = side; s.reason = "blocked"; ev.push({ type: "blocked", x: m.tx, y: m.ty, side }); }
    else if (s.moves >= s.cfg.moveLimit) { s.winner = "draw"; s.reason = "move limit"; ev.push({ type: "draw", x: m.tx, y: m.ty, side }); }
    else if (enemy === "A" && kingReach(s).length) ev.push({ type: "check", x: m.tx, y: m.ty, side });
  }
  return ev;
}
/** Takes back the last plies (2 = your move and the AI reply). Returns false when there is nothing to undo. */
export function undo(s: TaflState, plies = 2): boolean {
  if (s.history.length < plies || plies < 1) return false;
  let h: Snapshot | undefined;
  for (let i = 0; i < plies; i++) h = s.history.pop();
  s.board = h!.board.map(r => r.slice()) as Cell[][]; s.turn = h!.turn; s.last = h!.last; s.captured = { ...h!.captured };
  s.winner = null; s.reason = ""; s.moves = Math.max(0, s.moves - plies);
  return true;
}
/** Squares the king could escape to this very move (the "check" warning: attackers must block). */
export function kingReach(s: TaflState): Move[] {
  const k = findKing(s); if (!k) return [];
  return movesFrom(s, k.x, k.y).filter(m => isCorner(s.cfg, m.tx, m.ty) || (s.cfg.edgeEscape && (m.tx === 0 || m.ty === 0 || m.tx === s.cfg.size - 1 || m.ty === s.cfg.size - 1)));
}
export function pieceCounts(s: TaflState) {
  let A = 0, D = 0, K = 0;
  for (const r of s.board) for (const c of r) { if (c === 1) A++; else if (c === 2) D++; else if (c === 3) K++; }
  return { attackers: A, defenders: D, king: K };
}
function cloneLite(s: TaflState): TaflState {
  return { cfg: s.cfg, board: s.board.map(r => r.slice()) as Cell[][], turn: s.turn, winner: s.winner, reason: s.reason, moves: s.moves, last: s.last, captured: { ...s.captured }, history: [] };
}
/** Static score, positive = good for the defenders. */
export function evaluate(s: TaflState): number {
  const k = findKing(s); if (!k) return -50000;
  const n = s.cfg.size; let nD = 0, nA = 0;
  for (const r of s.board) for (const c of r) { if (c === 2) nD++; else if (c === 1) nA++; }
  let sc = nD * 30 - nA * 18;
  const reach = kingReach(s).length;
  sc += reach >= 2 ? 4000 : reach === 1 ? 700 : 0;
  const far = n - 1, dist = Math.min(k.x + k.y, far - k.x + k.y, k.x + far - k.y, far - k.x + far - k.y);
  sc -= dist * 8;
  let adj = 0;
  for (const [dx, dy] of DIRS) if (inb(s.cfg, k.x + dx, k.y + dy) && s.board[k.y + dy][k.x + dx] === 1) adj++;
  sc -= adj * 25;
  // a king with open lines (rows / columns it can slide along) is dangerous
  sc += movesFrom(s, k.x, k.y).length * 2;
  return sc;
}
export type AiOptions = { depth?: number; rng?: Rng; noise?: number; budget?: number };
/** Alpha-beta AI for the side to move. depth 1 = beginner, 2 = normal, 3 = hard (clamped to 2 on 11x11). noise adds randomness (0 = best move). */
export function chooseMove(s: TaflState, opts: AiOptions = {}): Move | null {
  const rng = opts.rng ?? Math.random;
  const depth = Math.max(1, Math.min(s.cfg.size === 11 ? 2 : 3, Math.round(opts.depth ?? 2)));
  const noise = Math.max(0, opts.noise ?? 0);
  let budget = opts.budget ?? 40000;
  const side = s.turn, sign = side === "D" ? 1 : -1;
  const search = (st: TaflState, d: number, alpha: number, beta: number, ply: number): number => {
    if (st.winner) return st.winner === "D" ? 100000 - ply : st.winner === "A" ? -(100000 - ply) : 0;
    if (d === 0 || --budget <= 0) return evaluate(st);
    const mv = legalMoves(st);
    let best = st.turn === "D" ? -Infinity : Infinity;
    for (const m of mv) {
      const c = cloneLite(st); applyMove(c, m, false);
      const v = search(c, d - 1, alpha, beta, ply + 1);
      if (st.turn === "D") { if (v > best) best = v; if (best > alpha) alpha = best; } else { if (v < best) best = v; if (best < beta) beta = best; }
      if (beta <= alpha) break;
    }
    return best;
  };
  const all = legalMoves(s); if (!all.length) return null;
  for (let i = all.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [all[i], all[j]] = [all[j], all[i]]; }
  let bestMove = all[0], bestVal = -Infinity;
  for (const m of all) {
    const c = cloneLite(s); applyMove(c, m, false);
    const v = sign * search(c, depth - 1, -Infinity, Infinity, 1) + (noise ? (rng() - 0.5) * noise : 0);
    if (v > bestVal) { bestVal = v; bestMove = m; }
  }
  return bestMove;
}
/** AI-vs-AI playout for balance checks and tests. */
export function simulate(cfg: Partial<TaflConfig>, rng: Rng, depthA = 2, depthD = 2, noise = 30) {
  const s = createTafl(cfg);
  while (!s.winner) {
    const m = chooseMove(s, { depth: s.turn === "A" ? depthA : depthD, rng, noise });
    if (!m) break;
    applyMove(s, m, false);
  }
  return { winner: s.winner, reason: s.reason, plies: s.moves, captured: s.captured };
}
export type BoardLayout = { x: number; y: number; cell: number; size: number };
/** Square board centred in the view (works in portrait and landscape). reserve = pixels kept free above/below for HUD. */
export function boardLayout(viewW: number, viewH: number, size: number, reserve = 0, margin = 0.03): BoardLayout {
  const avail = Math.max(60, Math.min(viewW * (1 - margin * 2), viewH - reserve * 2 - viewH * margin * 2));
  const cell = Math.floor(avail / size);
  return { x: Math.round((viewW - cell * size) / 2), y: Math.round(reserve + (viewH - reserve * 2 - cell * size) / 2), cell, size };
}
export function cellAt(l: BoardLayout, px: number, py: number): { cx: number; cy: number } | null {
  const cx = Math.floor((px - l.x) / l.cell), cy = Math.floor((py - l.y) / l.cell);
  return cx >= 0 && cy >= 0 && cx < l.size && cy < l.size ? { cx, cy } : null;
}
export function cellCenter(l: BoardLayout, cx: number, cy: number) { return { x: l.x + (cx + 0.5) * l.cell, y: l.y + (cy + 0.5) * l.cell }; }
export function moveText(m: Move) { return "abcdefghijk"[m.fx] + (m.fy + 1) + "-" + "abcdefghijk"[m.tx] + (m.ty + 1); }
export type TaflQaApi = { state: () => TaflState | null; human: () => Side | "both"; cell: (cx: number, cy: number) => { x: number; y: number } | null };
/** Test hook: lets the automatic playtest see the position and tap real cells. Call once after the state exists, e.g. installTaflQa({ state: () => stateRef.current, human: () => humanSide, cell: (cx, cy) => cellClientPoint(canvas, layout, cx, cy) }). */
export function installTaflQa(api: TaflQaApi) {
  const w = globalThis as unknown as { __amplifyTafl?: unknown };
  w.__amplifyTafl = {
    snapshot() {
      const s = api.state();
      if (!s) return null;
      const legal = s.winner ? [] : legalMoves(s, s.turn).slice(0, 400).map(m => [m.fx, m.fy, m.tx, m.ty]);
      return { size: s.cfg.size, turn: s.turn, winner: s.winner, moves: s.moves, human: api.human(), legal };
    },
    cell(cx: number, cy: number) { return api.cell(cx, cy); },
  };
}
/** Viewport point of a cell centre for a canvas drawn with boardLayout(). */
export function cellClientPoint(canvas: { getBoundingClientRect(): { left: number; top: number; width: number; height: number }; width: number; height: number }, l: BoardLayout, cx: number, cy: number) {
  const r = canvas.getBoundingClientRect();
  const c = cellCenter(l, cx, cy);
  return { x: r.left + (c.x * r.width) / canvas.width, y: r.top + (c.y * r.height) / canvas.height };
}
/** Canvas pixel ratio capped for phones (1.25 on touch, else max): a 2x canvas costs 4x fill on weak GPUs. */
export function canvasDpr(max = 1.5): number {
  if (typeof window === "undefined") return 1;
  const r = window.devicePixelRatio || 1;
  const touch = typeof matchMedia === "function" && matchMedia("(pointer:coarse)").matches;
  return Math.max(1, Math.min(touch ? 1.25 : max, r));
}
/** Pre-render a sprite once at its final draw size: each frame is then ONE small drawImage instead of rescaling a 768px PNG for every piece. */
export function bakeSprite(img: { width: number; height: number }, w: number, h: number): HTMLCanvasElement | null {
  if (typeof document === "undefined" || !img || !img.width) return null;
  const k = Math.min(2, canvasDpr(2));
  const c = document.createElement("canvas"); c.width = Math.ceil(w * k); c.height = Math.ceil(h * k);
  const g = c.getContext("2d"); if (!g) return null;
  g.drawImage(img as CanvasImageSource, 0, 0, c.width, c.height);
  return c;
}
/** Cache for the STATIC scene (backdrop + board squares + frame). draw() runs only when key changes (size, layout, board size, check state), never every frame. */
export function staticLayer() {
  let c: HTMLCanvasElement | null = null, k = "";
  return (key: string, w: number, h: number, dpr: number, draw: (g: CanvasRenderingContext2D) => void): HTMLCanvasElement | null => {
    if (typeof document === "undefined") return null;
    if (c && k === key) return c;
    c = c || document.createElement("canvas");
    c.width = Math.max(1, Math.ceil(w * dpr)); c.height = Math.max(1, Math.ceil(h * dpr));
    const g = c.getContext("2d"); if (!g) return null;
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h); draw(g); k = key;
    return c;
  };
}
`;
export const TAFL_GUIDANCE = `TAFL TEMPLATE (LOCKED CORE). The file ${TAFL_CORE_PATH} ALREADY EXISTS and is tested: do NOT output, edit or reimplement it - import from "./tafl". It implements the full rules (Brandubh 7x7, Tablut 9x9, Hnefatafl 11x11), an alpha-beta AI and board layout helpers.
API: createTafl({ size: 7 | 9 | 11, edgeEscape?, kingArmed?, moveLimit? }) -> state { board[y][x] (0 empty, 1 attacker, 2 defender, 3 king), turn: "A" | "D", winner: "A" | "D" | "draw" | null, reason, moves, last, captured } · movesFrom(state, x, y) -> legal moves of the piece on that square (use it to highlight targets) · legalMoves(state) · applyMove(state, move) -> events (empty = illegal) with types move | capture | kingCapture | escape | blocked | draw | check · undo(state, 2) (takes back your move and the AI reply) · kingReach(state) (the king threatens to escape: show a CHECK warning) · pieceCounts(state) · chooseMove(state, { depth: 1 | 2 | 3, noise, rng }) -> move for the side to move (depth 1 + noise 80 = Easy, depth 2 + noise 25 = Normal, depth 3 + noise 0 = Hard; 11x11 is capped at depth 2) · simulate(cfg, rng, depthA, depthD) · boardLayout(viewW, viewH, size, reserve) -> { x, y, cell, size } · cellAt(layout, px, py) -> { cx, cy } | null · cellCenter(layout, cx, cy) · isCorner / isThrone / isRestricted(cfg, x, y) · moveText(move).
RULES the core enforces (show them on a How to play card, in English): attackers (8 on 7x7) win by sandwiching the king between two attackers (4 on the throne, 3 when next to it); the king and defenders win when the king reaches a corner; pieces move like rooks; only the king may stop on the throne or a corner; a piece is captured when sandwiched between two enemies (corners and the empty throne count as hostile); a side with no legal move loses.
YOUR JOB (theme, art, feel - not rules): title screen with Start, side choice (play Defenders or Attackers; the AI plays the other side with chooseMove after a 450-700 ms delay so the move can be followed), difficulty (Easy / Normal / Hard), board size (7x7 default, 11x11 as Grand), a hotseat 2-player toggle, Undo and New game buttons, a How to play card. Draw the board on a canvas or with DOM from state.board: wood/stone/ice tiles, a distinct throne tile and four corner tiles (carved rune corners), pieces from Visual Kit sprites (attacker, defender, king - clearly different silhouettes AND colours, king larger with a crown). Interaction: tap a piece -> highlight its movesFrom squares with glowing dots -> tap a target to move; tap another own piece to switch; show the last move (two soft rings) and animate pieces sliding (120-200 ms ease-out, then a small landing thump). Captures: the captured piece shrinks/fades with a burst of 6-10 particles and a short sfx; the king capture and escape get a big full-screen moment (screen shake <= 6 px, slow-mo 250 ms, victory/defeat card). CHECK: when an event of type check fires show a pulsing "KING THREATENS ESCAPE" label and pulse the open corners.
PERFORMANCE (phones run this at 25 fps otherwise): (1) const dpr = canvasDpr() for the canvas size, never raw devicePixelRatio. (2) Draw the STATIC scene (backdrop image, board squares, texture, corner/throne marks, frame) into a staticLayer() cache keyed by width|height|dpr|board size, and per frame only ctx.drawImage(layer, 0, 0, W, H) then pieces, hints and effects. NEVER fill a texture pattern or scale the backdrop image per cell or per frame. (3) Make piece sprites with bakeSprite(img, cellW, cellH) once the image loads (and again when the cell size changes) and draw the baked canvas. (4) No shadowBlur, ctx.filter or per-frame gradients on more than a few cells. BUTTONS AND SPACE: action buttons (Undo, New game, How to play, Menu) are COMPACT: height 44-52 px, natural width, never stretched to fill a grid cell or column (no flex:1 / grid-rows:1fr / h-full on buttons), one visually primary button at most, the rest outlined and quiet. In landscape put the HUD in a narrow side column (max 240 px) with align-content:start and the buttons stacked at the top or bottom, not spread over the full height. In portrait a square board leaves empty bands above and below: fill them with two player cards (opponent above: name, side, captured count, thinking indicator; you below: same, plus the move list line moveText() of the last move and the Undo / New game row) so nothing floats in a void, and keep the board centred. The board plus cards must occupy at least 85% of the viewport height in portrait. QA HOOK (required): after the state and layout exist, call installTaflQa({ state: () => the current TaflState or null on the menu, human: () => the side the person controls (or "both" in hotseat), cell: (cx, cy) => cellClientPoint(canvas, layout, cx, cy) or null when no board is shown }). The automatic playtester uses it to play real moves by tapping cells, so tapping a piece and then a highlighted cell MUST move it. If the board is DOM instead of canvas, return the cell element's centre from getBoundingClientRect(). LAYOUT: size the board with boardLayout(innerWidth, innerHeight, size, reserve) on every resize, with the HUD (turn indicator, captured counters, Undo, menu) above/below the board in portrait and beside it in landscape; the board must use at least 90% of the width in portrait and touch targets must be at least 44 px (cell >= 44 on 7x7 phones; on 11x11 allow pinch-free zoom by making the board scroll-less but cells at least 30 px and tapping the nearest highlighted target). Persist stats (wins per side and difficulty) in localStorage. Use only plain canvas calls (no shadowBlur, ctx.filter or WebGL), bake sprites into offscreen canvases once. Add one short win/lose line of Norse flavour per outcome. Game UI is English.
`;
