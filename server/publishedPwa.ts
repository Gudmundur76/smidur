import { gameIconSvg } from "./gameIcons";
import type express from "express";
import { and, eq, isNotNull } from "drizzle-orm";
import { projects } from "../drizzle/schema";
import { getDb, getProjectSpecForVersion } from "./db";
import { isGameSpec } from "../shared/gameListing";
import { metaDescription } from "./publishedPages";

/**
 * Phase 71 — published projects (/share/:slug) are installable PWAs: per-project web manifest,
 * generated icon (SVG + PNG via sharp, no fonts needed) and a scoped service worker that keeps the
 * app usable offline after the first visit. Everything is public, cache-friendly and slug-scoped.
 */

export const PWA_SLUG_PATTERN = /^[a-z0-9-]{1,80}$/;
export const PWA_THEME_COLOR = "#0b1016";
const ICON_SIZES = [192, 512] as const;

export function shortAppName(name: string): string {
  const clean = name.replace(/\s+/g, " ").trim() || "Amplify app";
  if (clean.length <= 15) return clean;
  const firstWord = clean.split(" ")[0];
  return firstWord.length <= 15 ? firstWord : `${firstWord.slice(0, 14)}…`;
}

/** Stable hue (0–359) per slug so every project gets its own icon colour. */
export function slugHue(slug: string): number {
  let hash = 2166136261;
  for (let index = 0; index < slug.length; index++) {
    hash ^= slug.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return Math.abs(hash) % 360;
}

/** Nordic peak + sun mark on a per-project gradient. Pure geometry, so sharp needs no fonts. */
export function projectIconSvg(slug: string, maskable = false): string {
  const custom = gameIconSvg(slug, maskable);
  if (custom) return custom;
  const hue = slugHue(slug);
  const radius = maskable ? 0 : 112;
  const inset = maskable ? 0.14 : 0; // keep the mark inside the maskable safe zone
  const scale = 1 - inset * 2;
  const offset = 512 * inset;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${hue} 70% 46%)"/><stop offset="1" stop-color="hsl(${(hue + 40) % 360} 75% 22%)"/></linearGradient></defs>
<rect width="512" height="512" rx="${radius}" fill="url(#g)"/>
<g transform="translate(${offset} ${offset}) scale(${scale})">
<circle cx="350" cy="168" r="46" fill="#fff" fill-opacity="0.92"/>
<path d="M60 404 L206 178 L278 286 L318 232 L452 404 Z" fill="#fff" fill-opacity="0.96"/>
<path d="M206 178 L240 230 L214 222 L190 246 L178 222 Z" fill="hsl(${hue} 60% 30%)" fill-opacity="0.55"/>
</g>
</svg>`;
}

export type PwaProject = { name: string; slug: string; locale?: string | null; description?: string; isGame?: boolean };

export function projectManifest(project: PwaProject) {
  const base = `/share/${project.slug}`;
  return {
    id: base,
    name: project.name.slice(0, 80) || "Amplify app",
    short_name: shortAppName(project.name),
    description: (project.description ?? "").slice(0, 300) || undefined,
    lang: project.isGame ? "en" : project.locale || "is-IS", // games are always English
    start_url: base,
    scope: base,
    display: "standalone",
    background_color: PWA_THEME_COLOR,
    theme_color: PWA_THEME_COLOR,
    icons: [
      { src: `${base}/icon.svg`, sizes: "any", type: "image/svg+xml", purpose: "any" },
      ...ICON_SIZES.map(size => ({ src: `${base}/icon-${size}.png`, sizes: `${size}x${size}`, type: "image/png", purpose: "any" })),
      { src: `${base}/icon-maskable-512.png`, sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}

/** Head tags for a published project: manifest, theme colour, icons and iOS standalone mode. */
export function pwaHeadMarkup(slug: string, name: string): string {
  const base = `/share/${slug}`;
  const title = shortAppName(name).replace(/[<>&"']/g, "");
  return [
    `<link rel="manifest" href="${base}/manifest.webmanifest" />`,
    `<meta name="theme-color" content="${PWA_THEME_COLOR}" />`,
    `<link rel="icon" type="image/svg+xml" href="${base}/icon.svg" />`,
    `<link rel="apple-touch-icon" href="${base}/icon-192.png" />`,
    `<meta name="mobile-web-app-capable" content="yes" />`,
    `<meta name="apple-mobile-web-app-capable" content="yes" />`,
    `<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />`,
    `<meta name="apple-mobile-web-app-title" content="${title}" />`,
  ].join("\n    ");
}

/**
 * Scoped service worker. Navigations and API reads are network-first with a cached fallback (the
 * app keeps working offline after one visit); hashed assets, runtime and media are
 * stale-while-revalidate. Mutations (non-GET) and other origins are never touched.
 */
export function projectServiceWorker(slug: string, version: string): string {
  const cacheName = `amplify-share-${slug}-v${version}`;
  return `/* Amplify PWA — ${slug} */
const CACHE = ${JSON.stringify(cacheName)};
const SCOPE = ${JSON.stringify(`/share/${slug}`)};
const SWR = [/^\\/assets\\//, /^\\/runtime\\//, /^\\/manus-storage\\//, /^\\/api\\/media\\//, /^\\/share\\/[a-z0-9-]+\\/icon/];
self.addEventListener("install", event => { event.waitUntil(caches.open(CACHE).then(cache => cache.add(SCOPE)).catch(() => undefined)); self.skipWaiting(); });
self.addEventListener("activate", event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith(${JSON.stringify(`amplify-share-${slug}-`)}) && key !== CACHE).map(key => caches.delete(key)))).then(() => self.clients.claim()));
});
async function networkFirst(request, fallbackKey) {
  const cache = await caches.open(CACHE);
  try {
    const response = await fetch(request);
    if (response.ok) cache.put(fallbackKey || request, response.clone()).catch(() => undefined);
    return response;
  } catch (error) {
    const cached = await cache.match(fallbackKey || request);
    if (cached) return cached;
    throw error;
  }
}
async function staleWhileRevalidate(request, event) {
  const cache = await caches.open(CACHE);
  const cached = await cache.match(request);
  const refresh = fetch(request).then(response => { if (response.ok) cache.put(request, response.clone()).catch(() => undefined); return response; });
  if (cached) { event.waitUntil(refresh.catch(() => undefined)); return cached; }
  return refresh;
}
self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (request.mode === "navigate") { event.respondWith(networkFirst(request, SCOPE)); return; }
  if (url.pathname.startsWith("/api/trpc/") && !url.pathname.includes("auth")) { event.respondWith(networkFirst(request)); return; }
  if (SWR.some(pattern => pattern.test(url.pathname))) event.respondWith(staleWhileRevalidate(request, event));
});
`;
}

type PngCacheEntry = { png: Buffer; at: number };
const pngCache = new Map<string, PngCacheEntry>();
const PNG_CACHE_MAX = 600;

async function renderPng(slug: string, size: number, maskable: boolean): Promise<Buffer> {
  const key = `${slug}:${size}:${maskable ? "m" : "a"}`;
  const cached = pngCache.get(key);
  if (cached) return cached.png;
  const { default: sharp } = await import("sharp");
  const png = await sharp(Buffer.from(projectIconSvg(slug, maskable))).resize(size, size).png({ compressionLevel: 9 }).toBuffer();
  if (pngCache.size >= PNG_CACHE_MAX) pngCache.delete(pngCache.keys().next().value!);
  pngCache.set(key, { png, at: Date.now() });
  return png;
}

const projectCache = new Map<string, { project: PwaProject | null; at: number }>();
const PROJECT_CACHE_MS = 60_000;

async function findPublished(slug: string): Promise<PwaProject | null> {
  const cached = projectCache.get(slug);
  if (cached && Date.now() - cached.at < PROJECT_CACHE_MS) return cached.project;
  let project: PwaProject | null = null;
  try {
    const db = await getDb();
    if (db) {
      const [row] = await db
        .select({ id: projects.id, name: projects.name, locale: projects.locale, suggestion: projects.suggestion, publishedVersion: projects.publishedVersion })
        .from(projects)
        .where(and(eq(projects.publicSlug, slug), isNotNull(projects.publishedAt)))
        .limit(1);
      if (row) {
        const spec = row.publishedVersion != null ? await getProjectSpecForVersion(row.id, row.publishedVersion).catch(() => null) : null;
        project = { name: row.name, slug, locale: row.locale, description: row.suggestion ? metaDescription(row.suggestion, 280) : undefined, isGame: isGameSpec(spec) };
      }
    }
  } catch (error) {
    console.warn("[PWA] lookup failed", error instanceof Error ? error.message : "unknown");
  }
  if (projectCache.size >= 2000) projectCache.delete(projectCache.keys().next().value!);
  projectCache.set(slug, { project, at: Date.now() });
  return project;
}

export function registerPublishedPwa(app: express.Express, runtimeVersion: string) {
  const withProject = (handler: (project: PwaProject, req: express.Request, res: express.Response) => Promise<void> | void) =>
    async (req: express.Request, res: express.Response, next: express.NextFunction) => {
      const slug = String(req.params.slug ?? "");
      if (!PWA_SLUG_PATTERN.test(slug)) return next();
      try {
        const project = await findPublished(slug);
        if (!project) return res.status(404).type("text/plain").send("Not found");
        await handler(project, req, res);
      } catch (error) {
        console.warn("[PWA] handler failed", error instanceof Error ? error.message : "unknown");
        if (!res.headersSent) res.status(500).type("text/plain").send("PWA error");
      }
    };

  app.get("/share/:slug/manifest.webmanifest", withProject((project, _req, res) => {
    res.setHeader("Cache-Control", "public, max-age=300");
    res.type("application/manifest+json").send(JSON.stringify(projectManifest(project)));
  }));
  app.get("/share/:slug/icon.svg", withProject((project, _req, res) => {
    res.setHeader("Cache-Control", "public, max-age=86400");
    res.type("image/svg+xml").send(projectIconSvg(project.slug));
  }));
  app.get(["/share/:slug/icon-192.png", "/share/:slug/icon-512.png", "/share/:slug/icon-maskable-512.png"], withProject(async (project, req, res) => {
    const maskable = req.path.includes("maskable");
    const size = req.path.includes("192") ? 192 : 512;
    res.setHeader("Cache-Control", "public, max-age=86400");
    res.type("image/png").send(await renderPng(project.slug, size, maskable));
  }));
  app.get("/share/:slug/sw.js", withProject((project, _req, res) => {
    res.setHeader("Cache-Control", "no-cache");
    // Script lives in /share/:slug/ but must control the page /share/:slug itself.
    res.setHeader("Service-Worker-Allowed", `/share/${project.slug}`);
    res.type("application/javascript").send(projectServiceWorker(project.slug, runtimeVersion));
  }));
}
