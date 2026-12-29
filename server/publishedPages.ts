import express, { type Express } from "express";
import { resolveMcpSettings } from "../shared/projectMcp";
import fs from "node:fs";
import path from "node:path";
import { and, desc, eq, isNotNull } from "drizzle-orm";
import { projects, projectVersions } from "../drizzle/schema";
import { RUNTIME_VERSION } from "../shared/codeFrame";
import { fallbackGameListing, gameDimensionOfSpec, gameKeyArtKey, isGameSpec, type GameListing } from "../shared/gameListing";
import { getDb, resolveSlugRedirect } from "./db";
import { parseStoredListing } from "./gameListing";
import { storageGetSignedUrl } from "./storage";
import { publicOrigin } from "./_core/origin";
import { pwaHeadMarkup, registerPublishedPwa } from "./publishedPwa";

/** Phase 63 — SEO for published projects: dynamic sitemap.xml + per-page head on /share/:slug. */

export type PublishedLite = { name: string; publicSlug: string; publishedAt: Date | null };
export type PublishedDetail = { name: string; prompt: string; suggestion: string | null; publishedAt: Date | null; listing?: unknown; mcp?: unknown };

const SITEMAP_CACHE_MS = 5 * 60_000;
let sitemapCache: { xml: string; at: number } | null = null;

