import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { isKnownSpaRoute, landingSubpageFile } from "./_core/static";
import { buildPublishedSitemap } from "./publishedPages";

describe("Phase 86: white-label + MCP marketing pages", () => {
  it("maps /samstarf, /mcp and /en to static landing files", () => {
    expect(landingSubpageFile("/samstarf")).toBe("samstarf.html");
    expect(landingSubpageFile("/mcp/?x=1")).toBe("mcp.html");
    expect(landingSubpageFile("/stofa")).toBeNull();
    expect(landingSubpageFile("/en")).toBe("en.html");
    expect(landingSubpageFile("/en/")).toBe("en.html");
    expect(landingSubpageFile("/en?ref=tw")).toBe("en.html");
  });
  it("treats /en as a known route instead of a 404", () => {
    expect(isKnownSpaRoute("/en")).toBe(true);
    expect(isKnownSpaRoute("/en/")).toBe(true);
    expect(isKnownSpaRoute("/en?ref=tw")).toBe(true);
    expect(isKnownSpaRoute("/no-such-page")).toBe(false);
  });
  it("pages exist with canonical, title and footer links", () => {
    for (const [f, path] of [["samstarf", "/samstarf"], ["mcp", "/mcp"]]) {
      const html = readFileSync(`client/public/landing/${f}.html`, "utf8");
      expect(html).toContain(`<link rel="canonical" href="https://amplify.is${path}"`);
      expect(html).toContain('href="/samstarf"');
      expect(html).toContain('href="/mcp"');
    }
    const home = readFileSync("client/public/landing/index.html", "utf8");
    expect(home).toContain('<a href="/samstarf">White-label</a>');
    expect(home).toContain('<a href="/mcp">MCP-tenging</a>');
  });
  it("English homepage has canonical, hreflang alternates and studio links", () => {
    const en = readFileSync("client/public/landing/en.html", "utf8");
    expect(en).toContain('<html lang="en">');
    expect(en).toContain('<link rel="canonical" href="https://amplify.is/en">');
    expect(en).toContain('<link rel="alternate" hreflang="is" href="https://amplify.is/">');
    expect(en).toContain('<link rel="alternate" hreflang="en" href="https://amplify.is/en">');
    expect(en).toContain('<link rel="alternate" hreflang="x-default" href="https://amplify.is/en">');
    expect(en).toContain('href="/stofa?lang=en"');
  });
  it("sitemaps and llms.txt list both pages", () => {
    const xml = readFileSync("client/public/sitemap.xml", "utf8");
    expect(xml).toContain("https://amplify.is/samstarf");
    expect(xml).toContain("https://amplify.is/mcp");
    expect(xml).toContain("https://amplify.is/en");
    expect(readFileSync("client/public/llms.txt", "utf8")).toContain("https://amplify.is/samstarf");
    expect(readFileSync("client/public/llms.txt", "utf8")).toContain("https://amplify.is/en");
    expect(typeof buildPublishedSitemap).toBe("function");
  });
});

import { publishedSitemapXml } from "./publishedPages";
describe("dynamic sitemap lists the English homepage", () => {
  it("includes /en", () => {
    expect(publishedSitemapXml("https://amplify.is", [])).toContain("<loc>https://amplify.is/en</loc>");
  });
});
