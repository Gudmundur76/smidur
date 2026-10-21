import { describe, expect, it } from "vitest";
import { buildEngineAd, validateEngineAd } from "./playableAdEngine";

const url = "https://amplify.is/en?utm_source=playable";

describe("Amplify engine playable ad", () => {
  it("is a single small file that passes every network check", () => {
    const html = buildEngineAd({ clickUrl: url });
    const r = validateEngineAd(html);
    expect(r.errors).toEqual([]);
    expect(r.bytes).toBeLessThan(60_000);
  });
  it("is honest that the build is an example and is in English", () => {
    const html = buildEngineAd({ clickUrl: url });
    expect(html).toContain("Example build");
    expect(html).toContain('lang="en"');
  });
  it("does not rely on a runic font (runes are drawn as strokes)", () => {
    expect(buildEngineAd({ clickUrl: url })).not.toMatch(/[\u16A0-\u16FF]|\\u16[A-F0-9]{2}/);
  });
  it("escapes text and rejects unsafe click URLs", () => {
    const html = buildEngineAd({ clickUrl: url, headline: "<script>x</script>", cta: '"><img src=x>' });
    expect(html).not.toContain("<script>x</script>");
    expect(html).not.toContain('"><img');
    expect(() => buildEngineAd({ clickUrl: "javascript:alert(1)" })).toThrow();
    expect(() => buildEngineAd({ clickUrl: "nope" })).toThrow();
  });
});
