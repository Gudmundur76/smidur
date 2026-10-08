import sharp from "sharp";
import { SITE_IMPORT_MAX_PAGES } from "../../shared/siteImport";
import { extractPage, isBrandColor, sameSite, type PageExtract } from "./extract";
import { safeFetch, SiteFetchError, type SafeFetchOptions, type SafeFetchResult } from "./net";
import { ALLOW_ALL, DISALLOW_ALL, isAllowedByRobots, parseRobots, type RobotsRules } from "./robots";
import { siteSnapshotSchema, type SiteBlock, type SiteImage, type SitePage, type SiteSnapshot } from "./types";

/**
 * Reads a public website into a validated SiteSnapshot (Phase 34). Polite and bounded:
 * robots.txt is honoured, at most SITE_IMPORT_MAX_PAGES pages are fetched one at a time with a pause
 * between requests, and the whole inspection has a fixed time budget.
 */
export class SiteImportError extends Error {
  constructor(public readonly code: "robots" | "empty" | "fetch", message: string) {
    super(message);
    this.name = "SiteImportError";
  }
}
type Fetcher = (url: string, options: SafeFetchOptions) => Promise<SafeFetchResult>;
export type CrawlDeps = { fetch: Fetcher; sleep: (ms: number) => Promise<void>; now: () => number; logoColor: (image: Buffer) => Promise<string | null> };
const HTML_MAX_BYTES = 3_000_000;
const PAGE_TIMEOUT_MS = 15_000;
const BUDGET_MS = 45_000;
const MIN_DELAY_MS = 250;
const SKIP_PATH = /\.(pdf|jpe?g|png|gif|webp|svg|zip|docx?|xlsx?|pptx?|mp[34]|mov|ics|xml|json|txt)$|\/(wp-admin|wp-login|login|signin|account|cart|checkout|feed|tag|category|author|search|_api|_partials)(\/|$)|\/(post|blog|frett|news)\/[^/]+/i;

