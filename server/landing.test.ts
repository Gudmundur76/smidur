import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const publicDir = path.resolve(import.meta.dirname, "../client/public");
const landingDir = path.join(publicDir, "landing");
const html = readFileSync(path.join(landingDir, "index.html"), "utf8");
const robots = readFileSync(path.join(publicDir, "robots.txt"), "utf8");
const sitemap = readFileSync(path.join(publicDir, "sitemap.xml"), "utf8");
const llms = readFileSync(path.join(publicDir, "llms.txt"), "utf8");
const og = readFileSync(path.join(landingDir, "og.png"));

/** Visible text of the initial HTML (what a crawler or AI agent sees without running JS). */
const bodyText = html
  .slice(html.indexOf("<body"))
  .replace(/<script[\s\S]*?<\/script>/g, "")
  .replace(/<[^>]+>/g, " ")
  .replace(/\s+/g, " ");

describe("public landing storefront (Phase 65 static redesign)", () => {
  it("ships crawler-visible Icelandic metadata", () => {
    expect(html).toContain('<html lang="is">');
    expect(html).toContain("<title>Amplify.is: AI-leikjasmiður fyrir vafra- og Telegram-leiki</title>");
    expect(html).toContain('name="description"');
    expect(html).toContain('rel="canonical" href="https://amplify.is/"');
    expect(html).toContain('hreflang="is"');
    expect(html).toContain('hreflang="x-default"');
    expect(html).toContain('property="og:image" content="https://amplify.is/landing/og.png"');
    expect(html).toContain('name="twitter:card" content="summary_large_image"');
    expect(html).toContain('href="https://amplify.is/llms.txt"');
  });

  it("renders all main content in the initial HTML with exactly one h1", () => {
    expect(html.match(/<h1[\s>]/g)?.length).toBe(1);
    expect(bodyText).toContain("AI-leikjasmiður fyrir vafra-");
    for (const text of ["Hvað er Amplify?", "Ein vél.", "Byggðu leiki", "Opnum samtalið", "Novus", "Viðskiptastofan", "Þjónusta fyrst.", "Smíða minn eigin leik", "Hvernig fæ ég aðgang?"]) {
      expect(bodyText).toContain(text);
    }
    // No client-rendered app shell: the old exported bundle hid content from crawlers.
    expect(html).not.toContain('<div id="root"></div>');
    expect(html).not.toContain("/landing/v2/runtime/vendor.js");
  });

  it("uses real links for studio, published projects and portfolio", () => {
    expect(html).toContain('href="/stofa"');
    expect(html).toContain('href="/share/jes-game-studios-4c15c8d882"');
    expect(html).toContain('href="https://opnum.xyz/"');
    expect(html).toContain('href="https://novus.is/"');
    expect(html).toContain('href="https://vidskiptastofan.is/"');
    expect(html).not.toMatch(/href="#\//);
    expect(html).toContain('location.hash === "#/stofa"');
  });

  it("declares structured data for AI/search engines", () => {
    const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
    expect(blocks.length).toBe(1);
    const graph = JSON.parse(blocks[0][1])["@graph"] as Array<Record<string, unknown>>;
    const types = graph.map(node => node["@type"]);
    for (const type of ["Organization", "WebSite", "SoftwareApplication", "Service", "ItemList", "FAQPage"]) {
      expect(types).toContain(type);
    }
    const faq = graph.find(node => node["@type"] === "FAQPage") as { mainEntity: Array<{ name: string }> };
    expect(faq.mainEntity.length).toBeGreaterThanOrEqual(6);
    // Every FAQ question in JSON-LD must also be visible on the page.
    for (const q of faq.mainEntity) expect(bodyText).toContain(q.name);
  });

  it("keeps the beta form and gallery wired to public APIs", () => {
    expect(html).toContain('id="amplify-beta-form"');
    expect(html).toContain('fetch("/api/beta/signup"');
    expect(html).toContain('fetch("/api/public/gallery")');
    expect(html).not.toContain("VITE_");
    expect(html).not.toContain("OPENROUTER");
    expect(html).not.toContain("GITHUB_CLIENT_SECRET");
  });

  it("references only fonts that exist", () => {
    for (const match of html.matchAll(/url\("(\/landing\/v2\/fonts\/[^"]+)"\)/g)) {
      expect(existsSync(path.join(publicDir, match[1]))).toBe(true);
    }
    expect(og.length).toBeGreaterThan(10_000);
  });

  it("keeps private routes out of robots/sitemap and publishes llms.txt", () => {
    expect(sitemap).toContain("<loc>https://amplify.is/</loc>");
    expect(sitemap).not.toContain("/inneign");
    expect(sitemap).not.toContain("/kostnadur");
    expect(sitemap).not.toContain("/stofa");
    expect(robots).toContain("Disallow: /api/");
    expect(robots).toContain("Disallow: /stofa");
    expect(robots).toContain("Sitemap: https://amplify.is/sitemap.xml");
    expect(llms.startsWith("# Amplify")).toBe(true);
    expect(llms).toContain("https://amplify.is/");
  });
});
