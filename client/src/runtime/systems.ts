/**
 * Phase 57 — gameplay systems kit for @amplify/game.
 *
 * Pure, DOM-free game systems so generated games reuse battle-tested logic
 * instead of reinventing wave spawning, armor recharge, style ranks, weapon
 * slots and between-wave augments in every build. Everything here is plain
 * TypeScript: no three.js, no DOM, no timers — call `update(dt)` from the
 * game loop and drive visuals from events.
 */

// ─── Player stats (health + rechargeable armor) ─────────────────────────────

export type PlayerStatsOptions = {
  maxHealth?: number;
  maxArmor?: number;
  /** Armor points per second once recharge kicks in. */
  armorRegenRate?: number;
  /** Seconds without damage before armor starts recharging. */
  regenDelay?: number;
};

export type PlayerStatsEvents = {
  onDamage?: (amount: number, absorbed: number) => void;
  onArmorBreak?: () => void;
  onArmorRechargeStart?: () => void;
  onArmorFull?: () => void;
  onDeath?: () => void;
};

export function createPlayerStats(opts: PlayerStatsOptions = {}, events: PlayerStatsEvents = {}) {
  const maxHealth = Math.max(1, opts.maxHealth ?? 100);
  const maxArmor = Math.max(0, opts.maxArmor ?? 150);
  const regenRate = Math.max(0, opts.armorRegenRate ?? 55);
  const regenDelay = Math.max(0, opts.regenDelay ?? 1);

  let health = maxHealth;
  let armor = maxArmor;
  let sinceDamage = Infinity;
  let recharging = false;
  let dead = false;

  const api = {
    get health() { return health; },
    get armor() { return armor; },
    get maxHealth() { return maxHealth; },
    get maxArmor() { return maxArmor; },
    get alive() { return !dead; },
    get recharging() { return recharging; },
    /** Apply damage: armor absorbs first, overflow hits health. */
    damage(amount: number) {
      if (dead || amount <= 0) return { absorbed: 0, dealt: 0 };
      const hadArmor = armor > 0;
      const absorbed = Math.min(armor, amount);
      armor -= absorbed;
      const dealt = amount - absorbed;
      health = Math.max(0, health - dealt);
      sinceDamage = 0;
      recharging = false;
      events.onDamage?.(amount, absorbed);
      if (hadArmor && armor <= 0) events.onArmorBreak?.();
      if (health <= 0) { dead = true; events.onDeath?.(); }
      return { absorbed, dealt };
    },
    heal(amount: number) {
      if (dead) return;
      health = Math.min(maxHealth, health + Math.max(0, amount));
    },
    addArmor(amount: number) {
      if (dead || maxArmor <= 0) return;
      armor = Math.min(maxArmor, armor + Math.max(0, amount));
    },
    /** Advance time — handles armor recharge after the no-damage delay. */
    update(dt: number) {
      if (dead || maxArmor <= 0 || regenRate <= 0) return;
      sinceDamage += dt;
      if (armor >= maxArmor) { recharging = false; return; }
      if (sinceDamage < regenDelay) return;
      if (!recharging) { recharging = true; events.onArmorRechargeStart?.(); }
      armor = Math.min(maxArmor, armor + regenRate * dt);
      if (armor >= maxArmor) { recharging = false; events.onArmorFull?.(); }
    },
    reset() {
      health = maxHealth; armor = maxArmor; sinceDamage = Infinity;
      recharging = false; dead = false;
    },
  };
  return api;
}

export type PlayerStats = ReturnType<typeof createPlayerStats>;

// ─── Weapon rig (slots, swap, quick-swap, fire rate, ammo) ──────────────────

export type WeaponDef = {
  name: string;
  damage: number;
  /** Shots per second. */
  fireRate: number;
  magazine: number;
  reserveAmmo?: number;
  /** Milliseconds to reload; 0 = instant / no reload step. */
  reloadMs?: number;
  automatic?: boolean;
};

export type WeaponRigEvents = {
  onFire?: (weapon: WeaponDef, index: number) => void;
  onEmpty?: (weapon: WeaponDef, index: number) => void;
  onSwap?: (weapon: WeaponDef, index: number) => void;
  onReload?: (weapon: WeaponDef, index: number) => void;
};

