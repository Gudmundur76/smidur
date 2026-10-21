import { describe, expect, it } from "vitest";
import sharp from "sharp";
import { buildPlayableAd, normalizePlayableInput, productImageDataUri, validatePlayableAd } from "./playableAd";

const base = { brand: "Fjord Coffee", product: "Cold Brew 6-pack", prizes: ["10% OFF", "FREE SHIP", "15% OFF", "GIFT"], clickUrl: "https://example.com/shop?utm=playable" };

describe("playable ad generator", () => {
  it("builds a single file that passes every network check", async () => {
    const png = await sharp({ create: { width: 600, height: 600, channels: 3, background: "#c9a24b" } }).png().toBuffer();
    const html = buildPlayableAd({ ...base, imageDataUri: await productImageDataUri(png) });
    const r = validatePlayableAd(html);
    expect(r.errors).toEqual([]);
    expect(r.ok).toBe(true);
    expect(r.bytes).toBeLessThan(200_000);
  });
  it("escapes brand text and script data", () => {
    const html = buildPlayableAd({ ...base, brand: '<img src=x onerror=alert(1)>', prizes: ["</script>A", "B", "C", "D"] });
    expect(html).not.toContain("<img src=x");
    expect(html).not.toContain("</script>A");
    expect(validatePlayableAd(html).ok).toBe(true);
  });
  it("rejects bad input", () => {
    expect(() => normalizePlayableInput({ ...base, prizes: ["a", "b"] })).toThrow();
    expect(() => normalizePlayableInput({ ...base, clickUrl: "javascript:alert(1)" })).toThrow();
    expect(() => normalizePlayableInput({ ...base, clickUrl: "nope" })).toThrow();
  });
  it("clamps winIndex and ignores invalid colors", () => {
    const n = normalizePlayableInput({ ...base, winIndex: 99, colors: { bg: "red", accent: "#112233" } });
    expect(n.winIndex).toBe(3);
    expect(n.bg).toBe("#1E2B1F");
    expect(n.accent).toBe("#112233");
  });
  it("validator catches external loads and network calls", () => {
    const bad = buildPlayableAd(base).replace("</body>", '<script src="https://cdn.x/a.js"></script><script>fetch("/x")</script></body>');
    const r = validatePlayableAd(bad);
    expect(r.ok).toBe(false);
    expect(r.errors.join(" ")).toMatch(/External <script src>/);
    expect(r.errors.join(" ")).toMatch(/Network API/);
  });
});
