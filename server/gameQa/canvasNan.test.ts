import { describe, expect, it } from "vitest";
import { NAN_TRAP, analyzeNanDraws } from "./canvasNan";

function installTrap() {
  const calls: string[] = [];
  class Ctx2D {
    drawImage(..._a: unknown[]) { calls.push("drawImage"); }
    fillRect(..._a: unknown[]) { calls.push("fillRect"); }
    arc(..._a: unknown[]) { calls.push("arc"); }
    fillText(..._a: unknown[]) { calls.push("fillText"); }
  }
  const win: Record<string, unknown> = { CanvasRenderingContext2D: Ctx2D, __qa: {} };
  let clock = 1000;
  const perf = { now: () => clock };
  new Function("window", "CanvasRenderingContext2D", "performance", NAN_TRAP)(win, Ctx2D, perf);
  return { ctx: new Ctx2D(), calls, qa: win.__qa as { nan: { count: number; by: Record<string, number>; sample: string; last: number } }, tick: (t: number) => { clock = t; } };
}

describe("canvas NaN trap", () => {
  it("counts only NaN coordinates, keeps the original behaviour and leaves undefined optional args alone", () => {
    const t = installTrap();
    const img = {};
    t.ctx.drawImage(img, 10, 20);
    t.ctx.drawImage(img, 10, 20, 30, 40);
    t.ctx.drawImage(img, 0, 0, 5, 5, 10, 10, 5, 5);
    t.ctx.fillRect(1, 2, 3, 4);
    expect(t.qa.nan.count).toBe(0);
    t.tick(5000);
    t.ctx.drawImage(img, NaN, 20, 30, 40);
    t.ctx.drawImage(img, 1, undefined, 30, 40);
    t.ctx.fillRect(0, 0, NaN, 4);
    t.ctx.arc(1, NaN, 5);
    t.ctx.fillText("x", NaN, 3);
    expect(t.qa.nan.count).toBe(4);
    expect(t.qa.nan.by).toEqual({ drawImage: 1, fillRect: 1, arc: 1, fillText: 1 });
    expect(t.qa.nan.sample).toBe("drawImage(obj, NaN, 20, 30, 40)");
    expect(t.qa.nan.last).toBe(5000);
    expect(t.calls.length).toBe(9);
  });
  it("does nothing when the page has no 2D canvas or no QA object", () => {
    expect(() => new Function("window", "CanvasRenderingContext2D", "performance", NAN_TRAP)({}, undefined, { now: () => 0 })).not.toThrow();
    expect(() => new Function("window", "CanvasRenderingContext2D", "performance", NAN_TRAP)({ CanvasRenderingContext2D: class {} }, class {}, { now: () => 0 })).not.toThrow();
  });
});

describe("analyzeNanDraws", () => {
  const info = (over: Partial<{ count: number; last: number; now: number }> = {}) => ({ count: 400, last: 13_000, now: 14_000, by: { drawImage: 380, fillRect: 20 }, sample: "drawImage(obj, NaN, NaN, 44, 80)", ...over });
  it("stays quiet for no data, a handful of calls, or calls that stopped long ago", () => {
    expect(analyzeNanDraws(null, "desktop")).toBeNull();
    expect(analyzeNanDraws(info({ count: 12 }), "desktop")).toBeNull();
    expect(analyzeNanDraws(info({ last: 2_000, now: 14_000 }), "desktop")).toBeNull();
  });
  it("names the call, the count and the likely cause when it keeps happening", () => {
    const line = analyzeNanDraws(info(), "a portrait phone (390×844)") ?? "";
    expect(line).toContain("a portrait phone (390×844)");
    expect(line).toContain("400 canvas calls");
    expect(line).toContain("drawImage");
    expect(line).toContain("box.y");
    expect(line.length).toBeLessThanOrEqual(520);
  });
});
