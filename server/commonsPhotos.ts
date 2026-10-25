/**
 * Wikimedia Commons photo search for the Visual Kit (real photographs, free licences, with the credit line).
 *
 * Why: the generated sites run in a sandbox without network access, so a photo has to be copied into project
 * storage first. Hallmark's curated list had 755 photos and only 2 about Iceland; the Commons API (no key)
 * returns Icelandic material with licence metadata, so we search it live instead.
 *
 * Rules enforced here, never by the client:
 * - only licences that allow commercial use and adaptation: CC0, public domain, CC BY, CC BY-SA (no NC / ND / GFDL-only / fair use);
 * - only files on upload/thumb.wikimedia.org, fetched through the same SSRF-safe fetcher as site import, re-encoded with sharp (EXIF/GPS dropped);
 * - the credit (author, licence, link) is stored with the asset and the code generator must print it.
 */
import { createHash } from "node:crypto";
import sharp from "sharp";
import { visualAssetSchema, type VisualAsset } from "../shared/visualKit";
import { storagePut } from "./storage";
import { safeFetch, type SafeFetchOptions, type SafeFetchResult } from "./siteImport/net";

export const COMMONS_API = "https://commons.wikimedia.org/w/api.php";
const USER_AGENT = "AmplifyBuilder/1.0 (https://amplify.is; photo search for website builder)";
const MIN_WIDTH = 1600;
const THUMB_WIDTH = 1920;

export type CommonsCredit = { title: string; author: string; license: string; licenseUrl: string; sourceUrl: string };
export type CommonsPhoto = {
  /** Commons file title, e.g. "File:Reykjavik skyline.jpg" — the only thing the client sends back. */
  title: string;
  thumbUrl: string;
  width: number;
  height: number;
  description: string;
  credit: CommonsCredit;
};

const plain = (value: unknown, max: number) =>
  String(value ?? "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);

/** True for licences we may use on a customer's commercial site with attribution. */
export function isAllowedLicense(shortName: string): boolean {
  const name = shortName.trim();
  if (!name) return false;
  if (/\b(NC|ND)\b|non-?commercial|no ?deriv|GFDL|fair use|all rights reserved|copyrighted/i.test(name)) return false;
  return /^(CC0|CC[- ]?Zero|Public domain|PD\b|PDM|CC BY(?:-SA)?\b)/i.test(name);
}

type ApiPage = {
  title?: string;
  imageinfo?: Array<{
    thumburl?: string;
    thumbwidth?: number;
    width?: number;
    height?: number;
    mime?: string;
    mediatype?: string;
    descriptionurl?: string;
    extmetadata?: Record<string, { value?: string } | undefined>;
  }>;
};

/** Pure: turns one API page into a candidate, or null when it is not usable. */
export function candidateFromPage(page: ApiPage): CommonsPhoto | null {
  const info = page.imageinfo?.[0];
  const title = page.title ?? "";
  if (!info || !/^File:/.test(title)) return null;
  if (info.mediatype && info.mediatype !== "BITMAP") return null;
  if (!/^image\/(jpeg|webp|png)$/i.test(info.mime ?? "")) return null;
  const width = info.width ?? 0;
  const height = info.height ?? 0;
  if (width < MIN_WIDTH || height < 700) return null;
  const meta = info.extmetadata ?? {};
  const license = plain(meta.LicenseShortName?.value, 60);
  if (!isAllowedLicense(license)) return null;
  if (/^true$/i.test(String(meta.NonFree?.value ?? ""))) return null;
  const thumbUrl = info.thumburl ?? "";
  if (!isCommonsFileHost(thumbUrl)) return null;
  const author = plain(meta.Artist?.value, 120) || "Unknown author";
  const sourceUrl = info.descriptionurl ?? `https://commons.wikimedia.org/wiki/${encodeURIComponent(title.replace(/ /g, "_"))}`;
  return {
    title,
    thumbUrl,
    width,
    height,
    description: plain(meta.ImageDescription?.value, 200) || plain(title.replace(/^File:/, "").replace(/\.[a-z0-9]+$/i, "").replace(/_/g, " "), 120),
    credit: {
      title: plain(title.replace(/^File:/, ""), 120),
      author,
      license,
      licenseUrl: /^https?:\/\//.test(meta.LicenseUrl?.value ?? "") ? String(meta.LicenseUrl?.value) : "",
      sourceUrl,
    },
  };
}

export function isCommonsFileHost(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" && (parsed.hostname === "upload.wikimedia.org" || parsed.hostname === "thumb.wikimedia.org");
  } catch {
    return false;
  }
}

type JsonFetcher = (url: string) => Promise<unknown>;
const defaultJson: JsonFetcher = async url => {
  const response = await fetch(url, { headers: { "User-Agent": USER_AGENT, Accept: "application/json" }, signal: AbortSignal.timeout(12_000) });
  if (!response.ok) throw new Error(`Commons ${response.status}`);
  return response.json();
};

const IMAGEINFO = { prop: "imageinfo", iiprop: "url|size|mime|mediatype|extmetadata", iiurlwidth: String(THUMB_WIDTH), iiextmetadatafilter: "LicenseShortName|LicenseUrl|Artist|ImageDescription|NonFree" };

