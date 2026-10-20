import { describe, expect, it } from "vitest";
import { despillMagenta } from "./sprites2d";

const px = (r: number, g: number, b: number, a = 255) => [r, g, b, a];
describe("despillMagenta", () => {
  it("removes purple/pink tint but keeps ember orange, teal, moss and neutral tones", () => {
    const pixels = [px(180, 60, 200), px(224, 98, 42), px(127, 183, 201), px(30, 43, 31), px(120, 120, 120), px(200, 40, 220, 0)];
    const data = Buffer.from(pixels.flat());
    const changed = despillMagenta(data, pixels.length);
    expect(changed).toBe(1);
    expect([...data.subarray(0, 4)]).toEqual([expect.any(Number), 60, expect.any(Number), 255]);
    expect(Math.min(data[0], data[2]) - data[1]).toBeLessThanOrEqual(18);
    expect([...data.subarray(4, 20)]).toEqual([...px(224, 98, 42), ...px(127, 183, 201), ...px(30, 43, 31), ...px(120, 120, 120)]);
    expect([...data.subarray(20, 24)]).toEqual(px(200, 40, 220, 0)); // transparent pixels are skipped
  });
});
