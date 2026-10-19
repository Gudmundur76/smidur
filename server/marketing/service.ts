import { strToU8, zipSync, type Zippable } from "fflate";
import sharp from "sharp";
import type { Metadata as SharpMetadata } from "sharp";
import { MASTER_FAMILY_LABELS,
  CHANNEL_GROUP_LABELS,
  MARKETING_FORMATS,
  copySheet,
  exportFileName,
  marketingFormat,
  pickMaster,
  type MarketingCopy,
  type MarketingImage,
  type MasterFamily,
} from "../../shared/marketing";
import { generateTextFreeImage, imageFailureMessage, normalizeImage, ImageGenerationError, type ImageAspect } from "../imageProvider";
import { storageGetSignedUrl, storagePut } from "../storage";
import { buildMasterPrompt } from "./copy";
import { renderCreative, type RenderResult } from "./render";
import { completeImageJob, failImageJob, type Campaign, type StartedImageJob } from "./store";

// ---- Rate limits -------------------------------------------------------------------

export class MarketingRateLimitError extends Error {
  constructor() {
    super("Of margar beiðnir í einu. Bíddu augnablik og reyndu aftur.");
    this.name = "MarketingRateLimitError";
  }
}
const LIMITS = { copy: { max: 6, windowMs: 60_000 }, image: { max: 6, windowMs: 60_000 }, preview: { max: 240, windowMs: 60_000 }, export: { max: 8, windowMs: 60_000 }, upload: { max: 12, windowMs: 60_000 } } as const;
export type MarketingLimit = keyof typeof LIMITS;
const hits = new Map<string, number[]>();
export function enforceMarketingRateLimit(kind: MarketingLimit, identity: string, now = Date.now()) {
  const { max, windowMs } = LIMITS[kind];
  const key = `${kind}:${identity}`;
  const recent = (hits.get(key) ?? []).filter(time => now - time < windowMs);
  if (recent.length >= max) {
    hits.set(key, recent);
    throw new MarketingRateLimitError();
  }
  recent.push(now);
  hits.set(key, recent);
  if (hits.size > 5000) for (const [entry, times] of hits) if (times.every(time => now - time >= windowMs)) hits.delete(entry);
}
export function resetMarketingRateLimitsForTests() {
  hits.clear();
}

// ---- Small LRU caches ----------------------------------------------------------------

class Lru<V> {
  private map = new Map<string, { value: V; size: number }>();
  private total = 0;
  constructor(private readonly maxBytes: number) {}
  get(key: string) {
    const entry = this.map.get(key);
    if (!entry) return undefined;
    this.map.delete(key);
    this.map.set(key, entry);
    return entry.value;
  }
  set(key: string, value: V, size: number) {
    const existing = this.map.get(key);
    if (existing) this.total -= existing.size;
    this.map.delete(key);
    this.map.set(key, { value, size });
    this.total += size;
    while (this.total > this.maxBytes && this.map.size > 1) {
      const [oldest, entry] = this.map.entries().next().value as [string, { value: V; size: number }];
      this.map.delete(oldest);
      this.total -= entry.size;
    }
  }
  clear() {
    this.map.clear();
    this.total = 0;
  }
}
/** Storage keys carry a content hash suffix, so cached bytes never go stale. */
const imageBytes = new Lru<Buffer>(96 * 1024 * 1024);
const previews = new Lru<PreviewResult>(48 * 1024 * 1024);
export function clearMarketingCachesForTests() {
  imageBytes.clear();
  previews.clear();
}

export type StorageDeps = { fetchImpl?: typeof fetch; signedUrl?: (key: string) => Promise<string>; put?: typeof storagePut };

/** Uploads are capped at 12 MB; anything larger in storage is refused before it is buffered. */
export const MAX_STORED_IMAGE_BYTES = 15 * 1024 * 1024;

