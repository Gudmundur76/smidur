import express, { type Express } from "express";
import fs from "node:fs";
import path from "node:path";
import { and, desc, eq, isNotNull } from "drizzle-orm";
import { projects } from "../drizzle/schema";
import { RUNTIME_VERSION } from "../shared/codeFrame";
import { getDb } from "./db";
import { pwaHeadMarkup, registerPublishedPwa } from "./publishedPwa";

/** Phase 63 — SEO for published projects: dynamic sitemap.xml + per-page head on /share/:slug. */

export type PublishedLite = { name: string; publicSlug: string; publishedAt: Date | null };
export type PublishedDetail = { name: string; prompt: string; suggestion: string | null; publishedAt: Date | null };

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

function isoDate(value: Date | null) {
  return value ? value.toISOString().slice(0, 10) : null;
}

export function publishedSitemapXml(origin: string, published: PublishedLite[]): string {
  const urls: string[] = [
    `<url><loc>${origin}/</loc><changefreq>weekly</changefreq><priority>1.0</priority></url>`,
    // /stofa is the private studio (Disallow in robots.txt) — never list it here.
    ...published.map(project =>
      `<url><loc>${origin}/share/${escapeXml(project.publicSlug)}</loc><lastmod>${isoDate(project.publishedAt) ?? ""}</lastmod><changefreq>monthly</changefreq><priority>0.6</priority></url>`,
    ),
  ];
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  ${urls.join("\n  ")}\n</urlset>\n`;
}

export async function buildPublishedSitemap(origin = "https://amplify.is"): Promise<string> {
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
    `<meta name="robots" content="index,follow" />`,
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
  ].join("\n    ");
}

const HEAD_CACHE_MS = 60_000;
const HEAD_CACHE_MAX = 2000;
const headCache = new Map<string, { html: string | null; at: number }>();

async function publishedHeadHtml(publicSlug: string, origin: string): Promise<string | null> {
  const cached = headCache.get(publicSlug);
  if (cached && Date.now() - cached.at < HEAD_CACHE_MS) return cached.html;
  let html: string | null = null;
  try {
    const db = await getDb();
    if (db) {
      const [project] = await db
        .select({ name: projects.name, prompt: projects.prompt, suggestion: projects.suggestion, publishedAt: projects.publishedAt })
        .from(projects)
        .where(and(eq(projects.publicSlug, publicSlug), isNotNull(projects.publishedAt)))
        .limit(1);
      if (project) html = publishedHeadMarkup(project, origin, publicSlug);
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
  headCache.set(publicSlug, { html, at: Date.now() });
  return html;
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
      const html = await injectPublishedHead(fs.readFileSync(shellPath, "utf8"), slug);
      if (!html) return next();
      res.setHeader("Cache-Control", "public, max-age=60");
      res.type("html").send(html);
    } catch (error) {
      // Phase 66: Express 4 does not catch async rejections — fall back to the SPA shell.
      console.warn("[PublishedPages] share head failed", error instanceof Error ? error.message : "unknown");
      next();
    }
  });
}

/** Returns the shell with per-project head tags, or null when the slug is not published. */
export async function injectPublishedHead(shell: string, slug: string): Promise<string | null> {
  if (!/^[a-z0-9-]{1,80}$/.test(slug) || !shell.includes("<head>")) return null;
  const head = await publishedHeadHtml(slug, "https://amplify.is");
  if (!head) return null;
  return shell
    .replace(/<title>[\s\S]*?<\/title>/, "")
    .replace(/<meta name="description"[^>]*>/, "")
    .replace("<head>", `<head>\n    ${head}`);
}