export function escapeXml(value: string) {
  return value.replace(/[<>&'"]/g, ch => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", '"': "&quot;" }[ch]!));
}

async function listPublishedProjects(): Promise<PublishedLite[]> {
  try {
    const db = await getDb();
    if (!db) return [];
    const rows = await db
      .select({ name: projects.name, publicSlug: projects.publicSlug, publishedAt: projects.publishedAt })
      .from(projects)
      .where(and(isNotNull(projects.publicSlug), isNotNull(projects.publishedAt)))
      .orderBy(desc(projects.publishedAt))
      .limit(500);
    return rows.filter((row): row is PublishedLite => Boolean(row.publicSlug));
  } catch (error) {
    console.warn("[PublishedPages] sitemap list failed", error instanceof Error ? error.message : "unknown");
    return [];
  }
}

/** Default/placeholder project names are not worth indexing (thin, duplicate titles). */
export function isPlaceholderProjectName(name: string): boolean {
  return /^\s*(nýtt verkefni|nytt verkefni|amplify|untitled|new project|verkefni)\s*\d*\s*$/i.test(name);
}
function isoDate(value: Date | null) {
  return value ? value.toISOString().slice(0, 10) : null;
}

/** Bump when the static landing pages change materially. */
const PAGES_LASTMOD = "2026-10-26";
export function publishedSitemapXml(origin: string, published: PublishedLite[]): string {
  const alt = [
    `<xhtml:link rel="alternate" hreflang="en" href="${origin}/en"/>`,
    `<xhtml:link rel="alternate" hreflang="is" href="${origin}/"/>`,
    `<xhtml:link rel="alternate" hreflang="x-default" href="${origin}/en"/>`,
  ].join("");
  // /stofa is the private studio (Disallow in robots.txt) until its landing ships — never list it here.
  const urls: string[] = [
    `<url><loc>${origin}/en</loc><lastmod>${PAGES_LASTMOD}</lastmod>${alt}</url>`,
    `<url><loc>${origin}/</loc><lastmod>${PAGES_LASTMOD}</lastmod>${alt}</url>`,
    `<url><loc>${origin}/privacy</loc><lastmod>${PAGES_LASTMOD}</lastmod></url>`,
    `<url><loc>${origin}/en/playable</loc><lastmod>${PAGES_LASTMOD}</lastmod></url>`,
    `<url><loc>${origin}/leikjavel</loc><lastmod>${PAGES_LASTMOD}</lastmod><xhtml:link rel="alternate" hreflang="is" href="${origin}/leikjavel"/><xhtml:link rel="alternate" hreflang="en" href="${origin}/en/game-maker"/></url>`,
    `<url><loc>${origin}/vefsmidur</loc><lastmod>${PAGES_LASTMOD}</lastmod><xhtml:link rel="alternate" hreflang="is" href="${origin}/vefsmidur"/><xhtml:link rel="alternate" hreflang="en" href="${origin}/en/website-builder"/></url>`,
    `<url><loc>${origin}/vefforrit</loc><lastmod>${PAGES_LASTMOD}</lastmod><xhtml:link rel="alternate" hreflang="is" href="${origin}/vefforrit"/><xhtml:link rel="alternate" hreflang="en" href="${origin}/en/web-app-builder"/></url>`,
    `<url><loc>${origin}/verd</loc><lastmod>${PAGES_LASTMOD}</lastmod><xhtml:link rel="alternate" hreflang="is" href="${origin}/verd"/><xhtml:link rel="alternate" hreflang="en" href="${origin}/en/pricing"/></url>`,
    `<url><loc>${origin}/en/game-maker</loc><lastmod>${PAGES_LASTMOD}</lastmod><xhtml:link rel="alternate" hreflang="is" href="${origin}/leikjavel"/><xhtml:link rel="alternate" hreflang="en" href="${origin}/en/game-maker"/></url>`,
    `<url><loc>${origin}/en/website-builder</loc><lastmod>${PAGES_LASTMOD}</lastmod><xhtml:link rel="alternate" hreflang="is" href="${origin}/vefsmidur"/><xhtml:link rel="alternate" hreflang="en" href="${origin}/en/website-builder"/></url>`,
    `<url><loc>${origin}/en/web-app-builder</loc><lastmod>${PAGES_LASTMOD}</lastmod><xhtml:link rel="alternate" hreflang="is" href="${origin}/vefforrit"/><xhtml:link rel="alternate" hreflang="en" href="${origin}/en/web-app-builder"/></url>`,
    `<url><loc>${origin}/en/pricing</loc><lastmod>${PAGES_LASTMOD}</lastmod><xhtml:link rel="alternate" hreflang="is" href="${origin}/verd"/><xhtml:link rel="alternate" hreflang="en" href="${origin}/en/pricing"/></url>`,
    `<url><loc>${origin}/personuvernd</loc><lastmod>${PAGES_LASTMOD}</lastmod></url>`,
    `<url><loc>${origin}/whop-store.html</loc><lastmod>${PAGES_LASTMOD}</lastmod></url>`,
    `<url><loc>${origin}/whop-terms.html</loc><lastmod>${PAGES_LASTMOD}</lastmod></url>`,
    `<url><loc>${origin}/mcp</loc><lastmod>${PAGES_LASTMOD}</lastmod><xhtml:link rel="alternate" hreflang="is" href="${origin}/mcp"/><xhtml:link rel="alternate" hreflang="en" href="${origin}/en/mcp"/></url>`,
    `<url><loc>${origin}/en/mcp</loc><lastmod>${PAGES_LASTMOD}</lastmod><xhtml:link rel="alternate" hreflang="is" href="${origin}/mcp"/><xhtml:link rel="alternate" hreflang="en" href="${origin}/en/mcp"/></url>`,
    `<url><loc>${origin}/samstarf</loc><lastmod>${PAGES_LASTMOD}</lastmod><xhtml:link rel="alternate" hreflang="is" href="${origin}/samstarf"/><xhtml:link rel="alternate" hreflang="en" href="${origin}/en/white-label"/></url>`,
    `<url><loc>${origin}/en/white-label</loc><lastmod>${PAGES_LASTMOD}</lastmod><xhtml:link rel="alternate" hreflang="is" href="${origin}/samstarf"/><xhtml:link rel="alternate" hreflang="en" href="${origin}/en/white-label"/></url>`,
    ...published.filter(project => !isPlaceholderProjectName(project.name)).map(
      project => `<url><loc>${origin}/share/${escapeXml(project.publicSlug)}</loc>${isoDate(project.publishedAt) ? `<lastmod>${isoDate(project.publishedAt)}</lastmod>` : ""}</url>`,
    ),
  ];
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n  ${urls.join("\n  ")}\n</urlset>\n`;
}
export async function buildPublishedSitemap(origin = publicOrigin()): Promise<string> {
  return publishedSitemapXml(origin, await listPublishedProjects());
}

/** Plain-text summary for meta tags: strips spec headings ("HUGMYND", "FYRSTA ÚTGÁFA") and markdown. */
export function metaDescription(raw: string, max = 160): string {
  const text = raw
    .replace(/\b(HUGMYND|FYRSTA ÚTGÁFA|SÍÐUR|GÖGN|AÐGERÐIR)\b:?/g, " ")
    .replace(/[*_#`>]+/g, "")
    .replace(/^\s*[-•]\s+/gm, "")
    .replace(/\s+/g, " ")
    .trim();
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), max - 20)).trim()}…`;
}

/** Per-page head markup for one published project (title, description, og, canonical, JSON-LD). */
export function publishedHeadMarkup(project: PublishedDetail, origin: string, publicSlug: string): string {
  const url = `${origin}/share/${encodeURIComponent(publicSlug)}`;
  const description = metaDescription(project.suggestion ?? project.prompt);
  const publishedIso = (project.publishedAt ?? new Date()).toISOString();
  const title = `${project.name} — byggt með Amplify`;
  return [
    `<title>${escapeXml(title)}</title>`,
    `<meta name="description" content="${escapeXml(description)}" />`,
    `<link rel="canonical" href="${url}" />`,
    `<meta property="og:type" content="website" />`,
    `<meta property="og:site_name" content="Amplify" />`,
    `<meta property="og:locale" content="is_IS" />`,
    `<meta property="og:title" content="${escapeXml(title)}" />`,
    `<meta property="og:description" content="${escapeXml(description)}" />`,
    `<meta property="og:url" content="${url}" />`,
    `<meta property="og:image" content="${origin}/landing/og.png" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="generator" content="geo-standard@2026.07" />`,
    `<meta name="robots" content="${isPlaceholderProjectName(project.name) ? "noindex,follow" : "index,follow"}" />`,
    pwaHeadMarkup(publicSlug, project.name),
    `<script type="application/ld+json">${JSON.stringify({
      "@context": "https://schema.org",
      "@type": "CreativeWork",
      name: project.name,
      description,
      url,
      datePublished: publishedIso,
      inLanguage: "is-IS",
      creator: { "@type": "Organization", name: "Amplify", url: "https://amplify.is" },
    }).replace(/</g, "\\u003c")}</script>`,
    ...mcpHeadMarkup(project, url),
  ].join("\n    ");
}
/** Games with an enabled MCP endpoint advertise it: <link> to the server card plus schema.org WebAPI. */
function mcpHeadMarkup(project: PublishedDetail, url: string): string[] {
  if (!project.listing || !resolveMcpSettings(project.mcp).enabled) return [];
  const endpoint = `${url}/mcp`;
  return [
    `<link rel="alternate" type="application/json" href="${endpoint}.json" title="MCP server card" />`,
    `<script type="application/ld+json">${JSON.stringify({
      "@context": "https://schema.org",
      "@type": "WebAPI",
      name: `${project.name} MCP server`,
      description: "Model Context Protocol endpoint (Streamable HTTP, read-only, no login) for AI assistants.",
      url: endpoint,
      documentation: `${endpoint}.json`,
      provider: { "@type": "Organization", name: "Amplify", url: "https://amplify.is" },
    }).replace(/</g, "\\u003c")}</script>`,
  ];
}

/** SEO: crawler-visible body for a published website/app (React replaces it on mount). */
export function publishedSiteBodyMarkup(project: PublishedDetail, origin: string, publicSlug: string): string {
  const url = `${origin}/share/${encodeURIComponent(publicSlug)}`;
  const e = escapeXml;
  const name = e(project.name);
  const summary = metaDescription(project.suggestion ?? project.prompt, 160);
  const about = metaDescription(project.suggestion ?? project.prompt, 1600);
  const paragraphs = about.split(/(?<=[.!?])\s+(?=[A-ZÁÐÉÍÓÚÝÞÆÖ])/).reduce<string[]>((acc, sentence) => {
    const last = acc[acc.length - 1];
    if (last && last.length < 320) acc[acc.length - 1] = `${last} ${sentence}`;
    else acc.push(sentence);
    return acc;
  }, []);
  return [
    `<main id="seo-site" style="max-width:860px;margin:0 auto;padding:32px 20px;font:16px/1.6 system-ui,sans-serif;color:#e8e1d1;background:#0a0c09">`,
    `<nav aria-label="Brauðmolar"><a href="${origin}/">Amplify</a> › <a href="${origin}/#verkefni">Verkefni</a> › ${name}</nav>`,
    `<h1>${name}</h1>`,
    `<p>${e(summary)}</p>`,
    `<p><a href="${url}">Opna ${name}</a></p>`,
    paragraphs.length ? `<h2>Um verkefnið</h2>${paragraphs.map(text => `<p>${e(text)}</p>`).join("")}` : "",
    `<h2>Byggt með Amplify</h2>`,
    `<p>${name} var smíðað með <a href="${origin}/">Amplify</a>, íslenskri AI-smiðju sem byggir vefsíður, öpp og vafraleiki með raunverulegum React/TypeScript-kóða. Kóðinn, lénið og myndefnið eru eign viðskiptavinar.</p>`,
    `</main>`,
  ].filter(Boolean).join("");
}
/** Phase 80 — everything needed to render a published game's public page for crawlers. */
export type PublishedGamePage = {
  name: string;
  publishedAt: Date | null;
  listing: GameListing;
  hasKeyArt: boolean;
};

function jsonLd(value: unknown) {
  return `<script type="application/ld+json">${JSON.stringify(value).replace(/</g, "\\u003c")}</script>`;
}

/** Head for a published game: English, VideoGame + FAQPage + BreadcrumbList JSON-LD, key-art og:image. */
export function publishedGameHeadMarkup(page: PublishedGamePage, origin: string, publicSlug: string): string {
  const url = `${origin}/share/${encodeURIComponent(publicSlug)}`;
  const image = page.hasKeyArt ? `${url}/og.jpg` : `${origin}/landing/og.png`;
  const { listing } = page;
  const publishedIso = (page.publishedAt ?? new Date()).toISOString();
  const kind = listing.dimension === "2d" ? "2D browser game" : "3D browser game";
  const amplify = { "@type": "Organization", name: "Amplify", url: `${origin}/` };
  const graph: Record<string, unknown>[] = [
    {
      "@type": "VideoGame",
      "@id": `${url}#game`,
      name: page.name,
      headline: listing.title,
      description: listing.description,
      ...(listing.about ? { abstract: listing.about.split(/\n\n+/)[0] } : {}),
      url,
      image,
      inLanguage: "en",
      genre: listing.genres.length ? listing.genres : [kind],
      keywords: listing.keywords.join(", "),
      gamePlatform: ["Web browser", "Desktop", "Mobile"],
      applicationCategory: "GameApplication",
      operatingSystem: "Any (runs in a modern web browser)",
      playMode: "SinglePlayer",
      isAccessibleForFree: true,
      offers: { "@type": "Offer", price: "0", priceCurrency: "USD", availability: "https://schema.org/InStock", url },
      publisher: amplify,
      creator: amplify,
      datePublished: publishedIso,
      potentialAction: { "@type": "PlayAction", target: url },
    },
    {
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "Amplify.is", item: `${origin}/en` },
        { "@type": "ListItem", position: 2, name: "Games", item: `${origin}/en#games` },
        { "@type": "ListItem", position: 3, name: page.name, item: url },
      ],
    },
  ];
  if (listing.faq.length) {
    graph.push({
      "@type": "FAQPage",
      mainEntity: listing.faq.map(item => ({ "@type": "Question", name: item.q, acceptedAnswer: { "@type": "Answer", text: item.a } })),
    });
  }
  return [
    `<title>${escapeXml(listing.title)}</title>`,
    `<meta name="description" content="${escapeXml(listing.description)}" />`,
    listing.keywords.length ? `<meta name="keywords" content="${escapeXml(listing.keywords.join(", "))}" />` : "",
    `<link rel="canonical" href="${url}" />`,
    `<meta property="og:type" content="website" />`,
    `<meta property="og:site_name" content="Amplify.is" />`,
    `<meta property="og:locale" content="en_US" />`,
    `<meta property="og:title" content="${escapeXml(listing.title)}" />`,
    `<meta property="og:description" content="${escapeXml(listing.description)}" />`,
    `<meta property="og:url" content="${url}" />`,
    `<meta property="og:image" content="${image}" />`,
    page.hasKeyArt ? `<meta property="og:image:width" content="1200" />\n    <meta property="og:image:height" content="630" />` : "",
    `<meta property="og:image:alt" content="${escapeXml(`${page.name} — key art`)}" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:title" content="${escapeXml(listing.title)}" />`,
    `<meta name="twitter:description" content="${escapeXml(listing.description)}" />`,
    `<meta name="twitter:image" content="${image}" />`,
    `<meta name="generator" content="geo-standard@2026.07" />`,
    `<meta name="robots" content="index,follow,max-image-preview:large" />`,
    pwaHeadMarkup(publicSlug, page.name),
    jsonLd({ "@context": "https://schema.org", "@graph": graph }),
  ].filter(Boolean).join("\n    ");
}

