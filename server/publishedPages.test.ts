import { describe, expect, it } from "vitest";
import { publishedHeadMarkup, metaDescription, publishedSitemapXml } from "./publishedPages";

const project = {
  name: "Arkitektastofa Vörður",
  prompt: "Byggðu vefsíðu fyrir arkitektastofu",
  suggestion: "Nútímaleg vefsíða með verkefnasafni og tengiliðum",
  publishedAt: new Date("2026-10-08T12:00:00Z"),
};

describe("Phase 63 — SEO fyrir birt verkefni", () => {
  it("sitemap listar /share-slóðir birtra verkefna með lastmod", () => {
    const xml = publishedSitemapXml("https://amplify.is", [
      { name: project.name, publicSlug: "arkitektastofa-vor-ur-fade8aaf3c", publishedAt: project.publishedAt },
      { name: "JES Game Studios", publicSlug: "jes-game-studios-4c15c8d882", publishedAt: null },
    ]);
    expect(xml).toContain("<loc>https://amplify.is/share/arkitektastofa-vor-ur-fade8aaf3c</loc>");
    expect(xml).toContain("<lastmod>2026-10-08</lastmod>");
    expect(xml).toContain("jes-game-studios");
    expect(xml).toContain("<loc>https://amplify.is/</loc>");
    expect(xml).not.toContain("/stofa");
  });

  it("sitemap hreinlæti: vörumerkið er myndarlegt (escape) og engin óleyfileg slóð", () => {
    const xml = publishedSitemapXml("https://amplify.is", [{ name: "Nafn & Slóð<test>", publicSlug: "nafn-1", publishedAt: null }]);
    // Nafnið er aldrei notað sem slóð — aðeins publicSlug fer í sitemap.
    expect(xml).toContain("share/nafn-1");
    expect(xml).not.toContain("Nafn &");
  });

  it("head-injection fær title, lýsingu, canonical og JSON-LD", () => {
    const head = publishedHeadMarkup(project, "https://amplify.is", "arkitektastofa-vor-ur-fade8aaf3c");
    expect(head).toContain("<title>Arkitektastofa Vörður — byggt með Amplify</title>");
    expect(head).toContain('rel="canonical" href="https://amplify.is/share/arkitektastofa-vor-ur-fade8aaf3c"');
    expect(head).toContain('property="og:title"');
    expect(head).toContain('"@type":"CreativeWork"');
    expect(head).toContain('name="robots" content="index,follow"');
    // description kemur úr suggestion (ekki prompti) þegar hún er til
    expect(head).toContain("Nútímaleg vefsíða");
    expect(head).not.toContain("Byggðu vefsíðu fyrir");
  });

  it("head-injection fellur aftur í prompt þegar suggestion vantar", () => {
    const head = publishedHeadMarkup({ ...project, suggestion: null }, "https://amplify.is", "s");
    expect(head).toContain("Byggðu vefsíðu fyrir");
  });

  it("cleans spec headings and markdown out of meta descriptions (Phase 65)", () => {
    const d = metaDescription("HUGMYND\nNútímalegur **vefur** fyrir stúdíó.\n\nFYRSTA ÚTGÁFA\n- **Forsíða** og leikir");
    expect(d.startsWith("Nútímalegur vefur")).toBe(true);
    expect(d).not.toContain("HUGMYND");
    expect(d).not.toContain("**");
    expect(metaDescription("orð ".repeat(80)).length).toBeLessThanOrEqual(161);
  });
});
