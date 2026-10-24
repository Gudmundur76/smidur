import type { NextFunction, Request, Response } from "express";
/**
 * One URL per page. Returns the clean path a request should be 301-redirected to, or null if it is already canonical:
 *  - trailing slash removed (/leikjavel/ -> /leikjavel)
 *  - /index.html -> / and /landing/<page>.html -> the extensionless page (landing html files are served from /landing internally)
 *  - /share/<Slug> is case-insensitive in the DB lookup, so upper-case slugs redirect to lower-case
 * Never touches /api, /manus-*, /runtime, /assets or files with another extension. Query strings are kept by the caller.
 */
const LANDING_ALIASES: Record<string, string> = { index: "/", en: "/en" };
const PROTECTED = /^\/(?:api|manus-storage|manus-oauth|__manus|__system__|runtime|assets|tg\/launch)(?:\/|$)/;
export function canonicalPath(path: string): string | null {
  if (PROTECTED.test(path)) return null;
  let p = path;
  const landing = /^\/landing\/([a-z0-9-]+)\.html$/.exec(p);
  if (landing) p = LANDING_ALIASES[landing[1]] ?? `/${landing[1]}`;
  else if (p === "/index.html") p = "/";
  if (p.length > 1 && p.endsWith("/")) p = p.replace(/\/+$/, "") || "/";
  if (/^\/share\//.test(p)) p = p.toLowerCase();
  return p === path ? null : p;
}
export function urlCanonicalMiddleware(req: Request, res: Response, next: NextFunction) {
  if (req.method !== "GET" && req.method !== "HEAD") return next();
  const target = canonicalPath(req.path);
  if (!target) return next();
  const q = req.originalUrl.indexOf("?");
  res.redirect(301, target + (q >= 0 ? req.originalUrl.slice(q) : ""));
}
