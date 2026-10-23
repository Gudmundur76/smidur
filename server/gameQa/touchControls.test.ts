import { describe, expect, it } from "vitest";
import { analyzeTouchControls, type TouchButtonInfo } from "./touchControls";
const b = (name: string, size: number, o: Partial<TouchButtonInfo> = {}): TouchButtonInfo => ({ name, w: size, h: size, opacity: 1, bgAlpha: 0.85, borderPx: 2, bottomGap: 24, text: name, ...o });
describe("analyzeTouchControls", () => {
  it("accepts a large solid fire button with clear d-pad", () => {
    expect(analyzeTouchControls([b("left", 56), b("right", 56), b("fire", 96), b("dash", 64)])).toEqual([]);
  });
  it("flags an undersized, faint main action", () => {
    const w = analyzeTouchControls([b("left", 56, { bgAlpha: 0.2, borderPx: 1 }), b("fire", 48, { bgAlpha: 0.2, borderPx: 1 })]);
    expect(w.join(" ")).toMatch(/main action button \(fire\)/);
    expect(w.join(" ")).toMatch(/faint/);
  });
  it("flags tiny buttons and ignores games without touch buttons", () => {
    expect(analyzeTouchControls([b("jump", 36)]).join(" ")).toMatch(/too small/);
    expect(analyzeTouchControls([])).toEqual([]);
  });
});
