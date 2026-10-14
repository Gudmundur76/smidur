import { describe, expect, it } from "vitest";
import { isKnownSpaRoute } from "./_core/static";
import { htmlToPlainText, isPlaceholderProjectName, publishedSiteBodyMarkup, publishedSitemapXml } from "./publishedPages";

describe("Phase 87 — SEO/GEO audit fixes", () => {
  it("serves the SPA only for known routes on amplify.is (no soft-404)", () => {
    for (const ok of ["/", "/stofa", "/projects/12", "/projects/12/smidja", "/share/futhark-2d", "/inneign", "/tengingar/", "/white-label", "/w/futhark", "/w/futhark/p/3", "/stofa?endurgera=1"]) {
      expect(isKnownSpaRoute(ok, "amplify.is"), ok).toBe(true);
    }
    for (const bad of ["/thetta-er-ekki-til", "/p/xyz", "/projects/1/foo", "/share/a/b", "/404"]) {
      expect(isKnownSpaRoute(bad, "amplify.is"), bad).toBe(false);
    }
    // Partner domains own their routes (white-label /p/:id, /credits, /signin).
    expect(isKnownSpaRoute("/p/3", "studio.example.com")).toBe(true);
  });
  it("drops placeholder-named projects from the sitemap", () => {
    expect(isPlaceholderProjectName("Nýtt verkefni")).toBe(true);
    expect(isPlaceholderProjectName("Amplify")).toBe(true);
    expect(isPlaceholderProjectName("Arkitektastofan Vör")).toBe(false);
    const xml = publishedSitemapXml("https://amplify.is", [
      { name: "Nýtt verkefni", publicSlug: "nytt-verkefni-1", publishedAt: new Date("2026-10-01") },
      { name: "Vör", publicSlug: "vor-1", publishedAt: new Date("2026-10-02") },
    ]);
    expect(xml).toContain("/share/vor-1");
    expect(xml).not.toContain("nytt-verkefni-1");
  });
  it("renders crawler-visible body for published websites", () => {
    const html = publishedSiteBodyMarkup({ name: "Vör <arkitektar>", prompt: "HUGMYND: Vefsíða fyrir arkitektastofu. Sýnir verkefni og teymi. Bókun á fundi.", suggestion: null, publishedAt: null }, "https://amplify.is", "vor-1");
    expect(html).toContain("<h1>Vör &lt;arkitektar&gt;</h1>");
    expect(html).toContain("<h2>Um verkefnið</h2>");
    expect(html).toContain('href="https://amplify.is/share/vor-1"');
    expect(html).not.toContain("HUGMYND");
  });
  it("turns landing HTML into readable text for llms-full.txt", () => {
    const text = htmlToPlainText("<html><body><nav>skip</nav><h1>Amplify</h1><p>Íslensk&nbsp;smiðja &amp; stofa</p><ul><li>Vefir</li></ul><script>x()</script></body></html>");
    expect(text).toContain("# Amplify");
    expect(text).toContain("Íslensk smiðja & stofa");
    expect(text).toContain("- Vefir");
    expect(text).not.toContain("skip");
    expect(text).not.toContain("x()");
  });
});