/**
 * Crawler-visible page body (inside #root; React's createRoot replaces it on load). The same facts
 * are rendered visibly below the game by PublishedPreview, so this is not cloaking.
 */
export function publishedGameBodyMarkup(page: PublishedGamePage, origin: string, publicSlug: string): string {
  const url = `${origin}/share/${encodeURIComponent(publicSlug)}`;
  const { listing } = page;
  const e = escapeXml;
  const name = e(page.name);
  const paragraphs = listing.about ? listing.about.split(/\n\n+/).map(text => `<p>${e(text)}</p>`).join("") : "";
  return [
    `<main id="seo-game" lang="en" style="max-width:860px;margin:0 auto;padding:32px 20px;font:16px/1.6 system-ui,sans-serif;color:#e8e1d1;background:#0a0c09">`,
    `<nav aria-label="Breadcrumb"><a href="${origin}/en">Amplify.is</a> › <a href="${origin}/en#games">Games</a> › ${name}</nav>`,
    `<h1>${name}</h1>`,
    listing.tagline ? `<p>${e(listing.tagline)}</p>` : "",
    `<p>${e(listing.description)}</p>`,
    `<p><a href="${url}">Play ${name} free in your browser</a></p>`,
    `<p>Made with Amplify.is, the AI studio for games, websites and web apps. <a href="https://t.me/Amplifygamebot">Make your own on Telegram</a> or <a href="https://amplify.whop.site">on Whop</a>.</p>`,
    page.hasKeyArt ? `<img src="${url}/og.jpg" alt="${e(`${page.name} — key art`)}" width="1200" height="630" style="max-width:100%;height:auto" />` : "",
    paragraphs ? `<h2>About ${name}</h2>${paragraphs}` : "",
    listing.features.length ? `<h2>Features</h2><ul>${listing.features.map(item => `<li>${e(item)}</li>`).join("")}</ul>` : "",
    listing.controls.length ? `<h2>Controls</h2><table><tbody>${listing.controls.map(item => `<tr><th scope="row">${e(item.input)}</th><td>${e(item.action)}</td></tr>`).join("")}</tbody></table>` : "",
    listing.faq.length ? `<h2>Frequently asked questions</h2>${listing.faq.map(item => `<h3>${e(item.q)}</h3><p>${e(item.a)}</p>`).join("")}` : "",
    `<p>${listing.genres.length ? `Genre: ${e(listing.genres.join(", "))}. ` : ""}Free to play · Web browser · Desktop and mobile. Built with <a href="${origin}/">Amplify</a>, the Icelandic AI game and website builder.</p>`,
    `</main>`,
  ].filter(Boolean).join("");
}

