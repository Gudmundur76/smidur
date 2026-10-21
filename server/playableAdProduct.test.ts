import { describe, expect, it } from "vitest";
import { buildProductAd, validateProductAd } from "./playableAdProduct";

const svg = `<svg viewBox="0 0 10 10"><rect class="tint" width="10" height="10"/></svg>`;
const base = {
  brand: "Nord Audio", product: "Pulse One", clickUrl: "https://amplify.is/en", svg,
  colors: [{ name: "Moss", hex: "#4d6b50" }],
  features: [{ label: "Battery", text: "40 h", x: 20, y: 60 }],
};
describe("product playable ad", () => {
  it("builds a valid small single file", () => {
    const r = validateProductAd(buildProductAd(base));
    expect(r.errors).toEqual([]);
    expect(r.bytes).toBeLessThan(40_000);
  });
  it("rejects unsafe svg, bad colours and bad urls", () => {
    expect(() => buildProductAd({ ...base, svg: "<svg viewBox='0 0 1 1'><script>1</script></svg>" })).toThrow();
    expect(() => buildProductAd({ ...base, svg: "<svg viewBox='0 0 1 1'><image href='https://x.y/a.png'/></svg>" })).toThrow();
    expect(() => buildProductAd({ ...base, colors: [{ name: "x", hex: "red" }] })).toThrow();
    expect(() => buildProductAd({ ...base, clickUrl: "javascript:alert(1)" })).toThrow();
  });
  it("escapes advertiser text", () => {
    const html = buildProductAd({ ...base, brand: "<b>x</b>", features: [{ label: "<i>", text: "<script>x</script>", x: 5, y: 5 }] });
    expect(html).not.toContain("<b>x</b>");
    expect(html).not.toContain("<script>x</script>");
  });
});
