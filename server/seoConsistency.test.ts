import { readFileSync, existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { LANDING_SUBPAGES } from "./_core/static";
import { publishedSitemapXml } from "./publishedPages";

const pub = (f: string) => readFileSync(`client/public/${f}`, "utf8");

describe("SEO consistency", () => {
  it("llms.txt and the Icelandic page no longer say closed beta or full 3D games", () => {
    const llms = pub("llms.txt");
    const is = pub("landing/index.html");
    expect(llms).not.toMatch(/closed beta/i);
    expect(llms).not.toMatch(/rigged GLB/i);
    expect(is).not.toMatch(/Skrá mig í beta|Skráning í beta/);
    expect(is).not.toMatch(/Three\.js|cannon-es|3D-leiki/);
  });
  it("every named AI bot group also excludes the private routes", () => {
    const groups = pub("robots.txt").split(/\n(?=User-agent:)/);
    for (const g of groups) {
      expect(g).toContain("Disallow: /stofa");
      expect(g).toContain("Disallow: /inneign");
    }
  });
  it("has dedicated landing pages in routes, files and the sitemap", () => {
    const xml = publishedSitemapXml("https://amplify.is", []);
    for (const p of ["game-maker", "website-builder", "web-app-builder", "pricing"]) {
      expect(LANDING_SUBPAGES[`/en/${p}`]).toBe(`${p}.html`);
      expect(existsSync(`client/public/landing/${p}.html`)).toBe(true);
      expect(xml).toContain(`<loc>https://amplify.is/en/${p}</loc>`);
      expect(pub(`landing/${p}.html`)).not.toMatch(/lifetime|never expire/i);
    }
  });
  it("has Icelandic twins linked with hreflang", () => {
    const pairs: Record<string, string> = { "game-maker": "leikjavel", "website-builder": "vefsmidur", "web-app-builder": "vefforrit", pricing: "verd" };
    const xml = publishedSitemapXml("https://amplify.is", []);
    for (const [en, is] of Object.entries(pairs)) {
      expect(LANDING_SUBPAGES[`/${is}`]).toBe(`${is}.html`);
      expect(xml).toContain(`<loc>https://amplify.is/${is}</loc>`);
      expect(pub(`landing/${en}.html`)).toContain(`hreflang="is" href="https://amplify.is/${is}"`);
      expect(pub(`landing/${is}.html`)).toContain(`hreflang="en" href="https://amplify.is/en/${en}"`);
      expect(pub(`landing/${is}.html`)).not.toMatch(/lifetime|never expire/i);
    }
  });
});