type PageParts = { head: string; body: string; lang: "en" | null };
type Lookup = { status: "found"; parts: PageParts } | { status: "missing" } | { status: "error" };

const HEAD_CACHE_MS = 60_000;
const HEAD_CACHE_MAX = 2000;
const headCache = new Map<string, { result: Lookup; at: number }>();

export function clearPublishedPageCache(publicSlug?: string) {
  if (publicSlug) { headCache.delete(publicSlug); ogCache.delete(publicSlug); }
  else { headCache.clear(); ogCache.clear(); }
}

async function loadPublished(publicSlug: string) {
  const db = await getDb();
  if (!db) return null;
  const [project] = await db
    .select({ id: projects.id, name: projects.name, prompt: projects.prompt, suggestion: projects.suggestion, publishedAt: projects.publishedAt, publishedVersion: projects.publishedVersion, listing: projects.listing, mcp: projects.mcp })
    .from(projects)
    .where(and(eq(projects.publicSlug, publicSlug), isNotNull(projects.publishedAt)))
    .limit(1);
  if (!project) return { project: null, spec: null } as const;
  let spec: unknown = null;
  if (project.publishedVersion) {
    const [version] = await db
      .select({ spec: projectVersions.spec })
      .from(projectVersions)
      .where(and(eq(projectVersions.projectId, project.id), eq(projectVersions.version, project.publishedVersion)))
      .limit(1);
    spec = version?.spec ?? null;
  }
  return { project, spec } as const;
}