export function createWeaponRig(weapons: WeaponDef[], events: WeaponRigEvents = {}) {
  if (weapons.length === 0) throw new Error("createWeaponRig: þarf að minnsta kosti eitt vopn");
  const state = weapons.map((w) => ({
    mag: w.magazine,
    reserve: w.reserveAmmo ?? Infinity,
    cooldown: 0,
    reloading: 0,
  }));
  let current = 0;
  let last = 0;

  const api = {
    get currentIndex() { return current; },
    get current(): WeaponDef { return weapons[current]; },
    get magazine() { return state[current].mag; },
    get reserve() { return state[current].reserve; },
    get reloading() { return state[current].reloading > 0; },
    get canFire() {
      const s = state[current];
      return s.cooldown <= 0 && s.reloading <= 0 && s.mag > 0;
    },
    swap(index: number) {
      if (index === current || index < 0 || index >= weapons.length) return;
      last = current;
      current = index;
      state[current].cooldown = Math.max(state[current].cooldown, 0.12);
      events.onSwap?.(weapons[current], current);
    },
    /** Q quick-switch: toggle between the two most recent slots. */
    quickSwap() { api.swap(last); },
    /** Returns true when a shot actually fired (respects cooldown/ammo/reload). */
    fire(): boolean {
      const s = state[current];
      const w = weapons[current];
      if (s.cooldown > 0 || s.reloading > 0) return false;
      if (s.mag <= 0) { events.onEmpty?.(w, current); return false; }
      s.mag -= 1;
      s.cooldown = 1 / Math.max(0.01, w.fireRate);
      events.onFire?.(w, current);
      if (s.mag === 0) events.onEmpty?.(w, current);
      return true;
    },
    reload() {
      const s = state[current];
      const w = weapons[current];
      if (s.mag >= w.magazine || s.reserve <= 0 || s.reloading > 0) return;
      s.reloading = (w.reloadMs ?? 900) / 1000;
    },
    addAmmo(amount: number, index = current) {
      const s = state[index];
      s.reserve = s.reserve === Infinity ? Infinity : s.reserve + Math.max(0, amount);
    },
    update(dt: number) {
      for (let i = 0; i < state.length; i += 1) {
        const s = state[i];
        if (s.cooldown > 0) s.cooldown = Math.max(0, s.cooldown - dt);
        if (s.reloading > 0) {
          s.reloading = Math.max(0, s.reloading - dt);
          if (s.reloading === 0) {
            const w = weapons[i];
            const take = Math.min(w.magazine - s.mag, s.reserve);
            s.mag += take;
            if (s.reserve !== Infinity) s.reserve -= take;
            events.onReload?.(w, i);
          }
        }
      }
    },
  };
  return api;
}

export type WeaponRig = ReturnType<typeof createWeaponRig>;

// ─── Wave manager (survival waves, spawn scheduling, boss waves) ────────────

export type WaveSpawn = { type: string; count: number; interval?: number };
export type WaveDef = { spawns: WaveSpawn[]; boss?: boolean; label?: string };

export type WaveManagerEvents = {
  onSpawn?: (type: string, waveIndex: number) => void;
  onWaveStart?: (waveIndex: number, wave: WaveDef) => void;
  onWaveClear?: (waveIndex: number) => void;
  onAllClear?: () => void;
};

export type WavePhase = "idle" | "intermission" | "spawning" | "fighting" | "done";

