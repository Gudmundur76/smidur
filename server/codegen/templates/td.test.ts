import { build, transform } from "esbuild";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { TD_CORE_SOURCE, TD_GUIDANCE, TD_SHELL_SOURCE } from "./td";
import { enforceTemplate, templateFor } from "./index";

async function load() {
  const out = await transform(TD_CORE_SOURCE, { loader: "ts", format: "esm" });
  const dir = mkdtempSync(join(tmpdir(), "td-core-")); const file = join(dir, "td.mjs");
  writeFileSync(file, out.code); const mod = await import(pathToFileURL(file).href); rmSync(dir, { recursive: true, force: true });
  return mod as any;
}
const path = [{ x: -20, y: 90 }, { x: 760, y: 90 }, { x: 760, y: 270 }, { x: 200, y: 270 }, { x: 200, y: 450 }, { x: 980, y: 450 }];
const slots = [
  { x: 120, y: 170 }, { x: 330, y: 170 }, { x: 540, y: 170 }, { x: 850, y: 180 }, { x: 640, y: 360 }, { x: 420, y: 360 }, { x: 110, y: 360 },
  { x: 300, y: 360 }, { x: 540, y: 520 }, { x: 760, y: 360 }, { x: 860, y: 360 }, { x: 330, y: 30 }, { x: 600, y: 30 }, { x: 430, y: 175 },
];
const towers = [
  { id: "arrow", name: "Arrow", cost: 60, range: 130, damage: 9, rate: 1.6 },
  { id: "cannon", name: "Cannon", cost: 110, range: 115, damage: 34, rate: 0.7, splash: 55 },
  { id: "frost", name: "Frost", cost: 90, range: 120, damage: 4, rate: 1, slow: { factor: 0.5, secs: 1.5 } },
  { id: "ballista", name: "Ballista", cost: 160, range: 190, damage: 70, rate: 0.45 },
];
const enemies = [
  { id: "runner", name: "Runner", hp: 28, speed: 105, reward: 5 },
  { id: "raider", name: "Raider", hp: 40, speed: 60, reward: 6 },
  { id: "brute", name: "Brute", hp: 160, speed: 42, reward: 14, damage: 2, armor: 0.2 },
  { id: "troll", name: "Troll", hp: 1400, speed: 34, reward: 120, damage: 5, armor: 0.3, boss: true },
];
describe("td core", () => {
  it("drops slots on the road and duplicates, and builds 20 waves with bosses", async () => {
    const m = await load();
    const cfg = m.makeConfig({ path, slots: [...slots, { x: 400, y: 270 }, { x: 121, y: 171 }], towers, enemies });
    expect(cfg.slots.length).toBe(slots.length);
    expect(cfg.waves.length).toBe(20);
    expect(cfg.waves[4].some((g: any) => g.enemy === "troll")).toBe(true);
    expect(m.waveInfo(cfg, 19).boss).toBe(true);
    expect(cfg.pathLen).toBeGreaterThan(2000);
  });
  it("walks the path, leaks cost lives, and the game is lost without towers", async () => {
    const m = await load(); const cfg = m.makeConfig({ path, slots, towers, enemies, lives: 3 });
    const p = m.posAt(cfg, 780 + 90); expect(p.x).toBeCloseTo(760); expect(p.y).toBeCloseTo(180);
    const r = m.autoPlay(cfg, { build: false });
    expect(r.lost).toBe(true); expect(r.won).toBe(false);
  });
  it("validates placement, upgrades and selling", async () => {
    const m = await load(); const cfg = m.makeConfig({ path, slots, towers, enemies, startGold: 150 }); const s = m.createState(cfg);
    expect(m.placeTower(cfg, s, 0, "ballista").reason).toBe("not enough gold");
    expect(m.placeTower(cfg, s, 0, "arrow").ok).toBe(true);
    expect(m.placeTower(cfg, s, 0, "arrow").reason).toBe("slot taken");
    expect(m.placeTower(cfg, s, 99, "arrow").reason).toBe("no such slot");
    const t = s.towers[0]; const g = s.gold; const c = m.upgradeCost(cfg, t);
    expect(m.upgradeTower(cfg, s, t.id).ok).toBe(s.gold >= 0 && g >= c);
    expect(m.towerStats(cfg, t).damage).toBeGreaterThan(9);
    const sold = m.sellTower(cfg, s, t.id); expect(sold.gold).toBe(Math.floor((60 + c) * 0.7)); expect(s.towers.length).toBe(0);
  });
  it("kills, pays gold, slows, splashes and clears waves with events", async () => {
    const m = await load(); const cfg = m.makeConfig({ path, slots, towers, enemies, startGold: 1000 }); const s = m.createState(cfg);
    m.placeTower(cfg, s, 0, "cannon"); m.placeTower(cfg, s, 1, "frost"); m.placeTower(cfg, s, 2, "arrow");
    m.startWave(cfg, s); expect(m.startWave(cfg, s)).toBe(false);
    const seen = new Set<string>(); let gold0 = s.gold;
    for (let i = 0; i < 4000 && s.running; i++) for (const e of m.tick(cfg, s, 0.05)) seen.add(e.type);
    expect(s.running).toBe(false); expect(s.wave).toBe(1);
    for (const k of ["spawn", "shot", "hit", "kill", "waveClear"]) expect(seen.has(k)).toBe(true);
    expect(s.gold).toBeGreaterThan(gold0); expect(s.kills).toBeGreaterThan(0);
  });
  it("saves between waves and restores only valid towers", async () => {
    const m = await load(); const cfg = m.makeConfig({ path, slots, towers, enemies, startGold: 500 }); const s = m.createState(cfg);
    m.placeTower(cfg, s, 3, "arrow"); m.upgradeTower(cfg, s, s.towers[0].id); s.wave = 4;
    const r = m.restore(cfg, m.serialize(s))!; expect(r.wave).toBe(4); expect(r.towers.length).toBe(1); expect(r.towers[0].level).toBe(1);
    expect(m.restore(cfg, "not json")).toBeNull(); expect(m.restore(cfg, JSON.stringify({ v: 2 }))).toBeNull();
    const bad = m.restore(cfg, JSON.stringify({ v: 1, gold: 5, towers: [{ type: "nope", slot: 0 }, { type: "arrow", slot: 99 }] }))!; expect(bad.towers.length).toBe(0);
  });
  it("the reference config is winnable by the balance bot, and the bot cannot win with a tiny budget", async () => {
    const m = await load(); const cfg = m.makeConfig({ path, slots, towers, enemies });
    const r = m.autoPlay(cfg); expect(r.won).toBe(true); expect(r.lives).toBeGreaterThan(0);
    const poor = m.autoPlay(m.makeConfig({ path, slots, towers, enemies, startGold: 0, waveBonus: 0 })); expect(poor.won).toBe(false);
  });
});
describe("td juice and slots", () => {
  it("spaces plinths, freezes on kills and decays trauma", async () => {
    const m = await load();
    const cfg = m.makeConfig({ path, slots: [{ x: 120, y: 170 }, { x: 150, y: 180 }, { x: 330, y: 170 }], towers, enemies });
    expect(cfg.slots.length).toBe(2);
    const j = m.createJuice(); expect(j.step(0.016)).toBe(0.016);
    j.on({ type: "kill" }); expect(j.step(0.016)).toBe(0); expect(j.step(0.016)).toBe(0); expect(j.step(0.05)).toBe(0); expect(j.step(0.016)).toBe(0.016);
    j.on({ type: "leak" }); expect(j.trauma).toBeGreaterThan(0.4);
    const big = Math.max(...Array.from({ length: 50 }, () => Math.abs(j.shake(10).x))); expect(big).toBeGreaterThan(0); expect(big).toBeLessThanOrEqual(10);
    for (let i = 0; i < 100; i++) j.step(0.05); expect(j.trauma).toBe(0);
    const f = m.createSfx(); f.unlock(); f.play("kill"); f.muted = true; expect(f.muted).toBe(true);
  });
});
describe("td drawing helpers", () => {
  it("draw a tall tower, level pips and a range ring through plain 2D calls", async () => {
    const m = await load(); const ys: number[] = []; const calls: string[] = [];
    const g: any = new Proxy({}, { get: (_t, k: string) => k === "moveTo" || k === "lineTo" ? (_x: number, y: number) => { ys.push(y); calls.push(k); } : (..._a: any[]) => { calls.push(k); }, set: () => true });
    m.drawTower(g, 100, 200, "#E0622A", 0); const top0 = Math.min(...ys); expect(200 - top0).toBeGreaterThanOrEqual(60);
    ys.length = 0; m.drawTower(g, 100, 200, "#E0622A", 3); expect(200 - Math.min(...ys)).toBeGreaterThan(200 - top0);
    expect(calls.filter(c => c === "fillRect").length).toBeGreaterThanOrEqual(5);
    calls.length = 0; m.drawRange(g, 10, 10, 90); expect(calls).toContain("setLineDash"); expect(calls).toContain("arc");
  });
  it("draws plinths (selected adds a halo ring) and hp bars at least 8 units thick", async () => {
    const m = await load(); const arcs: number[] = []; const rects: number[][] = [];
    const g: any = new Proxy({}, { get: (_t, k: string) => k === "arc" ? (_x: number, _y: number, r: number) => { arcs.push(r); } : k === "fillRect" ? (...a: number[]) => { rects.push(a); } : () => {}, set: () => true });
    m.drawPlinth(g, 50, 50); const plain = arcs.length; arcs.length = 0;
    m.drawPlinth(g, 50, 50, { selected: true, time: 1 }); expect(arcs.length).toBe(plain + 1); expect(Math.max(...arcs)).toBeGreaterThan(28 + 8);
    m.drawHpBar(g, 100, 100, 0.5); expect(rects.every(r => r[3] >= 8)).toBe(true);
    rects.length = 0; m.drawHpBar(g, 100, 100, 2); m.drawHpBar(g, 100, 100, -1); expect(rects.length).toBe(4);
  });
  it("draws gate and landing markers with labels and tolerates no DOM for icons", async () => {
    const m = await load(); const texts: string[] = [];
    const g: any = new Proxy({}, { get: (_t, k: string) => k === "fillText" ? (s: string) => { texts.push(s); } : () => {}, set: () => true });
    m.drawGate(g, 900, 270, 0, 1); m.drawLanding(g, 30, 100, 0, 1);
    expect(texts).toEqual(["GATE", "RAIDERS"]); expect(m.towerIcon("#E0622A")).toBe("");
  });
  it("portrait turns the map 90 degrees and keeps the road and slots valid", async () => {
    const m = await load(); const base = { path: [{ x: 30, y: 100 }, { x: 500, y: 100 }, { x: 500, y: 400 }, { x: 930, y: 400 }], slots: [{ x: 200, y: 200 }, { x: 700, y: 300 }, { x: 300, y: 450 }], towers: [{ id: "a", name: "A", cost: 50, range: 120, damage: 5, rate: 1, color: "#fff" }], enemies: [{ id: "e", name: "E", hp: 20, speed: 60, reward: 5, color: "#f00", boss: false }] } as any;
    const land = m.makeConfig(base), port = m.makeConfig({ ...base, portrait: true });
    expect(port.world).toEqual({ w: 540, h: 960 });
    expect(port.pathLen).toBeCloseTo(land.pathLen, 3);
    expect(port.slots.length).toBe(land.slots.length);
    expect(port.path.every((q: any) => q.x >= 0 && q.x <= 540 && q.y >= 0 && q.y <= 960)).toBe(true);
    expect(m.isPortraitScreen()).toBe(false);
  });
  it("the shell can fold the panel on phones and the guidance asks for selection clarity", async () => {
    const t = await import("./td");
    expect(t.TD_SHELL_SOURCE).toContain("Hide build menu"); expect(t.TD_SHELL_SOURCE).toContain("data-open");
    expect(t.TD_GUIDANCE).toContain("drawPlinth("); expect(t.TD_GUIDANCE).toContain("drawHpBar("); expect(t.TD_GUIDANCE).toContain("Cancel");
  });
});
describe("td wave label", () => {
  it("never says wave 0 and matches the running state", async () => {
    const m = await load(); const cfg = m.makeConfig({ path, slots, towers, enemies }); const s = m.createState(cfg);
    expect(m.waveLabel(cfg, s)).toMatchObject({ n: 1, total: 20, hud: "WAVE 1/20", button: "Start wave 1" });
    expect(m.waveLabel(cfg, s).nextText).toMatch(/^Next: [1-9]\d* raiders/);
    m.startWave(cfg, s); expect(m.waveLabel(cfg, s).nextText).toMatch(/^Next: [1-9]/); expect(m.waveLabel(cfg, s).button).toBe("Wave 1 in progress");
    s.running = false; s.wave = 19; expect(m.waveLabel(cfg, s).n).toBe(20);
    expect(m.waveLabel(cfg, s).nextText).toContain("+ boss"); s.running = true; expect(m.waveLabel(cfg, s).nextText).toBe("Final wave"); s.running = false; s.won = true; expect(m.waveLabel(cfg, s).button).toBe("Victory");
  });
});
describe("td render helpers", () => {
  it("are DOM-safe in node and exported", async () => {
    const m = await load();
    expect(m.canvasDpr()).toBe(1);
    expect(m.bakeSprite({ width: 10, height: 10 }, 20, 20, "#fff")).toBeNull();
  });
});
describe("td shell", () => {
  it("renders every slot and keeps the responsive layout", async () => {
    const out = await build({ stdin: { contents: TD_SHELL_SOURCE + "\nimport { renderToStaticMarkup } from 'react-dom/server';\nexport const html = renderToStaticMarkup(<TdShell world={{w:960,h:540}} hud={<b>HUDX</b>} controls={<i>CTRLX</i>} field={<canvas />} panel={<u>PANELX</u>} />);", loader: "tsx", resolveDir: process.cwd() }, bundle: true, write: false, format: "esm", platform: "node", jsx: "automatic", define: { "process.env.NODE_ENV": "\"production\"" }, banner: { js: "import{createRequire as __cr}from'module';const require=__cr(import.meta.url);" } });
    const dir = mkdtempSync(join(tmpdir(), "td-shell-")); const file = join(dir, "shell.mjs");
    writeFileSync(file, out.outputFiles[0].text); const mod = await import(pathToFileURL(file).href); rmSync(dir, { recursive: true, force: true });
    for (const k of ["HUDX", "CTRLX", "PANELX", "<canvas", "tds-field", "tds-bar", "opacity:.72", "tds-stage", "100cqw", "100dvh", "env(safe-area-inset-bottom)", "orientation:landscape", "--tds-ratio:1.7"]) expect(mod.html).toContain(k);
  });
});
describe("td template wiring", () => {
  it("matches tower defense briefs (not idle, quiz or plain games) and locks both files", () => {
    for (const p of ["A 2D tower defense game with Viking waves", "turnavörn með víkingum", "Tower-defence: defend the village gate from waves of raiders with towers"]) expect(templateFor(p)?.id).toBe("td");
    for (const p of ["a platformer with a tower level", "an idle clicker", "a quiz about towers"]) expect(templateFor(p)?.id).not.toBe("td");
    const t = templateFor("tower defense")!;
    expect(t.locked.map(f => f.path).sort()).toEqual(["src/game/TdShell.tsx", "src/game/td.ts"]);
    const r = enforceTemplate([{ path: "src/game/td.ts", content: "//x" }], t); expect(r.restored.length).toBe(2);
  });
  it("guidance names the shell, the core and the touch rules", () => {
    for (const k of ["TdShell", "placeTower", "serialize", "44px", "boss:true", "all UI text in English", "canvasDpr()", "bakeSprite(", "waveLabel(cfg, s)", "createJuice()", "drawTower(", "drawRange(", "never below 70% opacity", "sfx.play(", "56 units tall", "ALWAYS visible"]) expect(TD_GUIDANCE).toContain(k);
  });
});
