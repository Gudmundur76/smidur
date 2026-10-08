import { createHash } from "node:crypto";
import sharp from "sharp";
import { SITE_IMPORT_MAX_IMAGES, displayHost } from "../../shared/siteImport";
import { visualAssetSchema, type VisualAsset } from "../../shared/visualKit";
import { storagePut } from "../storage";
import { safeFetch, type SafeFetchOptions, type SafeFetchResult } from "./net";
import type { SiteImage, SiteSnapshot } from "./types";

/**
 * Copies a small, curated set of the customer's own images (logo, photos, partner logos) into project
 * storage so the rebuilt site never hot-links the old host (Phase 34). Images are re-encoded with sharp
 * (metadata such as EXIF/GPS is dropped, SVG is never accepted) and stored under visual-kit/import-*.
 */
type Fetcher = (url: string, options: SafeFetchOptions) => Promise<SafeFetchResult>;
export type ImageImportDeps = {
  fetch: Fetcher;
  store: (key: string, data: Buffer, contentType: string) => Promise<{ url: string }>;
};
export const defaultImageImportDeps: ImageImportDeps = { fetch: safeFetch, store: (key, data, type) => storagePut(key, data, type) };
const IMAGE_MAX_BYTES = 8_000_000;
const OUTPUT_MAX_EDGE = 1920;
const MIN_EDGE = { logo: 24, partner: 24, icon: 16, photo: 200 } as const;

/** Logo first, then photos spread across pages (one per page per round), then up to two partner logos. */
export function selectImportImages(snapshot: Pick<SiteSnapshot, "images" | "pages">, max = SITE_IMPORT_MAX_IMAGES): SiteImage[] {
  const chosen: SiteImage[] = [];
  const logo = snapshot.images.find(image => image.kind === "logo");
  if (logo) chosen.push(logo);
  const partnerPage = snapshot.pages.find(page => /samstarf|partner|styrk|bakhjarl/i.test(`${page.path} ${page.title}`))?.path;
  const partners = snapshot.images
    .filter(image => image.kind === "partner")
    .sort((a, b) => Number(decodeURIComponentSafe(b.page) === partnerPage) - Number(decodeURIComponentSafe(a.page) === partnerPage))
    .slice(0, 2);
  const photoSlots = Math.max(0, max - chosen.length - partners.length);
  const byPage = new Map<string, SiteImage[]>();
  for (const image of snapshot.images.filter(item => item.kind === "photo")) byPage.set(image.page, [...(byPage.get(image.page) ?? []), image]);
  const queues = [...byPage.values()];
  const photos: SiteImage[] = [];
  while (photos.length < photoSlots && queues.some(queue => queue.length)) {
    for (const queue of queues) {
      const next = queue.shift();
      if (next && photos.length < photoSlots) photos.push(next);
    }
  }
  return [...chosen, ...photos, ...partners].slice(0, max);
}
function decodeURIComponentSafe(value: string) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}
export function importedAssetId(projectId: number, url: string) {
  return `import-${createHash("sha256").update(`${projectId}:${url}`).digest("hex").slice(0, 16)}`;
}
function nearestAspect(width: number, height: number): VisualAsset["aspect"] {
  const ratio = width / height;
  const options: Array<[NonNullable<VisualAsset["aspect"]>, number]> = [["16:9", 16 / 9], ["1:1", 1], ["4:5", 4 / 5], ["9:16", 9 / 16]];
  return options.sort((a, b) => Math.abs(Math.log(ratio / a[1])) - Math.abs(Math.log(ratio / b[1])))[0][0];
}
const KIND_LABEL: Record<SiteImage["kind"], string> = { logo: "Merki", photo: "Ljósmynd", partner: "Samstarfsmerki", icon: "Tákn" };

/**
 * Site builders serve untransformed originals slowly (Wix trickles them; a 600 kB photo took >40 s) but resize on
 * their CDN quickly. Ask for a ≤1920 px rendition first; the original remains the fallback. Same host, same safe fetch.
 */