function apiUrl(params: Record<string, string>) {
  return `${COMMONS_API}?${new URLSearchParams({ action: "query", format: "json", formatversion: "2", origin: "*", ...params })}`;
}

/** Searches Commons photographs for a query (any language; Icelandic place names work). */
export async function searchCommonsPhotos(query: string, options: { limit?: number; fetchJson?: JsonFetcher } = {}): Promise<CommonsPhoto[]> {
  const q = query.replace(/\s+/g, " ").trim().slice(0, 120);
  if (q.length < 2) return [];
  const json = (await (options.fetchJson ?? defaultJson)(apiUrl({
    generator: "search",
    gsrnamespace: "6",
    gsrsearch: `${q} filetype:bitmap`,
    gsrlimit: "30",
    ...IMAGEINFO,
  }))) as { query?: { pages?: ApiPage[] } };
  const photos = (json.query?.pages ?? []).map(candidateFromPage).filter((item): item is CommonsPhoto => Boolean(item));
  // Prefer landscape photos (hero-friendly) and larger originals; drop duplicates by title.
  const seen = new Set<string>();
  return photos
    .filter(photo => (seen.has(photo.title) ? false : (seen.add(photo.title), true)))
    .sort((a, b) => Number(b.width > b.height) - Number(a.width > a.height) || b.width - a.width)
    .slice(0, options.limit ?? 12);
}

/** Looks one file up by title, applying the same licence rules (the client never supplies URLs). */
export async function getCommonsPhoto(title: string, fetchJson: JsonFetcher = defaultJson): Promise<CommonsPhoto | null> {
  if (!/^File:[^|#<>[\]{}]{1,200}$/.test(title)) return null;
  const json = (await fetchJson(apiUrl({ titles: title, ...IMAGEINFO }))) as { query?: { pages?: ApiPage[] } };
  const page = json.query?.pages?.[0];
  return page ? candidateFromPage(page) : null;
}

/** The credit line the generated site must print next to or under the photo (or in the footer). */
export function creditLine(credit: CommonsCredit): string {
  return `Mynd: ${credit.author} / Wikimedia Commons, ${credit.license}`;
}

type Fetcher = (url: string, options: SafeFetchOptions) => Promise<SafeFetchResult>;
export type CommonsImportDeps = { fetch: Fetcher; store: (key: string, data: Buffer, contentType: string) => Promise<{ url: string }> };
export const defaultCommonsImportDeps: CommonsImportDeps = { fetch: safeFetch, store: (key, data, type) => storagePut(key, data, type) };

function nearestAspect(width: number, height: number): VisualAsset["aspect"] {
  const ratio = width / height;
  const options: Array<[NonNullable<VisualAsset["aspect"]>, number]> = [["16:9", 16 / 9], ["4:5", 4 / 5], ["1:1", 1], ["9:16", 9 / 16]];
  return options.reduce((best, item) => (Math.abs(item[1] - ratio) < Math.abs(best[1] - ratio) ? item : best))[0];
}

/** Copies one Commons photo into project storage and returns the Visual Kit asset (with credit). */
export async function importCommonsPhoto(photo: CommonsPhoto, context: { projectId: number; usage?: VisualAsset["usage"] }, deps: CommonsImportDeps = defaultCommonsImportDeps): Promise<VisualAsset> {
  if (!isCommonsFileHost(photo.thumbUrl)) throw new Error("Ótraust myndaslóð.");
  const file = await deps.fetch(photo.thumbUrl, { kind: "image", maxBytes: 8_000_000, timeoutMs: 20_000 });
  const input = sharp(file.body, { limitInputPixels: 60_000_000, failOn: "error" });
  const meta = await input.metadata();
  if (!meta.format || !["jpeg", "png", "webp"].includes(meta.format)) throw new Error("Óstudd myndgerð.");
  const { data, info } = await input.rotate().resize({ width: THUMB_WIDTH, height: THUMB_WIDTH, fit: "inside", withoutEnlargement: true }).webp({ quality: 82, effort: 4 }).toBuffer({ resolveWithObject: true });
  const id = `commons-${createHash("sha256").update(`${context.projectId}:${photo.title}`).digest("hex").slice(0, 12)}`;
  const stored = await deps.store(`visual-kit/${id}.webp`, data, "image/webp");
  const label = `Ljósmynd · ${photo.credit.title}`.slice(0, 80);
  return visualAssetSchema.parse({
    id,
    role: context.usage === "hero" ? "hero" : "product",
    templateId: "realistic-photography",
    label,
    prompt: `Ljósmynd af Wikimedia Commons (${photo.credit.license}). Ekki gervigreindarmynd.`,
    alt: (photo.description || photo.credit.title).slice(0, 240),
    crop: { desktop: "object-cover, miðja", mobile: "object-cover, miðja", textSafe: "Texti á dökkri yfirlagningu" },
    variationBudget: "Raunveruleg ljósmynd með höfundarétti; ekki breyta efni hennar. Heimild verður að birtast.",
    status: "generated",
    src: stored.url,
    ...(context.usage ? { usage: context.usage } : {}),
    aspect: nearestAspect(info.width, info.height),
    importedFrom: photo.credit.sourceUrl,
    importedKind: "photo",
    credit: photo.credit,
  });
}
