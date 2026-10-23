export const TD_CORE_PATH = "src/game/td.ts";
export const TD_SHELL_PATH = "src/game/TdShell.tsx";

/** Locked, tested tower-defense maths: path walking, waves, targeting, damage, economy, saving and a balance bot. */
export const TD_CORE_SOURCE = String.raw`// AMPLIFY TOWER DEFENSE CORE - LOCKED. Import it, never edit or rewrite it.
export type Pt = { x: number; y: number };
export type TowerType = {
  id: string; name: string; cost: number;
  /** Radius in world units. */
  range: number;
  /** Damage per shot before armor. */
  damage: number;
  /** Shots per second. */
  rate: number;
  /** Splash radius in world units (area damage around the target). */
  splash?: number;
  /** Slows the target: speed is multiplied by factor (0-1) for secs. */
  slow?: { factor: number; secs: number };
  target?: "first" | "strong" | "close";
  maxLevel?: number;
};
export type EnemyType = {
  id: string; name: string; hp: number;
  /** World units per second. */
  speed: number;
  /** Gold for a kill. */
  reward: number;
  /** Lives lost when it reaches the end (default 1). */
  damage?: number;
  /** 0-0.8, fraction of every hit that is blocked. */
  armor?: number;
  boss?: boolean;
};
export type WaveGroup = { enemy: string; count: number; gap: number; delay?: number };
export type ConfigInput = {
  world?: { w: number; h: number };
  /** true on a portrait phone: the whole map is turned 90 degrees (world 960x540 becomes 540x960) so the field fills a tall screen. Pass isPortraitScreen(). */
  portrait?: boolean;
  path: Pt[]; slots: Pt[]; towers: TowerType[]; enemies: EnemyType[];
  waves?: WaveGroup[][]; waveCount?: number;
  lives?: number; startGold?: number; sellRatio?: number; waveBonus?: number; hpGrowth?: number;
};
export type Config = Required<Omit<ConfigInput, "waves" | "waveCount">> & { waves: WaveGroup[][]; pathLen: number; segs: number[] };
export type Enemy = { id: number; type: string; hp: number; maxHp: number; dist: number; slowUntil: number; slowFactor: number };
export type Tower = { id: number; type: string; slot: number; level: number; cooldown: number; kills: number; spent: number };
export type State = {
  v: 1; gold: number; lives: number;
  /** Index of the next wave to start (0-based). */
  wave: number; running: boolean; t: number; waveClock: number; nextId: number;
  enemies: Enemy[]; towers: Tower[]; queue: { at: number; enemy: string; hpMul: number }[];
  kills: number; leaked: number; won: boolean; lost: boolean;
};
export type GameEvent =
  | { type: "spawn"; enemy: number }
  | { type: "shot"; tower: number; enemy: number; x: number; y: number; from: Pt; kind: string }
  | { type: "hit"; enemy: number; x: number; y: number; amount: number }
  | { type: "kill"; enemy: number; x: number; y: number; reward: number; boss: boolean }
  | { type: "leak"; enemy: number; lives: number }
  | { type: "waveStart"; wave: number }
  | { type: "waveClear"; wave: number; bonus: number }
  | { type: "won" } | { type: "lost" };

const num = (v: unknown, d: number) => (typeof v === "number" && isFinite(v) ? v : d);
const dist2 = (a: Pt, b: Pt) => (a.x - b.x) * (a.x - b.x) + (a.y - b.y) * (a.y - b.y);
function pointSegDist(p: Pt, a: Pt, b: Pt) {
  const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}
/** Distance from a point to the enemy path. */
export function distToPath(path: Pt[], p: Pt) {
  let best = Infinity;
  for (let i = 0; i < path.length - 1; i++) best = Math.min(best, pointSegDist(p, path[i], path[i + 1]));
  return best;
}
/** Builds a deterministic wave list that ramps up, mixes the previous enemy type in, and ends on a boss. */
export function makeWaves(enemies: EnemyType[], count: number): WaveGroup[][] {
  const normal = enemies.filter(e => !e.boss), boss = enemies.find(e => e.boss);
  const waves: WaveGroup[][] = [];
  for (let i = 0; i < count; i++) {
    const tier = Math.min(normal.length - 1, Math.floor((i * normal.length) / Math.max(1, count - 1)));
    const main = normal[tier], prev = normal[Math.max(0, tier - 1)];
    const n = 6 + Math.floor(i * 1.4);
    const w: WaveGroup[] = [{ enemy: main.id, count: n, gap: Math.max(0.35, 1.1 - i * 0.03) }];
    if (prev.id !== main.id && i % 2 === 1) w.push({ enemy: prev.id, count: Math.ceil(n / 2), gap: 0.7, delay: 2 });
    if (boss && ((i + 1) % 5 === 0 || i === count - 1)) w.push({ enemy: boss.id, count: i === count - 1 ? 2 : 1, gap: 4, delay: 6 });
    waves.push(w);
  }
  return waves;
}
/** True when the screen is taller than wide (phone held upright). Read once when creating the config. */
export function isPortraitScreen(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(orientation: portrait)").matches;
}
export function makeConfig(c0: ConfigInput): Config {
  let c = c0;
  if (c0.portrait) {
    const w0 = c0.world ?? { w: 960, h: 540 };
    const rot = (q: Pt): Pt => ({ x: w0.h - q.y, y: q.x });
    c = { ...c0, world: { w: w0.h, h: w0.w }, path: c0.path.map(rot), slots: c0.slots.map(rot) };
  }
  const path = c.path.slice();
  if (path.length < 2) throw new Error("path needs at least 2 points");
  const segs: number[] = []; let pathLen = 0;
  for (let i = 0; i < path.length - 1; i++) { const l = Math.hypot(path[i + 1].x - path[i].x, path[i + 1].y - path[i].y); segs.push(l); pathLen += l; }
  // A build slot must never sit on the road: drop slots closer than 26 units to it, and keep slots at least 56 units apart so plinths never overlap.
  const slots: Pt[] = [];
  for (const s of c.slots) {
    if (distToPath(path, s) < 26) continue;
    if (slots.some(o => dist2(o, s) < 56 * 56)) continue;
    slots.push({ x: s.x, y: s.y });
  }
  const waveCount = Math.max(1, Math.floor(num(c.waveCount, 20)));
  return {
    world: c.world ?? { w: 960, h: 540 }, path, slots, towers: c.towers, enemies: c.enemies,
    waves: c.waves && c.waves.length ? c.waves : makeWaves(c.enemies, waveCount),
    lives: num(c.lives, 20), startGold: num(c.startGold, 200), sellRatio: num(c.sellRatio, 0.7),
    waveBonus: num(c.waveBonus, 40), hpGrowth: num(c.hpGrowth, 0.07), pathLen, segs,
  };
}
export function createState(cfg: Config): State {
  return { v: 1, gold: cfg.startGold, lives: cfg.lives, wave: 0, running: false, t: 0, waveClock: 0, nextId: 1, enemies: [], towers: [], queue: [], kills: 0, leaked: 0, won: false, lost: false };
}
export const towerType = (cfg: Config, id: string) => cfg.towers.find(t => t.id === id);
export const enemyType = (cfg: Config, id: string) => cfg.enemies.find(e => e.id === id);
export function maxLevel(cfg: Config, t: Tower) { return towerType(cfg, t.type)?.maxLevel ?? 3; }
/** Effective stats of a placed tower (level 0 = base). */
export function towerStats(cfg: Config, t: Tower) {
  const ty = towerType(cfg, t.type)!, L = t.level;
  return { damage: ty.damage * (1 + 0.6 * L), range: ty.range * (1 + 0.07 * L), rate: ty.rate * (1 + 0.1 * L), splash: ty.splash ? ty.splash * (1 + 0.1 * L) : 0, slow: ty.slow ?? null };
}
export function upgradeCost(cfg: Config, t: Tower): number | null {
  if (t.level >= maxLevel(cfg, t)) return null;
  return Math.round(towerType(cfg, t.type)!.cost * 0.75 * (t.level + 1));
}
export function sellValue(cfg: Config, t: Tower) { return Math.floor(t.spent * cfg.sellRatio); }
export const towerAt = (s: State, slot: number) => s.towers.find(t => t.slot === slot) ?? null;
export function placeTower(cfg: Config, s: State, slot: number, typeId: string): { ok: boolean; reason?: string } {
  const ty = towerType(cfg, typeId);
  if (!ty) return { ok: false, reason: "unknown tower" };
  if (slot < 0 || slot >= cfg.slots.length) return { ok: false, reason: "no such slot" };
  if (towerAt(s, slot)) return { ok: false, reason: "slot taken" };
  if (s.gold < ty.cost) return { ok: false, reason: "not enough gold" };
  s.gold -= ty.cost; s.towers.push({ id: s.nextId++, type: typeId, slot, level: 0, cooldown: 0, kills: 0, spent: ty.cost });
  return { ok: true };
}
export function upgradeTower(cfg: Config, s: State, towerId: number): { ok: boolean; reason?: string } {
  const t = s.towers.find(x => x.id === towerId); if (!t) return { ok: false, reason: "no tower" };
  const c = upgradeCost(cfg, t); if (c === null) return { ok: false, reason: "max level" };
  if (s.gold < c) return { ok: false, reason: "not enough gold" };
  s.gold -= c; t.spent += c; t.level++; return { ok: true };
}
export function sellTower(cfg: Config, s: State, towerId: number): { ok: boolean; gold: number } {
  const i = s.towers.findIndex(x => x.id === towerId); if (i < 0) return { ok: false, gold: 0 };
  const g = sellValue(cfg, s.towers[i]); s.gold += g; s.towers.splice(i, 1); return { ok: true, gold: g };
}
/** World position (and heading in radians) of a distance along the path. */
export function posAt(cfg: Config, d: number): Pt & { angle: number } {
  let left = Math.max(0, Math.min(d, cfg.pathLen));
  for (let i = 0; i < cfg.segs.length; i++) {
    if (left <= cfg.segs[i] || i === cfg.segs.length - 1) {
      const a = cfg.path[i], b = cfg.path[i + 1], f = cfg.segs[i] === 0 ? 0 : Math.min(1, left / cfg.segs[i]);
      return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, angle: Math.atan2(b.y - a.y, b.x - a.x) };
    }
    left -= cfg.segs[i];
  }
  const e = cfg.path[cfg.path.length - 1]; return { x: e.x, y: e.y, angle: 0 };
}
export const enemyPos = (cfg: Config, e: Enemy) => posAt(cfg, e.dist);
export const towerPos = (cfg: Config, t: Tower) => cfg.slots[t.slot];
export function waveInfo(cfg: Config, index: number) {
  const groups = cfg.waves[index] ?? []; let count = 0, hp = 0, boss = false;
  for (const g of groups) { const ty = enemyType(cfg, g.enemy); if (!ty) continue; count += g.count; hp += g.count * ty.hp * (1 + cfg.hpGrowth * index); boss = boss || !!ty.boss; }
  return { count, hp: Math.round(hp), boss };
}
/** One source of truth for wave wording so the HUD and the button never disagree: n is the wave being fought (or about to start), 1-based. */
export function waveLabel(cfg: Config, s: State) {
  const total = cfg.waves.length, n = Math.min(total, s.wave + 1);
  const ni = s.running ? s.wave + 1 : s.wave, next = ni < total ? waveInfo(cfg, ni) : null;
  return { n, total, next, nextText: next ? "Next: " + next.count + " raiders" + (next.boss ? " + boss" : "") : "Final wave", hud: "WAVE " + n + "/" + total, button: s.won ? "Victory" : s.lost ? "Defeated" : s.running ? "Wave " + n + " in progress" : "Start wave " + n };
}
/** Starts the next wave. Returns false if a wave is running or the game is over. */
export function startWave(cfg: Config, s: State): boolean {
  if (s.running || s.won || s.lost || s.wave >= cfg.waves.length) return false;
  const hpMul = 1 + cfg.hpGrowth * s.wave; s.queue = [];
  for (const g of cfg.waves[s.wave]) for (let i = 0; i < g.count; i++) s.queue.push({ at: (g.delay ?? 0) + i * g.gap, enemy: g.enemy, hpMul });
  s.queue.sort((a, b) => a.at - b.at); s.waveClock = 0; s.running = true; return true;
}
function pickTarget(cfg: Config, s: State, t: Tower, range: number): Enemy | null {
  const ty = towerType(cfg, t.type)!, p = cfg.slots[t.slot], r2 = range * range;
  let best: Enemy | null = null, score = -Infinity;
  for (const e of s.enemies) {
    const q = enemyPos(cfg, e), d2 = dist2(p, q); if (d2 > r2) continue;
    const sc = ty.target === "strong" ? e.hp : ty.target === "close" ? -d2 : e.dist;
    if (sc > score) { score = sc; best = e; }
  }
  return best;
}
function hurt(cfg: Config, s: State, e: Enemy, dmg: number, by: Tower | null, ev: GameEvent[]) {
  const et = enemyType(cfg, e.type)!, real = Math.max(1, dmg * (1 - Math.min(0.8, et.armor ?? 0)));
  e.hp -= real; const p = enemyPos(cfg, e);
  ev.push({ type: "hit", enemy: e.id, x: p.x, y: p.y, amount: real });
  if (e.hp <= 0) {
    s.gold += et.reward; s.kills++; if (by) by.kills++;
    ev.push({ type: "kill", enemy: e.id, x: p.x, y: p.y, reward: et.reward, boss: !!et.boss });
  }
}
function step(cfg: Config, s: State, dt: number, ev: GameEvent[]) {
  s.t += dt;
  if (s.running) {
    s.waveClock += dt;
    while (s.queue.length && s.queue[0].at <= s.waveClock) {
      const q = s.queue.shift()!, ty = enemyType(cfg, q.enemy); if (!ty) continue;
      const e: Enemy = { id: s.nextId++, type: q.enemy, hp: ty.hp * q.hpMul, maxHp: ty.hp * q.hpMul, dist: 0, slowUntil: 0, slowFactor: 1 };
      s.enemies.push(e); ev.push({ type: "spawn", enemy: e.id });
    }
  }
  for (const e of s.enemies) {
    if (e.hp <= 0) continue;
    const ty = enemyType(cfg, e.type)!, f = e.slowUntil > s.t ? e.slowFactor : 1;
    e.dist += ty.speed * f * dt;
    if (e.dist >= cfg.pathLen) {
      const dmg = ty.damage ?? 1; s.lives = Math.max(0, s.lives - dmg); s.leaked++; e.hp = 0;
      ev.push({ type: "leak", enemy: e.id, lives: s.lives });
      if (s.lives <= 0 && !s.lost) { s.lost = true; s.running = false; ev.push({ type: "lost" }); }
    }
  }
  for (const t of s.towers) {
    t.cooldown -= dt; if (t.cooldown > 0 || s.lost) continue;
    const st = towerStats(cfg, t), target = pickTarget(cfg, s, t, st.range);
    if (!target) { t.cooldown = 0; continue; }
    t.cooldown += 1 / st.rate; if (t.cooldown < 0) t.cooldown = 0;
    const tp = enemyPos(cfg, target);
    ev.push({ type: "shot", tower: t.id, enemy: target.id, x: tp.x, y: tp.y, from: cfg.slots[t.slot], kind: t.type });
    if (st.splash) { for (const e of s.enemies) if (e.hp > 0 && dist2(enemyPos(cfg, e), tp) <= st.splash * st.splash) hurt(cfg, s, e, st.damage, t, ev); }
    else hurt(cfg, s, target, st.damage, t, ev);
    if (st.slow) { for (const e of s.enemies) if (e.hp > 0 && (e === target || (st.splash && dist2(enemyPos(cfg, e), tp) <= st.splash * st.splash))) { e.slowUntil = s.t + st.slow.secs; e.slowFactor = st.slow.factor; } }
  }
  s.enemies = s.enemies.filter(e => e.hp > 0);
  if (s.running && !s.queue.length && !s.enemies.length) {
    s.running = false; const cleared = s.wave; s.wave++;
    const bonus = Math.round(cfg.waveBonus * (1 + cleared * 0.05)); s.gold += bonus;
    ev.push({ type: "waveClear", wave: cleared, bonus });
    if (s.wave >= cfg.waves.length) { s.won = true; ev.push({ type: "won" }); }
  }
}
/** Advance the game by dt seconds (call every frame; multiply dt by 2 or 3 for fast-forward). Returns the events to animate. */
export function tick(cfg: Config, s: State, dt: number): GameEvent[] {
  const ev: GameEvent[] = []; if (s.won || s.lost) return ev;
  let left = Math.max(0, Math.min(dt, 1));
  while (left > 1e-9) { const h = Math.min(0.05, left); step(cfg, s, h, ev); left -= h; if (s.won || s.lost) break; }
  return ev;
}
/** Path length (in world units) a tower of this type would cover from a slot: higher is a better spot. */
export function slotCoverage(cfg: Config, slot: number, range: number) {
  let n = 0; const p = cfg.slots[slot];
  for (let d = 0; d <= cfg.pathLen; d += 8) { const q = posAt(cfg, d); if (dist2(p, q) <= range * range) n++; }
  return n * 8;
}
/** Save between waves: only towers, gold, lives and wave number are stored (a running wave is restarted). */
export function serialize(s: State) {
  return JSON.stringify({ v: 1, gold: s.gold, lives: s.lives, wave: s.wave, towers: s.towers.map(t => ({ type: t.type, slot: t.slot, level: t.level, spent: t.spent })) });
}
export function restore(cfg: Config, raw: string | null | undefined): State | null {
  try {
    if (!raw) return null; const o = JSON.parse(raw); if (!o || o.v !== 1) return null;
    const s = createState(cfg); s.gold = num(o.gold, s.gold); s.lives = num(o.lives, s.lives); s.wave = Math.min(cfg.waves.length - 1, Math.max(0, num(o.wave, 0)));
    for (const t of Array.isArray(o.towers) ? o.towers : []) {
      if (!towerType(cfg, t.type) || t.slot < 0 || t.slot >= cfg.slots.length || towerAt(s, t.slot)) continue;
      s.towers.push({ id: s.nextId++, type: t.type, slot: t.slot, level: Math.max(0, Math.min(5, num(t.level, 0))), cooldown: 0, kills: 0, spent: num(t.spent, towerType(cfg, t.type)!.cost) });
    }
    return s;
  } catch { return null; }
}
/** Greedy balance bot: builds on the best-covering slots, upgrades with spare gold, plays every wave. Used by the QA to prove a config is winnable. */
// ---- rendering helpers (browser only; the maths above never touches the DOM) ----
/** Canvas pixel ratio capped for phones: 1 on low-end/touch, 1.5 max elsewhere. Using the raw devicePixelRatio (2-3 on phones) multiplies fill cost 4-9x. */
export function canvasDpr(max = 1.5): number {
  if (typeof window === "undefined") return 1;
  const r = window.devicePixelRatio || 1;
  const touch = typeof matchMedia === "function" && matchMedia("(pointer:coarse)").matches;
  return Math.max(1, Math.min(touch ? 1.25 : max, r));
}
/** Pre-render an image once at its final draw size (optionally with a coloured outline) so each frame is ONE small drawImage instead of rescaling a big sprite or drawing it 5 times. */
export function bakeSprite(img: CanvasImageSource & { width: number; height: number }, w: number, h: number, outline?: string): HTMLCanvasElement | null {
  if (typeof document === "undefined" || !img || !img.width) return null;
  const pad = outline ? 3 : 0, k = Math.min(2, canvasDpr(2));
  const c = document.createElement("canvas"); c.width = Math.ceil((w + pad * 2) * k); c.height = Math.ceil((h + pad * 2) * k);
  const g = c.getContext("2d"); if (!g) return null;
  g.scale(k, k);
  if (outline) {
    const t = document.createElement("canvas"); t.width = c.width; t.height = c.height;
    const tg = t.getContext("2d")!; tg.scale(k, k); tg.drawImage(img, pad, pad, w, h);
    tg.globalCompositeOperation = "source-in"; tg.fillStyle = outline; tg.fillRect(0, 0, w + pad * 2, h + pad * 2);
    g.globalAlpha = 0.6;
    for (const [ox, oy] of [[-1.5, 0], [1.5, 0], [0, -1.5], [0, 1.5]]) g.drawImage(t, 0, 0, t.width, t.height, ox, oy, w + pad * 2, h + pad * 2);
    g.globalAlpha = 1;
  }
  g.drawImage(img, pad, pad, w, h);
  return c;
}
// ---- game feel (pure maths; the sound part is browser-only and silent in node) ----
/** Trauma shake + hit-stop. Call on(ev) for every core event, then dt = j.step(dt) before tick(), and offset the canvas by j.shake(maxPx). */
export function createJuice() {
  let trauma = 0, freeze = 0;
  return {
    on(ev: { type: string; boss?: boolean }) {
      if (ev.type === "kill") { freeze = Math.max(freeze, ev.boss ? 0.09 : 0.05); trauma = Math.min(1, trauma + (ev.boss ? 0.7 : 0.08)); }
      else if (ev.type === "leak") trauma = Math.min(1, trauma + 0.5);
      else if (ev.type === "waveClear") trauma = Math.min(1, trauma + 0.12);
    },
    /** Returns the dt to simulate: 0 while a hit-stop freeze runs (60-90 ms), else dt. */
    step(dt: number) { trauma = Math.max(0, trauma - dt * 1.6); if (freeze > 0) { freeze -= dt; return 0; } return dt; },
    shake(maxPx = 10) { const k = trauma * trauma * maxPx; return { x: (Math.random() - 0.5) * 2 * k, y: (Math.random() - 0.5) * 2 * k }; },
    get trauma() { return trauma; },
    get frozen() { return freeze > 0; },
  };
}
const SFX_KINDS: Record<string, { f: number; d: number; type: OscillatorType; slide: number }[]> = {
  shot: [{ f: 520, d: 0.07, type: "triangle", slide: -200 }, { f: 1040, d: 0.04, type: "square", slide: -400 }],
  hit: [{ f: 200, d: 0.06, type: "sawtooth", slide: -90 }],
  kill: [{ f: 330, d: 0.14, type: "triangle", slide: 220 }, { f: 165, d: 0.18, type: "sine", slide: -60 }],
  build: [{ f: 180, d: 0.12, type: "square", slide: 60 }, { f: 360, d: 0.1, type: "triangle", slide: 120 }],
  leak: [{ f: 140, d: 0.3, type: "sawtooth", slide: -90 }, { f: 70, d: 0.34, type: "sine", slide: -20 }],
  wave: [{ f: 262, d: 0.18, type: "triangle", slide: 0 }, { f: 392, d: 0.26, type: "triangle", slide: 0 }],
};
/** Tiny synth: every sound is 1-2 layered voices with random pitch jitter, quiet by default. Call unlock() from the first tap. Silent in node. */
export function createSfx(volume = 0.12) {
  let ctx: AudioContext | null = null, muted = false;
  return {
    unlock() { if (typeof window === "undefined" || ctx) return; const A = (window as any).AudioContext || (window as any).webkitAudioContext; if (A) ctx = new A(); if (ctx && ctx.state === "suspended") ctx.resume(); },
    set muted(v: boolean) { muted = v; }, get muted() { return muted; },
    play(kind: string) {
      const voices = SFX_KINDS[kind]; if (!ctx || muted || !voices) return;
      const t0 = ctx.currentTime, jitter = 0.92 + Math.random() * 0.16;
      for (const v of voices) {
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.type = v.type; o.frequency.setValueAtTime(v.f * jitter, t0); o.frequency.linearRampToValueAtTime(Math.max(30, v.f * jitter + v.slide), t0 + v.d);
        g.gain.setValueAtTime(volume, t0); g.gain.exponentialRampToValueAtTime(0.0001, t0 + v.d);
        o.connect(g); g.connect(ctx.destination); o.start(t0); o.stop(t0 + v.d + 0.02);
      }
    },
  };
}
// ---- guaranteed-readable drawing helpers (plain canvas 2D, no DOM lookups, cheap per frame) ----
/** Draws a tower 66 units tall (+6 per level) on a plinth centred at (x, y): stone body, glowing rune crystal in color, level pips, optional cooldown flash. Use it for every tower so they are always big and readable. */
export function drawTower(g: CanvasRenderingContext2D, x: number, y: number, color: string, level = 0, opts: { flash?: number; time?: number } = {}) {
  const h = 66 + level * 6, w = 34 + level * 3, t = opts.time ?? 0, pulse = 0.6 + 0.4 * Math.sin(t * 4 + x);
  g.save();
  g.fillStyle = "rgba(0,0,0,0.45)"; g.beginPath(); g.ellipse(x, y + 4, w * 0.62, 9, 0, 0, 7); g.fill();
  g.fillStyle = "#2c372d"; g.strokeStyle = "#0b0f0b"; g.lineWidth = 3;
  g.beginPath(); g.moveTo(x - w / 2, y + 2); g.lineTo(x - w * 0.34, y - h * 0.62); g.lineTo(x + w * 0.34, y - h * 0.62); g.lineTo(x + w / 2, y + 2); g.closePath(); g.fill(); g.stroke();
  g.fillStyle = "#4f5f4e"; g.fillRect(x - w * 0.34, y - h * 0.62, w * 0.68, 7);
  g.strokeStyle = color; g.lineWidth = 2.5; g.globalAlpha = 0.9;
  g.beginPath(); g.moveTo(x, y - h * 0.5); g.lineTo(x, y - h * 0.12); g.moveTo(x - 7, y - h * 0.4); g.lineTo(x + 7, y - h * 0.22); g.stroke();
  g.globalAlpha = 0.28 + 0.22 * pulse + (opts.flash ?? 0) * 0.4; g.fillStyle = color; g.beginPath(); g.arc(x, y - h * 0.86, 22, 0, 7); g.fill();
  g.globalAlpha = 1; g.fillStyle = color; g.strokeStyle = "#0b0f0b"; g.lineWidth = 2.5;
  g.beginPath(); g.moveTo(x, y - h); g.lineTo(x + 12, y - h * 0.8); g.lineTo(x, y - h * 0.62); g.lineTo(x - 12, y - h * 0.8); g.closePath(); g.fill(); g.stroke();
  for (let i = 0; i <= level; i++) { g.fillStyle = "#c9a24b"; g.strokeStyle = "#0b0f0b"; g.lineWidth = 1; g.fillRect(x - 5 * (level + 1) + i * 10 + 1, y + 10, 8, 6); g.strokeRect(x - 5 * (level + 1) + i * 10 + 1, y + 10, 8, 6); }
  g.restore();
}
/** Range ring + soft fill for the selected plinth/tower, strong enough to read on dark rock. */
export function drawRange(g: CanvasRenderingContext2D, x: number, y: number, r: number, color = "#7FB7C9") {
  g.save(); g.fillStyle = color; g.globalAlpha = 0.14; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill();
  g.globalAlpha = 0.9; g.strokeStyle = color; g.lineWidth = 2.5; g.setLineDash([10, 6]); g.stroke(); g.restore();
}


/** Build plinth: bright rim + carved rune ring that reads on dark rock. selected=true adds a pulsing gold halo and a corner cancel cross; empty plinths are drawn brighter than the ground. */
export function drawPlinth(g: CanvasRenderingContext2D, x: number, y: number, opts: { selected?: boolean; time?: number; r?: number } = {}) {
  const r = opts.r ?? 28, t = opts.time ?? 0;
  g.save();
  g.beginPath(); g.arc(x, y, r + 4, 0, Math.PI * 2); g.fillStyle = "rgba(10,14,10,.8)"; g.fill();
  g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fillStyle = "#5b6558"; g.fill();
  g.lineWidth = 4; g.strokeStyle = opts.selected ? "#C9A24B" : "#E8E1D1"; g.stroke();
  g.beginPath(); g.arc(x, y, r * 0.62, 0, Math.PI * 2); g.lineWidth = 3; g.strokeStyle = opts.selected ? "#E0622A" : "#C9A24B"; g.stroke();
  for (let k = 0; k < 4; k++) { const a = k * Math.PI / 2 + Math.PI / 4; g.beginPath(); g.moveTo(x + Math.cos(a) * r * 0.62, y + Math.sin(a) * r * 0.62); g.lineTo(x + Math.cos(a) * r * 0.9, y + Math.sin(a) * r * 0.9); g.stroke(); }
  if (opts.selected) {
    const pulse = 0.5 + 0.5 * Math.sin(t * 5);
    g.beginPath(); g.arc(x, y, r + 8 + pulse * 5, 0, Math.PI * 2); g.lineWidth = 3; g.strokeStyle = "rgba(201,162,75," + (0.55 + pulse * 0.4).toFixed(2) + ")"; g.stroke();
  }
  g.restore();
}
/** Enemy health bar: w x 8 units, dark backing, green to red by fraction, never thinner than 8 units so it reads on a phone. */
export function drawHpBar(g: CanvasRenderingContext2D, x: number, y: number, frac: number, w = 44) {
  const f = Math.max(0, Math.min(1, frac)), h = 8;
  g.save();
  g.fillStyle = "rgba(0,0,0,.85)"; g.fillRect(x - w / 2 - 2, y - 2, w + 4, h + 4);
  g.fillStyle = f > 0.6 ? "#6fbf5b" : f > 0.3 ? "#C9A24B" : "#E0622A"; g.fillRect(x - w / 2, y, w * f, h);
  g.restore();
}


/** 64x64 PNG data URL of a tower (drawTower on an offscreen canvas) for build-button icons: <img src={towerIcon(t.color)} width={44} height={44} />. Returns "" where no canvas exists. */
export function towerIcon(color: string, level = 1): string {
  if (typeof document === "undefined") return "";
  const c = document.createElement("canvas"); c.width = 64; c.height = 64;
  const g = c.getContext("2d"); if (!g) return "";
  g.save(); g.translate(32, 60); g.scale(0.62, 0.62); drawTower(g, 0, 0, color, Math.max(0, level - 1)); g.restore();
  return c.toDataURL("image/png");
}
/** Village gate marker at the END of the road: stone arch with a gold lintel and a "GATE" label. (x,y) is the last waypoint; angle is the road heading there. */
export function drawGate(g: CanvasRenderingContext2D, x: number, y: number, angle = 0, time = 0) {
  g.save(); g.translate(x, y); g.rotate(angle);
  g.fillStyle = "#3b3f38"; g.fillRect(-12, -34, 14, 68); g.fillRect(14, -34, 14, 68);
  g.fillStyle = "#C9A24B"; g.fillRect(-14, -40, 44, 10);
  g.restore();
  g.save(); g.font = "bold 14px sans-serif"; g.textAlign = "center"; g.fillStyle = "rgba(0,0,0,.75)"; g.fillRect(x - 28, y - 62, 56, 20);
  g.fillStyle = "rgba(232,225,209," + (0.8 + 0.2 * Math.sin(time * 4)).toFixed(2) + ")"; g.fillText("GATE", x, y - 47); g.restore();
}
/** Landing marker at the START of the road: pulsing ember arrow pointing along the road with a "RAIDERS" label. (x,y) is the first waypoint (keep it inside the screen, e.g. 30 units in). */
export function drawLanding(g: CanvasRenderingContext2D, x: number, y: number, angle = 0, time = 0) {
  const pulse = 0.5 + 0.5 * Math.sin(time * 5);
  g.save(); g.translate(x, y); g.rotate(angle);
  g.fillStyle = "rgba(224,98,42," + (0.6 + pulse * 0.4).toFixed(2) + ")"; g.strokeStyle = "#E8E1D1"; g.lineWidth = 3;
  g.beginPath(); g.moveTo(-22, -16); g.lineTo(6, -16); g.lineTo(6, -26); g.lineTo(28, 0); g.lineTo(6, 26); g.lineTo(6, 16); g.lineTo(-22, 16); g.closePath(); g.fill(); g.stroke();
  g.restore();
  g.save(); g.font = "bold 14px sans-serif"; g.textAlign = "center"; g.fillStyle = "rgba(0,0,0,.75)"; g.fillRect(x - 38, y + 30, 76, 20);
  g.fillStyle = "#E8E1D1"; g.fillText("RAIDERS", x, y + 45); g.restore();
}
export function autoPlay(cfg: Config, opts: { maxSeconds?: number; build?: boolean } = {}) {
  const s = createState(cfg), cap = opts.maxSeconds ?? 3600; let wavesCleared = 0;
  const spend = () => {
    if (opts.build === false) return;
    for (let guard = 0; guard < 60; guard++) {
      const options: { score: number; act: () => void; cost: number }[] = [];
      cfg.slots.forEach((_, i) => {
        if (towerAt(s, i)) return;
        for (const ty of cfg.towers) if (s.gold >= ty.cost) options.push({ cost: ty.cost, score: (slotCoverage(cfg, i, ty.range) * ty.damage * ty.rate * (ty.splash ? 1.4 : 1)) / ty.cost, act: () => { placeTower(cfg, s, i, ty.id); } });
      });
      for (const t of s.towers) { const c = upgradeCost(cfg, t); if (c !== null && s.gold >= c) { const st = towerStats(cfg, t); options.push({ cost: c, score: (slotCoverage(cfg, t.slot, st.range) * st.damage * st.rate * 0.35) / c, act: () => { upgradeTower(cfg, s, t.id); } }); } }
      if (!options.length) break;
      options.sort((a, b) => b.score - a.score); options[0].act();
    }
  };
  spend();
  while (!s.won && !s.lost && s.t < cap) {
    if (!s.running) { spend(); startWave(cfg, s); }
    const before = s.wave; tick(cfg, s, 0.1); if (s.wave > before) wavesCleared++;
  }
  return { won: s.won, lost: s.lost, wave: s.wave, wavesCleared, lives: s.lives, gold: s.gold, towers: s.towers.length, seconds: Math.round(s.t) };
}
`;