async function readImageCapped(response: Response, max: number) {
  const declared = Number(response.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > max) throw new Error("Stored image is too large");
  if (!response.body) return Buffer.alloc(0);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => undefined);
      throw new Error("Stored image is too large");
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks, total);
}

export async function loadStoredImage(key: string, deps: StorageDeps = {}) {
  const cached = imageBytes.get(key);
  if (cached) return cached;
  const url = await (deps.signedUrl ?? storageGetSignedUrl)(key);
  const response = await (deps.fetchImpl ?? fetch)(url, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`Stored image fetch failed (${response.status})`);
  const buffer = await readImageCapped(response, MAX_STORED_IMAGE_BYTES);
  imageBytes.set(key, buffer, buffer.length);
  return buffer;
}

// ---- Rendering -------------------------------------------------------------------------

/** Copy used until real copy exists, so the layout can be judged before spending credits. */
export function draftCopy(campaign: Pick<Campaign, "name" | "copy">): Pick<MarketingCopy, "headline" | "subline" | "cta"> {
  if (campaign.copy) return { headline: campaign.copy.headline, subline: campaign.copy.subline, cta: campaign.copy.cta };
  return { headline: campaign.name.slice(0, 40) || "Fyrirsögn herferðar", subline: "Skrifaðu eða búðu til texta til að sjá endanlega útgáfu.", cta: "Skoða nánar" };
}

export async function renderCampaignFormat(campaign: Campaign, formatId: string, options: { preview?: boolean } = {}, deps: StorageDeps = {}): Promise<RenderResult & { masterFamily: MasterFamily | null }> {
  const format = marketingFormat(formatId);
  const master = pickMaster(campaign.visuals, format.family);
  const [imageBuffer, logo] = await Promise.all([
    master ? loadStoredImage(master.image.key, deps) : Promise.resolve(null),
    campaign.brand.logo ? loadStoredImage(campaign.brand.logo.key, deps) : Promise.resolve(null),
  ]);
  const result = await renderCreative({
    format,
    layout: campaign.layout,
    copy: draftCopy(campaign),
    brand: campaign.brand,
    image: imageBuffer && master ? { buffer: imageBuffer, focusY: master.image.focusY } : null,
    logo,
    preview: options.preview,
  });
  const warnings = [...result.warnings];
  if (master && master.family !== format.family) warnings.push(`Notar ${MASTER_FAMILY_LABELS[master.family].ratio} grunnmyndina. Búðu til eða hladdu upp ${MASTER_FAMILY_LABELS[format.family].ratio} mynd fyrir bestu myndbyggingu.`);
  return { ...result, warnings, masterFamily: master?.family ?? null };
}

export type PreviewResult = { formatId: string; revision: number; dataUrl: string; width: number; height: number; bytes: number; contrast: number | null; warnings: string[]; masterFamily: MasterFamily | null };
const PREVIEW_MAX_EDGE = 960;

/** Renders the exact export (for honest size/contrast numbers) and returns a downscaled copy for the screen. */
export async function previewCampaignFormat(campaign: Campaign, formatId: string, deps: StorageDeps = {}): Promise<PreviewResult> {
  const cacheKey = `${campaign.id}:${campaign.revision}:${formatId}`;
  const cached = previews.get(cacheKey);
  if (cached) return cached;
  const result = await renderCampaignFormat(campaign, formatId, {}, deps);
  const scale = Math.min(1, PREVIEW_MAX_EDGE / Math.max(result.width, result.height));
  const screen = scale < 1 ? await sharp(result.buffer).resize(Math.round(result.width * scale), Math.round(result.height * scale)).jpeg({ quality: 82, mozjpeg: true }).toBuffer() : result.buffer;
  const preview: PreviewResult = { formatId, revision: campaign.revision, dataUrl: `data:image/jpeg;base64,${screen.toString("base64")}`, width: result.width, height: result.height, bytes: result.bytes, contrast: result.contrast, warnings: result.warnings, masterFamily: result.masterFamily };
  previews.set(cacheKey, preview, preview.dataUrl.length);
  return preview;
}

