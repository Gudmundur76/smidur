export const RUNNER_CORE_PATH = "src/game/runner.ts";
export const RUNNER_CORE_SOURCE = String.raw`// AMPLIFY RUNNER CORE - LOCKED. Deterministic endless-runner physics, spawning and fairness. Import from "./runner"; never edit or rewrite this file.
export type Rng = () => number;
export type ObstacleKind = "low" | "gap" | "high";
export type Obstacle = { id: number; kind: ObstacleKind; x: number; w: number; h: number; passed: boolean };
export type Coin = { id: number; x: number; y: number; taken: boolean };
export type RunnerConfig = {
  world: { w: number; h: number };
  groundY: number; playerX: number; playerW: number; standH: number; duckH: number;
  gravity: number; jumpV: number; startSpeed: number; maxSpeed: number; accel: number;
  lives: number; doubleJump: boolean; coyote: number; jumpBuffer: number;
  /** distance (world units) at which "gap" and "high" obstacles start to appear */
  gapFrom: number; highFrom: number;
};
export type RunnerState = {
  cfg: RunnerConfig; rng: Rng; time: number; distance: number; speed: number;
  y: number; vy: number; grounded: boolean; ducking: boolean; jumpsUsed: number;
  lives: number; invulnerable: number; over: boolean; reason: "" | "hit" | "fall";
  coins: number; score: number; best: number;
  obstacles: Obstacle[]; pickups: Coin[]; nextX: number; nextId: number; milestone: number;
  input: { jump: boolean; duck: boolean }; jumpHeldPrev: boolean; bufferT: number; coyoteT: number;
  /** QA only: when true, step() lets the reference autopilot drive. Set by the Amplify playtest, never by game code. */
  qaBot?: boolean;
};
export type RunnerEvent = { type: "jump" | "doubleJump" | "land" | "coin" | "hit" | "death" | "milestone" | "duck"; x: number; y: number; n?: number };
export function makeRunnerConfig(c: Partial<RunnerConfig> = {}): RunnerConfig {
  const world = c.world ?? { w: 960, h: 540 };
  const num = (v: unknown, d: number, lo: number, hi: number) => (typeof v === "number" && isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
  return {
    world, groundY: num(c.groundY, world.h * 0.78, world.h * 0.5, world.h * 0.92), playerX: num(c.playerX, world.w * 0.2, 60, world.w * 0.4),
    playerW: num(c.playerW, 44, 24, 80), standH: num(c.standH, 84, 50, 140), duckH: num(c.duckH, 42, 24, 80),
    gravity: num(c.gravity, 2400, 1200, 4000), jumpV: num(c.jumpV, 860, 600, 1200),
    startSpeed: num(c.startSpeed, 330, 200, 520), maxSpeed: num(c.maxSpeed, 680, 360, 1000), accel: num(c.accel, 7, 1, 30),
    lives: Math.round(num(c.lives, 1, 1, 5)), doubleJump: !!c.doubleJump, coyote: num(c.coyote, 0.1, 0, 0.2), jumpBuffer: num(c.jumpBuffer, 0.12, 0, 0.25),
    gapFrom: num(c.gapFrom, 600, 0, 20000), highFrom: num(c.highFrom, 1400, 0, 20000),
  };
}
/** World size for the current screen. Landscape keeps 960x540. Portrait phones get a NARROWER world (640 wide) as tall as the screen, so the hero is ~1.5x bigger on screen; squarish screens keep 960 wide. */
export function viewWorld(viewW: number, viewH: number) {
  const aspect = viewW > 0 && viewH > 0 && isFinite(viewW) && isFinite(viewH) ? viewH / viewW : 0.5625;
  if (aspect >= 1.2) return { w: 640, h: Math.round(Math.min(1300, Math.max(540, 640 * aspect))) };
  return { w: 960, h: Math.round(Math.min(1100, Math.max(540, 960 * aspect * 0.9))) };
}
export function airTime(cfg: RunnerConfig) { return (2 * cfg.jumpV) / cfg.gravity; }
export function createRunner(cfg: RunnerConfig, rng: Rng, best = 0): RunnerState {
  const s: RunnerState = {
    cfg, rng, time: 0, distance: 0, speed: cfg.startSpeed, y: cfg.groundY, vy: 0, grounded: true, ducking: false, jumpsUsed: 0,
    lives: cfg.lives, invulnerable: 0, over: false, reason: "", coins: 0, score: 0, best,
    obstacles: [], pickups: [], nextX: cfg.playerX + cfg.world.w * 0.9, nextId: 1, milestone: 0,
    input: { jump: false, duck: false }, jumpHeldPrev: false, bufferT: 0, coyoteT: 0,
  };
  const w = typeof window !== "undefined" ? (window as unknown as Record<string, unknown>) : null;
  if (w) { w.__amplifyRunner = s; if (w.__amplifyQaBot) s.qaBot = true; }
  return s;
}
export function setInput(s: RunnerState, input: Partial<{ jump: boolean; duck: boolean }>) {
  if (input.jump !== undefined) s.input.jump = input.jump;
  if (input.duck !== undefined) s.input.duck = input.duck;
}
/** WORLD-space collision box ({ x, w, top, bottom, h, cx }; there is no y). Core use only - never draw with it, use playerRect. */
export function playerBox(s: RunnerState) {
  const h = s.ducking && s.grounded ? s.cfg.duckH : s.cfg.standH;
  const cx = s.distance + s.cfg.playerX;
  return { x: cx - s.cfg.playerW / 2 + 5, w: s.cfg.playerW - 10, top: s.y - h + 6, bottom: s.y, h, cx };
}
/** Screen x of a world-space x. Use for drawing obstacles, pickups. */
export function screenX(s: RunnerState, worldX: number) { return worldX - s.distance; }
/** WORLD-space collision box ({ x, w, top, bottom }; there is no y or h). Core use only - never draw with it, use obstacleView. */
export function obstacleRect(s: RunnerState, o: Obstacle) {
  const g = s.cfg.groundY;
  if (o.kind === "low") return { x: o.x, w: o.w, top: g - o.h, bottom: g };
  if (o.kind === "high") return { x: o.x, w: o.w, top: g - o.h - 55, bottom: g - 55 };
  return { x: o.x, w: o.w, top: g, bottom: g + 400 };
}
/** SCREEN-space rectangles for DRAWING: { x, y, w, h } with a top-left origin and state.distance already removed. */
export function playerRect(s: RunnerState) {
  const b = playerBox(s);
  return { x: b.x - s.distance, y: b.top, w: b.w, h: b.bottom - b.top, feetX: s.cfg.playerX, feetY: s.y, ducking: s.ducking && s.grounded };
}
export function obstacleView(s: RunnerState, o: Obstacle) {
  const r = obstacleRect(s, o);
  return { x: r.x - s.distance, y: r.top, w: r.w, h: r.bottom - r.top, kind: o.kind };
}
export function coinView(s: RunnerState, p: Coin) { return { x: p.x - s.distance, y: p.y, r: 14 }; }
/** Draw a "gap" obstacle as a glacier crevasse ON TOP of finished ground tiles (v = obstacleView(...), bottom = screen-bottom in world units). Never a flat black hole: depth gradient, lit rims, icicle teeth, rising mist. */
export function drawGap(ctx: CanvasRenderingContext2D, v: { x: number; y: number; w: number }, bottom: number, time = 0) {
  const x0 = v.x, x1 = v.x + v.w, y = v.y, depth = Math.max(80, bottom - y), inset = Math.min(v.w * 0.22, 26);
  ctx.save();
  // Tapered, crumbling-lip crevasse: the walls lean inwards and the lips are rounded, so it never reads as a rectangle.
  const trace = () => {
  const path = ctx;
  path.beginPath();
  path.moveTo(x0 - 6, y - 1);
  path.quadraticCurveTo(x0 + 2, y + 10, x0 + inset * 0.6, y + depth * 0.25);
  path.quadraticCurveTo(x0 + inset, y + depth * 0.7, x0 + inset * 1.2, y + depth);
  path.lineTo(x1 - inset * 1.2, y + depth);
  path.quadraticCurveTo(x1 - inset, y + depth * 0.7, x1 - inset * 0.6, y + depth * 0.25);
  path.quadraticCurveTo(x1 - 2, y + 10, x1 + 6, y - 1);
  path.closePath();
  };
  const g = ctx.createLinearGradient(0, y, 0, y + depth);
  g.addColorStop(0, "#2b5063"); g.addColorStop(0.25, "#10242f"); g.addColorStop(1, "#04080c");
  ctx.fillStyle = g; trace(); ctx.fill();
  trace(); ctx.clip();
  // Ice walls: soft side shading and a few teeth that follow the walls.
  const wl = ctx.createLinearGradient(x0, 0, x0 + inset * 2.5, 0);
  wl.addColorStop(0, "rgba(127,183,201,0.35)"); wl.addColorStop(1, "rgba(127,183,201,0)");
  ctx.fillStyle = wl; ctx.fillRect(x0, y, inset * 2.5, depth);
  const wr = ctx.createLinearGradient(x1, 0, x1 - inset * 2.5, 0);
  wr.addColorStop(0, "rgba(127,183,201,0.25)"); wr.addColorStop(1, "rgba(127,183,201,0)");
  ctx.fillStyle = wr; ctx.fillRect(x1 - inset * 2.5, y, inset * 2.5, depth);
  ctx.fillStyle = "#5b93a8";
  const n = Math.max(2, Math.floor(v.w / 42));
  for (let i = 0; i < n; i++) {
    const tx = x0 + inset + ((i + 0.5) * (v.w - inset * 2)) / n, th = 16 + ((i * 37) % 26);
    ctx.beginPath(); ctx.moveTo(tx - 6, y); ctx.quadraticCurveTo(tx - 2, y + th * 0.5, tx, y + th); ctx.quadraticCurveTo(tx + 2, y + th * 0.5, tx + 6, y); ctx.closePath(); ctx.fill();
  }
  for (let i = 0; i < 3; i++) {
    const mx = x0 + (v.w * (i + 0.5)) / 3, my = y + 50 + ((time * 40 + i * 50) % 80), mr = Math.max(14, v.w / 5);
    const mg = ctx.createRadialGradient(mx, my, 0, mx, my, mr);
    const ma = 0.16 + 0.07 * Math.sin(time * 2 + i * 2);
    mg.addColorStop(0, "rgba(127,183,201," + ma.toFixed(3) + ")"); mg.addColorStop(1, "rgba(127,183,201,0)");
    ctx.fillStyle = mg; ctx.beginPath(); ctx.ellipse(mx, my, mr, mr * 0.55, 0, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();
  // Rounded, lit lips (thin strokes, no posts).
  ctx.lineCap = "round"; ctx.lineJoin = "round";
  ctx.strokeStyle = "rgba(207,230,238,0.9)"; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(x0 - 6, y - 1); ctx.quadraticCurveTo(x0 + 2, y + 10, x0 + inset * 0.6, y + depth * 0.25); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(x1 + 6, y - 1); ctx.quadraticCurveTo(x1 - 2, y + 10, x1 - inset * 0.6, y + depth * 0.25); ctx.stroke();
}
function overGap(s: RunnerState, cx: number) { return s.obstacles.some(o => o.kind === "gap" && cx > o.x + 8 && cx < o.x + o.w - 8); }
function spawn(s: RunnerState) {
  const c = s.cfg, r = s.rng, air = airTime(c);
  const v = Math.min(c.maxSpeed, s.speed + 120);
  const pool: ObstacleKind[] = ["low", "low"];
  if (s.nextX > c.gapFrom) pool.push("gap");
  if (s.nextX > c.highFrom) pool.push("high");
  const kind = pool[Math.floor(r() * pool.length)];
  let w: number, h = 0;
  if (kind === "low") { w = 38 + Math.floor(r() * 40); h = 44 + Math.floor(r() * 26); }
  else if (kind === "high") { w = 54 + Math.floor(r() * 50); h = 80; }
  else { w = Math.min(0.5 * air * v, 110 + Math.floor(r() * 120)); }
  const o: Obstacle = { id: s.nextId++, kind, x: s.nextX, w, h, passed: false };
  s.obstacles.push(o);
  // coins: an arc above jumpable obstacles, a ground line under duck obstacles
  const cy = c.groundY;
  if (kind === "high") for (let i = 0; i < 4; i++) s.pickups.push({ id: s.nextId++, x: o.x + (o.w * i) / 3, y: cy - 24, taken: false });
  else for (let i = 0; i < 5; i++) { const t = i / 4; s.pickups.push({ id: s.nextId++, x: o.x + w / 2 + (t - 0.5) * Math.max(120, w + 70), y: cy - 70 - Math.sin(t * Math.PI) * 90, taken: false }); }
  // spacing: enough room to land from a full jump and react again, shrinking a little with difficulty but never below the physics minimum
  const reaction = Math.max(0.3, 0.55 - s.nextX / 40000);
  s.nextX = o.x + w + v * (air + reaction) + Math.floor(r() * 140);
}
/** Advance the world by dt seconds (any dt: it is sliced to 1/120 s). Returns this call's events. */
export function step(s: RunnerState, dt: number): RunnerEvent[] {
  const ev: RunnerEvent[] = [];
  if (s.qaBot && !s.over) autoPlay(s);
  let left = Math.min(0.1, Math.max(0, dt));
  while (left > 1e-9 && !s.over) { const h = Math.min(1 / 120, left); left -= h; sub(s, h, ev); }
  return ev;
}
function sub(s: RunnerState, dt: number, ev: RunnerEvent[]) {
  const c = s.cfg;
  s.time += dt; s.invulnerable = Math.max(0, s.invulnerable - dt);
  s.speed = Math.min(c.maxSpeed, s.speed + c.accel * dt);
  s.distance += s.speed * dt;
  // input: jump press (buffered), release cuts the jump short
  const pressed = s.input.jump && !s.jumpHeldPrev;
  if (pressed) s.bufferT = c.jumpBuffer; else s.bufferT = Math.max(0, s.bufferT - dt);
  if (!s.input.jump && s.jumpHeldPrev && s.vy < -250) s.vy *= 0.5;
  s.jumpHeldPrev = s.input.jump;
  s.coyoteT = s.grounded ? c.coyote : Math.max(0, s.coyoteT - dt);
  const wasDuck = s.ducking;
  s.ducking = s.input.duck && s.grounded;
  if (s.ducking && !wasDuck) ev.push({ type: "duck", x: c.playerX, y: s.y });
  if (!s.input.duck && !s.grounded) s.ducking = false;
  if (s.bufferT > 0) {
    if (s.grounded || s.coyoteT > 0) { s.vy = -c.jumpV; s.grounded = false; s.coyoteT = 0; s.bufferT = 0; s.jumpsUsed = 1; ev.push({ type: "jump", x: c.playerX, y: s.y }); }
    else if (c.doubleJump && s.jumpsUsed < 2) { s.vy = -c.jumpV * 0.9; s.jumpsUsed = 2; s.bufferT = 0; ev.push({ type: "doubleJump", x: c.playerX, y: s.y }); }
  }
  // gravity and ground
  s.vy += c.gravity * dt; s.y += s.vy * dt;
  const cx = s.distance + c.playerX;
  if (s.y >= c.groundY && s.y < c.groundY + 30 && !overGap(s, cx)) {
    if (!s.grounded) ev.push({ type: "land", x: c.playerX, y: c.groundY, n: Math.min(1, s.vy / 1200) });
    s.y = c.groundY; s.vy = 0; s.grounded = true; s.jumpsUsed = 0;
  } else if (s.y > c.groundY) s.grounded = false;
  if (s.y > c.groundY + 260) return die(s, ev, "fall");
  // spawn and cleanup
  while (s.nextX < s.distance + c.world.w * 1.6) spawn(s);
  s.obstacles = s.obstacles.filter(o => o.x + o.w > s.distance - 200);
  s.pickups = s.pickups.filter(p => p.x > s.distance - 200 && !p.taken);
  // collisions
  const b = playerBox(s);
  for (const o of s.obstacles) {
    if (!o.passed && o.x + o.w < b.x) o.passed = true;
    if (o.kind === "gap") continue;
    const r = obstacleRect(s, o);
    if (b.x < r.x + r.w - 4 && b.x + b.w > r.x + 4 && b.top < r.bottom && b.bottom > r.top && s.invulnerable <= 0) {
      s.lives -= 1; ev.push({ type: "hit", x: c.playerX, y: s.y - b.h / 2 });
      if (s.lives <= 0) return die(s, ev, "hit");
      s.invulnerable = 1.4;
    }
  }
  for (const p of s.pickups) if (!p.taken && Math.abs(p.x - b.cx) < b.w / 2 + 14 && p.y > b.top - 14 && p.y < b.bottom + 14) { p.taken = true; s.coins += 1; ev.push({ type: "coin", x: c.playerX, y: p.y, n: s.coins }); }
  s.score = Math.floor(s.distance / 10) + s.coins * 10;
  const m = Math.floor(s.distance / 1000);
  if (m > s.milestone) { s.milestone = m; ev.push({ type: "milestone", x: c.playerX, y: s.y, n: m }); }
}
function die(s: RunnerState, ev: RunnerEvent[], reason: "hit" | "fall") {
  s.over = true; s.reason = reason; s.score = Math.floor(s.distance / 10) + s.coins * 10; if (s.score > s.best) s.best = s.score;
  ev.push({ type: "death", x: s.cfg.playerX, y: s.y });
}
/** Reference bot (also the QA player): looks ahead and jumps or ducks. skill 0..1 = reaction quality. */
export function autoPlay(s: RunnerState) {
  const c = s.cfg, b = playerBox(s), v = s.speed, air = airTime(c);
  let jump = false, duck = false;
  for (const o of s.obstacles) {
    const front = o.x - b.cx, back = o.x + o.w - b.cx;
    if (back < -b.w) continue;
    if (o.kind === "high") { if (front < 150 + v * 0.1 && back > -b.w) duck = true; if (front > 150 + v * 0.1) break; continue; }
    const lead = v * air * 0.5 - o.w * 0.5;
    if (front <= Math.max(10, lead) && back > 0) { jump = true; break; }
    if (front > lead + 40) break;
  }
  setInput(s, { jump, duck });
}
export function simulate(cfg: RunnerConfig, rng: Rng, seconds: number, bot = true) {
  const s = createRunner(cfg, rng); let t = 0;
  while (!s.over && t < seconds) { if (bot) autoPlay(s); step(s, 1 / 60); t += 1 / 60; }
  return { over: s.over, reason: s.reason, distance: Math.round(s.distance), coins: s.coins, score: s.score, time: +t.toFixed(1) };
}
`;
export const RUNNER_GUIDANCE = `RUNNER TEMPLATE (LOCKED CORE). The file ${RUNNER_CORE_PATH} ALREADY EXISTS and is tested: do NOT output, edit or reimplement it - import from "./runner".
API: makeRunnerConfig({ world (use viewWorld(innerWidth, innerHeight)), groundY, playerX, gravity, jumpV, startSpeed, maxSpeed, accel, lives, doubleJump }) -> cfg · createRunner(cfg, rng, best) -> state · setInput(state, { jump?, duck? }) (hold jump = higher jump, release early = short hop; jump presses are buffered and coyote time is built in) · step(state, dt) -> events [{ type: "jump"|"doubleJump"|"land"|"coin"|"hit"|"death"|"milestone"|"duck", x, y, n? }] (call once per frame with the real dt; it slices to 1/120 s) · DRAW ONLY with the screen-space helpers (they return pixels of the world: x already has state.distance removed, y points down, top-left origin - never subtract the distance again): playerRect(state) -> { x, y, w, h, feetX, feetY, ducking } (the hero's collision box and where its feet are: draw the hero sprite with its feet at feetX/feetY and at least h tall) · obstacleView(state, o) -> { x, y, w, h, kind } for every o of state.obstacles ("low" = jump over, "high" = hanging bar, DUCK under it, "gap" = pit in the ground, jump across: for a gap x..x+w is the open pit and y is the ground line) · coinView(state, p) -> { x, y, r } for every p of state.pickups. playerBox, obstacleRect and screenX are the WORLD-space collision helpers used inside the core ({ x, w, top, bottom } - they have no y or h): never draw with them, never cast their result to any to read other fields. Event x/y are screen positions (use them for dust, popups and shake) · state.obstacles, state.pickups, state.speed, state.distance, state.score, state.coins, state.lives, state.invulnerable, state.over, state.reason, state.best · drawGap(ctx, obstacleView(state, o), screenBottomInWorldUnits, timeSeconds) draws a "gap" as a glacier crevasse (call it after the ground tiles are drawn, for every gap view) · autoPlay(state) for a demo/attract mode.
Call step(state, dt) exactly once per animation frame with the real frame time (never a fixed dt, never skip frames) and only call setInput from pointer/key events (down = true, up = false), never every frame. The playtest flies the run with the reference autopilot, so a game that bypasses step() or overwrites input is reported as broken. Pass gameRandom from "@amplify/game/2d" as rng. The core guarantees fairness (spacing always leaves room to land and react, gaps never wider than half a jump) - do NOT add your own obstacles or change speeds.
MILESTONE TEXT: on the 'milestone' event show the distance label SMALL near the top-centre (under the HUD, never mid-screen over the track) and fade it out within 1.2 s (alpha = 1 - t/1.2); never leave it up while obstacles are on screen.
YOUR JOB (theme, art, feel - not rules): title screen with Start; one-thumb controls: tap anywhere / Space / Up = jump (hold for height), a big DUCK button bottom-left on touch (plus Down / S on keyboard) that sets input.duck while held; HUD with score, coins and best; game over with score, best (localStorage), Retry button. Draw from the state every frame with requestAnimationFrame: 3-4 parallax background layers (scroll at 0.1x-0.6x of state.distance), ground tiles (leave the real gaps open), a player with run/jump/duck/hit poses (draw each frame from a few baked offscreen-canvas sprites, never ctx.filter or shadowBlur), obstacles that LOOK like their kind (low = rocks/stumps/crates, high = banner bar/branch/beam at the right height, gap = draw the ground tiles in FULL, then call drawGap for every gap - never leave a flat black hole), coins with a spin, dust puffs on land, screen shake and a short slow-down on hit, milestone popups every 1000 m, speed lines when fast. Use createJuice/sfx from the runtime for hit-stop, shake, rising coin pitch. Create every run with makeRunnerConfig({ world: viewWorld(innerWidth, innerHeight) }) - landscape stays 960x540, portrait phones get a narrower 640-wide world as tall as the screen so the hero is big enough to read; decide it when a run starts and never change it mid-run. Never hard-code 960 or 540: read state.cfg.world everywhere you draw. Size the canvas to the full available width at the world aspect ratio with devicePixelRatio (cap 2), centred vertically; the playtest warns when the hero is shorter than 44 css px on a portrait phone. Obstacles are the most important thing on screen: give each one a light rim or glow in a colour that contrasts with the backdrop (bone/ember on dark art) and a contact shadow, and make "low" obstacles at least as tall as half the hero. Draw the backdrop cover-fit (scale = max(world.w/imgW, world.h/imgH), anchored so the horizon sits just above groundY) and fill any extra height above it with a sky gradient - never stretch the art. Anchor the HUD to the screen edges and make the DUCK and jump areas large: the DUCK button is at least 72x72 px with a solid dark fill (alpha >= 0.6), a 2 px ember border and a clear label, placed over the ground strip below the runner's feet, never over the sky or the lane where obstacles arrive. No translucent circle, halo or box behind the player (it reads as a debug hitbox) - use only a soft elliptical ground shadow under the feet. Dark Nordic look unless the brief says otherwise. All UI text in English.`;