/** Locked responsive layout: play field + HUD + tool bar. Portrait: field on top, bar below; landscape/desktop: bar on the right. */
export const TD_SHELL_SOURCE = String.raw`// AMPLIFY TD SHELL - LOCKED. Fixed responsive layout; fill the slots, never edit or rewrite this file.
import { useState, type CSSProperties, type ReactNode } from "react";
export type TdShellProps = {
  /** World size used for the field's aspect ratio, e.g. { w: 960, h: 540 }. */
  world: { w: number; h: number };
  /** Gold / lives / wave readout, shown top-left over the field. */
  hud: ReactNode;
  /** Small controls (pause, speed, sound), shown top-right over the field. */
  controls?: ReactNode;
  /** The <canvas> (and any overlay). It is placed inside a box that exactly fits the world aspect ratio. Make the canvas width:100%;height:100%. */
  field: ReactNode;
  /** The build / upgrade panel: tower buttons, selected-tower info, and the big Start wave button. Scrolls if needed. */
  panel: ReactNode;
  /** Optional CSS background for the whole screen. */
  background?: string;
  panelBackground?: string;
  textColor?: string;
  accent?: string;
};
const CSS = [
  ".tds-root{position:fixed;inset:0;height:100dvh;display:grid;grid-template-rows:minmax(0,1fr) auto;overflow:hidden;background-size:cover;background-position:center;color:var(--tds-text);font-family:inherit}",
  ".tds-main{position:relative;min-height:0;min-width:0;display:flex;flex-direction:column;overflow:hidden}",
  ".tds-bar{flex:none;display:flex;align-items:center;justify-content:space-between;gap:8px;padding:max(4px,env(safe-area-inset-top)) 8px 4px;min-height:36px}",
  ".tds-stage{flex:1;min-height:0;min-width:0;display:flex;align-items:center;justify-content:center;container-type:size}",
  ".tds-field{position:relative;width:min(100cqw,calc(100cqh * var(--tds-ratio)));aspect-ratio:var(--tds-ratio);touch-action:manipulation;user-select:none;-webkit-user-select:none}",
  ".tds-hud{pointer-events:none}",
  ".tds-controls{display:flex;gap:6px}",
  ".tds-fold{display:none}",
  ".tds-panel button{min-height:44px}",
  ".tds-panel[data-open=false]>:not(.tds-fold){display:none}",
  ".tds-panel button:disabled,.tds-panel [aria-disabled=true]{opacity:.72!important;filter:none!important}",
  ".tds-panel{box-sizing:border-box;max-height:44dvh;overflow-y:auto;overscroll-behavior:contain;-webkit-overflow-scrolling:touch;background:var(--tds-panel);border-top:2px solid var(--tds-accent);padding:8px 10px calc(8px + env(safe-area-inset-bottom))}",
  "@media (orientation:landscape) and (max-height:520px),(orientation:landscape) and (min-width:1000px){",
  ".tds-root{grid-template-rows:none;grid-template-columns:minmax(0,1fr) min(34vw,360px)}",
  ".tds-panel{max-height:none;height:100dvh;border-top:0;border-left:2px solid var(--tds-accent)}",
  "}",
  "@media (orientation:portrait){.tds-fold{display:block;width:100%;margin:0 0 6px;background:transparent;color:var(--tds-text);border:1px solid var(--tds-accent);border-radius:8px;font:inherit;font-size:13px;letter-spacing:.06em;text-transform:uppercase;min-height:36px!important}.tds-panel[data-open=false]{padding-bottom:calc(6px + env(safe-area-inset-bottom))}}",
].join("\n");
export default function TdShell(p: TdShellProps) {
  const [open, setOpen] = useState(true);
  const vars = {
    "--tds-text": p.textColor ?? "#E8E1D1", "--tds-accent": p.accent ?? "#E0622A", "--tds-panel": p.panelBackground ?? "rgba(22,31,23,.96)",
    "--tds-ratio": String(p.world.w / p.world.h), background: p.background ?? "#1E2B1F",
  } as CSSProperties;
  return (
    <div className="tds-root" style={vars}>
      <style>{CSS}</style>
      <div className="tds-main">
        <div className="tds-bar">
          <div className="tds-hud">{p.hud}</div>
          {p.controls ? <div className="tds-controls">{p.controls}</div> : null}
        </div>
        <div className="tds-stage">
          <div className="tds-field">{p.field}</div>
        </div>
      </div>
      <div className="tds-panel" data-open={open}>
        <button type="button" className="tds-fold" aria-expanded={open} onClick={() => setOpen(o => !o)}>{open ? "Hide build menu" : "Show build menu"}</button>
        {p.panel}
      </div>
    </div>
  );
}
`;

