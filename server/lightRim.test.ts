import { describe, expect, it } from "vitest";
import { removeLightRim } from "./sprites2d";

function disc(size: number, r: number, ring: number, ringLum: number, innerLum: number) {
  const data = new Uint8Array(size * size * 4);
  const c = size / 2;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const d = Math.hypot(x - c, y - c); const i = (y * size + x) * 4;
    if (d > r) continue;
    const v = d > r - ring ? ringLum : innerLum;
    data[i] = v; data[i + 1] = v; data[i + 2] = v; data[i + 3] = 255;
  }
  return data;
}
describe("removeLightRim", () => {
  it("darkens a white halo to the interior colour and keeps alpha", () => {
    const size = 200; const data = disc(size, 90, 3, 245, 60);
    const alphaBefore = data.filter((_, i) => i % 4 === 3).reduce((a, b) => a + b, 0);
    removeLightRim(data, size, size);
    const edge = (100 * size + 100 - 89) * 4; // x = c-89, inside ring
    expect(data[edge]).toBeLessThan(90);
    expect(data.filter((_, i) => i % 4 === 3).reduce((a, b) => a + b, 0)).toBe(alphaBefore);
  });
  it("leaves a sprite without a light rim untouched", () => {
    const size = 200; const data = disc(size, 90, 3, 70, 60); const copy = data.slice();
    removeLightRim(data, size, size);
    expect(Buffer.from(data).equals(Buffer.from(copy))).toBe(true);
  });
  it("leaves a bright interior alone", () => {
    const size = 200; const data = disc(size, 90, 3, 60, 240); const centre = (100 * size + 100) * 4;
    removeLightRim(data, size, size);
    expect(data[centre]).toBe(240);
  });
});