export function createWaveManager(
  waves: WaveDef[],
  events: WaveManagerEvents = {},
  intermissionSec = 6,
) {
  let waveIndex = -1;
  let phase: WavePhase = "idle";
  let timers: number[] = [];
  let pending = 0;
  let alive = 0;
  let intermission = 0;

  function startWave(i: number) {
    waveIndex = i;
    pending = 0;
    alive = 0;
    timers = waves[i].spawns.map((s) => {
      pending += s.count;
      return s.interval ?? 1.2;
    });
    const counts = waves[i].spawns.map((s) => s.count);
    spawnRemaining = counts.slice();
    phase = "spawning";
    events.onWaveStart?.(i, waves[i]);
  }

  let spawnRemaining: number[] = [];

  const api = {
    get waveIndex() { return waveIndex; },
    get waveCount() { return waves.length; },
    get phase(): WavePhase { return phase; },
    get alive() { return alive; },
    get pending() { return pending; },
    get currentWave(): WaveDef | null { return waveIndex >= 0 ? waves[waveIndex] : null; },
    get intermissionLeft() { return intermission; },
    /** Begin the run (from idle) or skip the intermission. */
    start() {
      if (phase === "idle") { startWave(0); return; }
      if (phase === "intermission") { intermission = 0; }
    },
    /** Call when an enemy dies. */
    kill() {
      if (alive > 0) alive -= 1;
    },
    update(dt: number) {
      if (phase === "intermission") {
        intermission -= dt;
        if (intermission <= 0) startWave(waveIndex + 1);
        return;
      }
      if (phase !== "spawning" && phase !== "fighting") return;
      // Spawn scheduling
      for (let i = 0; i < timers.length; i += 1) {
        if (spawnRemaining[i] <= 0) continue;
        timers[i] -= dt;
        while (timers[i] <= 0 && spawnRemaining[i] > 0) {
          const def = waves[waveIndex].spawns[i];
          spawnRemaining[i] -= 1;
          pending -= 1;
          alive += 1;
          events.onSpawn?.(def.type, waveIndex);
          timers[i] += def.interval ?? 1.2;
        }
      }
      if (pending === 0) phase = "fighting";
      if (phase === "fighting" && alive === 0) {
        events.onWaveClear?.(waveIndex);
        if (waveIndex + 1 >= waves.length) {
          phase = "done";
          events.onAllClear?.();
        } else {
          phase = "intermission";
          intermission = intermissionSec;
        }
      }
    },
  };
  return api;
}

export type WaveManager = ReturnType<typeof createWaveManager>;

// ─── Style meter (kill-style scoring, D→SSS ranks, decay) ───────────────────

export type StyleKill = {
  headshot?: boolean;
  airborne?: boolean;
  sliding?: boolean;
  quickSwap?: boolean;
  weakPoint?: boolean;
};

const STYLE_RANKS = ["D", "C", "B", "A", "S", "SS", "SSS"] as const;

export type StyleMeterEvents = {
  onRankUp?: (rank: string) => void;
  onRankDown?: (rank: string) => void;
};

export function createStyleMeter(events: StyleMeterEvents = {}) {
  let points = 0;
  let decayTimer = 0;

  function rankIndex(): number {
    if (points >= 900) return 6;
    if (points >= 600) return 5;
    if (points >= 400) return 4;
    if (points >= 250) return 3;
    if (points >= 120) return 2;
    if (points >= 40) return 1;
    return 0;
  }

  const api = {
    get points() { return points; },
    get rank(): string { return STYLE_RANKS[rankIndex()]; },
    /** Score a kill; returns points awarded (base 10 × multiplier). */
    addKill(style: StyleKill = {}): number {
      let mult = 1;
      if (style.headshot) mult += 0.5;
      if (style.weakPoint) mult += 0.5;
      if (style.airborne) mult += 0.4;
      if (style.sliding) mult += 0.3;
      if (style.quickSwap) mult += 0.3;
      const before = rankIndex();
      const award = Math.round(10 * mult * (1 + before * 0.15));
      points += award;
      decayTimer = 0;
      const after = rankIndex();
      if (after > before) events.onRankUp?.(STYLE_RANKS[after]);
      return award;
    },
    /** Rank decays when the player stops scoring — call from the loop. */
    update(dt: number) {
      if (points <= 0) return;
      decayTimer += dt;
      if (decayTimer < 3) return;
      const before = rankIndex();
      points = Math.max(0, points - 18 * dt);
      const after = rankIndex();
      if (after < before) events.onRankDown?.(STYLE_RANKS[after]);
    },
    reset() { points = 0; decayTimer = 0; },
  };
  return api;
}

