import { addSpend, assertWithinCostCap, currentProvenance, recordProvenance, styleBrief } from "./assetPipeline";
import sharp from "sharp";
import type { Metadata as SharpMetadata } from "sharp";
import { ENV } from "./_core/env";
import { generateImage } from "./_core/imageGeneration";
import { storageGetSignedUrl } from "./storage";
import { isOpenRouterKeyLimit, OPENROUTER_KEY_LIMIT_MESSAGE } from "./aiQuota";
import type { ImageQuality } from "../shared/marketing";

/**
 * Image generation layer shared by Visual Kit and the marketing kit.
 *
 * OpenRouter's Image API is tried first (explicit aspect ratios, real cost in the
 * response, all-or-nothing billing), then the Manus image service as a fallback.
 * Every result is decoded and re-encoded with sharp, so callers only ever store a
 * verified, metadata-free JPEG.
 */

export type ImageAspect = "4:5" | "9:16" | "16:9" | "1:1";
export type ImageFailureKind = "not_configured" | "quota" | "openrouter_key_limit" | "rate_limited" | "timeout" | "provider" | "invalid";
export type ImageAttempt = { model: string; kind: ImageFailureKind; status?: number };
export class ImageGenerationError extends Error {
  constructor(readonly kind: ImageFailureKind, readonly attempts: ImageAttempt[]) {
    super(`image generation failed: ${kind}`);
    this.name = "ImageGenerationError";
  }
}

export type GeneratedImage = { buffer: Buffer; width: number; height: number; model: string; costUsd: number | null; ms: number };
export type ImageDeps = { fetchImpl?: typeof fetch; env?: NodeJS.ProcessEnv; manus?: (prompt: string, signal?: AbortSignal) => Promise<Buffer> };

const OPENROUTER_IMAGES_URL = "https://openrouter.ai/api/v1/images";
const MIN_EDGE = 512;

type ModelProfile = { aspects: ImageAspect[]; fallbackAspect: Partial<Record<ImageAspect, string>>; extra: Record<string, unknown>; timeoutMs: number };
const PROFILES: Record<string, ModelProfile> = {
  "openai/gpt-image-2": { aspects: ["1:1", "9:16", "16:9"], fallbackAspect: { "4:5": "3:4" }, extra: { quality: "medium" }, timeoutMs: 150_000 },
  "bytedance-seed/seedream-4.5": { aspects: ["1:1", "4:5", "9:16", "16:9"], fallbackAspect: {}, extra: { resolution: "2K" }, timeoutMs: 100_000 },
  "x-ai/grok-imagine-image-quality": { aspects: ["1:1", "9:16", "16:9"], fallbackAspect: { "4:5": "3:4" }, extra: { resolution: "1K" }, timeoutMs: 100_000 },
  "x-ai/grok-imagine-image-2.0": { aspects: ["1:1", "9:16", "16:9"], fallbackAspect: { "4:5": "3:4" }, extra: { resolution: "1K", quality: "medium" }, timeoutMs: 100_000 },
  "black-forest-labs/flux-3-image-klein": { aspects: ["1:1", "9:16", "16:9"], fallbackAspect: { "4:5": "3:4" }, extra: {}, timeoutMs: 100_000 },
  "openai/gpt-image-1": { aspects: ["1:1"], fallbackAspect: {}, extra: { quality: "low", background: "transparent", output_format: "png" }, timeoutMs: 120_000 },
  "black-forest-labs/flux.2-pro": { aspects: ["1:1", "9:16", "16:9"], fallbackAspect: { "4:5": "3:4" }, extra: {}, timeoutMs: 100_000 },
};
const CHAINS: Record<ImageQuality, string[]> = {
  standard: ["openrouter:openai/gpt-image-2", "openrouter:bytedance-seed/seedream-4.5", "openrouter:black-forest-labs/flux.2-pro", "openrouter:x-ai/grok-imagine-image-quality", "manus:gpt-image-2"],
  fast: ["openrouter:bytedance-seed/seedream-4.5", "openrouter:black-forest-labs/flux.2-pro", "openrouter:openai/gpt-image-2", "openrouter:x-ai/grok-imagine-image-2.0", "manus:gpt-image-2"],
};

