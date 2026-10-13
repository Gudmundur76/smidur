import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { clipText, fallbackGameListing, gameDimensionOfSpec, gameKeyArtKey, isGameSpec, normalizeGameListing } from "../shared/gameListing";
import { generateGameListing, parseStoredListing } from "./gameListing";
import { applyPageParts, llmsWithGames, publishedGameBodyMarkup, publishedGameHeadMarkup, publishedHeadMarkup } from "./publishedPages";

const spec2d = {
  designSystem: { game: true },
  visualKit: {
    assets: [
      { kind: "sprite", spriteKind: "far", src: "/manus-storage/visual-kit/far_1.jpg" },
      { kind: "image", usage: "hero", src: "/manus-storage/visual-kit/key_1.png" },
      { kind: "image", usage: "hero", archived: true, src: "/manus-storage/visual-kit/old.png" },
    ],
  },
};

describe("Phase 80 — game listing model", () => {
  it("detects games, dimension and key art", () => {
    expect(isGameSpec(spec2d)).toBe(true);
    expect(isGameSpec({ designSystem: {} })).toBe(false);
    expect(gameDimensionOfSpec(spec2d)).toBe("2d");
    expect(gameDimensionOfSpec({ designSystem: { game: true } })).toBe("3d");
    expect(gameKeyArtKey(spec2d)).toBe("visual-kit/key_1.png");
    expect(gameKeyArtKey({ visualKit: { assets: [{ kind: "image", src: "https://evil.example/x.png" }] } })).toBeNull();
  });

  it("normalises a sloppy LLM reply by clipping, de-duplicating and keeping the name in the title", () => {
    const listing = normalizeGameListing({
      title: "Norse Action Arena " + "x".repeat(80),
      description: "A **Norse** action game. ".repeat(12),
      genres: ["Action", "action", "Platformer", "Roguelite", "Arena", "Extra"],
      keywords: ["a", "norse game"],
      controls: [{ input: "A / D", action: "Move" }, { input: "", action: "x" }],
      faq: [{ question: "Is it free?", answer: "Yes." }],
    }, { name: "FÚÞARK", dimension: "2d", source: "llm" });
    expect(listing.title.length).toBeLessThanOrEqual(60);
    expect(listing.title.startsWith("FÚÞARK")).toBe(true);
    expect(listing.description.length).toBeLessThanOrEqual(158);
    expect(listing.description).not.toContain("**");
    expect(listing.genres).toEqual(["Action", "Platformer", "Roguelite", "Arena"]);
    expect(listing.keywords).toEqual(["norse game"]);
    expect(listing.controls).toHaveLength(1);
    expect(listing.faq[0]).toEqual({ q: "Is it free?", a: "Yes." });
  });

  it("fallback is English, 2D-aware and valid", () => {
    const listing = fallbackGameListing({ name: "Rune Run", prompt: "", dimension: "2d" });
    expect(listing.title).toBe("Rune Run — Free 2D browser game");
    expect(listing.description).toMatch(/free 2D browser game/);
    expect(parseStoredListing(listing)).not.toBeNull();
    expect(parseStoredListing({ title: "x" })).toBeNull();
    expect(clipText("alpha beta gamma delta epsilon", 20)).toBe("alpha beta gamma…");
  });

  it("generateGameListing falls back without a configured model", async () => {
    const listing = await generateGameListing({ name: "Rune Run", prompt: "A 2D game", dimension: "2d" }, { env: {} as NodeJS.ProcessEnv });
    expect(listing.source).toBe("fallback");
  });
});