async function publishedPageParts(publicSlug: string, origin: string): Promise<Lookup> {
  const cached = headCache.get(publicSlug);
  if (cached && Date.now() - cached.at < HEAD_CACHE_MS) return cached.result;
  let result: Lookup = { status: "error" };
  try {
    const loaded = await loadPublished(publicSlug);
    if (loaded && !loaded.project) result = { status: "missing" };
    else if (loaded?.project) {
      const { project, spec } = loaded;
      if (isGameSpec(spec)) {
        const listing = parseStoredListing(project.listing)
          ?? fallbackGameListing({ name: project.name, prompt: project.prompt, dimension: gameDimensionOfSpec(spec) });
        const page: PublishedGamePage = { name: project.name, publishedAt: project.publishedAt, listing, hasKeyArt: Boolean(gameKeyArtKey(spec)) };
        result = { status: "found", parts: { head: publishedGameHeadMarkup(page, origin, publicSlug), body: publishedGameBodyMarkup(page, origin, publicSlug), lang: "en" } };
      } else {
        result = { status: "found", parts: { head: publishedHeadMarkup(project, origin, publicSlug), body: publishedSiteBodyMarkup(project, origin, publicSlug), lang: null } };
      }
    }
  } catch (error) {
    console.warn("[PublishedPages] head lookup failed", error instanceof Error ? error.message : "unknown");
  }
  // Phase 66: bounded cache — unknown slugs from crawlers must not grow the heap forever.
  if (headCache.size >= HEAD_CACHE_MAX) {
    const cutoff = Date.now() - HEAD_CACHE_MS;
    for (const [key, entry] of headCache) if (entry.at < cutoff) headCache.delete(key);
    if (headCache.size >= HEAD_CACHE_MAX) headCache.delete(headCache.keys().next().value!);
  }
  if (result.status !== "error") headCache.set(publicSlug, { result, at: Date.now() });
  return result;
}

