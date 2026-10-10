import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  createPlayerStats, createBossPhases, createTouchControls, createDamageNumbers,
  createWeaponRig,
  createWaveManager,
  createStyleMeter,
  createAugmentDeck,
  createOverdrive,
} from "../client/src/runtime/systems";
import { GAME_RUNTIME_ADDENDUM } from "../shared/games";
import { RUNTIME_VERSION } from "../shared/codeFrame";
import { compileProject } from "./codegen/compile";

const ROOT = join(__dirname, "..");

describe("Phase 57 — gameplay systems kit", () => {
  it("player stats: armor absorbs, breaks, recharges after delay", () => {
    const events: string[] = [];
    const stats = createPlayerStats(
      { maxHealth: 100, maxArmor: 50, armorRegenRate: 25, regenDelay: 1 },
      { onArmorBreak: () => events.push("break"), onArmorFull: () => events.push("full") },
    );
    stats.damage(40);
    expect(stats.armor).toBe(10);
    expect(stats.health).toBe(100);
    stats.damage(30); // 10 armor + 20 health
    expect(stats.armor).toBe(0);
    expect(stats.health).toBe(80);
    expect(events).toContain("break");
    stats.update(0.5); // still inside delay
    expect(stats.armor).toBe(0);
    stats.update(0.6); // delay over, recharge begins
    expect(stats.armor).toBeGreaterThan(0);
    for (let i = 0; i < 40; i += 1) stats.update(0.5);
    expect(stats.armor).toBe(50);
    expect(events).toContain("full");
  });

  it("player stats: death fires once, lethal overflow applies", () => {
    let deaths = 0;
    const stats = createPlayerStats({ maxHealth: 30, maxArmor: 0 }, { onDeath: () => { deaths += 1; } });
    stats.damage(999);
    expect(stats.health).toBe(0);
    expect(stats.alive).toBe(false);
    stats.damage(10);
    expect(deaths).toBe(1);
  });

  it("weapon rig: fire rate, ammo, reload and Q quick-swap", () => {
    const fired: string[] = [];
    const rig = createWeaponRig(
      [
        { name: "Rifle", damage: 10, fireRate: 10, magazine: 2, reloadMs: 500 },
        { name: "Shotgun", damage: 8, fireRate: 5, magazine: 6, reloadMs: 100 },
      ],
      { onFire: (w) => fired.push(w.name) },
    );
    expect(rig.fire()).toBe(true);
    expect(rig.fire()).toBe(false); // cooldown
    rig.update(0.11);
    expect(rig.fire()).toBe(true); // magazine empty now
    expect(rig.magazine).toBe(0);
    rig.reload();
    rig.update(0.6);
    expect(rig.magazine).toBe(2); // reloaded
    rig.swap(1);
    expect(rig.current.name).toBe("Shotgun");
    rig.quickSwap();
    expect(rig.current.name).toBe("Rifle");
    expect(fired).toEqual(["Rifle", "Rifle"]);
  });

  it("wave manager: spawns over time, clears waves, ends with all-clear", () => {
    const log: string[] = [];
    const waves = createWaveManager(
      [{ spawns: [{ type: "grunt", count: 3, interval: 0.5 }], label: "W1" }],
      { onSpawn: (t) => log.push(`spawn:${t}`), onWaveClear: () => log.push("clear"), onAllClear: () => log.push("done") },
      4,
    );
    waves.start();
    expect(waves.phase).toBe("spawning");
    for (let i = 0; i < 20; i += 1) waves.update(0.1);
    expect(waves.alive).toBe(3);
    expect(waves.phase).toBe("fighting");
    waves.kill(); waves.kill(); waves.kill();
    waves.update(0.1);
    expect(waves.phase).toBe("done");
    expect(log.filter((l) => l.startsWith("spawn"))).toHaveLength(3);
    expect(log).toContain("clear");
    expect(log).toContain("done");
  });

  it("wave manager: intermission between waves, boss flag visible", () => {
    const waves = createWaveManager(
      [
        { spawns: [{ type: "a", count: 1, interval: 0.1 }] },
        { spawns: [{ type: "boss", count: 1, interval: 0.1 }], boss: true },
      ],
      {},
      2,
    );
    waves.start();
    for (let i = 0; i < 10; i += 1) waves.update(0.1);
    waves.kill();
    waves.update(0.1);
    expect(waves.phase).toBe("intermission");
    for (let i = 0; i < 25; i += 1) waves.update(0.1);
    expect(waves.waveIndex).toBe(1);
    expect(waves.currentWave?.boss).toBe(true);
  });

  it("style meter: multipliers, rank ladder and decay", () => {
    const ups: string[] = [];
    const meter = createStyleMeter({ onRankUp: (r) => ups.push(r) });
    expect(meter.rank).toBe("D");
    const plain = meter.addKill({});
    const fancy = meter.addKill({ headshot: true, airborne: true, quickSwap: true });
    expect(fancy).toBeGreaterThan(plain);
    expect(meter.points).toBeGreaterThanOrEqual(plain + fancy);
    meter.update(10); // decay after 3s idle
    expect(meter.points).toBeLessThan(plain + fancy + 1);
  });

  it("augment deck: offers respect stack caps", () => {
    const deck = createAugmentDeck([
      { id: "rapid", label: "Rapid", description: "x", maxStacks: 1 },
      { id: "heavy", label: "Heavy", description: "x" },
    ]);
    expect(deck.pick("rapid")).toBe(1);
    expect(deck.pick("rapid")).toBe(0); // capped
    const offers = deck.offer(3);
    expect(offers.every((o) => o.id === "heavy")).toBe(true);
    expect(deck.pick("nope")).toBe(0);
  });

  it("overdrive: 8s window with cooldown", () => {
    const od = createOverdrive(8, 30);
    expect(od.trigger()).toBe(true);
    expect(od.active).toBe(true);
    expect(od.trigger()).toBe(false); // already active
    od.update(9);
    expect(od.active).toBe(false);
    expect(od.ready).toBe(false); // cooling down
    od.update(31);
    expect(od.ready).toBe(true);
  });

  it("game object re-exports the systems", () => {
    const src = readFileSync(join(ROOT, "client/src/runtime/game.tsx"), "utf8");
    for (const name of ["createPlayerStats", "createWeaponRig", "createWaveManager", "createStyleMeter", "createAugmentDeck", "createOverdrive"]) {
      expect(src).toContain(name);
    }
    expect(src).toContain('export * from "./systems"');
    expect(GAME_RUNTIME_ADDENDUM).toContain("createWaveManager");
    expect(GAME_RUNTIME_ADDENDUM).toContain("createPlayerStats");
    expect(GAME_RUNTIME_ADDENDUM).toContain("LEIKJAKERFI");
    expect(Number(RUNTIME_VERSION)).toBeGreaterThanOrEqual(43);
  });

  it("compileProject bundles a game that uses the systems", async () => {
    const result = await compileProject([
      {
        path: "src/App.tsx",
        content: `
        import * as THREE from "three";
        import { useGameLoop, createPlayerStats, createWaveManager, createStyleMeter, sfx } from "@amplify/game";
        export default function GameView() {
          const stats = createPlayerStats({ maxArmor: 150 });
          const waves = createWaveManager([{ spawns: [{ type: "grunt", count: 3 }] }]);
          const meter = createStyleMeter();
          useGameLoop((dt) => { stats.update(dt); waves.update(dt); meter.update(dt); });
          void THREE; void sfx;
          return null;
        }
      `,
      },
    ]);
    expect(result.ok).toBe(true);
  });
});

  it("boss phases: advances by health fraction and reports defeat", () => {
    const log: string[] = [];
    const boss = createBossPhases(
      [{ at: 0.66, label: "Enrage" }, { at: 0.33, label: "Desperate" }],
      { onPhaseEnter: (i, ph) => log.push(`${i}:${ph.label}`), onBossDefeated: () => log.push("defeated") },
    );
    boss.update(1);
    expect(boss.phaseIndex).toBe(-1);
    boss.update(0.6);
    expect(boss.phase?.label).toBe("Enrage");
    boss.update(0.2);
    expect(boss.phase?.label).toBe("Desperate");
    boss.update(0);
    expect(boss.defeated).toBe(true);
    expect(log).toEqual(["0:Enrage", "1:Desperate", "defeated"]);
  });

  it("touch controls: disabled without DOM, state defaults sane", () => {
    const touch = createTouchControls({ buttons: [{ name: "fire", label: "FIRE" }] });
    expect(touch.state.moveX).toBe(0);
    expect(touch.state.moveY).toBe(0);
    expect(touch.state.pressed.has("fire")).toBe(false);
    expect(touch.state.lookX).toBe(0);
    expect(typeof touch.dispose).toBe("function");
  });

  it("damage numbers: no-DOM safe spawn", () => {
    const dmg = createDamageNumbers();
    expect(() => dmg.spawn(10, 20, "12")).not.toThrow();
  });