export type StyleMeter = ReturnType<typeof createStyleMeter>;

// ─── Augment deck (stackable between-wave picks) ────────────────────────────

export type AugmentDef = {
  id: string;
  label: string;
  description: string;
  /** How many times this augment may be stacked; default Infinity. */
  maxStacks?: number;
};

export function createAugmentDeck(pool: AugmentDef[]) {
  const stacks = new Map<string, number>();
  const taken: string[] = [];

  const api = {
    get taken(): string[] { return taken.slice(); },
    stacksOf(id: string) { return stacks.get(id) ?? 0; },
    /** Draw up to `count` offers, respecting stack caps. */
    offer(count = 3): AugmentDef[] {
      const eligible = pool.filter((a) => (stacks.get(a.id) ?? 0) < (a.maxStacks ?? Infinity));
      const picks: AugmentDef[] = [];
      const bag = eligible.slice();
      while (picks.length < count && bag.length > 0) {
        const i = Math.floor(Math.random() * bag.length);
        picks.push(bag.splice(i, 1)[0]);
      }
      return picks;
    },
    /** Take an augment; returns its new stack count (0 = cap reached, not taken). */
    pick(id: string): number {
      const def = pool.find((a) => a.id === id);
      if (!def) return 0;
      const cur = stacks.get(id) ?? 0;
      if (cur >= (def.maxStacks ?? Infinity)) return 0;
      stacks.set(id, cur + 1);
      taken.push(id);
      return cur + 1;
    },
    reset() { stacks.clear(); taken.length = 0; },
  };
  return api;
}

export type AugmentDeck = ReturnType<typeof createAugmentDeck>;

/** Shared overdrive helper — the dream-FPS 8-second unlimited-ammo window. */
export function createOverdrive(durationSec = 8, cooldownSec = 30) {
  let active = 0;
  let cooldown = 0;
  const api = {
    get active() { return active > 0; },
    get ready() { return cooldown <= 0 && active <= 0; },
    get timeLeft() { return active; },
    trigger(): boolean {
      if (!api.ready) return false;
      active = durationSec;
      cooldown = cooldownSec;
      return true;
    },
    update(dt: number) {
      if (active > 0) active = Math.max(0, active - dt);
      if (cooldown > 0) cooldown = Math.max(0, cooldown - dt);
    },
  };
  return api;
}

export type Overdrive = ReturnType<typeof createOverdrive>;

// ─── Boss phases (multi-phase boss by health threshold) ─────────────────────

export type BossPhaseDef = {
  /** Phase begins when boss health falls below this fraction (0–1). */
  at: number;
  label?: string;
};

export type BossPhasesEvents = {
  onPhaseEnter?: (index: number, phase: BossPhaseDef) => void;
  onBossDefeated?: () => void;
};

export function createBossPhases(
  phases: BossPhaseDef[],
  events: BossPhasesEvents = {},
) {
  if (phases.length === 0) throw new Error("createBossPhases: þarf að minnsta kosti eitt skrif");
  const sorted = phases.slice().sort((a, b) => b.at - a.at); // descending
  let current = -1;
  const api = {
    get phaseIndex() { return current; },
    get phase(): BossPhaseDef | null { return current >= 0 ? sorted[current] : null; },
    get defeated() { return current >= sorted.length; },
    /** Feed boss health (0–1 fraction); advances phases downward. */
    update(healthFrac: number) {
      if (api.defeated) return;
      // deepest (highest-index) phase whose threshold still exceeds current health
      const target = sorted.reduce((acc, p, i) => (healthFrac < p.at ? i : acc), -1);
      if (target > current) {
        current = target;
        events.onPhaseEnter?.(current, sorted[current]);
      }
      if (healthFrac <= 0) {
        current = sorted.length; // beaten
        events.onBossDefeated?.();
      }
    },
    reset() { current = -1; },
  };
  return api;
}

export type BossPhases = ReturnType<typeof createBossPhases>;

// ─── Touch controls (landscape mobile: move stick + look pad + buttons) ─────