/** Phase 80: 1200×630 social/search preview from the game's key art (robots.txt blocks /api/). */
const OG_CACHE_MAX = 64;
const OG_CACHE_MS = 30 * 60_000;
const ogCache = new Map<string, { jpg: Buffer; at: number }>();

async function renderOgImage(publicSlug: string): Promise<Buffer | null> {
  const cached = ogCache.get(publicSlug);
  if (cached && Date.now() - cached.at < OG_CACHE_MS) return cached.jpg;
  const loaded = await loadPublished(publicSlug);
  const key = loaded?.project ? gameKeyArtKey(loaded.spec) : null;
  if (!key) return null;
  const upstream = await fetch(await storageGetSignedUrl(key), { signal: AbortSignal.timeout(15_000) });
  if (!upstream.ok) return null;
  const { default: sharp } = await import("sharp");
  const jpg = await sharp(Buffer.from(await upstream.arrayBuffer()))
    .resize(1200, 630, { fit: "cover", position: "attention" })
    .jpeg({ quality: 84, mozjpeg: true })
    .toBuffer();
  if (ogCache.size >= OG_CACHE_MAX) ogCache.delete(ogCache.keys().next().value!);
  ogCache.set(publicSlug, { jpg, at: Date.now() });
  return jpg;
}

let llmsCache: { text: string; at: number } | null = null;
export type PublishedGameLite = { name: string; publicSlug: string; listing: GameListing };

async function listPublishedGames(): Promise<PublishedGameLite[]> {
  const db = await getDb();
  if (!db) return [];
  const rows = await db
    .select({ name: projects.name, publicSlug: projects.publicSlug, listing: projects.listing })
    .from(projects)
    .where(and(isNotNull(projects.publicSlug), isNotNull(projects.publishedAt), isNotNull(projects.listing)))
    .orderBy(desc(projects.publishedAt))
    .limit(100);
  return rows.flatMap(row => {
    const listing = parseStoredListing(row.listing);
    return row.publicSlug && listing ? [{ name: row.name, publicSlug: row.publicSlug, listing }] : [];
  });
}

