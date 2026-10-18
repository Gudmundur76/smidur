import { describe, expect, it } from "vitest";
import { analyzeLayout, LAYOUT_PROBE, type LayoutItem, type LayoutSnapshot } from "./gameQa/layout";
import { findChrome, launchBrowser, openPage } from "./gameQa/chrome";

const item = (over: Partial<LayoutItem>): LayoutItem => ({
  label: 'button "X"', x: 0, y: 0, w: 80, h: 40, fixed: true, parent: -1, coveredBy: null, coveredByArea: 0, covered: 0, offscreen: 0, ...over,
});
const snap = (items: LayoutItem[], canvas: LayoutSnapshot["canvas"] = null): LayoutSnapshot => ({ vw: 844, vh: 390, items, canvas });

describe("analyzeLayout", () => {
  it("is quiet for a clean layout", () => {
    const r = analyzeLayout(snap([item({ label: "a", x: 10, y: 10 }), item({ label: "b", x: 200, y: 10 })]), "desktop");
    expect(r).toEqual({ hard: [], warnings: [] });
  });
  it("flags two overlapping controls once", () => {
    const r = analyzeLayout(snap([item({ label: 'button "JUMP"', x: 700, y: 300 }), item({ label: 'button "BERSERK"', x: 720, y: 310 })]), "a landscape phone (844×390)");
    expect(r.hard).toHaveLength(1);
    expect(r.hard[0]).toMatch(/JUMP.*BERSERK.*overlap by \d+%/);
    expect(r.hard[0]).toMatch(/^On a landscape phone/);
  });
  it("ignores a control inside its own container and full-screen layers", () => {
    const r = analyzeLayout(snap([item({ label: "bar", x: 0, y: 340, w: 300, h: 50 }), item({ label: "btn", x: 10, y: 345, w: 60, h: 40, parent: 0 }), item({ label: "backdrop", x: 0, y: 0, w: 844, h: 390 })]), "x");
    expect(r.hard).toEqual([]);
  });
  it("flags a control covered by another element but not by a full-screen modal", () => {
    const covered = analyzeLayout(snap([item({ label: 'a "Play"', covered: 1, coveredBy: 'div.badge', coveredByArea: 0.02 })]), "desktop");
    expect(covered.hard[0]).toMatch(/Play.*covered by div\.badge/);
    const modal = analyzeLayout(snap([item({ label: 'a "Play"', covered: 1, coveredBy: "div.modal", coveredByArea: 0.9 })]), "desktop");
    expect(modal.hard).toEqual([]);
  });
  it("flags a fixed control pushed off-screen", () => {
    const r = analyzeLayout(snap([item({ label: 'button "ATTACK"', offscreen: 0.5 })]), "a portrait phone (390×844)");
    expect(r.hard[0]).toMatch(/ATTACK.*50% clipped/);
  });
  it("warns about a small control over the middle of the play area", () => {
    const r = analyzeLayout(snap([item({ label: 'button "?"', x: 400, y: 180, w: 30, h: 30 })], { x: 0, y: 0, w: 844, h: 390 }), "desktop");
    expect(r.hard).toEqual([]);
    expect(r.warnings[0]).toMatch(/middle of the play area/);
  });
  it("returns nothing without a snapshot", () => {
    expect(analyzeLayout(null, "x")).toEqual({ hard: [], warnings: [] });
  });
});

const chrome = findChrome();
describe.skipIf(!chrome)("LAYOUT_PROBE in a real browser", () => {
  const page = `<!doctype html><meta name=viewport content="width=device-width">
  <style>body{margin:0;background:#111}canvas{position:fixed;inset:0;width:100vw;height:100vh}
  button{position:fixed;width:90px;height:44px}
  #jump{right:20px;bottom:20px}#bers{right:60px;bottom:30px}
  #ok{left:20px;bottom:20px}#cover{position:fixed;left:10px;bottom:10px;width:120px;height:70px;background:red;z-index:9}
  #far{right:-60px;top:20px}</style>
  <canvas></canvas><button id=jump>JUMP</button><button id=bers>BERSERK</button><button id=ok>OK</button><div id=cover></div><button id=far>FAR</button>`;
  it("sees overlap, cover and clipping that a real layout engine produces", async () => {
    const browser = await launchBrowser(chrome!);
    try {
      const p = await openPage(browser.cdp);
      await p.send("Emulation.setDeviceMetricsOverride", { width: 844, height: 390, deviceScaleFactor: 1, mobile: false });
      await p.send("Page.navigate", { url: "data:text/html;base64," + Buffer.from(page).toString("base64") });
      await new Promise(r => setTimeout(r, 800));
      const res = await p.send<{ result: { value: LayoutSnapshot } }>("Runtime.evaluate", { expression: LAYOUT_PROBE, returnByValue: true });
      const found = analyzeLayout(res.result.value, "a landscape phone (844×390)");
      const text = found.hard.join("\n");
      expect(text).toMatch(/JUMP.*BERSERK.*overlap|BERSERK.*JUMP.*overlap/);
      expect(text).toMatch(/OK.*covered by div#cover/);
      expect(text).toMatch(/FAR.*clipped/);
      await p.close();
    } finally {
      browser.close();
    }
  }, 40_000);
});