export const TD_GUIDANCE = `TOWER DEFENSE TEMPLATE (LOCKED CORE + LOCKED LAYOUT). The files ${TD_CORE_PATH} (game maths) and ${TD_SHELL_PATH} (responsive layout) ALREADY EXIST and are tested: do NOT output, edit or reimplement them - import from "./td" and default-import TdShell from "./TdShell".
CORE API: makeConfig({ world:{w:960,h:540}, path:[{x,y}...], slots:[{x,y}...], towers:[...], enemies:[...], lives, startGold, waveCount, hpGrowth }) -> cfg; createState(cfg); startWave(cfg,s); tick(cfg,s,dt*speed) every frame returns events (spawn, shot, hit, kill, leak, waveStart, waveClear, won, lost) that you animate (tracers from ev.from to ev.x/ev.y, hit sparks, floating +gold on kill, shake on leak, big banner on boss); placeTower / upgradeTower / sellTower(cfg,s,...) return {ok,reason}; upgradeCost, sellValue, towerStats (range/damage/rate/splash after upgrades), towerAt(s,slot), enemyPos(cfg,e) (x,y,angle), towerPos, waveInfo(cfg,i) (count, hp, boss - show it as "Next: 14 raiders + boss"), serialize(s) / restore(cfg, raw) (save to localStorage after every wave clear and offer Continue; the game is saved only between waves), slotCoverage, autoPlay (balance bot, do not call it in the game).
CONTENT RULES: all UI text in English. The enemy road is a long readable path of 8-12 waypoints with turns, inside the world box (960x540), starting and ending off or at the edge. 10-14 build slots as visible stone plinths/rune circles NEXT TO the road (at least 30 units away from it; the core drops slots that touch the road), spread over the corners where the road bends. 4 tower types with clearly different jobs (for example fast single-target, slow splash, slowing frost/ice, long-range heavy), costs about 50-170, ranges 100-190; 4-5 enemy types with distinct silhouettes (swarm runner, standard, armoured brute, boss with armor 0.3 and damage 5; set boss:true on exactly one type), 20 waves (waveCount 20), startGold ~200, lives 20, and leave waveBonus (default 40) and hpGrowth (default 0.07) alone - they are balance-tested. Tower balance is checked by a bot: keep the default numbers close to damage 8-70, rate 0.45-1.8/s, enemy hp 28-160 base, boss 1400+, speeds 35-110, rewards 5-14 (boss ~120).
PORTRAIT (mandatory): build the config with makeConfig({ ...input, portrait: isPortraitScreen() }) once at mount. On an upright phone the core turns the map 90 degrees (world 540x960) so the field is tall and fills the screen; ALWAYS read positions from cfg.world / cfg.path / cfg.slots (never hard-code 960x540 or screen sizes), and size scenery layers (ground image, props) from cfg.world.w and cfg.world.h with cover scaling. Gate and landing angles come from the road heading at the end points (compute with Math.atan2 on cfg.path), not constants.\nICONS + LANDMARKS (mandatory): every tower button in the panel starts with <img src={towerIcon(t.color)} width={44} height={44} alt="" /> (compute the icon strings once, outside the render loop) so the four towers are told apart by picture as well as colour; every frame draw drawLanding(g, firstPoint.x, firstPoint.y, angleIntoRoad, time) at the first waypoint (move the first waypoint 30+ units inside the world box so it is visible) and drawGate(g, lastPoint.x, lastPoint.y, angleOfRoadEnd, time) at the last, so the player can see where raiders come from and what they attack.\nSELECTION + CLARITY (mandatory): draw every empty plinth with drawPlinth(g,x,y,{selected,time}) and the selected one with selected:true (pulsing gold halo, stays until the player picks another plinth, taps the same plinth again, taps empty ground, or presses a Cancel button that the panel shows whenever a slot or tower is selected); a selected empty plinth also shows a translucent preview of the chosen tower type (drawTower with globalAlpha .5) plus drawRange; draw every enemy health bar with drawHpBar(g,x,y,hp/maxHp) above the sprite (it is at least 8 units thick) and on tap/hover of an enemy show its numeric HP. The panel can be folded by the player on phones (the shell adds the Hide build menu button), so never put the only Start wave button anywhere else than in the panel header and keep a Start button visible in the HUD controls too.\nBIG AND READABLE: on a 960x540 world every enemy sprite is drawn at least 56 units tall (bosses 110+), every tower at least 60 units tall with its rune colour clearly visible and a visible level pip row, and every plinth at least 24 units radius with a carved rune ring (not a flat disc); keep the road at least 46 units wide with edge stones, so shapes stay recognisable on a phone. Wave wording: ALWAYS take the HUD text and the main button text from waveLabel(cfg, s) (.hud, .button and .nextText for the "Next:" line; never call waveInfo for the label) - never build your own "Wave N" strings. PANEL: the tower catalogue (4 buttons with name, cost, one-line job) is ALWAYS visible in the panel; with no slot selected the buttons are dimmed and a hint says "Tap a stone plinth to build"; with a slot selected they are live; with a tower selected the panel swaps to its stats plus Upgrade and Sell. The Start wave button sits at the TOP of the panel. INTERACTION (touch first): tap an empty slot -> it highlights and the panel shows the 4 tower buttons (name, cost, greyed out if unaffordable) and a range ring preview; tap a placed tower -> panel shows its level, damage/range/rate, Upgrade (cost) and Sell (refund) buttons and its range ring on the field. A big "Start wave N" button lives in the panel (also starts on Space); while a wave runs it becomes "Wave N in progress" and a 1x/2x speed toggle goes in the controls slot. Pointer coordinates must be converted from the canvas rectangle to world units (x*world.w/rect.width). Hit targets are at least 44px tall in the panel, and tapping within ~36 world units of a slot selects it. Show path-leak feedback and lives in the HUD; win and lose overlays with Restart (and "Next time: try X").
GAME FEEL (mandatory, all from ./td): const j = createJuice(), sfx = createSfx(); call sfx.unlock() in the first pointerdown; every frame: dt = j.step(dt) BEFORE tick(), feed every returned event to j.on(ev) and play sounds with sfx.play('shot'|'hit'|'kill'|'build'|'leak'|'wave') (kill/leak/boss events carry what you need; pass boss:true for troll kills); translate the canvas by j.shake(10) while drawing; add a small mute toggle in the controls slot; show a screen-edge red flash on leak and a short banner on wave clear. TOWERS, RANGE AND PANEL CONTRAST: draw EVERY tower with drawTower(g, x, y, color, level, {flash, time}) from ./td (66+ units tall, glowing rune crystal, level pips - do not draw your own small tower) and the selected plinth/tower range with drawRange(g, x, y, range). Road edge stones and the road fill must clearly contrast with the dark ground (light road #CFC6B0 with a dark 3px outline). In the panel, unaffordable or no-slot-selected tower buttons stay readable: keep the text in bone #E8E1D1, show only the price in red when unaffordable, never below 70% opacity; each tower button shows name, cost and a one-line job in 12px+ text. PERFORMANCE (phones run this at 30 fps otherwise): size the canvas with canvasDpr() from ./td (never raw devicePixelRatio); bake every sprite ONCE with bakeSprite(img, drawW, drawH, outlineColour?) after the image loads and draw the baked canvas each frame (one drawImage per enemy - never draw a sprite several times for an outline, never rescale a large image per frame); bake the map/background into one offscreen canvas at the canvas size; no ctx.filter, no shadowBlur, no createRadialGradient/createLinearGradient inside the frame loop (build gradients once); cap particles at 60 and fx at 40. 
LAYOUT: wrap the whole game in <TdShell world={cfg.world} hud={...} controls={...} field={<canvas style={{width:"100%",height:"100%",display:"block"}} .../>} panel={...} background="..." accent="#E0622A" />. The shell keeps the whole field visible in portrait, landscape and desktop and scrolls the panel; do NOT build your own page layout, position:fixed panels, or extra scroll containers. The canvas internal size is world size times devicePixelRatio (cap 2); draw from state every frame with requestAnimationFrame and never mutate the core state outside the core functions. Draw the map as painted layers (ground, road, props) with the generated scene images when available, towers as distinct sprites that grow visibly per level, enemies walking along posAt angles with health bars, and keep the look dark Nordic (moss #1E2B1F, bone #E8E1D1, ember #E0622A, glacier #7FB7C9, gold #C9A24B). Perf: pre-render the static map once to an offscreen canvas, no shadowBlur or ctx.filter in the frame loop.`;