export type TouchControlsOptions = {
  /** Buttons rendered bottom-right, e.g. [{ name: "fire", label: "FIRE" }] */
  buttons?: Array<{ name: string; label: string }>;
  showMoveStick?: boolean;
  showLookPad?: boolean;
};

export type TouchState = { moveX: number; moveY: number; lookX: number; lookY: number; pressed: Set<string> };

export function createTouchControls(opts: TouchControlsOptions = {}) {
  const state: TouchState = { moveX: 0, moveY: 0, lookX: 0, lookY: 0, pressed: new Set() };
  if (typeof document === "undefined") return { state, get disabled() { return true; }, dispose() {} };
  const root = document.createElement("div");
  root.style.cssText = "position:fixed;inset:0;pointer-events:none;z-index:9998;font-family:system-ui,sans-serif;touch-action:none;display:none;";
  document.body.appendChild(root);

  function makeButton(label: string, name: string) {
    const b = document.createElement("div");
    b.textContent = label;
    b.dataset.name = name;
    b.style.cssText = "position:absolute;pointer-events:auto;width:64px;height:64px;border-radius:50%;background:rgba(255,255,255,0.08);border:1px solid rgba(255,255,255,0.35);color:#fff;font-size:11px;display:flex;align-items:center;justify-content:center;user-select:none;";
    return b;
  }
  const buttons = (opts.buttons ?? []).map((b, i) => {
    const el = makeButton(b.label, b.name);
    el.style.right = `${12 + i * 76}px`;
    el.style.bottom = "88px";
    root.appendChild(el);
    return { el, name: b.name, held: false };
  });
  const moveStick: { el: HTMLDivElement | null; knob: HTMLDivElement | null; active: boolean; ox: number; oy: number } = { el: null, knob: null, active: false, ox: 0, oy: 0 };
  const lookPad: { active: boolean; x: number; y: number; el?: HTMLDivElement | null } = { active: false, x: 0, y: 0 };

  if (opts.showMoveStick !== false) {
    const base = document.createElement("div");
    base.style.cssText = "position:absolute;left:24px;bottom:48px;width:120px;height:120px;border-radius:50%;border:1px solid rgba(255,255,255,0.25);background:rgba(255,255,255,0.04);pointer-events:auto;";
    const knob = document.createElement("div");
    knob.style.cssText = "position:absolute;left:40px;top:40px;width:40px;height:40px;border-radius:50%;background:rgba(255,255,255,0.35);";
    base.appendChild(knob);
    root.appendChild(base);
    moveStick.el = base; moveStick.knob = knob;
  }
  if (opts.showLookPad !== false) {
    const pad = document.createElement("div");
    pad.style.cssText = "position:absolute;left:0;top:0;width:100%;height:70%;pointer-events:auto;";
    root.appendChild(pad);
    lookPad.el = pad;
  }

  function stickPoint(t: Touch) {
    const r = moveStick.el!.getBoundingClientRect();
    moveStick.ox = r.left + r.width / 2;
    moveStick.oy = r.top + r.height / 2;
    stickMove(t.clientX, t.clientY);
  }
  function stickMove(x: number, y: number) {
    const dx = x - moveStick.ox;
    const dy = y - moveStick.oy;
    const max = 52;
    const cl = Math.hypot(dx, dy);
    const nx = cl > max ? dx / cl * max : dx;
    const ny = cl > max ? dy / cl * max : dy;
    moveStick.knob!.style.left = `${40 + nx}px`;
    moveStick.knob!.style.top = `${40 + ny}px`;
    state.moveX = nx / max;
    state.moveY = ny / max;
  }
  // Phase 66: track each finger by identifier so stick + look pad work simultaneously.
  let stickTouchId: number | null = null;
  let lookTouchId: number | null = null;
  const buttonTouches = new Map<number, (typeof buttons)[number]>();
  const resetStick = () => {
    moveStick.active = false;
    stickTouchId = null;
    if (moveStick.knob) { moveStick.knob.style.left = "40px"; moveStick.knob.style.top = "40px"; }
    state.moveX = 0; state.moveY = 0;
  };
  const onTouchStart = (e: TouchEvent) => {
    for (const t of Array.from(e.changedTouches)) {
      const target = t.target as HTMLElement;
      const btn = buttons.find((b) => b.el.contains(target));
      if (btn) { btn.held = true; state.pressed.add(btn.name); buttonTouches.set(t.identifier, btn); continue; }
      if (moveStick.el && moveStick.el.contains(target) && stickTouchId === null) { moveStick.active = true; stickTouchId = t.identifier; stickPoint(t); continue; }
      if (lookPad.el && lookPad.el.contains(target) && lookTouchId === null) { lookPad.active = true; lookTouchId = t.identifier; lookPad.x = t.clientX; lookPad.y = t.clientY; }
    }
  };
  const onTouchMove = (e: TouchEvent) => {
    for (const t of Array.from(e.changedTouches)) {
      if (t.identifier === stickTouchId) stickMove(t.clientX, t.clientY);
      else if (t.identifier === lookTouchId) {
        state.lookX += (t.clientX - lookPad.x) / 300;
        state.lookY += (t.clientY - lookPad.y) / 300;
        lookPad.x = t.clientX; lookPad.y = t.clientY;
      }
    }
  };
  const onTouchEnd = (e: TouchEvent) => {
    for (const t of Array.from(e.changedTouches)) {
      const btn = buttonTouches.get(t.identifier);
      if (btn) {
        buttonTouches.delete(t.identifier);
        if (![...buttonTouches.values()].includes(btn)) { btn.held = false; state.pressed.delete(btn.name); }
        continue;
      }
      if (t.identifier === stickTouchId) resetStick();
      else if (t.identifier === lookTouchId) { lookPad.active = false; lookTouchId = null; }
    }
  };
  document.addEventListener("touchstart", onTouchStart, { passive: false });
  document.addEventListener("touchmove", onTouchMove, { passive: false });
  document.addEventListener("touchend", onTouchEnd);
  document.addEventListener("touchcancel", onTouchEnd);

  const api = {
    state,
    /** Show/hide the overlay (call once on title screen vs play). */
    set visible(v: boolean) { root.style.display = v ? "block" : "none"; },
    get visible() { return root.style.display !== "none"; },
    dispose() {
      document.removeEventListener("touchstart", onTouchStart);
      document.removeEventListener("touchmove", onTouchMove);
      document.removeEventListener("touchend", onTouchEnd);
      document.removeEventListener("touchcancel", onTouchEnd);
      root.remove();
    },
  };
  api.visible = false;
  return api;
}