/** Backgrounds and scenes: FLUX 3 Klein (~$0.009) first, then GPT Image 2 (~$0.03), Seedream, Manus. Checked 2026-10-20 on the OpenRouter key. */
const SCENE_CHAIN = ["openrouter:black-forest-labs/flux-3-image-klein", "openrouter:openai/gpt-image-2", "openrouter:bytedance-seed/seedream-4.5", "manus:gpt-image-2"];
export type ImagePurpose = "default" | "scene";
export function resolveImageChain(quality: ImageQuality, env: NodeJS.ProcessEnv = process.env, purpose: ImagePurpose = "default") {
  return (purpose === "scene" ? SCENE_CHAIN : CHAINS[quality]).filter(model => (model.startsWith("openrouter:") ? Boolean(env.OPENROUTER_API_KEY) : Boolean(env.BUILT_IN_FORGE_API_KEY || env.MANUS_API_KEY || ENV.forgeApiKey)));
}

export function openRouterAspect(model: string, aspect: ImageAspect) {
  const profile = PROFILES[model];
  if (!profile || profile.aspects.includes(aspect)) return aspect;
  return profile.fallbackAspect[aspect] ?? "1:1";
}

function classifyStatus(status: number, detail = ""): ImageFailureKind {
  if (status === 403 && isOpenRouterKeyLimit(detail)) return "openrouter_key_limit";
  if (status === 401 || status === 403) return "not_configured";
  if (status === 402) return "quota";
  if (status === 429) return "rate_limited";
  if (status === 400 || status === 422) return "invalid";
  return "provider";
}

/** Decodes untrusted image bytes and returns a clean JPEG (EXIF stripped, orientation applied). */
export async function normalizeImage(bytes: Buffer, options: { minEdge?: number; maxEdge?: number; quality?: number } = {}) {
  const minEdge = options.minEdge ?? MIN_EDGE;
  const maxEdge = options.maxEdge ?? 4096;
  let meta: SharpMetadata;
  try {
    meta = await sharp(bytes, { limitInputPixels: 40_000_000 }).metadata();
  } catch {
    throw new ImageGenerationError("invalid", []);
  }
  if (!meta.format || !["jpeg", "png", "webp"].includes(meta.format) || !meta.width || !meta.height) throw new ImageGenerationError("invalid", []);
  if (Math.min(meta.width, meta.height) < minEdge) throw new ImageGenerationError("invalid", []);
  const { data, info } = await sharp(bytes, { limitInputPixels: 40_000_000 })
    .rotate()
    .resize({ width: maxEdge, height: maxEdge, fit: "inside", withoutEnlargement: true })
    .flatten({ background: "#ffffff" })
    .jpeg({ quality: options.quality ?? 90, mozjpeg: true })
    .toBuffer({ resolveWithObject: true });
  return { buffer: data, width: info.width, height: info.height };
}

