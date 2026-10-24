import { describe, expect, it } from "vitest";

import { needsPolish, needsRepair, qaBetter, qaPolishRequest, qaRepairRequest, summarize } from "./index";
describe("layout findings drive the QA loop", () => {
  const base = { ran: true, score: 8, phase: "play", started: true, fps: { desktop: 60, mobile: 30 }, hard: [] as string[], issues: [] as string[], warnings: [] as string[], durationMs: 1 } as never as Parameters<typeof needsPolish>[0];
  it("hard layout failures request a repair that names them", () => {
    const s = { ...base, hard: ["On a portrait phone (390×844) the JUMP button overlaps the rune bar."] };
    expect(needsRepair(s)).toBe(true);
    expect(qaRepairRequest(s)).toContain("JUMP button overlaps");
  });
  it("soft layout warnings trigger a polish round even at a good score, and fewer warnings count as better", () => {
    const a = { ...base, layoutWarnings: ["HUD panel touches the screen edge on a landscape phone."] };
    expect(needsPolish(a)).toBe(true);
    expect(qaPolishRequest(a)).toContain("HUD panel touches");
    const b = { ...base, layoutWarnings: [] };
    expect(needsPolish(b)).toBe(false);
    expect(qaBetter(b, a)).toBe(true);
    expect(qaBetter(a, b)).toBe(false);
  });
  it("summarize exposes layout warnings from the report", () => {
    const report = { ran: true, started: true, fps: {}, hard: [], warnings: [], errors: [], missingAssets: [], shots: [], layout: { hard: [], warnings: ["x overlaps y"] }, durationMs: 1 } as never;
    expect(summarize(report, null).layoutWarnings).toEqual(["x overlaps y"]);
  });
});

describe("layout probe: scroll containers", () => {
  it("does not treat rows inside a scrolling list as fixed (they are reachable by scrolling)", async () => {
    const { LAYOUT_PROBE } = await import("./layout");
    expect(LAYOUT_PROBE).toContain("overflowY");
    expect(LAYOUT_PROBE).toContain("scrollHeight > n.clientHeight");
  });
});

describe("layout: text fields in panels", () => {
  const it0 = { x: 45, y: 380, w: 300, h: 60, fixed: true, parent: -1, coveredBy: null, coveredByArea: 0, covered: 0, offscreen: 0 };
  const snap = (label: string) => ({ vw: 390, vh: 844, items: [{ ...it0, label }], canvas: { x: 0, y: 0, w: 390, h: 844 } }) as never;
  it("does not warn about an input sitting over the middle of the play area", async () => {
    const { analyzeLayout } = await import("./layout");
    expect(analyzeLayout(snap('input#nm.min-h-11'), "a portrait phone").warnings.length).toBe(0);
  });
  it("still warns about a fixed button over the middle", async () => {
    const { analyzeLayout } = await import("./layout");
    const f = analyzeLayout({ vw: 390, vh: 844, items: [{ ...it0, w: 100, x: 145, label: 'button "Fire"' }], canvas: { x: 0, y: 0, w: 390, h: 844 } } as never, "a portrait phone");
    expect(f.warnings.length).toBe(1);
  });
  it("does not warn about menu actions such as TRY AGAIN or SAVE", async () => {
    const { analyzeLayout } = await import("./layout");
    for (const label of ['button.rounded-none "TRY AGAIN →"', 'button.min-h-11 "SAVE"']) expect(analyzeLayout(snap(label), "a portrait phone").warnings.length).toBe(0);
  });
});
