import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const landingPath = path.resolve(import.meta.dirname, "../client/public/landing/index.html");
const cssPath = path.resolve(import.meta.dirname, "../client/public/landing/landing.css");
const ogPath = path.resolve(import.meta.dirname, "../client/public/landing/og.png");
const html = readFileSync(landingPath, "utf8");
const css = readFileSync(cssPath, "utf8");
const og = readFileSync(ogPath);

describe("public landing storefront", () => {
  it("ships crawler-visible Icelandic content and SEO metadata", () => {
    expect(html).toContain('<html lang="is">');
    expect(html).toContain("<title>Amplify — Vefur og markaðsefni á dögum</title>");
    expect(html).toContain('name="description"');
    expect(html).toContain('rel="canonical" href="https://amplify.is/"');
    expect(html).toContain('property="og:image" content="https://amplify.is/landing/og.png"');
    expect(html).toContain("<h1 id=\"hero-title\">Vefurinn þinn og markaðsefnið — byggð á dögum.</h1>");
    expect(html).toContain("Ein vél. Allt sem vefurinn þarf.");
    expect(html).toContain("Verkefni sem sýna hvernig vélin er notuð.");
    expect(html).toContain("opnum.xyz");
    expect(html).toContain("novus.is");
    expect(html).toContain("vidskiptastofan.is");
    expect(html).toContain("Sækja um beta-aðgang");
  });

  it("links only to public landing anchors and the locked studio", () => {
    expect(html).toContain('href="/stofa"');
    expect(html).not.toContain('href="/api/');
    expect(html).not.toContain("VITE_");
    expect(html).not.toContain("OPENROUTER");
    expect(html).not.toContain("GITHUB_CLIENT_SECRET");
  });

  it("has the stylesheet and social image it declares", () => {
    expect(css).toContain('@font-face');
    expect(css).toContain(".studio-board");
    expect(css).toContain(".portfolio-grid");
    expect(og.length).toBeGreaterThan(10_000);
  });
});