/** Most common saturated colour of a logo (transparent, white, black and grey pixels ignored). */
export async function dominantLogoColor(image: Buffer) {
  try {
    const { data, info } = await sharp(image, { limitInputPixels: 40_000_000 }).resize(64, 64, { fit: "inside" }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const buckets = new Map<number, { count: number; r: number; g: number; b: number }>();
    for (let index = 0; index + 3 < data.length; index += info.channels) {
      const [r, g, b, a] = [data[index], data[index + 1], data[index + 2], data[index + 3]];
      if (a < 128) continue;
      const hex = `#${[r, g, b].map(value => value.toString(16).padStart(2, "0")).join("")}`;
      if (!isBrandColor(hex)) continue;
      const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
      const bucket = buckets.get(key) ?? { count: 0, r: 0, g: 0, b: 0 };
      bucket.count += 1;
      bucket.r += r;
      bucket.g += g;
      bucket.b += b;
      buckets.set(key, bucket);
    }
    const best = [...buckets.values()].sort((a, b) => b.count - a.count)[0];
    // Require a meaningful share of the visible logo, not a few anti-aliased pixels.
    if (!best || best.count < 12) return null;
    return `#${[best.r, best.g, best.b].map(sum => Math.round(sum / best.count).toString(16).padStart(2, "0")).join("")}`;
  } catch {
    return null;
  }
}
export const defaultCrawlDeps: CrawlDeps = { fetch: safeFetch, sleep: ms => new Promise(resolve => setTimeout(resolve, ms)), now: () => Date.now(), logoColor: dominantLogoColor };

export function decodeHtml(result: SafeFetchResult) {
  const head = result.body.subarray(0, 4096).toString("latin1");
  const declared = result.charset ?? head.match(/<meta[^>]+charset\s*=\s*["']?([A-Za-z0-9._-]{1,40})/i)?.[1]?.toLowerCase();
  const charset = declared && /^(utf-?8|windows-1252|iso-8859-1|iso-8859-15|latin1|us-ascii)$/.test(declared) ? declared : "utf-8";
  try {
    return new TextDecoder(charset === "latin1" ? "iso-8859-1" : charset).decode(result.body);
  } catch {
    return result.body.toString("utf8");
  }
}
async function loadRobots(origin: string, deps: CrawlDeps): Promise<RobotsRules> {
  try {
    const result = await deps.fetch(`${origin}/robots.txt`, { kind: "text", maxBytes: 256_000, timeoutMs: 6_000 });
    return parseRobots(result.body.toString("utf8"));
  } catch (error) {
    if (error instanceof SiteFetchError && error.code === "http_status" && error.status && error.status >= 500) return DISALLOW_ALL;
    // Missing robots.txt (4xx), served as HTML, or not reachable: no restrictions were published.
    return ALLOW_ALL;
  }
}
function pathOf(url: URL) {
  return `${url.pathname}${url.search}`;
}
function siteNameFrom(extract: PageExtract, host: string) {
  if (extract.siteName) return extract.siteName.slice(0, 120);
  const parts = extract.title.split(/\s[|–—-]\s/).map(part => part.trim()).filter(Boolean);
  const name = parts.length > 1 ? parts[parts.length - 1] : parts[0];
  return (name || host.replace(/^www\./, "")).slice(0, 120);
}
/** Readable path (Icelandic letters decoded) — but only when it decodes to plain path characters. Anything else
 *  (e.g. %3C, %3E, %0A that could break the prompt's data framing) stays percent-encoded. */
const PLAIN_PATH = /^\/[\p{L}\p{N}\-._~\/%!$&'()*+,;=:@]*$/u;
export function decodePath(path: string) {
  try {
    const decoded = decodeURI(path);
    return PLAIN_PATH.test(decoded) ? decoded : path;
  } catch {
    return path;
  }
}
function rankColors(extracts: PageExtract[], logo: string | null) {
  const merged = new Map<string, number>();
  for (const extract of extracts) for (const [hex, weight] of extract.colors) merged.set(hex, (merged.get(hex) ?? 0) + weight);
  const brand = [...merged].filter(([hex]) => isBrandColor(hex)).sort((a, b) => b[1] - a[1]).map(([hex]) => hex);
  return [...new Set([...(logo ? [logo] : []), ...brand])].slice(0, 6);
}
function rankFonts(extracts: PageExtract[]) {
  const merged = new Map<string, number>();
  for (const extract of extracts) for (const [font, weight] of extract.fonts) merged.set(font, (merged.get(font) ?? 0) + weight);
  return [...merged].sort((a, b) => b[1] - a[1]).map(([font]) => font).slice(0, 4);
}
function mergeImages(extracts: Array<{ extract: PageExtract; order: number }>): SiteImage[] {
  const byUrl = new Map<string, SiteImage & { order: number }>();
  for (const { extract, order } of extracts) {
    for (const image of extract.images) {
      const existing = byUrl.get(image.url);
      if (existing) existing.score = Math.max(existing.score, image.score);
      else byUrl.set(image.url, { ...image, order });
    }
  }
  const rank = { logo: 0, photo: 1, partner: 2, icon: 3 } as const;
  return [...byUrl.values()]
    .sort((a, b) => rank[a.kind] - rank[b.kind] || a.order - b.order || b.score - a.score)
    .slice(0, 24)
    .map(({ order: _order, ...image }) => image);
}

export async function inspectSite(input: string, deps: CrawlDeps = defaultCrawlDeps): Promise<SiteSnapshot> {
  const started = deps.now();
  const notes: string[] = [];
  const startUrl = new URL(input);
  let robots = await loadRobots(startUrl.origin, deps);
  if (!isAllowedByRobots(robots, pathOf(startUrl))) throw new SiteImportError("robots", "Eigandi vefsins hefur bannað sjálfvirkan lestur á þessari slóð (robots.txt).");
  const home = await deps.fetch(startUrl.toString(), { kind: "html", maxBytes: HTML_MAX_BYTES, timeoutMs: PAGE_TIMEOUT_MS });
  const homeUrl = new URL(home.url);
  if (homeUrl.origin !== startUrl.origin) {
    robots = await loadRobots(homeUrl.origin, deps);
    if (!isAllowedByRobots(robots, pathOf(homeUrl))) throw new SiteImportError("robots", "Eigandi vefsins hefur bannað sjálfvirkan lestur á þessari slóð (robots.txt).");
  }
  const homeExtract = extractPage(decodeHtml(home), homeUrl);
  const extracts: Array<{ url: URL; extract: PageExtract }> = [{ url: homeUrl, extract: homeExtract }];
  const delay = Math.max(MIN_DELAY_MS, Math.min(robots.crawlDelayMs ?? 0, 3_000));
  const candidates: string[] = [];
  for (const href of [...homeExtract.nav.map(item => item.url), ...homeExtract.links]) {
    const url = new URL(href);
    if (!sameSite(url.hostname, homeUrl.hostname) || SKIP_PATH.test(url.pathname)) continue;
    const clean = `${homeUrl.origin}${url.pathname}`;
    if (clean === `${homeUrl.origin}${homeUrl.pathname}` || candidates.includes(clean)) continue;
    if (!isAllowedByRobots(robots, url.pathname)) {
      if (notes.length < 8) notes.push(`robots.txt bannar ${decodePath(url.pathname).slice(0, 120)}`);
      continue;
    }
    candidates.push(clean);
  }
  for (const candidate of candidates) {
    if (extracts.length >= SITE_IMPORT_MAX_PAGES) break;
    if (deps.now() - started > BUDGET_MS - PAGE_TIMEOUT_MS) {
      notes.push("Tímamörk: ekki voru allar undirsíður lesnar.");
      break;
    }
    await deps.sleep(delay);
    try {
      const page = await deps.fetch(candidate, { kind: "html", maxBytes: HTML_MAX_BYTES, timeoutMs: PAGE_TIMEOUT_MS });
      const pageUrl = new URL(page.url);
      if (!sameSite(pageUrl.hostname, homeUrl.hostname) || extracts.some(item => item.url.pathname === pageUrl.pathname)) continue;
      extracts.push({ url: pageUrl, extract: extractPage(decodeHtml(page), pageUrl) });
    } catch (error) {
      if (notes.length < 8) notes.push(`Gat ekki lesið ${decodePath(new URL(candidate).pathname).slice(0, 100)}${error instanceof SiteFetchError && error.status ? ` (staða ${error.status})` : ""}`);
    }
  }
  const totalWords = extracts.reduce((sum, item) => sum + item.extract.words, 0);
  const headings = extracts.reduce((sum, item) => sum + item.extract.main.filter(block => block.kind.startsWith("h")).length, 0);
  if (totalWords < 15 && headings === 0) throw new SiteImportError("empty", "Enginn texti fannst á vefnum. Hann er líklega eingöngu keyrður í JavaScript og ekki hægt að lesa hann svona.");
  if (homeExtract.words < 40) notes.push("Lítill texti fannst á forsíðunni; hluti efnisins gæti verið hlaðinn með JavaScript.");

  const navLabels = new Set(homeExtract.nav.map(item => item.label));
  const sharedHeader = homeExtract.header.filter(block => !navLabels.has(block.text));
  const footerKeys = new Set(homeExtract.footer.map(block => block.text));
  const pages: SitePage[] = extracts.map(({ url, extract }, index) => {
    // Footer blocks repeated on every page are stored once in shared.footer.
    const blocks: SiteBlock[] = index === 0 ? extract.main : extract.main.filter(block => !footerKeys.has(block.text));
    return {
      url: url.toString(),
      path: decodePath(url.pathname).slice(0, 512) || "/",
      title: extract.title.slice(0, 200),
      description: extract.description.slice(0, 400),
      blocks,
      forms: extract.forms,
      words: extract.words,
    };
  });
  const images = mergeImages(extracts.map(({ extract }, order) => ({ extract, order })));
  let logoHex: string | null = null;
  const logo = images.find(image => image.kind === "logo");
  if (logo && deps.now() - started < BUDGET_MS) {
    try {
      const file = await deps.fetch(logo.url, { kind: "image", maxBytes: 4_000_000, timeoutMs: 8_000 });
      logoHex = await deps.logoColor(file.body);
    } catch {
      // Brand colour is only a hint.
    }
  }
  const all = extracts.map(item => item.extract);
  const unique = <T,>(values: T[], max: number) => [...new Set(values)].slice(0, max);
  const social = all.flatMap(extract => extract.social).filter((item, index, list) => list.findIndex(other => other.network === item.network) === index).slice(0, 8);
  const snapshot: SiteSnapshot = {
    version: 1,
    url: homeUrl.toString(),
    host: homeUrl.hostname,
    name: siteNameFrom(homeExtract, homeUrl.hostname),
    description: homeExtract.description.slice(0, 400),
    lang: homeExtract.lang || "is",
    ...(homeExtract.generator ? { generator: homeExtract.generator } : {}),
    fetchedAt: new Date(deps.now()).toISOString(),
    pages,
    nav: homeExtract.nav.map(item => ({ label: item.label, path: decodePath(new URL(item.url).pathname).slice(0, 512) || "/" })).slice(0, 16),
    shared: { header: sharedHeader.slice(0, 20), footer: homeExtract.footer.slice(0, 40) },
    contact: {
      emails: unique(all.flatMap(extract => extract.emails), 6),
      phones: unique(all.flatMap(extract => extract.phones), 6),
      addresses: unique(all.flatMap(extract => extract.addresses), 4),
      social,
    },
    brand: { colors: rankColors(all, logoHex), fonts: rankFonts(all) },
    images,
    notes: notes.slice(0, 8),
  };
  return siteSnapshotSchema.parse(snapshot);
}
