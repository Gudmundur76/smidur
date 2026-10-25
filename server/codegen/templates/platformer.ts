export const PLATFORMER_CORE_PATH = "src/game/platformer.ts";
export const PLATFORMER_CORE_SOURCE = String.raw`// AMPLIFY PLATFORMER CORE - LOCKED. Import from "./platformer"; never edit or rewrite this file.
/** Locked 2D platformer core (tested). Tile levels, fixed-step physics, walkers, spikes, coins, checkpoints, a goal flag and a reference autopilot. */
export const TILE = 48;
export type Rng = () => number;
export type PlatformerConfig = {
  world: { w: number; h: number }; gravity: number; jumpV: number; runSpeed: number; accel: number; airAccel: number;
  lives: number; doubleJump: boolean; coyote: number; jumpBuffer: number; stompBounce: number; enemySpeed: number;
};
export type PlatformerEvent = { type: "jump" | "doubleJump" | "land" | "coin" | "stomp" | "hurt" | "death" | "checkpoint" | "win"; x: number; y: number; n?: number };
export type Enemy = { x: number; y: number; w: number; h: number; vx: number; alive: boolean };
export type Player = { x: number; y: number; w: number; h: number; vx: number; vy: number; grounded: boolean; facing: 1 | -1 };
export type PlatformerState = {
  cfg: PlatformerConfig; levelIndex: number; level: string[]; cols: number; rows: number; solid: Uint8Array;
  player: Player; enemies: Enemy[]; spikes: Array<{ col: number; row: number }>; coinsAt: Array<{ x: number; y: number; taken: boolean }>;
  goal: { x: number; y: number }; checkpoints: Array<{ x: number; y: number; reached: boolean }>; respawn: { x: number; y: number };
  input: { left: boolean; right: boolean; jump: boolean }; jumpHeldPrev: boolean; coyoteT: number; bufferT: number; jumpsUsed: number;
  invulnerable: number; lives: number; coins: number; coinTotal: number; kills: number; maxCol: number; time: number; score: number; best: number;
  won: boolean; over: boolean; reason: string; qaBot?: boolean;
};
const num = (v: unknown, d: number, lo: number, hi: number) => (typeof v === "number" && isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
export function makePlatformerConfig(c: Partial<PlatformerConfig> & Record<string, unknown> = {}): PlatformerConfig {
  const w = c.world as { w?: number; h?: number } | undefined;
  return {
    world: { w: num(w?.w, 960, 360, 1400), h: num(w?.h, 540, 400, 900) },
    gravity: num(c.gravity, 2400, 1400, 3600), jumpV: num(c.jumpV, 900, 700, 1100),
    runSpeed: num(c.runSpeed, 300, 200, 420), accel: num(c.accel, 3200, 800, 8000), airAccel: num(c.airAccel, 2200, 600, 6000),
    lives: Math.round(num(c.lives, 3, 1, 9)), doubleJump: !!c.doubleJump, coyote: num(c.coyote, 0.1, 0, 0.2), jumpBuffer: num(c.jumpBuffer, 0.12, 0, 0.25),
    stompBounce: num(c.stompBounce, 0.6, 0.3, 0.9), enemySpeed: num(c.enemySpeed, 70, 30, 140),
  };
}
/** World for the current screen: always 540 tall (the levels are 11 tiles high); width follows the screen between 405 (phone portrait) and 960. */
/** Canvas pixel ratio capped for phones (1.25 on touch, else max): a 2x canvas costs 4x fill on weak GPUs. */
export function canvasDpr(max = 1.5): number {
  if (typeof window === "undefined") return 1;
  const r = window.devicePixelRatio || 1;
  const touch = typeof matchMedia === "function" && matchMedia("(pointer:coarse)").matches;
  return Math.max(1, Math.min(touch ? 1.25 : max, r));
}
export function viewWorld(viewW: number, viewH: number) {
  if (!(viewW > 0 && viewH > 0 && isFinite(viewW) && isFinite(viewH))) return { w: 960, h: 540 };
  return { w: Math.min(960, Math.max(405, Math.round((540 * viewW) / viewH))), h: 540 };
}
/** Legend: # block, ^ spike, o coin, e walker, S start, C checkpoint, F goal flag, . air. */
export const LEVELS: string[][] = [
  [
    "......................................................................",
    "......................................................................",
    "......................................................................",
    "......................................................................",
    "......................................................................",
    ".................................o..............o.....................",
    "..............oo...............o..o........ooo.o.o....................",
    ".....oooo.......................##....................................",
    "..S...................ooeo....######.C..^^..........oeoo..##..e....F..",
    "##############..###############################...####################",
    "##############..###############################...####################"
  ],
  [
    "..........................................................................................",
    "..........................................................................................",
    "..........................................................................................",
    "..........................................................................................",
    "...............o.............................o...........................o................",
    "..............o.o............oo.............o.o.........oooo............o.o...............",
    ".........................oo...............................................................",
    "....oooo....................####........................####..............................",
    "..S......e..........^^..############.C.e..........^^.e..########..^.eC..........eooo..F...",
    "##############...###########################...#########################...###############",
    "##############...###########################...#########################...###############"
  ],
  [
    "........................................................................................................",
    "........................................................................................................",
    "........................................................................................................",
    "........................................................................................................",
    ".............o.......................o.......................o...........................o..............",
    "............o.o.........oooo........o.o.......oooo..........o.o...........oooo..........o.o.............",
    "........................................................................................................",
    "....oooo................####..................####........................####..........................",
    "..S..e..^.........^.############.C......e.^...########..^e.......C^e..############.e^..........e.^..F...",
    "############...#####################...#####################...#########################...#############",
    "############...#####################...#####################...#########################...#############"
  ]
];
export const LEVEL_COUNT = LEVELS.length;
export const LEVEL_NAMES = ["Warm-up", "Spike Run", "Gauntlet"];
function parse(rows: string[], cfg: PlatformerConfig, levelIndex: number): Omit<PlatformerState, "cfg" | "levelIndex" | "input" | "jumpHeldPrev" | "coyoteT" | "bufferT" | "jumpsUsed" | "invulnerable" | "lives" | "coins" | "kills" | "time" | "score" | "best" | "won" | "over" | "reason"> {
  const cols = rows[0].length, n = rows.length, solid = new Uint8Array(cols * n);
  const spikes: Array<{ col: number; row: number }> = [], coinsAt: Array<{ x: number; y: number; taken: boolean }> = [], enemies: Enemy[] = [];
  const checkpoints: Array<{ x: number; y: number; reached: boolean }> = [];
  let start = { x: TILE * 2, y: TILE * 8 }, goal = { x: (cols - 3) * TILE, y: 0 };
  for (let r = 0; r < n; r++) for (let c = 0; c < cols; c++) {
    const ch = rows[r][c] ?? ".";
    if (ch === "#") solid[r * cols + c] = 1;
    else if (ch === "^") spikes.push({ col: c, row: r });
    else if (ch === "o") coinsAt.push({ x: c * TILE + TILE / 2, y: r * TILE + TILE / 2, taken: false });
    else if (ch === "e") enemies.push({ x: c * TILE + 7, y: (r + 1) * TILE - 30, w: 34, h: 30, vx: -cfg.enemySpeed, alive: true });
    else if (ch === "C") checkpoints.push({ x: c * TILE + TILE / 2, y: (r + 1) * TILE, reached: false });
    else if (ch === "S") start = { x: c * TILE + TILE / 2, y: (r + 1) * TILE };
    else if (ch === "F") goal = { x: c * TILE + TILE / 2, y: (r + 1) * TILE };
  }
  const player: Player = { x: start.x - 15, y: start.y - 42, w: 30, h: 42, vx: 0, vy: 0, grounded: true, facing: 1 };
  return { level: rows, cols, rows: n, solid, player, enemies, spikes, coinsAt, coinTotal: coinsAt.length, goal, checkpoints, respawn: { x: start.x, y: start.y } };
}
export function createPlatformer(cfg: PlatformerConfig, levelIndex = 0, rng?: Rng, best = 0): PlatformerState {
  void rng;
  const idx = Math.min(LEVEL_COUNT - 1, Math.max(0, Math.floor(levelIndex) || 0));
  const s = {
    cfg, levelIndex: idx, ...parse(LEVELS[idx], cfg, idx), input: { left: false, right: false, jump: false }, jumpHeldPrev: false, coyoteT: 0, bufferT: 0, jumpsUsed: 0,
    invulnerable: 0, lives: cfg.lives, coins: 0, kills: 0, maxCol: 0, time: 0, score: 0, best, won: false, over: false, reason: "",
  } as PlatformerState;
  const w = (globalThis as unknown as { window?: Record<string, unknown> }).window;
  if (w) { w.__amplifyPlatformer = s; if (w.__amplifyQaBot) s.qaBot = true; }
  return s;
}
export function setInput(s: PlatformerState, i: { left?: boolean; right?: boolean; jump?: boolean }) {
  if (i.left !== undefined) s.input.left = !!i.left;
  if (i.right !== undefined) s.input.right = !!i.right;
  if (i.jump !== undefined) s.input.jump = !!i.jump;
}
function solidAt(s: PlatformerState, col: number, row: number) {
  if (col < 0 || col >= s.cols) return true;
  if (row < 0) return false;
  if (row >= s.rows) return false;
  return s.solid[row * s.cols + col] === 1;
}
const overlap = (a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
function moveX(s: PlatformerState, dx: number) {
  const p = s.player; p.x += dx;
  const top = Math.floor(p.y / TILE), bot = Math.floor((p.y + p.h - 0.01) / TILE);
  const col = dx > 0 ? Math.floor((p.x + p.w) / TILE) : Math.floor(p.x / TILE);
  for (let r = top; r <= bot; r++) if (solidAt(s, col, r)) { p.x = dx > 0 ? col * TILE - p.w : (col + 1) * TILE; p.vx = 0; return; }
}
function moveY(s: PlatformerState, dy: number, ev: PlatformerEvent[]) {
  const p = s.player; p.y += dy; const was = p.grounded; p.grounded = false;
  const l = Math.floor((p.x + 0.5) / TILE), r2 = Math.floor((p.x + p.w - 0.5) / TILE);
  const row = dy > 0 ? Math.floor((p.y + p.h) / TILE) : Math.floor(p.y / TILE);
  for (let c = l; c <= r2; c++) if (solidAt(s, c, row)) {
    if (dy > 0) { p.y = row * TILE - p.h; if (!was && p.vy > 200) ev.push({ type: "land", x: p.x + p.w / 2, y: p.y + p.h, n: Math.min(1, p.vy / 1200) }); p.vy = 0; p.grounded = true; s.jumpsUsed = 0; }
    else { p.y = (row + 1) * TILE; if (p.vy < 0) p.vy = 0; }
    return;
  }
}
function hurt(s: PlatformerState, ev: PlatformerEvent[], reason: string, fall = false) {
  if (s.invulnerable > 0 && !fall) return;
  s.lives -= 1; const p = s.player;
  if (s.lives <= 0) { s.over = true; s.reason = reason; s.score = tally(s); if (s.score > s.best) s.best = s.score; ev.push({ type: "death", x: p.x + p.w / 2, y: p.y + p.h / 2 }); return; }
  ev.push({ type: "hurt", x: p.x + p.w / 2, y: p.y + p.h / 2 });
  s.invulnerable = 1.5;
  if (fall || reason === "spike") { p.x = s.respawn.x - p.w / 2; p.y = s.respawn.y - p.h; p.vx = 0; p.vy = 0; } else { p.vy = -520; p.vx = -p.facing * 240; }
}
function tally(s: PlatformerState) { return s.maxCol * 5 + s.coins * 10 + s.kills * 100 + (s.won ? s.lives * 100 + Math.max(0, Math.round(120 - s.time)) * 5 : 0); }
function sub(s: PlatformerState, h: number, ev: PlatformerEvent[]) {
  const c = s.cfg, p = s.player, inp = s.input;
  const dir = (inp.right ? 1 : 0) - (inp.left ? 1 : 0);
  const target = dir * c.runSpeed, a = (p.grounded ? c.accel : c.airAccel) * h;
  p.vx = p.vx < target ? Math.min(target, p.vx + a) : Math.max(target, p.vx - a);
  if (dir) p.facing = dir > 0 ? 1 : -1;
  const pressed = inp.jump && !s.jumpHeldPrev;
  s.bufferT = pressed ? c.jumpBuffer : Math.max(0, s.bufferT - h);
  if (!inp.jump && s.jumpHeldPrev && p.vy < -c.jumpV * 0.4) p.vy *= 0.5;
  s.jumpHeldPrev = inp.jump;
  s.coyoteT = p.grounded ? c.coyote : Math.max(0, s.coyoteT - h);
  if (s.bufferT > 0) {
    if (p.grounded || s.coyoteT > 0) { p.vy = -c.jumpV; p.grounded = false; s.coyoteT = 0; s.bufferT = 0; s.jumpsUsed = 1; ev.push({ type: "jump", x: p.x + p.w / 2, y: p.y + p.h }); }
    else if (c.doubleJump && s.jumpsUsed < 2) { p.vy = -c.jumpV * 0.9; s.jumpsUsed = 2; s.bufferT = 0; ev.push({ type: "doubleJump", x: p.x + p.w / 2, y: p.y + p.h }); }
  }
  p.vy = Math.min(1400, p.vy + c.gravity * h);
  moveX(s, p.vx * h); moveY(s, p.vy * h, ev);
  s.maxCol = Math.max(s.maxCol, Math.floor((p.x + p.w / 2) / TILE));
  if (p.y > s.rows * TILE + 120) { hurt(s, ev, "fall", true); return; }
  // enemies
  for (const e of s.enemies) {
    if (!e.alive) continue;
    const ahead = e.vx > 0 ? e.x + e.w + 2 : e.x - 2, col = Math.floor(ahead / TILE), rowMid = Math.floor((e.y + e.h / 2) / TILE), rowBelow = Math.floor((e.y + e.h + 4) / TILE);
    if (solidAt(s, col, rowMid) || !solidAt(s, col, rowBelow)) e.vx = -e.vx; else e.x += e.vx * h;
  }
  const box = { x: p.x, y: p.y, w: p.w, h: p.h };
  for (const e of s.enemies) {
    if (!e.alive || !overlap(box, e)) continue;
    if (p.vy > 0 && p.y + p.h - e.y < 22) { e.alive = false; s.kills += 1; p.vy = -c.jumpV * c.stompBounce; p.grounded = false; ev.push({ type: "stomp", x: e.x + e.w / 2, y: e.y, n: s.kills }); }
    else hurt(s, ev, "enemy");
  }
  for (const sp of s.spikes) if (overlap(box, { x: sp.col * TILE + 6, y: sp.row * TILE + TILE * 0.5, w: TILE - 12, h: TILE * 0.5 })) { hurt(s, ev, "spike"); break; }
  for (const k of s.coinsAt) if (!k.taken && Math.abs(k.x - (p.x + p.w / 2)) < 26 && Math.abs(k.y - (p.y + p.h / 2)) < 30) { k.taken = true; s.coins += 1; ev.push({ type: "coin", x: k.x, y: k.y, n: s.coins }); }
  for (const cp of s.checkpoints) if (!cp.reached && Math.abs(cp.x - (p.x + p.w / 2)) < 30 && Math.abs(cp.y - (p.y + p.h)) < 60) { cp.reached = true; s.respawn = { x: cp.x, y: cp.y }; ev.push({ type: "checkpoint", x: cp.x, y: cp.y }); }
  if (Math.abs(s.goal.x - (p.x + p.w / 2)) < 30 && p.y < s.goal.y && p.y + p.h > s.goal.y - 140) { s.won = true; s.over = true; s.reason = "win"; s.score = tally(s); if (s.score > s.best) s.best = s.score; ev.push({ type: "win", x: s.goal.x, y: s.goal.y - 40 }); }
}
/** Advance by the real frame time (clamped); physics runs in fixed 1/120 s sub-steps so results do not depend on the frame rate. */
export function step(s: PlatformerState, dtIn: number): PlatformerEvent[] {
  const ev: PlatformerEvent[] = [];
  if (s.over) return ev;
  const dt = Math.min(1 / 20, Math.max(0, isFinite(dtIn) ? dtIn : 0));
  if (s.qaBot) autoPlay(s);
  let left = dt;
  while (left > 1e-9 && !s.over) {
    const h = Math.min(1 / 120, left); left -= h;
    s.time += h; s.invulnerable = Math.max(0, s.invulnerable - h);
    sub(s, h, ev);
  }
  if (!s.over) s.score = tally(s);
  return ev;
}
/** Reference player (also the QA bot): runs right, jumps at ledges, walls, spikes and walkers. */
export function autoPlay(s: PlatformerState) {
  const p = s.player, cx = p.x + p.w / 2, feet = p.y + p.h;
  const col = Math.floor(cx / TILE), rowFeet = Math.floor((feet - 1) / TILE);
  let jump = false;
  const front = Math.floor((p.x + p.w + 8) / TILE);
  if (p.grounded) {
    if (solidAt(s, front, rowFeet) || solidAt(s, front, rowFeet - 1)) jump = true;
    const underFront = Math.floor((p.x + p.w + 4) / TILE);
    let hasGround = false;
    for (let r = rowFeet + 1; r < s.rows; r++) if (solidAt(s, underFront, r)) { hasGround = true; break; }
    if (!hasGround) jump = true;
    for (const sp of s.spikes) if (sp.col >= col && sp.col * TILE - (p.x + p.w) < 70 && sp.col * TILE - (p.x + p.w) > -4 && Math.abs(sp.row - rowFeet) <= 1) jump = true;
    for (const e of s.enemies) if (e.alive) { const d = e.x - (p.x + p.w); if (d > -10 && d < 105 && Math.abs(e.y + e.h - feet) < 20) jump = true; }
  } else jump = p.vy < 0;
  s.input.right = true; s.input.left = false; s.input.jump = jump;
}
export function simulate(cfg: PlatformerConfig, levelIndex: number, seconds: number, bot = true) {
  const s = createPlatformer(cfg, levelIndex); s.qaBot = bot; let t = 0;
  while (!s.over && t < seconds) { step(s, 1 / 60); t += 1 / 60; }
  return s;
}
/** Camera x (world px of the left screen edge): follows the hero, clamped to the level. */
export function cameraX(s: PlatformerState, viewW: number) {
  const max = Math.max(0, s.cols * TILE - viewW);
  return Math.min(max, Math.max(0, s.player.x + s.player.w / 2 - viewW * 0.4));
}
/** Calls fn for every solid / spike tile that is on screen, with SCREEN-space x/y (camera and vertical offset applied by the caller). */
export function forEachTile(s: PlatformerState, camX: number, viewW: number, fn: (t: { kind: "block" | "spike"; x: number; y: number; w: number; h: number; col: number; row: number; top: boolean }) => void) {
  const c0 = Math.max(0, Math.floor(camX / TILE)), c1 = Math.min(s.cols - 1, Math.ceil((camX + viewW) / TILE));
  for (let r = 0; r < s.rows; r++) for (let c = c0; c <= c1; c++) if (s.solid[r * s.cols + c]) fn({ kind: "block", x: c * TILE - camX, y: r * TILE, w: TILE, h: TILE, col: c, row: r, top: r === 0 || !s.solid[(r - 1) * s.cols + c] });
  for (const sp of s.spikes) if (sp.col >= c0 && sp.col <= c1) fn({ kind: "spike", x: sp.col * TILE - camX, y: sp.row * TILE, w: TILE, h: TILE, col: sp.col, row: sp.row, top: true });
}
/** Screen-space rects for drawing (never draw with the world-space fields). */
export function playerRect(s: PlatformerState, camX: number) { const p = s.player; return { x: p.x - camX, y: p.y, w: p.w, h: p.h, facing: p.facing, grounded: p.grounded, vx: p.vx, vy: p.vy, blink: s.invulnerable > 0 && Math.floor(s.invulnerable * 12) % 2 === 0 }; }
export function enemyViews(s: PlatformerState, camX: number) { return s.enemies.filter(e => e.alive).map(e => ({ x: e.x - camX, y: e.y, w: e.w, h: e.h, dir: e.vx > 0 ? 1 : -1 })); }
export function coinViews(s: PlatformerState, camX: number) { return s.coinsAt.filter(k => !k.taken).map(k => ({ x: k.x - camX, y: k.y, r: 11 })); }
export function goalView(s: PlatformerState, camX: number) { return { x: s.goal.x - camX, y: s.goal.y, h: 96 }; }
export function checkpointViews(s: PlatformerState, camX: number) { return s.checkpoints.map(k => ({ x: k.x - camX, y: k.y, reached: k.reached })); }
`;
export const PLATFORMER_GUIDANCE = `PLATFORMER TEMPLATE (LOCKED CORE). The file ${PLATFORMER_CORE_PATH} ALREADY EXISTS and is tested: do NOT output, edit or reimplement it - import from "./platformer". It runs a side-scrolling 2D platformer: tile levels, fixed-step physics (coyote time, jump buffer, variable jump height), walkers you can stomp, spikes, coins, checkpoints, a goal flag and 3 hand-built levels that the reference autopilot clears.
API: makePlatformerConfig({ world (use viewWorld(innerWidth, innerHeight)), gravity, jumpV, runSpeed, lives, doubleJump }) -> cfg · createPlatformer(cfg, levelIndex, undefined, best) -> state (0..LEVEL_COUNT-1; LEVEL_NAMES has the names) · setInput(state, { left?, right?, jump? }) (hold jump = higher jump; call only from key/pointer down+up events, never every frame) · step(state, dt) once per animation frame with the real frame time -> events [jump, doubleJump, land, coin, stomp, hurt, death, checkpoint, win] with x/y in WORLD px · state.player / enemies / coinsAt / lives / coins / coinTotal / kills / score / best / time / won / over / reason ("win" | "enemy" | "spike" | "fall").
DRAWING (screen space only): const camX = cameraX(state, world.w); forEachTile(state, camX, world.w, t => ...) gives every visible block (t.top = open air above, draw grass/snow/rune edge there) and spike with screen x/y; playerRect(state, camX), enemyViews(state, camX), coinViews(state, camX), goalView(state, camX), checkpointViews(state, camX) return screen rects. Never draw with the world-space fields. The level is 11 tiles (TILE = 48 px) high inside a 540 px tall world, world.w is 405-960; scale the whole world to the canvas with one uniform scale, centre it and fill any letterbox with the themed backdrop. Parallax: draw 2-3 backdrop layers at camX * 0.2 / 0.45 / 0.7.
YOUR JOB (theme, art, feel - not rules): title screen with Start and a level select (levels unlock after clearing the previous one; save progress in localStorage), HUD with hearts (state.lives), coins (state.coins / state.coinTotal) and level name, level-complete card (stars: 3 = all coins and no life lost, 2 = most coins, 1 = finished) with Next level / Retry, game-over card with Retry. CONTROLS: keyboard (arrows or A/D move, Space/Up/W jump) and touch: two big LEFT / RIGHT buttons bottom-left and a big JUMP button bottom-right, each a <button> with aria-label="Move left" / "Move right" / "Jump" (the phone QA finds them by these labels; arrows or icons alone are not found) (min 72 px, translucent, pointer events with setPointerCapture, set input on pointerdown and clear on pointerup/cancel/leave). A hero with an idle, run (2-4 frames) and jump pose, squash on landing (land event), dust on run/land, a coin pop and a stomp burst, a short screen shake on hurt, a blink while state.invulnerable > 0 (playerRect().blink), a flag that waves, checkpoints that light up. Walkers face enemyViews().dir. Music/SFX must start only after the first tap.
PERFORMANCE (phones run this at 25 fps otherwise): (1) const dpr = canvasDpr() (exported by ./platformer, import it from there) for the canvas size, never raw devicePixelRatio. (2) Bake the tile art once into small canvases (block, block top, spike) with an offscreen canvas (document.createElement("canvas")) and drawImage them; cache each backdrop layer as a wide offscreen canvas and only drawImage a slice. (3) No shadowBlur, ctx.filter or per-frame gradients. (4) Draw only forEachTile output (already culled).
The 3 built-in levels are fixed (LEVELS in the core); do not invent or paste your own level rows - theme the art, not the layout.`;
