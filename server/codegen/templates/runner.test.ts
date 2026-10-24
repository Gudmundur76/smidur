import { transform } from "esbuild";
import { describe, expect, it } from "vitest";
import { RUNNER_CORE_SOURCE, RUNNER_GUIDANCE } from "./runner";
import { templateFor } from "./index";
async function load() {
  const out = await transform(RUNNER_CORE_SOURCE, { loader: "ts", format: "esm" });
  return (await import(`data:text/javascript;base64,${Buffer.from(out.code).toString("base64")}`)) as any;
}
const lcg = (seed: number) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
describe("runner core", () => {
  it("clamps config and computes air time", async () => {
    const m = await load(); const c = m.makeRunnerConfig({ gravity: -5, lives: 99, jumpV: NaN });
    expect(c.gravity).toBe(1200); expect(c.lives).toBe(5); expect(c.jumpV).toBe(860);
    expect(m.airTime(c)).toBeCloseTo((2 * 860) / 1200, 5);
  });
  it("jumps, lands, buffers presses and cuts short hops", async () => {
    const m = await load(); const cfg = m.makeRunnerConfig({}); const s = m.createRunner(cfg, lcg(1));
    s.obstacles = []; s.nextX = 1e9;
    m.setInput(s, { jump: true }); let ev = m.step(s, 1 / 60);
    expect(ev.some((e: any) => e.type === "jump")).toBe(true); expect(s.grounded).toBe(false);
    let minY = s.y; for (let i = 0; i < 120; i++) { ev = ev.concat(m.step(s, 1 / 60)); minY = Math.min(minY, s.y); }
    expect(ev.some((e: any) => e.type === "land")).toBe(true); expect(s.grounded).toBe(true);
    const full = cfg.groundY - minY; expect(full).toBeGreaterThan(130);
    const s2 = m.createRunner(cfg, lcg(1)); s2.nextX = 1e9;
    m.setInput(s2, { jump: true }); m.step(s2, 1 / 60); m.setInput(s2, { jump: false });
    let m2 = s2.y; for (let i = 0; i < 120; i++) { m.step(s2, 1 / 60); m2 = Math.min(m2, s2.y); }
    expect(cfg.groundY - m2).toBeLessThan(full * 0.6);
  });
  it("a standing player dies on a low obstacle, a ducking one passes a high bar", async () => {
    const m = await load(); const cfg = m.makeRunnerConfig({});
    const mk = (kind: string, duck: boolean) => {
      const s = m.createRunner(cfg, lcg(2)); s.nextX = 1e9;
      s.obstacles = [{ id: 1, kind, x: s.distance + cfg.playerX + 250, w: 60, h: kind === "low" ? 60 : 80, passed: false }];
      m.setInput(s, { duck }); for (let i = 0; i < 180 && !s.over; i++) m.step(s, 1 / 60); return s;
    };
    expect(mk("low", false).over).toBe(true); expect(mk("high", false).over).toBe(true); expect(mk("high", true).over).toBe(false);
  });
  it("falling into a gap ends the run", async () => {
    const m = await load(); const cfg = m.makeRunnerConfig({}); const s = m.createRunner(cfg, lcg(3)); s.nextX = 1e9;
    s.obstacles = [{ id: 1, kind: "gap", x: cfg.playerX + 200, w: 150, h: 0, passed: false }];
    for (let i = 0; i < 240 && !s.over; i++) m.step(s, 1 / 60);
    expect(s.over).toBe(true); expect(s.reason).toBe("fall");
  });
  it("extra lives give invulnerability instead of ending the run", async () => {
    const m = await load(); const cfg = m.makeRunnerConfig({ lives: 3 }); const s = m.createRunner(cfg, lcg(4)); s.nextX = 1e9;
    s.obstacles = [{ id: 1, kind: "low", x: cfg.playerX + 150, w: 60, h: 60, passed: false }];
    for (let i = 0; i < 90; i++) m.step(s, 1 / 60);
    expect(s.lives).toBe(2); expect(s.over).toBe(false);
  });
  it("the reference bot survives 150 s on 40 seeds (spawning is always fair), and a passive player dies", async () => {
    const m = await load(); let worst = 1e9;
    for (let seed = 1; seed <= 40; seed++) {
      const r = m.simulate(m.makeRunnerConfig({}), lcg(seed * 7919), 150, true);
      worst = Math.min(worst, r.time); if (r.over) throw new Error("bot died seed " + seed + " " + JSON.stringify(r));
      expect(r.coins).toBeGreaterThan(20);
    }
    expect(worst).toBeGreaterThanOrEqual(150);
    const dead = m.simulate(m.makeRunnerConfig({}), lcg(5), 60, false); expect(dead.over).toBe(true);
  });
  it("is deterministic per seed and speeds up to the cap", async () => {
    const m = await load(); const a = m.simulate(m.makeRunnerConfig({}), lcg(9), 40, true), b = m.simulate(m.makeRunnerConfig({}), lcg(9), 40, true);
    expect(a).toEqual(b);
    const s = m.createRunner(m.makeRunnerConfig({}), lcg(1)); for (let i = 0; i < 6000; i++) { m.autoPlay(s); m.step(s, 1 / 60); }
    expect(s.speed).toBeLessThanOrEqual(680); expect(s.milestone).toBeGreaterThan(5);
  });
});
describe("registry has runner", () => {
  it("matches runner briefs", () => {
    expect(templateFor("A 2D endless runner with a viking")?.id).toBe("runner");
    expect(templateFor("jump over obstacles and gaps")?.id).toBe("runner");
    expect(templateFor("tower defense")?.id).toBe("td");
    expect(RUNNER_GUIDANCE).toContain("./runner");
    expect(RUNNER_GUIDANCE).toContain("viewWorld(innerWidth, innerHeight)"); expect(RUNNER_GUIDANCE).toContain("never hard-code 960 or 540".replace("never", "Never"));
    expect(RUNNER_GUIDANCE).toContain("No translucent circle, halo or box behind the player"); expect(RUNNER_GUIDANCE).toContain("72x72");
  });
  it("qaBot lets the reference autopilot fly from inside step(), even if the game overwrites input every frame", async () => {
    const m = await load(); const cfg = m.makeRunnerConfig({});
    for (let seed = 1; seed <= 10; seed++) {
      const s = m.createRunner(cfg, lcg(seed)); s.qaBot = true;
      for (let i = 0; i < 60 * 60 && !s.over; i++) { m.setInput(s, { jump: false, duck: false }); m.step(s, i % 3 === 0 ? 1 / 30 : 1 / 60); }
      expect(s.over).toBe(false); expect(s.distance).toBeGreaterThan(4000);
    }
    const idle = m.createRunner(cfg, lcg(1)); for (let i = 0; i < 60 * 20 && !idle.over; i++) m.step(idle, 1 / 60);
    expect(idle.over).toBe(true);
  });
  it("exposes the live state to the playtest and propagates the QA flag to new runs", async () => {
    const m = await load(); const w = globalThis as any; w.window = {};
    try {
      const a = m.createRunner(m.makeRunnerConfig({}), lcg(5));
      expect(w.window.__amplifyRunner).toBe(a); expect(a.qaBot).toBeUndefined();
      w.window.__amplifyQaBot = true;
      const b = m.createRunner(m.makeRunnerConfig({}), lcg(6));
      expect(w.window.__amplifyRunner).toBe(b); expect(b.qaBot).toBe(true);
    } finally { delete w.window; }
  });
  it("viewWorld keeps landscape 960x540 and gives portrait phones a narrower 640-wide world", async () => {
    const m = await load();
    expect(m.viewWorld(1280, 720)).toEqual({ w: 960, h: 540 }); expect(m.viewWorld(844, 390)).toEqual({ w: 960, h: 540 });
    expect(m.viewWorld(390, 844)).toEqual({ w: 640, h: 1300 }); expect(m.viewWorld(768, 1024)).toEqual({ w: 640, h: 853 });
    expect(m.viewWorld(1000, 1000)).toEqual({ w: 960, h: 864 });
    for (const bad of [[0, 0], [NaN, 5], [-3, 400]]) expect(m.viewWorld(bad[0], bad[1])).toEqual({ w: 960, h: 540 });
  });
  it("the same autopilot survives in the tall portrait world (only the ground line moves)", async () => {
    const m = await load(); const cfg = m.makeRunnerConfig({ world: m.viewWorld(390, 844) });
    expect(cfg.world.w).toBe(640); expect(cfg.world.h).toBe(1300); expect(cfg.groundY).toBeCloseTo(1014, 5);
    for (let seed = 1; seed <= 8; seed++) { const r = m.simulate(cfg, lcg(seed), 45); expect(r.over).toBe(false); }
  });
  it("drawGap paints a lit crevasse (not a flat black hole) with plain canvas calls", async () => {
    const m = await load(); const calls: string[] = [];
    const ctx = new Proxy({}, { get: (_t, k) => ((k === "createLinearGradient" || k === "createRadialGradient") ? () => ({ addColorStop() {} }) : (..._a: unknown[]) => { calls.push(String(k)); } ), set: () => true }) as unknown as CanvasRenderingContext2D;
    m.drawGap(ctx, { x: 100, y: 500, w: 150 }, 900, 1.2);
    expect(calls.filter(c => c === "quadraticCurveTo").length).toBeGreaterThan(4); expect(calls).toContain("clip"); expect(calls).toContain("lineTo"); expect(calls).toContain("stroke"); // tapered walls + rounded lips, no posts
    expect(calls).toContain("ellipse"); // soft mist, not hard-edged rectangles
    expect(RUNNER_GUIDANCE).toContain("drawGap(ctx, obstacleView(state, o)"); expect(RUNNER_GUIDANCE).not.toContain("chasm with a dark bottom"); expect(RUNNER_GUIDANCE).toContain("MILESTONE TEXT");
  });
  it("screen-space drawing helpers return finite rects that match the world-space collision boxes", async () => {
    const m = await load(); const cfg = m.makeRunnerConfig({}); const s = m.createRunner(cfg, lcg(5));
    let seenObstacle = 0, seenCoin = 0;
    for (let i = 0; i < 60 * 40 && !s.over; i++) {
      m.autoPlay(s); m.step(s, 1 / 60);
      const p = m.playerRect(s);
      for (const k of ["x", "y", "w", "h", "feetX", "feetY"]) expect(Number.isFinite(p[k])).toBe(true);
      expect(p.feetX).toBe(cfg.playerX); expect(p.feetY).toBe(s.y); expect(p.y + p.h).toBeCloseTo(s.y, 6);
      expect(p.x).toBeCloseTo(cfg.playerX - cfg.playerW / 2 + 5, 6);
      for (const o of s.obstacles) {
        const v = m.obstacleView(s, o), r = m.obstacleRect(s, o);
        for (const k of ["x", "y", "w", "h"]) expect(Number.isFinite(v[k])).toBe(true);
        expect(v.x).toBeCloseTo(o.x - s.distance, 6); expect(v.y).toBe(r.top); expect(v.h).toBeCloseTo(r.bottom - r.top, 6); expect(v.kind).toBe(o.kind);
        if (v.x > 0 && v.x < cfg.world.w) seenObstacle++;
      }
      for (const c of s.pickups) { const v = m.coinView(s, c); expect(Number.isFinite(v.x) && Number.isFinite(v.y) && v.r > 0).toBe(true); expect(v.x).toBeCloseTo(c.x - s.distance, 6); if (v.x > 0 && v.x < cfg.world.w) seenCoin++; }
    }
    expect(seenObstacle).toBeGreaterThan(50); expect(seenCoin).toBeGreaterThan(50);
    // a ducking player is shorter than a standing one
    const d = m.createRunner(cfg, lcg(6)); d.nextX = 1e9; m.setInput(d, { duck: true }); m.step(d, 1 / 60);
    expect(m.playerRect(d).ducking).toBe(true); expect(m.playerRect(d).h).toBeLessThan(cfg.standH - 10);
  });
  it("the guidance tells the model to draw with the screen-space helpers and never with the world-space ones", () => {
    for (const word of ["playerRect(state)", "obstacleView(state, o)", "coinView(state, p)", "never draw with them"]) expect(RUNNER_GUIDANCE).toContain(word);
  });
});
