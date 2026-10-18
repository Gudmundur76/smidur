/**
 * Video generation through OpenRouter's async Video API (Grok Imagine Video by default).
 * Submit -> poll -> download. Used for trailers and store/Telegram previews, not as in-game assets.
 * Every call has a hard cost ceiling: the request is refused if the model's per-second price times
 * the duration exceeds maxCostUsd, so a single call can never cost more than the caller allows.
 */
export const VIDEO_MODELS = { lite: "x-ai/grok-imagine-video-1.5-lite", standard: "x-ai/grok-imagine-video-1.5" } as const;
export type VideoQuality = keyof typeof VIDEO_MODELS;
export type VideoAspect = "16:9" | "9:16" | "1:1";
export type VideoFailureKind = "not_configured" | "too_expensive" | "invalid" | "quota" | "rate_limited" | "timeout" | "provider";
export class VideoGenerationError extends Error {
  constructor(readonly kind: VideoFailureKind, detail = "") {
    super(`video generation failed: ${kind}${detail ? ` (${detail})` : ""}`);
    this.name = "VideoGenerationError";
  }
}
export type VideoRequest = {
  prompt: string;
  quality?: VideoQuality;
  aspect?: VideoAspect;
  durationSec?: number;
  resolution?: "480p" | "720p" | "1080p";
  firstFrameUrl?: string;
  referenceUrls?: string[];
  audio?: boolean;
  maxCostUsd: number;
};
export type VideoDeps = { fetchImpl?: typeof fetch; env?: NodeJS.ProcessEnv; sleep?: (ms: number) => Promise<void>; pollMs?: number; timeoutMs?: number };
export type GeneratedVideo = { buffer: Buffer; model: string; costUsd: number | null; ms: number };
const BASE = "https://openrouter.ai/api/v1";
function statusKind(status: number): VideoFailureKind {
  if (status === 401 || status === 403) return "not_configured";
  if (status === 402) return "quota";
  if (status === 429) return "rate_limited";
  if (status === 400 || status === 422) return "invalid";
  return "provider";
}
/** Cost ceiling check from the live price list; unknown price means refuse (never spend blind). */
export async function estimateVideoCostUsd(model: string, durationSec: number, resolution: string, deps: VideoDeps = {}, imageInputs = 0) {
  const f = deps.fetchImpl ?? fetch;
  const res = await f(`${BASE}/videos/models`);
  if (!res.ok) return null;
  const list = (await res.json()) as { data?: Array<{ id: string; pricing_skus?: Record<string, string> }> };
  const skus = list.data?.find(m => m.id === model)?.pricing_skus;
  // OpenRouter lists prices in cents: cents_per_video_output_second_<res> and cents_per_image_input.
  const perSecCents = Number(skus?.[`cents_per_video_output_second_${resolution}`]);
  if (!Number.isFinite(perSecCents)) return null;
  const imageCents = Number(skus?.cents_per_image_input ?? 0) || 0;
  return (perSecCents * durationSec + imageCents * imageInputs) / 100;
}
export async function generateVideo(req: VideoRequest, deps: VideoDeps = {}): Promise<GeneratedVideo> {
  const env = deps.env ?? process.env;
  const f = deps.fetchImpl ?? fetch;
  const sleep = deps.sleep ?? (ms => new Promise<void>(r => setTimeout(r, ms)));
  const key = env.OPENROUTER_API_KEY;
  if (!key) throw new VideoGenerationError("not_configured");
  const model = VIDEO_MODELS[req.quality ?? "lite"];
  const durationSec = Math.min(15, Math.max(1, Math.round(req.durationSec ?? 5)));
  const resolution = req.resolution ?? "720p";
  if (!req.prompt.trim()) throw new VideoGenerationError("invalid", "empty prompt");
  const estimate = await estimateVideoCostUsd(model, durationSec, resolution, { fetchImpl: f }, (req.firstFrameUrl ? 1 : 0) + (!req.firstFrameUrl ? Math.min(3, req.referenceUrls?.length ?? 0) : 0));
  if (estimate === null || estimate > req.maxCostUsd) throw new VideoGenerationError("too_expensive", estimate === null ? "unknown price" : `$${estimate.toFixed(2)} > $${req.maxCostUsd.toFixed(2)}`);
  const headers = { authorization: `Bearer ${key}`, "content-type": "application/json", "x-title": "Amplify", "http-referer": "https://amplify.is" };
  const started = Date.now();
  const submit = await f(`${BASE}/videos`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      model, prompt: req.prompt, duration: durationSec, resolution, aspect_ratio: req.aspect ?? "16:9", generate_audio: req.audio ?? false,
      ...(req.firstFrameUrl ? { frame_images: [{ type: "image_url", image_url: { url: req.firstFrameUrl }, frame_type: "first_frame" }] } : {}),
      ...(!req.firstFrameUrl && req.referenceUrls?.length ? { input_references: req.referenceUrls.slice(0, 3).map(url => ({ type: "image_url", image_url: { url } })) } : {}),
      provider: { data_collection: "deny" },
    }),
  });
  if (!submit.ok) throw new VideoGenerationError(statusKind(submit.status), (await submit.text().catch(() => "")).slice(0, 200));
  const job = (await submit.json()) as { id?: string; polling_url?: string };
  if (!job.polling_url) throw new VideoGenerationError("provider", "no polling url");
  const deadline = started + (deps.timeoutMs ?? 6 * 60_000);
  while (Date.now() < deadline) {
    await sleep(deps.pollMs ?? 10_000);
    const poll = await f(job.polling_url, { headers });
    if (!poll.ok) { if (poll.status >= 500) continue; throw new VideoGenerationError(statusKind(poll.status)); }
    const st = (await poll.json()) as { status?: string; unsigned_urls?: string[]; error?: string; usage?: { cost?: number } };
    if (st.status === "failed" || st.status === "cancelled" || st.status === "expired") throw new VideoGenerationError("provider", String(st.error ?? st.status).slice(0, 200));
    if (st.status === "completed" && st.unsigned_urls?.[0]) {
      const file = await f(st.unsigned_urls[0], { headers: { authorization: headers.authorization } });
      if (!file.ok) throw new VideoGenerationError("provider", `download ${file.status}`);
      const buffer = Buffer.from(await file.arrayBuffer());
      if (buffer.length < 1000) throw new VideoGenerationError("provider", "empty video");
      return { buffer, model, costUsd: typeof st.usage?.cost === "number" ? st.usage.cost : null, ms: Date.now() - started };
    }
  }
  throw new VideoGenerationError("timeout");
}