export type TouchControls = ReturnType<typeof createTouchControls>;

// ─── Damage numbers (floating hit feedback, pooled DOM) ─────────────────────

export function createDamageNumbers(font = "bold 14px system-ui") {
  if (typeof document === "undefined") return { spawn(_x: number, _y: number, _text: string) {}, dispose() {} };
  const pool: HTMLDivElement[] = [];
  let idx = 0;
  function get() {
    if (pool.length < 24) {
      const el = document.createElement("div");
      el.style.cssText = `position:fixed;pointer-events:none;z-index:9997;font:${font};color:#ffcf6b;text-shadow:0 1px 3px rgba(0,0,0,0.9);will-change:transform,opacity;`;
      document.body.appendChild(el);
      pool.push(el);
      return el;
    }
    idx = (idx + 1) % 24;
    return pool[idx];
  }
  return {
    /** Spawn a floating number at screen coords. */
    spawn(x: number, y: number, text: string, color = "#ffcf6b") {
      const el = get();
      el.textContent = text;
      el.style.color = color;
      el.style.left = `${x}px`;
      el.style.top = `${y}px`;
      el.style.transition = "none";
      el.style.opacity = "1";
      el.style.transform = "translateY(0)";
      void el.offsetWidth; // restart transition
      el.style.transition = "transform 0.7s ease-out, opacity 0.7s ease-out";
      el.style.transform = "translateY(-34px)";
      el.style.opacity = "0";
    },
    dispose() { for (const el of pool) el.remove(); pool.length = 0; },
  };
}

export type DamageNumbers = ReturnType<typeof createDamageNumbers>;