export function llmsWithGames(base: string, origin: string, games: PublishedGameLite[]): string {
  if (!games.length) return base;
  const lines = games.map(game => {
    const genre = game.listing.genres.length ? ` (${game.listing.genres.join(", ")}; ${game.listing.dimension.toUpperCase()}; free, web browser)` : ` (${game.listing.dimension.toUpperCase()}; free, web browser)`;
    return `- [${game.name}](${origin}/share/${game.publicSlug}): ${game.listing.description}${genre}`;
  });
  const mcp = `\n## MCP (Model Context Protocol)\nEvery published game has a public read-only MCP endpoint (Streamable HTTP, no login): ${origin}/share/<slug>/mcp, described by ${origin}/share/<slug>/mcp.json. All endpoints are listed at ${origin}/.well-known/mcp.json.\n`;
  return `${base.trimEnd()}\n## Games built with Amplify (English, playable free in the browser)\n${lines.join("\n")}\n${mcp}`;
}

/** Registers /sitemap.xml and per-page head for /share/:slug BEFORE the static SPA fallback. */
export function registerPublishedPages(app: Express) {
  const sitemapHandler = async (_req: express.Request, res: express.Response, next: express.NextFunction) => {
    try {
      if (!sitemapCache || Date.now() - sitemapCache.at > SITEMAP_CACHE_MS) {
        sitemapCache = { xml: await buildPublishedSitemap(), at: Date.now() };
      }
      res.setHeader("Cache-Control", "public, max-age=300");
      res.type("application/xml").send(sitemapCache.xml);
    } catch (error) {
      next(error);
    }
  };
  // /sitemap.xml is a reserved platform path (static file wins there); the dynamic
  // index lives at /sitemap-index.xml and robots.txt points crawlers at it.
  app.get(["/sitemap-index.xml", "/sitemap.xml"], sitemapHandler);

  registerPublishedPwa(app, RUNTIME_VERSION);

  // Phase 80 (GEO): llms.txt = the static summary + a live list of published games (English).
  app.get("/llms.txt", async (_req, res, next) => {
    try {
      if (!llmsCache || Date.now() - llmsCache.at > SITEMAP_CACHE_MS) {
        const staticPath = [path.resolve(import.meta.dirname, "public", "llms.txt"), path.resolve(import.meta.dirname, "..", "client", "public", "llms.txt")].find(file => fs.existsSync(file));
        if (!staticPath) return next();
        llmsCache = { text: fs.readFileSync(staticPath, "utf8"), at: Date.now() };
      }
      res.setHeader("Cache-Control", "public, max-age=300");
      res.type("text/plain; charset=utf-8").send(llmsCache.text);
    } catch (error) {
      console.warn("[PublishedPages] llms.txt failed", error instanceof Error ? error.message : "unknown");
      next();
    }
  });

  // GEO: llms-full.txt = llms.txt + the plain text of the public marketing pages.
  app.get("/llms-full.txt", async (_req, res, next) => {
    try {
      if (!llmsFullCache || Date.now() - llmsFullCache.at > SITEMAP_CACHE_MS) {
        const roots = [path.resolve(import.meta.dirname, "public"), path.resolve(import.meta.dirname, "..", "client", "public")];
        const root = roots.find(dir => fs.existsSync(path.join(dir, "llms.txt")));
        if (!root) return next();
        const base = llmsWithGames(fs.readFileSync(path.join(root, "llms.txt"), "utf8"), publicOrigin(), await listPublishedGames());
        const pages: Array<[string, string]> = [["/", "index.html"], ["/samstarf", "samstarf.html"], ["/mcp", "mcp.html"], ["/en/mcp", "en-mcp.html"], ["/en/white-label", "en-white-label.html"]];
        const sections = pages
          .filter(([, file]) => fs.existsSync(path.join(root, "landing", file)))
          .map(([route, file]) => `\n\n---\n\n# ${publicOrigin()}${route === "/" ? "/" : route}\n\n${htmlToPlainText(fs.readFileSync(path.join(root, "landing", file), "utf8"))}`);
        llmsFullCache = { text: `${base.trimEnd()}${sections.join("")}\n`, at: Date.now() };
      }
      res.setHeader("Cache-Control", "public, max-age=300");
      res.type("text/plain; charset=utf-8").send(llmsFullCache.text);
    } catch (error) {
      console.warn("[PublishedPages] llms-full.txt failed", error instanceof Error ? error.message : "unknown");
      next();
    }
  });
  app.get("/share/:slug/og.jpg", async (req, res) => {
    const slug = req.params.slug;
    if (!/^[a-z0-9-]{1,80}$/.test(slug)) return res.status(404).end();
    try {
      const jpg = await renderOgImage(slug);
      if (!jpg) return res.redirect(302, "/landing/og.png");
      res.setHeader("Cache-Control", "public, max-age=3600");
      res.type("image/jpeg").send(jpg);
    } catch (error) {
      console.warn("[PublishedPages] og image failed", error instanceof Error ? error.message : "unknown");
      if (!res.headersSent) res.redirect(302, "/landing/og.png");
    }
  });

  app.get("/share/:slug", async (req, res, next) => {
    const slug = req.params.slug;
    if (!/^[a-z0-9-]{1,80}$/.test(slug)) return next();
    // Phase 65: only the BUILT production shell may be served from here. The raw
    // client/index.html is not Vite-transformed (no React preamble / @vite/client), which
    // crashed Preview with "Uncaught Error: @vitejs/plugin-react can't detect preamble".
    // In dev, vite.ts transforms the template and calls injectPublishedHead itself.
    try {
      const shellPath = path.resolve(import.meta.dirname, "public", "index.html");
      if (!fs.existsSync(shellPath)) return next();
      const shell = fs.readFileSync(shellPath, "utf8");
      const lookup = await publishedPageParts(slug, publicOrigin());
      if (lookup.status === "error") return next();
      if (lookup.status === "missing") {
        // Renamed project: permanent redirect from the old slug so links and rankings follow.
        const moved = await resolveSlugRedirect(slug).catch(() => null);
        if (moved) return res.redirect(301, `/share/${moved}`);
        // Phase 80: a real 404 (no soft-404) — the SPA still renders its "not found" message.
        res.setHeader("Cache-Control", "public, max-age=60");
        return res.status(404).type("html").send(shell.replace("<head>", `<head>\n    <meta name="robots" content="noindex" />`));
      }
      res.setHeader("Cache-Control", "public, max-age=60");
      res.type("html").send(applyPageParts(shell, lookup.parts));
    } catch (error) {
      // Phase 66: Express 4 does not catch async rejections — fall back to the SPA shell.
      console.warn("[PublishedPages] share head failed", error instanceof Error ? error.message : "unknown");
      next();
    }
  });
}

