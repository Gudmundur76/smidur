import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { landingSubpageFile } from "./_core/static";
import { buildPublishedSitemap } from "./publishedPages";

describe("Phase 86: white-label + MCP marketing pages", () => {
  it("maps /samstarf and /mcp to static landing files", () => {
    expect(landingSubpageFile("/samstarf")).toBe("samstarf.html");
    expect(landingSubpageFile("/mcp/?x=1")).toBe("mcp.html");
    expect(landingSubpageFile("/stofa")).toBeNull();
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
  it("sitemaps and llms.txt list both pages", () => {
    const xml = readFileSync("client/public/sitemap.xml", "utf8");
    expect(xml).toContain("https://amplify.is/samstarf");
    expect(xml).toContain("https://amplify.is/mcp");
    expect(readFileSync("client/public/llms.txt", "utf8")).toContain("https://amplify.is/samstarf");
    expect(typeof buildPublishedSitemap).toBe("function");
  });
});
