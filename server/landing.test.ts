import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const publicDir = path.resolve(import.meta.dirname, "../client/public");
const landingDir = path.join(publicDir, "landing");
const html = readFileSync(path.join(landingDir, "index.html"), "utf8");
const robots = readFileSync(path.join(publicDir, "robots.txt"), "utf8");
const sitemap = readFileSync(path.join(publicDir, "sitemap.xml"), "utf8");
const og = readFileSync(path.join(landingDir, "og.png"));
const runtimeVendor = readFileSync(path.join(landingDir, "v2/runtime/vendor.js"));
const runtimeTailwind = readFileSync(path.join(landingDir, "v2/runtime/tailwind.js"));
const heroAsset = readFileSync(path.join(landingDir, "v2/assets/import-595de3439cf453e3_eb2eb40e.webp"));
const fraunces = readFileSync(path.join(landingDir, "v2/fonts/fraunces-var.woff2"));

describe("public landing storefront", () => {
  it("ships the redesigned Amplify landing with crawler-visible Icelandic metadata", () => {
    expect(html).toContain('<html lang="is">');
    expect(html).toContain("<title>Amplify — Vefur og markaðsefni á dögum</title>");
    expect(html).toContain('name="description"');
    expect(html).toContain('rel="canonical" href="https://amplify.is/"');
    expect(html).toContain('hreflang="is"');
    expect(html).toContain('hreflang="x-default"');
    expect(html).toContain('property="og:image" content="https://amplify.is/landing/og.png"');
    expect(html).toContain("Vefurinn þinn og markaðsefnið — byggð á dögum.");
    expect(html).toContain("<noscript>");
    expect(html).toContain("Sækja um beta-aðgang");
  });

  it("declares structured data for AI/search engines and keeps private routes out of sitemap", () => {
    expect(html).toContain('type="application/ld+json"');
    expect(html).toContain('"@type":"Organization"'.replace('":"', '": "'));
    expect(html).toContain('"@type": "Service"');
    expect(html).toContain('"areaServed"');
    expect(html).toContain('"name": "Opnum samtalið"');
    expect(html).toContain('"name": "Novus"');
    expect(html).toContain('"name": "Viðskiptastofan"');
    expect(sitemap).toContain("<loc>https://amplify.is/</loc>");
    expect(sitemap).not.toContain("/inneign");
    expect(sitemap).not.toContain("/kostnadur");
    expect(sitemap).not.toContain("/stofa");
    expect(robots).toContain("Disallow: /api/");
    expect(robots).toContain("Disallow: /stofa");
    expect(robots).toContain("Sitemap: https://amplify.is/sitemap-index.xml");
  });

  it("serves the exported app from versioned landing assets and keeps studio navigation on the real app", () => {
    expect(html).toContain('src="/landing/v2/runtime/tailwind.js?v=34"');
    expect(html).toContain('src="/landing/v2/runtime/vendor.js?v=34"');
    expect(html).toContain('/landing/v2/assets/import-595de3439cf453e3_eb2eb40e.webp');
    expect(html).toContain('url("/landing/v2/fonts/fraunces-var.woff2")');
    expect(html).toContain("window.location.assign('/stofa')");
    expect(html).toContain("href === '#/stofa'");
    expect(html).toContain("next.hash === '#/stofa'");
    expect(html).toContain('globalThis.__AMPLIFY_EXPORT_SUBMIT_URL__ = "https://amplify.is/api/public/submit";');
    expect(html).not.toContain("VITE_");
    expect(html).not.toContain("OPENROUTER");
    expect(html).not.toContain("GITHUB_CLIENT_SECRET");
  });

  it("has all files referenced by the redesigned landing", () => {
    expect(runtimeVendor.length).toBeGreaterThan(100_000);
    expect(runtimeTailwind.length).toBeGreaterThan(100_000);
    expect(heroAsset.length).toBeGreaterThan(10_000);
    expect(fraunces.length).toBeGreaterThan(10_000);
    expect(og.length).toBeGreaterThan(10_000);
  });
});