async function callOpenRouter(model: string, prompt: string, aspect: ImageAspect, deps: Required<Pick<ImageDeps, "fetchImpl" | "env">>, signal?: AbortSignal) {
  const profile = PROFILES[model] ?? { extra: {}, timeoutMs: 100_000 };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), profile.timeoutMs);
  // The caller's deadline cancels the HTTP request itself (not just our wait for it).
  const onAbort = () => controller.abort();
  if (signal?.aborted) controller.abort();
  else signal?.addEventListener("abort", onAbort, { once: true });
  try {
    const response = await deps.fetchImpl(OPENROUTER_IMAGES_URL, {
      method: "POST",
      signal: controller.signal,
      headers: {
        authorization: `Bearer ${deps.env.OPENROUTER_API_KEY}`,
        "content-type": "application/json",
        "x-title": "Amplify",
        "http-referer": "https://amplify.is",
      },
      body: JSON.stringify({ model, prompt, aspect_ratio: openRouterAspect(model, aspect), n: 1, ...profile.extra, provider: { data_collection: "deny" } }),
    });
    if (!response.ok) {
      const detail = (await response.text().catch(() => "")).slice(0, 400);
      return { ok: false as const, kind: classifyStatus(response.status, detail), status: response.status };
    }
    // Phase 76: the 3–4 MB body can still be streaming when the deadline fires; that is a timeout,
    // not a provider failure, and a hosted `url` result is accepted as well as `b64_json`.
    let raw = "";
    try {
      raw = await response.text();
    } catch (error) {
      if (controller.signal.aborted || (error instanceof Error && error.name === "AbortError")) return { ok: false as const, kind: "timeout" as const };
      throw error;
    }
    let json: { data?: Array<{ b64_json?: string; url?: string }>; usage?: { cost?: number }; error?: { message?: string } } | null = null;
    try {
      json = JSON.parse(raw);
    } catch {
      json = null;
    }
    const first = json?.data?.[0];
    let bytes: Buffer | null = first?.b64_json ? Buffer.from(first.b64_json, "base64") : null;
    if (!bytes && first?.url) {
      if (first.url.startsWith("data:")) bytes = Buffer.from(first.url.slice(first.url.indexOf(",") + 1), "base64");
      else if (/^https:\/\//.test(first.url)) {
        const image = await deps.fetchImpl(first.url, { signal: controller.signal });
        if (image.ok) bytes = Buffer.from(await image.arrayBuffer());
      }
    }
    if (!bytes || bytes.length < 1000) {
      console.warn(`[Images] ${model}: 200 without an image (${raw.length} bytes)`, (json?.error?.message ?? raw.slice(0, 200)).replace(/\s+/g, " "));
      return { ok: false as const, kind: "provider" as const, status: response.status };
    }
    return { ok: true as const, bytes, costUsd: typeof json?.usage?.cost === "number" ? json.usage.cost : null };
  } catch (error) {
    const aborted = controller.signal.aborted || (error instanceof Error && error.name === "AbortError");
    return { ok: false as const, kind: aborted ? ("timeout" as const) : ("provider" as const) };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
}

/** Rejects as soon as `signal` aborts (for calls that cannot themselves be cancelled). */
function untilAborted<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(new Error("aborted"));
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new Error("aborted"));
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", onAbort));
  });
}