let llmsFullCache: { text: string; at: number } | null = null;
/** Readable text from a static HTML page (headings kept as markdown-ish lines). */
export function htmlToPlainText(html: string): string {
  const body = (html.match(/<body[^>]*>([\s\S]*)<\/body>/i)?.[1] ?? html)
    .replace(/<(script|style|noscript|svg|nav|footer|header)[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<h([1-3])[^>]*>/gi, (_m, level) => `\n\n${"#".repeat(Number(level))} `)
    .replace(/<\/(h[1-6]|p|li|tr|div|section|article)>/gi, "\n")
    .replace(/<li[^>]*>/gi, "- ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ");
  const decoded = body
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&middot;/g, "·").replace(/&mdash;/g, "—").replace(/&ndash;/g, "–");
  return decoded.split("\n").map(line => line.replace(/[ \t]+/g, " ").trim()).filter(Boolean).join("\n").replace(/\n(#+ )/g, "\n\n$1").trim();
}
export function applyPageParts(shell: string, parts: PageParts): string {
  let html = shell
    .replace(/<title>[\s\S]*?<\/title>/, "")
    .replace(/<meta name="description"[^>]*>/, "")
    .replace("<head>", `<head>\n    ${parts.head}`);
  if (parts.lang) html = html.replace(/<html lang="[^"]*"/, `<html lang="${parts.lang}"`);
  if (parts.body) html = html.replace('<div id="root"></div>', `<div id="root">${parts.body}</div>`);
  return html;
}

/** Returns the shell with per-project head tags (and crawler body for games), or null when not published. */
export async function injectPublishedHead(shell: string, slug: string): Promise<string | null> {
  if (!/^[a-z0-9-]{1,80}$/.test(slug) || !shell.includes("<head>")) return null;
  const lookup = await publishedPageParts(slug, publicOrigin());
  if (lookup.status !== "found") return null;
  return applyPageParts(shell, lookup.parts);
}
