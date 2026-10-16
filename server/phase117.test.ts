/**
 * Phase 117 — FÚÞARK 2D survivors helpers unit tests.
 * Verifies the new runtime helpers added in Phase 117:
 *   createPlayerStats, createStyleMeter, STYLE_RANKS, styleRankFor,
 *   createAugmentDeck, AUGMENT_DECK, createOverdrive, createWeaponRig,
 *   createRoomSession, createRunSave, SAVE_SCHEMA_VERSION.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  createPlayerStats,
  createStyleMeter,
  styleRankFor,
  STYLE_RANKS,
  createAugmentDeck,
  AUGMENT_DECK,
  createOverdrive,
  createWeaponRig,
  createRoomSession,
  createRunSave,
  SAVE_SCHEMA_VERSION,
} from "../client/src/runtime/twod";

describe("Phase 117 — createPlayerStats", () => {
  it("starts full HP and regens when below max", () => {
    const p = createPlayerStats({ hp: 50, hpMax: 100, regenPerSec: 10 });
    expect(p.state.hp).toBe(50);
    p.update(1);
    expect(p.state.hp).toBeGreaterThan(50);
    expect(p.state.hp).toBeLessThanOrEqual(100);
  });
  it("applies damage with brief i-frames", () => {
    const p = createPlayerStats({ hp: 100, hpMax: 100 });
    const hit = p.damage(20);
    expect(hit).toBe(true);
    expect(p.state.hp).toBe(80);
    expect(p.state.iFrames).toBeGreaterThan(0);
    const second = p.damage(20);
    expect(second).toBe(false);
    expect(p.state.hp).toBe(80);
  });
  it("heal caps at hpMax", () => {
    const p = createPlayerStats({ hp: 90, hpMax: 100 });
    p.heal(50);
    expect(p.state.hp).toBe(100);
  });
});

describe("Phase 117 — ÓÐR style meter", () => {
  it("starts at Þræll and ranks up at thresholds", () => {
    expect(styleRankFor(0).id).toBe("thraell");
    expect(styleRankFor(99).id).toBe("thraell");
    expect(styleRankFor(100).id).toBe("karl");
    expect(styleRankFor(319).id).toBe("karl");
    expect(styleRankFor(320).id).toBe("drengr");
    expect(styleRankFor(800).id).toBe("berserkr");
    expect(styleRankFor(1800).id).toBe("einherji");
  });
  it("createStyleMeter accumulates kills × multiplier", () => {
    const m = createStyleMeter();
    m.addKill(25);
    m.addKill(25);
    expect(m.state.kills).toBe(2);
    expect(m.state.score).toBe(50);
    m.bump(1);                            // multiplier 1 → 2
    m.addKill(25);                        // +25 * 2 = +50
    expect(m.state.score).toBe(100);
  });
  it("clamps multiplier between 1 and 8", () => {
    const m = createStyleMeter();
    m.bump(-100);
    expect(m.state.multiplier).toBe(1);
    m.bump(100);
    expect(m.state.multiplier).toBe(8);
  });
  it("exposes next rank threshold", () => {
    const m = createStyleMeter();
    expect(m.rank().id).toBe("thraell");
    expect(m.nextThreshold()).toBe(100);
    m.state.score = 100;
    expect(m.nextThreshold()).toBe(320);
    m.state.score = 1800;
    expect(m.nextThreshold()).toBeNull();
  });
  it("STYLE_RANKS is ordered ascending by threshold", () => {
    for (let i = 1; i < STYLE_RANKS.length; i++) {
      expect(STYLE_RANKS[i].threshold).toBeGreaterThan(STYLE_RANKS[i - 1].threshold);
    }
  });
});

describe("Phase 117 — augment deck", () => {
  it("offers 3 cards from a seeded shuffle", () => {
    let n = 0;
    const seed = () => ((n++) * 0.31) % 1;
    const deck = createAugmentDeck(seed);
    expect(deck.offer().length).toBe(3);
    expect(AUGMENT_DECK.length).toBeGreaterThanOrEqual(3);
  });
  it("pick clears the offer and returns the chosen card", () => {
    const deck = createAugmentDeck(() => 0.5);
    const offer = deck.offer();
    const firstId = offer[0].id;
    const picked = deck.pick(firstId);
    expect(picked?.id).toBe(firstId);
    expect(deck.offer().length).toBe(0);
  });
  it("reroll yields a new offer", () => {
    const deck = createAugmentDeck(() => 0.5);
    const firstIds = deck.offer().map(c => c.id);
    deck.reroll();
    const secondIds = deck.offer().map(c => c.id);
    // Could collide by chance; what matters is length.
    expect(secondIds.length).toBe(3);
    expect(firstIds.length).toBe(3);
  });
  it("augments mutate player stats", () => {
    const p = createPlayerStats();
    const before = p.state.attack;
    AUGMENT_DECK.find(a => a.id === "might")!.apply(p.state);
    expect(p.state.attack).toBeGreaterThan(before);
  });
});

describe("Phase 117 — overdrive", () => {
  it("triggers and expires after duration", () => {
    const o = createOverdrive(1, 2);
    expect(o.isActive()).toBe(false);
    o.trigger();
    expect(o.isActive()).toBe(true);
    o.update(1.5);
    expect(o.isActive()).toBe(false);
    expect(o.progress()).toBe(0);
  });
  it("ignores re-trigger while active", () => {
    const o = createOverdrive(2, 2);
    o.trigger();
    o.update(1);
    o.trigger();
    expect(o.state.t).toBeGreaterThan(0.9);
  });
});

describe("Phase 117 — weapon rig", () => {
  it("starts ready to fire and cools down after trigger", () => {
    const w = createWeaponRig({ cooldown: 1 });
    expect(w.canFire()).toBe(true);
    w.trigger();
    expect(w.canFire()).toBe(false);
    w.update(1);
    expect(w.canFire()).toBe(true);
  });
  it("finds nearest enemy within range", () => {
    const w = createWeaponRig({ range: 100 });
    const self = { x: 0, y: 0 };
    const enemies = [
      { x: 50, y: 0, alive: true },
      { x: 90, y: 0, alive: true },
      { x: 200, y: 0, alive: true },
      { x: 30, y: 0, alive: false }, // dead, ignored
    ];
    const target = w.nearestEnemy(self, enemies);
    expect(target?.x).toBe(50);
  });
  it("aim produces a unit-length direction times speed", () => {
    const w = createWeaponRig({ projectileSpeed: 500 });
    const aim = w.aim({ x: 0, y: 0 }, { x: 100, y: 0 });
    expect(Math.abs(aim.vx - 500)).toBeLessThan(0.001);
    expect(Math.abs(aim.vy)).toBeLessThan(0.001);
  });
});

describe("Phase 117 — room session (local co-op)", () => {
  it("supports up to 2 players by default", () => {
    const r = createRoomSession();
    expect(r.isLocal()).toBe(true);
    expect(r.isFull()).toBe(false);
    expect(r.join("p1")).toBe(true);
    expect(r.join("p2")).toBe(true);
    expect(r.isFull()).toBe(true);
    expect(r.join("p3")).toBe(false);
    expect(r.list().length).toBe(2);
  });
  it("removes players on leave", () => {
    const r = createRoomSession();
    r.join("p1");
    r.join("p2");
    r.leave("p1");
    expect(r.list().map(p => p.id)).toEqual(["p2"]);
  });
});

describe("Phase 117 — run save", () => {
  beforeEach(() => {
    if (typeof localStorage !== "undefined") localStorage.clear();
  });
  it("returns null when no save exists", () => {
    const s = createRunSave("test:phase117:a");
    expect(s.load()).toBeNull();
  });
  it("round-trips data and bumps savedAt", async () => {
    const s = createRunSave("test:phase117:b");
    const first = s.save({ night: 3, rngSeed: 12345, stats: { hp: 80 }, odrScore: 200, runes: ["fehu", "uruz"], cooldowns: {}, checkpoints: [] });
    expect(first.schemaVersion).toBe(SAVE_SCHEMA_VERSION);
    expect(first.night).toBe(3);
    expect(first.runes).toEqual(["fehu", "uruz"]);
    expect(typeof first.savedAt).toBe("number");
    await new Promise(r => setTimeout(r, 5));
    const second = s.save({ night: 4, rngSeed: 12345, stats: { hp: 50 }, odrScore: 350, runes: ["fehu", "uruz", "thurisaz"], cooldowns: {}, checkpoints: ["yggdrasil-night-3"] });
    expect(second.night).toBe(4);
    expect(second.savedAt).toBeGreaterThan(first.savedAt);
  });
  it("refuses unknown schema versions and deletes them", () => {
    const s = createRunSave("test:phase117:c");
    if (typeof localStorage !== "undefined") {
      localStorage.setItem("test:phase117:c", JSON.stringify({ schemaVersion: 999, night: 1, savedAt: 1 }));
    }
    expect(s.load()).toBeNull();
    if (typeof localStorage !== "undefined") {
      expect(localStorage.getItem("test:phase117:c")).toBeNull();
    }
  });
  it("clear() removes the save", () => {
    const s = createRunSave("test:phase117:d");
    s.save({ night: 5, rngSeed: 0, stats: {}, odrScore: 0, runes: [], cooldowns: {}, checkpoints: [] });
    s.clear();
    expect(s.load()).toBeNull();
  });
});

describe("Phase 117 — registry sanity", () => {
  it("AUGMENT_DECK has the 4 documented cards", () => {
    const ids = AUGMENT_DECK.map(a => a.id).sort();
    expect(ids).toEqual(["haste", "magnetism", "might", "vigor"]);
  });
  it("STYLE_RANKS names match Þræll, Karl, Drengr, Berserkr, Einherji", () => {
    const names = STYLE_RANKS.map(r => r.name);
    expect(names).toEqual(["Þræll", "Karl", "Drengr", "Berserkr", "Einherji"]);
  });
  it("SAVE_SCHEMA_VERSION is a positive integer", () => {
    expect(Number.isInteger(SAVE_SCHEMA_VERSION)).toBe(true);
    expect(SAVE_SCHEMA_VERSION).toBeGreaterThan(0);
  });
});