async function defaultManusImage(prompt: string, signal?: AbortSignal) {
  const result = await untilAborted(generateImage({ prompt, model: "MODEL_GPT_IMAGE_2" }), signal);
  if (!result.url) throw new Error("Manus image service returned no url");
  const key = result.url.replace(/^\/manus-storage\//, "");
  const response = await fetch(await storageGetSignedUrl(key), { signal });
  if (!response.ok) throw new Error(`Manus image download failed (${response.status})`);
  return Buffer.from(await response.arrayBuffer());
}

function manusFailureKind(error: unknown): ImageFailureKind {
  const message = error instanceof Error ? error.message : "";
  if (/usage exhausted|quota|failed_precondition|\b412\b|\b402\b/i.test(message)) return "quota";
  if (/\b429\b/.test(message)) return "rate_limited";
  if (/not configured/i.test(message)) return "not_configured";
  return "provider";
}

export async function generateTextFreeImage(rawInput: { prompt: string; aspect: ImageAspect; quality: ImageQuality; purpose?: ImagePurpose; signal?: AbortSignal }, deps: ImageDeps = {}): Promise<GeneratedImage> {
  const env = deps.env ?? process.env;
  const fetchImpl = deps.fetchImpl ?? fetch;
  // Phase 131: per-job cost cap and the project's style memory (image-relevant parts only).
  assertWithinCostCap();
  const brief = styleBrief(currentProvenance()?.style, "image");
  const input = brief ? { ...rawInput, prompt: `${rawInput.prompt}\n${brief}` } : rawInput;
  const chain = resolveImageChain(input.quality, env, input.purpose);
  if (chain.length === 0) throw new ImageGenerationError("not_configured", []);
  const attempts: ImageAttempt[] = [];
  for (const entry of chain) {
    // Past the caller's deadline: stop instead of starting the next (billable) provider.
    if (input.signal?.aborted) {
      attempts.push({ model: entry, kind: "timeout" });
      break;
    }
    const started = Date.now();
    const [provider, model] = [entry.slice(0, entry.indexOf(":")), entry.slice(entry.indexOf(":") + 1)];
    let bytes: Buffer | null = null;
    let costUsd: number | null = null;
    if (provider === "openrouter") {
      const result = await callOpenRouter(model, input.prompt, input.aspect, { fetchImpl, env }, input.signal);
      if (!result.ok) {
        attempts.push({ model: entry, kind: result.kind, status: "status" in result ? result.status : undefined });
        continue;
      }
      bytes = result.bytes;
      costUsd = result.costUsd;
    } else {
      try {
        bytes = await (deps.manus ?? defaultManusImage)(input.prompt, input.signal);
      } catch (error) {
        attempts.push({ model: entry, kind: input.signal?.aborted ? "timeout" : manusFailureKind(error) });
        continue;
      }
    }
    try {
      const normalized = await normalizeImage(bytes);
      const ms = Date.now() - started;
      addSpend(costUsd);
      void recordProvenance({ prompt: input.prompt, model: entry, aspect: input.aspect, costUsd, durationMs: ms });
      return { ...normalized, model: entry, costUsd, ms };
    } catch {
      attempts.push({ model: entry, kind: "invalid" });
    }
  }
  const kinds = attempts.map(attempt => attempt.kind);
  const kind: ImageFailureKind = kinds.includes("openrouter_key_limit")
    ? "openrouter_key_limit"
    : kinds.every(k => k === "quota" || k === "not_configured") ? "quota" : kinds.includes("rate_limited") ? "rate_limited" : kinds.includes("timeout") ? "timeout" : kinds[kinds.length - 1] ?? "provider";
  console.warn("[Images] All image models failed", attempts);
  throw new ImageGenerationError(kind, attempts);
}

export function imageFailureMessage(error: unknown) {
  if (error instanceof ImageGenerationError) {
    if (error.kind === "openrouter_key_limit") return `${OPENROUTER_KEY_LIMIT_MESSAGE} Myndagjaldið var endurgreitt.`;
    if (error.kind === "quota" || error.kind === "not_configured") return "Myndaþjónustan er ekki tiltæk í augnablikinu. Inneignin var endurgreidd.";
    if (error.kind === "rate_limited") return "Myndaþjónustan er upptekin. Inneignin var endurgreidd — prófaðu aftur eftir smástund.";
    if (error.kind === "timeout") return "Myndagerðin tók of langan tíma. Inneignin var endurgreidd — prófaðu aftur eða veldu „Hraðvirk“.";
  }
  return "Ekki tókst að búa til myndina. Inneignin var endurgreidd — prófaðu aftur.";
}

/**
 * Native-alpha sprite (PNG with real transparency) via GPT Image 1 on OpenRouter (~$0.011).
 * Not wired into the game-art pipeline yet: that pipeline still chroma-keys flat backgrounds (sprites2d.keySprite).
 */
export async function generateTransparentSprite(input: { prompt: string; signal?: AbortSignal }, deps: ImageDeps = {}): Promise<{ png: Buffer; model: string; costUsd: number | null }> {
  const env = deps.env ?? process.env;
  if (!env.OPENROUTER_API_KEY) throw new ImageGenerationError("not_configured", []);
  assertWithinCostCap();
  const brief = styleBrief(currentProvenance()?.style, "image");
  const prompt = brief ? `${input.prompt}\n${brief}` : input.prompt;
  const started = Date.now();
  const result = await callOpenRouter("openai/gpt-image-1", prompt, "1:1", { fetchImpl: deps.fetchImpl ?? fetch, env }, input.signal);
  if (!result.ok) throw new ImageGenerationError(result.kind, [{ model: "openrouter:openai/gpt-image-1", kind: result.kind }]);
  const meta = await sharp(result.bytes, { limitInputPixels: 40_000_000 }).metadata().catch(() => null);
  if (meta?.format !== "png" || !meta.hasAlpha) throw new ImageGenerationError("invalid", [{ model: "openrouter:openai/gpt-image-1", kind: "invalid" }]);
  addSpend(result.costUsd);
  void recordProvenance({ prompt, model: "openai/gpt-image-1", aspect: "1:1", costUsd: result.costUsd, durationMs: Date.now() - started });
  return { png: result.bytes, model: "openai/gpt-image-1", costUsd: result.costUsd };
}
