import { transform } from "esbuild";
import { describe, expect, it } from "vitest";
import { build } from "esbuild";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { IDLE_CORE_SOURCE, IDLE_GUIDANCE, IDLE_SHELL_SOURCE } from "./idle";
import { templateFor } from "./index";
async function load() {
  const out = await transform(IDLE_CORE_SOURCE, { loader: "ts", format: "esm" });
  return (await import(`data:text/javascript;base64,${Buffer.from(out.code).toString("base64")}`)) as any;
}
const gens = Array.from({ length: 8 }, (_, i) => ({ id: "g" + i, name: "Gen " + i, baseCost: 15 * Math.pow(11, i), growth: 1.15, baseRate: 0.1 * Math.pow(9, i) }));
const ups = [
  { id: "u1", name: "Click x2", cost: 100, target: "click", mult: 2 },
  { id: "u2", name: "G0 x2", cost: 500, target: "g0", mult: 2, requires: { gen: "g0", count: 10 } },
  { id: "u3", name: "All x2", cost: 50000, target: "all", mult: 2 },
];
describe("idle core", () => {
  it("prices geometric purchases exactly and maxAffordable agrees with buy", async () => {
    const m = await load(); const cfg = m.makeConfig({ generators: gens, upgrades: ups }); const s = m.createState(cfg);
    expect(m.costOf(cfg, s, "g0", 1)).toBeCloseTo(15);
    let sum = 0; for (let i = 0; i < 5; i++) sum += 15 * Math.pow(1.15, i);
    expect(m.costOf(cfg, s, "g0", 5)).toBeCloseTo(sum, 6);
    for (const coins of [14, 15, 100, 12345, 9e7]) {
      const t = m.createState(cfg); t.coins = coins;
      const n = m.maxAffordable(cfg, t, "g0");
      if (n > 0) { expect(m.costOf(cfg, t, "g0", n)).toBeLessThanOrEqual(coins + 1e-6); }
      expect(m.costOf(cfg, t, "g0", n + 1)).toBeGreaterThan(coins);
      expect(m.buyMax(cfg, t, "g0")).toBe(n);
      expect(t.coins).toBeGreaterThanOrEqual(0);
    }
    expect(m.buy(cfg, s, "g0")).toBe(false);
    expect(m.buy(cfg, s, "nope")).toBe(false);
  });
  it("applies upgrades with requirements, and never double-buys", async () => {
    const m = await load(); const cfg = m.makeConfig({ generators: gens, upgrades: ups }); const s = m.createState(cfg);
    s.coins = 1000; expect(m.clickValue(cfg, s)).toBe(1);
    expect(m.buyUpgrade(cfg, s, "u1")).toBe(true); expect(m.clickValue(cfg, s)).toBe(2);
    expect(m.buyUpgrade(cfg, s, "u1")).toBe(false);
    expect(m.buyUpgrade(cfg, s, "u2")).toBe(false);
    s.counts.g0 = 10; const before = m.ratePerSec(cfg, s);
    expect(m.buyUpgrade(cfg, s, "u2")).toBe(true); expect(m.ratePerSec(cfg, s)).toBeCloseTo(before * 2);
  });
  it("ticks, clamps bad clocks and offline gain is capped and discounted", async () => {
    const m = await load(); const cfg = m.makeConfig({ generators: gens, upgrades: ups }); const s = m.createState(cfg, 1000);
    s.counts.g1 = 10;
    const r = m.ratePerSec(cfg, s); expect(r).toBeGreaterThan(0);
    expect(m.tick(cfg, s, -50)).toBe(0); expect(m.tick(cfg, s, NaN)).toBe(0);
    expect(m.tick(cfg, s, 1e9)).toBeCloseTo(r * 3600);
    const o = m.createState(cfg, 1000); o.counts.g1 = 10;
    const off = m.applyOffline(cfg, o, 1000 + 100 * 3600 * 1000);
    expect(off.seconds).toBe(8 * 3600); expect(off.gain).toBeCloseTo(r * 8 * 3600 * 0.5);
    expect(m.applyOffline(cfg, o, o.lastSeen + 5000).gain).toBe(0);
  });
  it("prestiges: keeps points, resets the run, boosts income", async () => {
    const m = await load(); const cfg = m.makeConfig({ generators: gens, upgrades: ups }); const s = m.createState(cfg);
    expect(m.prestige(cfg, s)).toBe(0);
    s.runTotal = 4e8; s.coins = 99; s.counts.g0 = 7; s.owned.push("u1");
    const gain = m.prestigeGain(cfg, s); expect(gain).toBe(20);
    expect(m.prestige(cfg, s)).toBe(20);
    expect(s.coins).toBe(0); expect(s.counts.g0).toBe(0); expect(s.owned).toEqual([]); expect(s.points).toBe(20); expect(s.resets).toBe(1);
    expect(m.prestigeMult(cfg, s)).toBeCloseTo(3);
  });
  it("formats numbers and survives huge values", async () => {
    const m = await load();
    expect(m.fmt(0)).toBe("0"); expect(m.fmt(999)).toBe("999"); expect(m.fmt(1500)).toBe("1.50K"); expect(m.fmt(2.5e6)).toBe("2.50M");
    expect(m.fmt(1.234e12)).toBe("1.23T"); expect(m.fmt(Infinity)).toBe("∞"); expect(m.fmt(NaN)).toBe("0"); expect(m.fmt(1e80)).toMatch(/e/);
    const cfg = m.makeConfig({ generators: gens }); const s = m.createState(cfg); s.coins = 1e299; s.counts.g7 = 1e6;
    expect(Number.isFinite(m.ratePerSec(cfg, s))).toBe(true); expect(Number.isFinite(m.costOf(cfg, s, "g7", 5000))).toBe(true);
  });
  it("round-trips saves and rejects tampered or old ones", async () => {
    const m = await load(); const cfg = m.makeConfig({ generators: gens, upgrades: ups }); const s = m.createState(cfg, 5);
    s.coins = 123; s.counts.g2 = 4; s.owned.push("u1"); s.points = 3;
    const back = m.deserialize(cfg, m.serialize(s), 9); expect(back.coins).toBe(123); expect(back.counts.g2).toBe(4); expect(back.owned).toEqual(["u1"]);
    for (const bad of [null, "", "{", "{\"v\":2}", "[]"]) expect(m.deserialize(cfg, bad, 7).coins).toBe(0);
    const evil = m.deserialize(cfg, JSON.stringify({ v: 1, coins: -5, counts: { g0: -3, ghost: 9, g1: "x" }, owned: ["u1", "zzz"], points: 1e400 }), 1);
    expect(evil.coins).toBe(0); expect(evil.counts.g0).toBe(0); expect(evil.counts.g1).toBe(0); expect((evil.counts as any).ghost).toBeUndefined(); expect(evil.owned).toEqual(["u1"]);
  });
  it("a sane config is playable: simulation reaches later generators in order", async () => {
    const m = await load(); const cfg = m.makeConfig({ generators: gens, upgrades: ups });
    const sim = m.simulate(cfg, 3600, 3);
    expect(sim.firstBuy.g0).toBeLessThan(30);
    expect(sim.firstBuy.g3).toBeDefined();
    let last = -1; for (let i = 0; i < 8; i++) { const t = sim.firstBuy["g" + i]; if (t === undefined) break; expect(t).toBeGreaterThanOrEqual(last); last = t; }
    expect(sim.runTotal).toBeGreaterThan(1e4);
  });
});
describe("registry idle", () => {
  it("matches idle briefs without stealing quiz or match-3", () => {
    expect(templateFor("An idle clicker where you build a Viking longhouse")?.id).toBe("idle");
    expect(templateFor("incremental prestige game about fjord fishing")?.id).toBe("idle");
    expect(templateFor("quiz about idle gods")?.id).toBe("quiz");
    expect(templateFor("match-3 puzzle")?.id).toBe("match3");
    expect(templateFor("a puzzle platformer")?.id).toBe("platformer");
  });
});
describe("idle shell", () => {
  it("compiles, renders every slot, and keeps the landscape + scroll layout", async () => {
    const out = await build({ stdin: { contents: IDLE_SHELL_SOURCE + "\nimport { renderToStaticMarkup } from 'react-dom/server';\nexport const html = renderToStaticMarkup(<IdleShell hud={<b>HUDX</b>} stage={<i>STAGEX</i>} tabs={[{id:'a',label:'Village'},{id:'b',label:'Ascend',badge:2}]} active='a' onTab={()=>{}}><u>BODYX</u></IdleShell>);", loader: "tsx", resolveDir: process.cwd() }, bundle: true, write: false, format: "esm", platform: "node", jsx: "automatic", define: { "process.env.NODE_ENV": "\"production\"" }, banner: { js: "import{createRequire as __cr}from'module';const require=__cr(import.meta.url);" } });
    const dir = mkdtempSync(join(tmpdir(), "idle-shell-")); const file = join(dir, "shell.mjs");
    writeFileSync(file, out.outputFiles[0].text);
    const mod = await import(pathToFileURL(file).href);
    rmSync(dir, { recursive: true, force: true });
    const html: string = mod.html;
    for (const k of ["HUDX", "STAGEX", "BODYX", "Village", "Ascend", 'aria-selected="true"', "ihs-body", "env(safe-area-inset-bottom)", "orientation:landscape", "100dvh", "overflow-y:auto"]) expect(html).toContain(k);
    expect(html.match(/role="tab"/g)?.length).toBe(2);
  });
  it("is seeded together with the core and restored if the model edits it", async () => {
    const { enforceTemplate, templateFor } = await import("./index");
    const t = templateFor("an idle clicker")!;
    expect(t.locked.map(f => f.path).sort()).toEqual(["src/game/IdleShell.tsx", "src/game/idle.ts"]);
    const r = enforceTemplate([{ path: "src/game/IdleShell.tsx", content: "// hacked" }], t);
    expect(r.restored).toContain("src/game/IdleShell.tsx"); expect(r.restored).toContain("src/game/idle.ts");
  });
});
describe("idle guidance", () => {
  it("tells the model to use the shell instead of its own layout", () => {
    expect(IDLE_GUIDANCE).toMatch(/IdleShell/);
    expect(IDLE_GUIDANCE).toMatch(/do NOT build your own page layout/i);
  });
});