export function preferredImageUrls(url: string): string[] {
  try {
    const parsed = new URL(url);
    const wix = parsed.hostname === "static.wixstatic.com" ? parsed.pathname.match(/^\/media\/([A-Za-z0-9_~.-]+\.(?:jpe?g|png|webp|gif))$/i) : null;
    if (wix) return [`${parsed.origin}/media/${wix[1]}/v1/fit/w_1920,h_1920,q_90/${wix[1]}`, url];
  } catch {
    // fall through
  }
  return [url];
}
async function fetchImage(image: SiteImage, signal: AbortSignal | undefined, deps: ImageImportDeps) {
  let lastError: unknown = null;
  for (const candidate of preferredImageUrls(image.url)) {
    if (signal?.aborted) throw new Error("Hætt við innflutning mynda.");
    try {
      return await deps.fetch(candidate, { kind: "image", maxBytes: IMAGE_MAX_BYTES, timeoutMs: 15_000, signal });
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError instanceof Error ? lastError : new Error("Gat ekki sótt myndina.");
}

export async function importSiteImage(image: SiteImage, context: { projectId: number; host: string; heroTaken: boolean; signal?: AbortSignal }, deps: ImageImportDeps = defaultImageImportDeps): Promise<VisualAsset> {
  if (context.signal?.aborted) throw new Error("Hætt við innflutning mynda.");
  const file = await fetchImage(image, context.signal, deps);
  const input = sharp(file.body, { limitInputPixels: 60_000_000, failOn: "error" });
  const meta = await input.metadata();
  if (!meta.format || !["jpeg", "png", "webp", "gif", "avif", "heif"].includes(meta.format)) throw new Error("Óstudd myndgerð.");
  const width = meta.width ?? 0;
  const height = meta.height ?? 0;
  if (Math.min(width, height) < MIN_EDGE[image.kind]) throw new Error("Myndin er of lítil.");
  // rotate() applies EXIF orientation; sharp drops all metadata (EXIF/GPS/ICC comments) unless asked to keep it.
  const { data, info } = await input.rotate().resize({ width: OUTPUT_MAX_EDGE, height: OUTPUT_MAX_EDGE, fit: "inside", withoutEnlargement: true }).webp({ quality: 82, effort: 4 }).toBuffer({ resolveWithObject: true });
  if (context.signal?.aborted) throw new Error("Hætt við innflutning mynda.");
  const id = importedAssetId(context.projectId, image.url);
  const stored = await deps.store(`visual-kit/${id}.webp`, data, "image/webp");
  const brand = image.kind === "logo" || image.kind === "partner";
  const usage: VisualAsset["usage"] = image.kind === "photo" ? (context.heroTaken ? "atmosphere" : "hero") : undefined;
  const host = displayHost(`https://${context.host}`);
  const description = image.alt && !/\.(png|jpe?g|webp|gif|avif|svg)$/i.test(image.alt.trim()) ? image.alt : `${KIND_LABEL[image.kind]} af ${host}`;
  return visualAssetSchema.parse({
    id,
    role: image.kind === "logo" ? "brand" : image.kind === "partner" ? "brand" : image.kind === "icon" ? "icon" : usage === "hero" ? "hero" : "product",
    templateId: brand ? "brand-identity-package" : "realistic-photography",
    label: `${KIND_LABEL[image.kind]} · ${host}`.slice(0, 80),
    prompt: `Upprunaleg mynd af ${host} (síða ${decodeURIComponentSafe(image.page)}). Ekki gervigreindarmynd.`.slice(0, 1200),
    alt: description.slice(0, 240),
    crop: brand
      ? { desktop: "Óklippt, á hlutlausum fleti", mobile: "Óklippt, minni stærð", textSafe: "Enginn texti ofan á merki" }
      : { desktop: "object-cover, miðja", mobile: "object-cover, miðja", textSafe: "Texti á dökkri yfirlagningu" },
    variationBudget: "Upprunaleg mynd af vef viðskiptavinar; ekki breyta efni hennar.",
    status: "generated",
    src: stored.url,
    ...(usage ? { usage } : {}),
    aspect: nearestAspect(info.width, info.height),
    importedFrom: image.url,
    importedKind: image.kind,
  });
}

export type ImageImportResult = { assets: VisualAsset[]; failed: number };
/** Imports the selected images with bounded concurrency; individual failures never fail the build. */
export async function importSiteImages(
  snapshot: SiteSnapshot,
  projectId: number,
  options: { signal?: AbortSignal; onProgress?: (done: number, total: number) => void } = {},
  deps: ImageImportDeps = defaultImageImportDeps,
): Promise<ImageImportResult> {
  const selected = selectImportImages(snapshot);
  const results: Array<VisualAsset | null> = new Array(selected.length).fill(null);
  const firstPhoto = selected.findIndex(image => image.kind === "photo");
  let done = 0;
  let cursor = 0;
  const worker = async () => {
    while (cursor < selected.length && !options.signal?.aborted) {
      const index = cursor++;
      try {
        results[index] = await importSiteImage(selected[index], { projectId, host: snapshot.host, heroTaken: index !== firstPhoto, signal: options.signal }, deps);
      } catch {
        results[index] = null;
      }
      done += 1;
      options.onProgress?.(done, selected.length);
    }
  };
  await Promise.all(Array.from({ length: Math.min(3, selected.length) }, worker));
  const assets = results.filter((asset): asset is VisualAsset => Boolean(asset));
  return { assets, failed: selected.length - assets.length };
}