// ---- Export ------------------------------------------------------------------------------

const GROUP_FOLDERS = { social: "samfelagsmidlar", display: "google-display", web: "vefur-og-postur" } as const;

export class ExportNotReadyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ExportNotReadyError";
  }
}

export function exportReadme(campaign: Campaign, rows: Array<{ file: string; label: string; channel: string; width: number; height: number; bytes: number; contrast: number | null; warnings: string[] }>) {
  const kb = (bytes: number) => `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return [
    `Markaðsefni — ${campaign.name}`,
    "Búið til í Amplify. Myndirnar eru í nákvæmri stærð hverrar rásar; textinn í texti.txt er tilbúinn til að líma inn í auglýsingakerfin.",
    "",
    ...rows.map(row => `${row.file}\n  ${row.label} · ${row.channel} · ${row.width}×${row.height} px · ${kb(row.bytes)}${row.contrast ? ` · birtuhlutfall texta ${row.contrast.toFixed(2).replace(".", ",")}:1` : ""}${row.warnings.length ? `\n  Athugið: ${row.warnings.join(" ")}` : ""}`),
    "",
    "Góð ráð:",
    "- Stories og Reels: efstu 14% og neðstu 35% eru laus við texta og merki svo viðmót forritsins hylji ekkert.",
    "- Google Display: hver skrá er undir 150 KB eins og Google krefst fyrir upphlaðnar auglýsingar.",
    "- Myndir sem gervigreind bjó til: farðu yfir þær áður en þær eru birtar og merktu þær samkvæmt reglum miðilsins ef þess er krafist.",
  ].join("\n");
}

export async function buildCampaignZip(campaign: Campaign, deps: StorageDeps = {}) {
  if (!campaign.copy) throw new ExportNotReadyError("Skrifaðu eða búðu til texta herferðarinnar áður en efnið er sótt.");
  const root = exportFileName(campaign.name, MARKETING_FORMATS[0]).replace(/-meta-feed-1080x1350\.jpg$/, "");
  const files: Zippable = {};
  const rows: Parameters<typeof exportReadme>[1] = [];
  const formats = MARKETING_FORMATS.filter(format => campaign.formats.includes(format.id));
  for (const format of formats) {
    const result = await renderCampaignFormat(campaign, format.id, {}, deps);
    const file = `${GROUP_FOLDERS[format.group]}/${exportFileName(campaign.name, format)}`;
    files[`${root}/${file}`] = [new Uint8Array(result.buffer), { level: 0 }];
    rows.push({ file, label: format.label, channel: `${CHANNEL_GROUP_LABELS[format.group]} — ${format.channel}`, width: result.width, height: result.height, bytes: result.bytes, contrast: result.contrast, warnings: result.warnings });
  }
  files[`${root}/texti.txt`] = [strToU8(copySheet(campaign.copy, campaign.name)), { level: 6 }];
  files[`${root}/LESTU-MIG.txt`] = [strToU8(exportReadme(campaign, rows)), { level: 6 }];
  const zip = zipSync(files, { mtime: new Date() });
  return { buffer: Buffer.from(zip), fileName: `${root}.zip`, count: formats.length };
}

// ---- Image generation jobs --------------------------------------------------------------------

export const FAMILY_ASPECT: Record<MasterFamily, ImageAspect> = { portrait: "4:5", tall: "9:16", wide: "16:9" };

export function masterPromptFor(family: MasterFamily) {
  return (campaign: Campaign, project: { name: string; prompt: string }) => buildMasterPrompt({ projectName: campaign.brand.wordmark || project.name, projectPrompt: project.prompt, brief: campaign.brief, brand: campaign.brand, family });
}

export type ImageJobDeps = { generate?: typeof generateTextFreeImage; put?: typeof storagePut; complete?: typeof completeImageJob; fail?: typeof failImageJob };

/** Runs one reserved job to completion; every failure path refunds through failImageJob. */
export async function runImageJob(started: StartedImageJob, deps: ImageJobDeps = {}) {
  const { job } = started;
  const family = job.family as MasterFamily;
  try {
    const generated = await (deps.generate ?? generateTextFreeImage)({ prompt: job.prompt, aspect: FAMILY_ASPECT[family], quality: job.quality === "fast" ? "fast" : "standard" });
    const stored = await (deps.put ?? storagePut)(`marketing/${job.projectId}/${job.campaignId}/${family}.jpg`, generated.buffer, "image/jpeg");
    const image: MarketingImage = { key: stored.key, width: generated.width, height: generated.height, source: "ai", model: generated.model.slice(0, 120), costUsd: generated.costUsd ?? undefined, focusY: 0.5, prompt: job.prompt.slice(0, 2000) };
    const applied = await (deps.complete ?? completeImageJob)(job.id, image, { model: generated.model, costMicroUsd: Math.round((generated.costUsd ?? 0) * 1_000_000) });
    if (!applied) console.warn("[Marketing] Image finished after its job expired; result discarded", { jobId: job.id });
    return applied;
  } catch (error) {
    if (!(error instanceof ImageGenerationError)) console.error("[Marketing] Image job failed", { jobId: job.id, error: error instanceof Error ? error.message : String(error) });
    await (deps.fail ?? failImageJob)(job.id, imageFailureMessage(error)).catch(failure => console.error("[Marketing] Could not fail image job", { jobId: job.id, error: failure instanceof Error ? failure.message : failure }));
    return false;
  }
}

// ---- Uploads ------------------------------------------------------------------------------------

export const UPLOAD_MAX_BYTES = 12 * 1024 * 1024;
export const UPLOAD_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export class UploadRejectedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UploadRejectedError";
  }
}

/** Decodes untrusted bytes with sharp (rejects anything that is not a real raster image) and strips metadata. */
export async function prepareUpload(bytes: Buffer, kind: "photo" | "logo") {
  if (bytes.length === 0) throw new UploadRejectedError("Skráin er tóm.");
  if (bytes.length > UPLOAD_MAX_BYTES) throw new UploadRejectedError("Myndin má vera að hámarki 12 MB.");
  let meta: SharpMetadata;
  try {
    meta = await sharp(bytes, { limitInputPixels: 60_000_000 }).metadata();
  } catch {
    throw new UploadRejectedError("Skráin er ekki gild mynd. Notaðu JPG, PNG eða WebP.");
  }
  if (!meta.format || !["jpeg", "png", "webp"].includes(meta.format)) throw new UploadRejectedError("Notaðu JPG, PNG eða WebP.");
  if (kind === "logo") {
    const buffer = await sharp(bytes, { limitInputPixels: 60_000_000 }).rotate().trim({ threshold: 1 }).resize(1200, 1200, { fit: "inside", withoutEnlargement: true }).png({ compressionLevel: 9 }).toBuffer();
    const info = await sharp(buffer).metadata();
    if (!info.width || !info.height || Math.max(info.width, info.height) < 120) throw new UploadRejectedError("Merkið er of lítið. Notaðu mynd sem er að minnsta kosti 120 px á lengri hliðina.");
    return { buffer, width: info.width, height: info.height, contentType: "image/png", extension: "png" };
  }
  if (!meta.width || !meta.height || Math.min(meta.width, meta.height) < 600) throw new UploadRejectedError("Myndin er of lítil fyrir auglýsingar. Notaðu að minnsta kosti 600 px á styttri hliðina.");
  try {
    const normalized = await normalizeImage(bytes, { minEdge: 600 });
    return { buffer: normalized.buffer, width: normalized.width, height: normalized.height, contentType: "image/jpeg", extension: "jpg" };
  } catch {
    throw new UploadRejectedError("Ekki tókst að lesa myndina. Prófaðu aðra skrá.");
  }
}
