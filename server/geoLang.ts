import type { Express, Request, Response } from "express";
import geoip from "geoip-country";

/**
 * Language routing: Icelandic visitors get the Icelandic site, everyone else English.
 * Priority: explicit ?lang= > saved choice (amplify_lang cookie) > country from the edge/proxy
 * headers > Accept-Language > English. Crawlers are never redirected (stable indexing).
 */
export type SiteLang = "is" | "en";
export const LANG_COOKIE = "amplify_lang";

const COUNTRY_HEADERS = [
  "cf-ipcountry",
  "cloudfront-viewer-country",
  "x-vercel-ip-country",
  "x-appengine-country",
  "x-country-code",
  "x-geo-country",
  "x-client-country",
  "x-forwarded-country",
  "fastly-client-country",
  "x-azure-clientip-country",
];

type HeaderBag = Record<string, string | string[] | undefined>;
function first(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value ?? "").split(",")[0].trim();
}

/** ISO-3166 alpha-2 country from the first proxy header that carries one, else null. */
export function countryFromHeaders(headers: HeaderBag): string | null {
  for (const name of COUNTRY_HEADERS) {
    const v = first(headers[name]).toUpperCase();
    if (/^[A-Z]{2}$/.test(v) && v !== "XX" && v !== "T1") return v;
  }
  return null;
}

/** Visitor IP as seen through Cloudflare/GFE: cf-connecting-ip, else the first x-forwarded-for hop. */
export function clientIp(headers: HeaderBag): string | null {
  const ip = first(headers["cf-connecting-ip"]) || first(headers["x-forwarded-for"]);
  return ip ? ip.replace(/^::ffff:/, "") : null;
}

/** Country from proxy headers when present, else an offline IP lookup (production gets no country header). */
export function countryForRequest(headers: HeaderBag): string | null {
  const fromHeader = countryFromHeaders(headers);
  if (fromHeader) return fromHeader;
  const ip = clientIp(headers);
  if (!ip) return null;
  try {
    const c = geoip.lookup(ip)?.country;
    return c && /^[A-Z]{2}$/.test(c) ? c : null;
  } catch {
    return null;
  }
}

export function parseCookie(header: string | undefined, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}

const BOT_RE = /bot|crawl|spider|slurp|facebookexternalhit|embedly|preview|whatsapp|telegram|discord|linkedin|twitter|pinterest|bing|duckduck|yandex|baidu|lighthouse|headless|curl|wget|python-requests|node-fetch|axios/i;
export function isBot(userAgent: string | undefined): boolean {
  return !userAgent || BOT_RE.test(userAgent);
}

export function langFromAcceptLanguage(value: string | undefined): SiteLang {
  const firstTag = (value ?? "").split(",")[0].trim().toLowerCase();
  return firstTag.startsWith("is") ? "is" : "en";
}

export function langForCountry(country: string | null): SiteLang | null {
  if (!country) return null;
  return country === "IS" ? "is" : "en";
}

export type LangDecision = { lang: SiteLang; source: "query" | "cookie" | "country" | "accept-language"; country: string | null };
export function decideLang(input: { query?: string | null; cookie?: string | null; headers: HeaderBag }): LangDecision {
  const country = countryForRequest(input.headers);
  if (input.query === "is" || input.query === "en") return { lang: input.query, source: "query", country };
  if (input.cookie === "is" || input.cookie === "en") return { lang: input.cookie, source: "cookie", country };
  // An explicit Icelandic browser preference wins over the edge country (a visitor abroad with is-IS gets Icelandic).
  const acceptFirst = first(input.headers["accept-language"]);
  if ((acceptFirst ?? "").trim().toLowerCase().startsWith("is")) return { lang: "is", source: "accept-language", country };
  const byCountry = langForCountry(country);
  if (byCountry) return { lang: byCountry, source: "country", country };
  return { lang: langFromAcceptLanguage(first(input.headers["accept-language"])), source: "accept-language", country };
}

export function decideForRequest(req: Request): LangDecision {
  const q = typeof req.query.lang === "string" ? req.query.lang : null;
  return decideLang({ query: q, cookie: parseCookie(req.headers.cookie, LANG_COOKIE), headers: req.headers });
}

export function setLangCookie(req: Request, res: Response, lang: SiteLang) {
  const secure = String(req.headers["x-forwarded-proto"] ?? req.protocol).split(",")[0].trim() === "https";
  res.append("Set-Cookie", `${LANG_COOKIE}=${lang}; Path=/; Max-Age=31536000; SameSite=Lax${secure ? "; Secure" : ""}`);
}

/**
 * Landing gate: returns a redirect target when the visitor should be on the other language's page,
 * and persists an explicit ?lang= choice. `page` is the page being requested.
 */
export function landingRedirect(req: Request, res: Response, page: "is" | "en"): string | null {
  const decision = decideForRequest(req);
  res.setHeader("Vary", "Cookie, Accept-Language");
  // /en must be 200 for every client (SEO/GEO audit 19 Oct): never bounce an English URL.
  if (page === "en") {
    if (decision.source === "query") setLangCookie(req, res, decision.lang);
    return null;
  }
  if (decision.source === "query") setLangCookie(req, res, decision.lang);
  const explicit = decision.source === "query" || decision.source === "cookie";
  if (!explicit && isBot(req.headers["user-agent"])) return null;
  if (decision.lang === page) return null;
  res.setHeader("Cache-Control", "private, no-store");
  // Keep the query string: utm_* and ref parameters must survive the language redirect or campaign attribution is lost.
  const url = req.originalUrl ?? "";
  const query = url.includes("?") ? url.slice(url.indexOf("?")) : "";
  return (page === "is" ? "/en" : "/") + query;
}

export function registerGeoRoutes(app: Express) {
  app.get("/api/geo", (req, res) => {
    const d = decideForRequest(req);
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("Vary", "Cookie, Accept-Language");
    const body: Record<string, unknown> = { country: d.country, lang: d.lang, source: d.source };
    if (req.query.debug === "1") body.headerNames = Object.keys(req.headers).sort();
    res.json(body);
  });
}
