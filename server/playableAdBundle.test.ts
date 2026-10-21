import { describe, expect, it } from "vitest";
import sharp from "sharp";
import { unzipSync, strFromU8 } from "fflate";
import { buildProductAdBundle } from "./playableAdBundle";

const jpeg = async (c: string) => "data:image/jpeg;base64," + (await sharp({ create: { width: 800, height: 600, channels: 3, background: c } }).jpeg().toBuffer()).toString("base64");
const base = { brand: "Nord Audio", product: "Pulse One", clickUrl: "https://amplify.is/en", features: [{ label: "Battery", text: "40 h", x: 30, y: 40 }] };

describe("product ad bundle", () => {
  it("zips html for each network with a readme and tiktok config", async () => {
    const out = await buildProductAdBundle({ ...base, colors: [{ name: "Red", hex: "#cc3333", imageData: await jpeg("#cc3333") }, { name: "Blue", hex: "#3333cc", imageData: await jpeg("#3333cc") }] });
    const files = unzipSync(out.zip);
    expect(Object.keys(files).sort()).toEqual(["README.txt", "playable.html", "tiktok/config.json", "tiktok/index.html"]);
    expect(strFromU8(files["playable.html"])).toBe(out.html);
    expect(JSON.parse(strFromU8(files["tiktok/config.json"]))).toHaveProperty("playable_orientation");
    expect(strFromU8(files["README.txt"])).toContain("NOT verified");
    expect(out.bytes).toBeLessThan(5 * 1024 * 1024);
  });
  it("rejects non-image data and unsafe input", async () => {
    await expect(buildProductAdBundle({ ...base, colors: [{ name: "x", hex: "#000000", imageData: "data:text/html;base64,AAAA" }] })).rejects.toThrow();
    await expect(buildProductAdBundle({ ...base, clickUrl: "javascript:alert(1)", colors: [{ name: "x", hex: "#000000", imageData: await jpeg("#000000") }] })).rejects.toThrow();
  });
});
