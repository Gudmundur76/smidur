import { renderNotFound, notFoundLang, wantsHtml404 } from "../notFoundPage";
import express, { type Express } from "express";
import fs from "node:fs";
import path from "node:path";
import { landingRedirect } from "../geoLang";
import { publicHost } from "./origin";

const NON_PAGE_PREFIXES = ["/api/", "/assets/", "/runtime/", "/manus-storage/"];

/**
 * True when a request path should receive the SPA shell (index.html).
 * Missing files (anything with an extension), API calls and runtime/asset
 * folders must get a real 404 so callers never execute HTML as JavaScript.
 */
export function isSpaRoute(requestPath: string): boolean {
  const pathname = requestPath.split("?")[0] || "/";
  if (pathname === "/api" || NON_PAGE_PREFIXES.some(prefix => pathname.startsWith(prefix))) {
    return false;
  }
  const lastSegment = pathname.slice(pathname.lastIndexOf("/") + 1);
  return !/\.[a-z0-9]{1,8}$/i.test(lastSegment);
}

/**
 * The marketing storefront is real static HTML for crawlers. A root request
 * with the legacy rebuild deep-link must still enter the SPA so it can be
 * redirected to /stofa without losing the query string.
 */
/** Phase 86: public static marketing sub-pages (real HTML for crawlers), keyed by path. */
export const LANDING_SUBPAGES: Record<string, string> = { "/samstarf": "samstarf.html", "/mcp": "mcp.html", "/en": "en.html", "/privacy": "privacy.html", "/terms": "terms.html", "/leikjavel": "leikjavel.html", "/vefsmidur": "vefsmidur.html", "/vefforrit": "vefforrit.html", "/verd": "verd.html", "/en/game-maker": "game-maker.html", "/en/website-builder": "website-builder.html", "/en/web-app-builder": "web-app-builder.html", "/en/pricing": "pricing.html", "/en/mcp": "en-mcp.html", "/en/white-label": "en-white-label.html", "/en/playable": "playable.html", "/personuvernd": "personuvernd.html" };
export function landingSubpageFile(requestPath: string): string | null {
  const pathname = (requestPath.split("?", 2)[0] || "/").replace(/\/+$/, "") || "/";
  return LANDING_SUBPAGES[pathname] ?? null;
}
export function shouldServeLanding(requestPath: string): boolean {
  const [pathname, query = ""] = requestPath.split("?", 2);
  if (pathname === "/beta") return true;
  if (pathname !== "/") return false;
  return !new URLSearchParams(query).has("endurgera");
}

/** SEO: client routes that exist on amplify.is. Anything else gets a real 404 (no soft-404). */
const KNOWN_SPA_ROUTES: RegExp[] = [
  /^\/en$/,
  /^\/en\/playable$/,
  /^\/tg\/[a-z0-9-]{3,80}\/?$/,
  /^\/$/,
  /^\/stofa$/,
  /^\/ads$/,
  /^\/projects\/[^/]+(\/(smidja|preview|markadsefni|innsyn))?$/,
  /^\/share\/[^/]+$/,
  /^\/(inneign|tengingar|oauth\/connect|white-label|kostnadur|greidslur)$/,
  /^\/w\/[^/]+(\/.*)?$/,
  // Whop iframe app (Base URL https://amplify.is): must be 200, Whop may refuse to embed a 404.
  /^\/experiences\/[A-Za-z0-9_-]+$/,
  /^\/dashboard\/[A-Za-z0-9_-]+$/,
  /^\/discover$/,
  /^\/whop\/thanks$/,
];
/** Private/app screens (studio, builder, billing, Whop iframe): never indexable. */
export const NOINDEX_APP_ROUTES = /^\/(ads|stofa|projects|inneign|tengingar|oauth|white-label|kostnadur|greidslur|experiences|dashboard|discover|whop\/thanks)(\/|$)/;
const CANONICAL_HOSTS = new Set(["amplify.is", "www.amplify.is"]);
/** True when the SPA has a page for this path. Partner (white-label) domains own their own routes. */
export function isKnownSpaRoute(requestPath: string, host = "amplify.is"): boolean {
  if (!CANONICAL_HOSTS.has(host.toLowerCase()) && host.toLowerCase() !== publicHost()) return true;
  const pathname = (requestPath.split("?", 1)[0] || "/").replace(/\/+$/, "") || "/";
  return KNOWN_SPA_ROUTES.some(pattern => pattern.test(pathname));
}
export function serveStatic(app: Express) {
  const distPath = path.resolve(import.meta.dirname, "public");
  if (!fs.existsSync(distPath)) {
    console.error(`[Static] Build directory missing: ${distPath}`);
  }

  app.get(["/", "/beta"], (req, res, next) => {
    if (!shouldServeLanding(req.originalUrl)) return next();
    if (req.path === "/") {
      const to = landingRedirect(req, res, "is");
      if (to) return res.redirect(302, to);
    }
    res.setHeader("Cache-Control", "public, max-age=0, must-revalidate");
    res.sendFile(path.resolve(distPath, "landing", "index.html"));
  });
  app.get(Object.keys(LANDING_SUBPAGES), (req, res, next) => {
    const file = landingSubpageFile(req.originalUrl);
    if (!file) return next();
    if (req.path.replace(/\/+$/, "") === "/en") {
      const to = landingRedirect(req, res, "en");
      if (to) return res.redirect(302, to);
    }
    res.setHeader("Cache-Control", "public, max-age=0, must-revalidate");
    res.sendFile(path.resolve(distPath, "landing", file));
  });

  // Hashed Vite assets never change; everything else revalidates hourly.
  app.use(
    "/assets",
    express.static(path.join(distPath, "assets"), { etag: true, immutable: true, maxAge: "1y", fallthrough: true })
  );
  app.use(express.static(distPath, { etag: true, maxAge: "1h" }));

  app.use("*", (req, res) => {
    if ((req.method === "GET" || req.method === "HEAD") && isSpaRoute(req.originalUrl)) {
      const host = String(req.headers["x-forwarded-host"] ?? req.headers.host ?? "").split(",")[0].trim().replace(/:\d+$/, "").replace(/\.$/, "");
      if (isKnownSpaRoute(req.originalUrl, host)) {
        // App screens are client-rendered shells with no content for crawlers: keep them out of the index.
        if (NOINDEX_APP_ROUTES.test(req.originalUrl.split("?")[0])) res.setHeader("X-Robots-Tag", "noindex, nofollow");
        res.sendFile(path.resolve(distPath, "index.html"));
        return;
      }
      // Unknown page: server-rendered 404 (real status, noindex, no JS needed).
      res.status(404).type("html").send(renderNotFound(notFoundLang(req.headers as any, req.path)));
      return;
    }
    if ((req.method === "GET" || req.method === "HEAD") && wantsHtml404(req.path) && !req.path.startsWith("/api/")) {
      res.status(404).type("html").send(renderNotFound(notFoundLang(req.headers as any, req.path)));
      return;
    }
    res.status(404).type("text/plain; charset=utf-8").send("Fannst ekki");
  });
}