describe("Phase 80 — crawler-visible published game page", () => {
  const listing = normalizeGameListing({
    title: "FÚÞARK 2D — Norse Myth Action Arena | Play Free",
    description: "Survive nine nights on Yggdrasil and unlock runes in a Norse mythology 2D action game, free in your browser.",
    tagline: "Nine nights on the World Tree.",
    about: "First <paragraph>.\n\nSecond paragraph.",
    genres: ["Action"],
    keywords: ["norse mythology game"],
    features: ["Nine nights"],
    controls: [{ input: "Space", action: "Jump" }],
    faq: [{ q: "Is it free?", a: "Yes, free in the browser." }],
  }, { name: "FÚÞARK 2D", dimension: "2d", source: "llm" });
  const page = { name: "FÚÞARK 2D", publishedAt: new Date("2026-10-13T00:00:00Z"), listing, hasKeyArt: true };

  it("head is English with VideoGame, FAQPage, breadcrumbs and key-art og:image", () => {
    const head = publishedGameHeadMarkup(page, "https://amplify.is", "futhark-2d");
    expect(head).toContain("<title>FÚÞARK 2D — Norse Myth Action Arena | Play Free</title>");
    expect(head).toContain('property="og:locale" content="en_US"');
    expect(head).toContain('og:image" content="https://amplify.is/share/futhark-2d/og.jpg"');
    expect(head).toContain('rel="canonical" href="https://amplify.is/share/futhark-2d"');
    expect(head).toContain('"@type":"VideoGame"');
    expect(head).toContain('"@type":"FAQPage"');
    expect(head).toContain('"@type":"BreadcrumbList"');
    expect(head).toContain('"isAccessibleForFree":true');
    expect(head).not.toContain("byggt með Amplify");
    expect(head).not.toMatch(/<\/script>[^<]*<\/script>/);
  });

  it("body has h1, about, controls and FAQ, escaped", () => {
    const body = publishedGameBodyMarkup({ ...page, listing: { ...listing, about: "First <paragraph>.\n\nSecond paragraph." } }, "https://amplify.is", "futhark-2d");
    expect(body).toContain("<h1>FÚÞARK 2D</h1>");
    expect(body).toContain("<h2>About FÚÞARK 2D</h2>");
    expect(body).toContain("&lt;paragraph&gt;");
    expect(body).toContain('<th scope="row">Space</th><td>Jump</td>');
    expect(body).toContain("<h3>Is it free?</h3>");
  });

  it("applyPageParts sets lang=en and fills #root; websites keep the Icelandic head", () => {
    const shell = '<!doctype html><html lang="is"><head><title>Amplify</title><meta name="description" content="x" /></head><body><div id="root"></div></body></html>';
    const html = applyPageParts(shell, { head: "<title>G</title>", body: "<main>hi</main>", lang: "en" });
    expect(html).toContain('<html lang="en"');
    expect(html).toContain('<div id="root"><main>hi</main></div>');
    expect(html.match(/<title>/g)).toHaveLength(1);
    const site = publishedHeadMarkup({ name: "Vörður", prompt: "Vefur", suggestion: null, publishedAt: null }, "https://amplify.is", "vordur");
    expect(site).toContain("byggt með Amplify");
  });

  it("llms.txt lists published games in English", () => {
    const text = llmsWithGames("# Amplify\n", "https://amplify.is", [{ name: "FÚÞARK 2D", publicSlug: "futhark-2d", listing }]);
    expect(text).toContain("## Games built with Amplify");
    expect(text).toContain("[FÚÞARK 2D](https://amplify.is/share/futhark-2d)");
    expect(text).toContain("2D; free, web browser");
  });

  it("wiring: publish generates listings, share query exposes them, slugs transliterate Icelandic", () => {
    const routers = readFileSync("server/routers.ts", "utf8");
    expect(routers).toContain("ensureGameListing(input.projectId");
    expect(routers).toContain("listing: parseStoredListing(result.project.listing)");
    expect(readFileSync("server/db.ts", "utf8")).toContain('.replace(/þ/g, "th").replace(/ð/g, "d")');
    expect(readFileSync("client/src/pages/PublishedPreview.tsx", "utf8")).toContain("<GameAbout");
    expect(readFileSync("drizzle/0028_stale_barracuda.sql", "utf8")).toContain('ADD COLUMN "listing" jsonb');
  });
});
