import express, { type Express } from "express";
import fs from "node:fs";
import path from "node:path";
import { and, desc, eq, isNotNull } from "drizzle-orm";
import { projects } from "../drizzle/schema";
import { getDb } from "./db";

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
    `<url><loc>${origin}/stofa</loc><changefreq>weekly</changefreq><priority>0.8</priority></url>`,
    ...published.map(project =>
      `<url><loc>${origin}/share/${escapeXml(project.publicSlug)}</loc><lastmod>${isoDate(project.publishedAt) ?? ""}</lastmod><changefreq>monthly</changefreq><priority>0.6</priority></url>`,
    ),
  ];
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  ${urls.join("\n  ")}\n</urlset>\n`;
}

export async function buildPublishedSitemap(origin = "https://amplify.is"): Promise<string> {
  return publishedSitemapXml(origin, await listPublishedProjects());
}

/** Per-page head markup for one published project (title, description, og, canonical, JSON-LD). */
export function publishedHeadMarkup(project: PublishedDetail, origin: string, publicSlug: string): string {
  const url = `${origin}/share/${encodeURIComponent(publicSlug)}`;
  const description = (project.suggestion ?? project.prompt).replace(/\s+/g, " ").trim().slice(0, 200);
  const publishedIso = (project.publishedAt ?? new Date()).toISOString();
  return [
    `<title>${escapeXml(project.name)}</title>`,
    `<meta name="description" content="${escapeXml(description)}" />`,
    `<link rel="canonical" href="${url}" />`,
    `<meta property="og:type" content="website" />`,
    `<meta property="og:title" content="${escapeXml(project.name)}" />`,
    `<meta property="og:description" content="${escapeXml(description)}" />`,
    `<meta property="og:url" content="${url}" />`,
    `<meta name="twitter:card" content="summary" />`,
    `<meta name="robots" content="index,follow" />`,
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
  headCache.set(publicSlug, { html, at: Date.now() });
  return html;
}

/** Registers /sitemap.xml and per-page head for /share/:slug BEFORE the static SPA fallback. */
export function registerPublishedPages(app: Express) {
  const sitemapHandler = async (_req: express.Request, res: express.Response) => {
    if (!sitemapCache || Date.now() - sitemapCache.at > SITEMAP_CACHE_MS) {
      sitemapCache = { xml: await buildPublishedSitemap(), at: Date.now() };
    }
    res.setHeader("Cache-Control", "public, max-age=300");
    res.type("application/xml").send(sitemapCache.xml);
  };
  // /sitemap.xml is a reserved platform path (static file wins there); the dynamic
  // index lives at /sitemap-index.xml and robots.txt points crawlers at it.
  app.get(["/sitemap-index.xml", "/sitemap.xml"], sitemapHandler);

  app.get("/share/:slug", async (req, res, next) => {
    const slug = req.params.slug;
    if (!/^[a-z0-9-]{1,80}$/.test(slug)) return next();
    // Production bundles live beside public/; the dev server uses client/index.html.
    const candidates = [path.resolve(import.meta.dirname, "public", "index.html"), path.resolve(import.meta.dirname, "..", "client", "index.html")];
    const shellPath = candidates.find(candidate => fs.existsSync(candidate));
    if (!shellPath) return next();
    const head = await publishedHeadHtml(slug, "https://amplify.is");
    if (!head) return next();
    const shell = fs.readFileSync(shellPath, "utf8");
    if (!shell.includes("<head>")) return next();
    const html = shell
      .replace(/<title>[\s\S]*?<\/title>/, "")
      .replace("<head>", `<head>\n    ${head}`);
    res.setHeader("Cache-Control", "public, max-age=60");
    res.type("html").send(html);
  });
}
