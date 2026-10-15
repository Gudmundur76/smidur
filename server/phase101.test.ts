import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

const twod = readFileSync("client/src/runtime/twod.ts", "utf8");
const playtest = readFileSync("server/gameQa/playtest.ts", "utf8");

describe("Phase 101 — phone title screens + mode-7 scenery", () => {
  it("QA taps like a finger and flags an off-screen Start button on a landscape phone", () => {
    expect(playtest).toContain("Input.synthesizeTapGesture");
    expect(playtest).toContain("mobileStartOffscreen");
    expect(playtest).toMatch(/title screen overflows and the Start\/Play button is outside the visible area/);
    expect(playtest).toContain("mobileStarted");
  });
  it("game rules require menus to fit 844×390 without scrolling", async () => {
    const games = readFileSync("shared/games.ts", "utf8");
    expect(games).toContain("844×390) án skruns");
  });
  it("mode7Scatter dresses both sides of a closed track at the requested spacing", async () => {
    const mod = await import("../client/src/runtime/twod");
    const img = { width: 10, height: 20 } as any;
    const square = [{ x: 0, y: 0 }, { x: 400, y: 0 }, { x: 400, y: 400 }, { x: 0, y: 400 }];
    const items = mod.mode7Scatter(square, [img], { spacing: 100, offset: 50, jitter: 0, size: [30, 30] });
    expect(items.length).toBe(32); // 1600 px perimeter / 100 × 2 sides
    expect(items.every(i => i.size === 30)).toBe(true);
    const again = mod.mode7Scatter(square, [img], { spacing: 100, offset: 50, jitter: 0, size: [30, 30] });
    expect(again.map(i => i.flip)).toEqual(items.map(i => i.flip)); // seeded
  });
  it("drawMode7Billboards sorts far → near, culls behind-camera items and bottom-anchors", async () => {
    const mod = await import("../client/src/runtime/twod");
    const calls: Array<[number, number, number, number]> = [];
    const ctx: any = { globalAlpha: 1, drawImage: (_i: any, x: number, y: number, w: number, h: number) => calls.push([x, y, w, h]), save() {}, restore() {}, translate() {}, scale() {} };
    const stage: any = { ctx, width: 400, height: 240 };
    const floor = { horizon: 100, project: (wx: number, wy: number) => (wy <= 0 ? null : { x: 200 + wx / wy * 100, y: 100 + 4000 / wy, scale: 100 / wy, depth: wy }) };
    const img = { width: 10, height: 20 } as any;
    const n = mod.drawMode7Billboards(stage, floor, [
      { x: 0, y: 50, image: img, size: 40 },
      { x: 0, y: 400, image: img, size: 40 },
      { x: 0, y: -10, image: img, size: 40 },
    ]);
    expect(n).toBe(2);
    expect(calls[0][3]).toBeLessThan(calls[1][3]); // far (small) first, near (big) last
    const [, y, , h] = calls[1];
    expect(y + h).toBeCloseTo(100 + 4000 / 50); // feet on the floor point
  });
  it("art planner reserves roadside props for racing games", () => {
    const planner = readFileSync("server/gameArtPlanner.ts", "utf8");
    expect(planner).toMatch(/TWO "prop" sprites of roadside scenery/);
  });
  it("exports the new helpers", () => {
    expect(twod).toMatch(/export function drawMode7Billboards/);
    expect(twod).toMatch(/export function mode7Scatter/);
  });
});
