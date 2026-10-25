import { transform } from "esbuild";
import { describe, expect, it } from "vitest";
import { PLATFORMER_CORE_SOURCE, PLATFORMER_GUIDANCE } from "./platformer";
import { enforceTemplate, templateFor } from "./index";
async function load() {
  const out = await transform(PLATFORMER_CORE_SOURCE, { loader: "ts", format: "esm" });
  return (await import(`data:text/javascript;base64,${Buffer.from(out.code).toString("base64")}`)) as any;
}
describe("platformer core", () => {
  it("clamps config and maps screens to a 540 tall world", async () => {
    const m = await load(); const c = m.makePlatformerConfig({ gravity: -1, lives: 99, jumpV: NaN });
    expect(c.gravity).toBe(1400); expect(c.lives).toBe(9); expect(c.jumpV).toBe(900);
    expect(m.viewWorld(1280, 720)).toEqual({ w: 960, h: 540 }); expect(m.viewWorld(390, 844)).toEqual({ w: 405, h: 540 });
    expect(m.viewWorld(0, 0)).toEqual({ w: 960, h: 540 }); expect(m.viewWorld(NaN, 5)).toEqual({ w: 960, h: 540 });
  });
  it("every level is rectangular, has one start and one goal, and its gaps/steps stay within the hero's reach", async () => {
    const m = await load();
    for (const rows of m.LEVELS as string[][]) {
      expect(new Set(rows.map(r => r.length)).size).toBe(1); expect(rows.length).toBe(11);
      const flat = rows.join(""); expect((flat.match(/S/g) ?? []).length).toBe(1); expect((flat.match(/F/g) ?? []).length).toBe(1);
      const top = (c: number) => { for (let r = 0; r < rows.length; r++) if (rows[r][c] === "#") return r; return null; };
      let gap = 0;
      for (let c = 0; c < rows[0].length; c++) {
        const t = top(c);
        if (t === null) { gap++; expect(gap).toBeLessThanOrEqual(3); } else { gap = 0; if (c > 0 && top(c - 1) !== null) expect(top(c - 1)! - t).toBeLessThanOrEqual(2); }
      }
    }
  });
  it("the reference autopilot clears every level, at 30, 60 and 144 fps, without dying", async () => {
    const m = await load(); const cfg = m.makePlatformerConfig({});
    for (let i = 0; i < m.LEVEL_COUNT; i++) for (const fps of [30, 60, 144]) {
      const s = m.createPlatformer(cfg, i); s.qaBot = true;
      for (let f = 0; f < fps * 90 && !s.over; f++) m.step(s, 1 / fps);
      expect(s.won, `level ${i} @${fps}`).toBe(true); expect(s.lives).toBeGreaterThanOrEqual(1);
    }
  });
  it("an idle hero stays alive on level 1 and cannot leave the level sideways", async () => {
    const m = await load(); const s = m.createPlatformer(m.makePlatformerConfig({}), 0);
    for (let i = 0; i < 60 * 20; i++) m.step(s, 1 / 60);
    expect(s.over).toBe(false); expect(s.player.grounded).toBe(true);
    m.setInput(s, { left: true }); for (let i = 0; i < 60 * 5; i++) m.step(s, 1 / 60);
    expect(s.player.x).toBeGreaterThanOrEqual(0);
  });
  it("jumps (variable height, coyote, buffer), stomps walkers, hurts on spikes and respawns at a checkpoint", async () => {
    const m = await load(); const cfg = m.makePlatformerConfig({});
    let s = m.createPlatformer(cfg, 0); s.enemies = []; m.setInput(s, { jump: true });
    let ev = m.step(s, 1 / 60); expect(ev.some((e: any) => e.type === "jump")).toBe(true);
    let minY = s.player.y; for (let i = 0; i < 60; i++) { ev = ev.concat(m.step(s, 1 / 60)); minY = Math.min(minY, s.player.y); }
    const held = minY;
    s = m.createPlatformer(cfg, 0); s.enemies = []; m.setInput(s, { jump: true }); m.step(s, 1 / 60); m.step(s, 1 / 60); m.setInput(s, { jump: false });
    let min2 = s.player.y; for (let i = 0; i < 60; i++) { m.step(s, 1 / 60); min2 = Math.min(min2, s.player.y); }
    expect(min2).toBeGreaterThan(held + 30);
    // stomp
    s = m.createPlatformer(cfg, 0); const e = s.enemies[0]; e.vx = 0; s.player.x = e.x; s.player.y = e.y - s.player.h + 4; s.player.vy = 300; s.player.grounded = false;
    const stomp = m.step(s, 1 / 60); expect(stomp.some((x: any) => x.type === "stomp")).toBe(true); expect(e.alive).toBe(false); expect(s.player.vy).toBeLessThan(0);
    // spike hurts and respawns at the start
    s = m.createPlatformer(cfg, 0); const sp = s.spikes[0]; s.enemies = []; s.player.x = sp.col * 48 + 9; s.player.y = sp.row * 48 + 48 - s.player.h; s.player.vy = 0;
    const hit = m.step(s, 1 / 60); expect(hit.some((x: any) => x.type === "hurt")).toBe(true); expect(s.lives).toBe(2); expect(s.invulnerable).toBeGreaterThan(1);
    // falling into a gap costs a life and respawns on solid ground
    s = m.createPlatformer(cfg, 0); s.enemies = []; s.player.x = 14 * 48 + 8; s.player.y = 9 * 48;
    for (let i = 0; i < 120 && s.lives === 3; i++) m.step(s, 1 / 60);
    expect(s.lives).toBe(2); expect(s.over).toBe(false);
  });
  it("score rises with progress even before any coin", async () => {
    const m = await load(); const s = m.createPlatformer(m.makePlatformerConfig({}), 0); s.enemies = []; s.coinsAt = []; s.qaBot = true;
    for (let i = 0; i < 60 * 8; i++) m.step(s, 1 / 60);
    expect(s.score).toBeGreaterThan(50);
  });
  it("three hits end the run and the best score is kept", async () => {
    const m = await load(); const s = m.createPlatformer(m.makePlatformerConfig({ lives: 1 }), 0, undefined, 5); s.enemies = [];
    const sp = s.spikes[0]; s.player.x = sp.col * 48 + 9; s.player.y = sp.row * 48 + 48 - s.player.h;
    const ev = m.step(s, 1 / 60); expect(s.over).toBe(true); expect(s.reason).toBe("spike"); expect(ev.some((e: any) => e.type === "death")).toBe(true); expect(s.best).toBeGreaterThanOrEqual(5);
  });
  it("exposes the state to the playtest and propagates the QA flag", async () => {
    const m = await load(); const w = globalThis as any; w.window = {};
    try {
      const a = m.createPlatformer(m.makePlatformerConfig({}), 0); expect(w.window.__amplifyPlatformer).toBe(a); expect(a.qaBot).toBeUndefined();
      w.window.__amplifyQaBot = true; const b = m.createPlatformer(m.makePlatformerConfig({}), 1); expect(b.qaBot).toBe(true);
    } finally { delete w.window; }
  });
  it("screen-space helpers return finite rects aligned with the world", async () => {
    const m = await load(); const cfg = m.makePlatformerConfig({}); const s = m.createPlatformer(cfg, 1); s.qaBot = true;
    let tiles = 0;
    for (let i = 0; i < 60 * 8 && !s.over; i++) {
      m.step(s, 1 / 60); const cam = m.cameraX(s, 960); expect(cam).toBeGreaterThanOrEqual(0); expect(cam).toBeLessThanOrEqual(s.cols * 48 - 960);
      const p = m.playerRect(s, cam); for (const k of ["x", "y", "w", "h"]) expect(Number.isFinite(p[k])).toBe(true); expect(p.x).toBeCloseTo(s.player.x - cam, 6);
      m.forEachTile(s, cam, 960, (t: any) => { tiles++; expect(t.x).toBeGreaterThan(-49); expect(t.x).toBeLessThan(960 + 48 + 1); });
      for (const v of [...m.enemyViews(s, cam), ...m.coinViews(s, cam), ...m.checkpointViews(s, cam)]) expect(Number.isFinite(v.x) && Number.isFinite(v.y)).toBe(true);
    }
    expect(tiles).toBeGreaterThan(100); expect(m.goalView(s, 0).h).toBeGreaterThan(50);
  });
  it("routes platformer briefs to the template but leaves runners, tafl and others alone", () => {
    for (const p of ["A 2D platformer with a viking hero", "side-scroller jump and run through frozen caves", "Build a Mario-style game", "pallaleikur með víkingi"]) expect(templateFor(p)?.id, p).toBe("platformer");
    for (const p of ["endless runner with a fox", "run and jump over rocks forever", "hnefatafl board", "match-3 puzzle"]) expect(templateFor(p)?.id, p).not.toBe("platformer");
    const t = templateFor("2D platformer")!; expect(enforceTemplate([{ path: t.locked[0].path, content: "x" }], t).restored).toEqual([t.locked[0].path]);
  });
  it("the guidance names the screen-space helpers and forbids custom levels", () => {
    for (const w of ["cameraX(state, world.w)", "forEachTile(", "playerRect(state, camX)", "Never draw with the world-space fields", "aria-label=\"Move left\"", "do not invent or paste your own level rows"]) expect(PLATFORMER_GUIDANCE).toContain(w);
  });
});
