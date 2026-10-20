/**
 * Phase 131 (step 3) — audio via the OpenRouter key: music clips (Google Lyria 3) and speech (ElevenLabs TTS).
 * Same rules as images: cost cap per job, style tone injected, provenance recorded, results returned as bytes
 * (callers store them themselves). Sound effects are NOT offered: Lyria only returns ~30 s clips and OpenRouter has no ElevenLabs SFX.
 */
import { addSpend, assertWithinCostCap, currentProvenance, recordProvenance, styleBrief } from "./assetPipeline";

export type AudioFailureKind = "not_configured" | "quota" | "rate_limited" | "timeout" | "provider" | "invalid";
export class AudioGenerationError extends Error {
  constructor(public kind: AudioFailureKind, public status?: number) { super(`Audio generation failed: ${kind}`); }
}
export type AudioDeps = { fetchImpl?: typeof fetch; env?: NodeJS.ProcessEnv };
export type GeneratedAudio = { buffer: Buffer; mime: "audio/mpeg"; model: string; costUsd: number | null; ms: number };

export const MUSIC_MODEL = "google/lyria-3-clip-preview";
export const SPEECH_MODEL = "elevenlabs/eleven-flash-v2.5";
/** ElevenLabs voice ids accepted by OpenRouter (plain names like "alloy" are rejected). */
export const DEFAULT_VOICE_ID = "21m00Tcm4TlvDq8ikWAM";
const MAX_SPEECH_CHARS = 1500;
const BASE = "https://openrouter.ai/api/v1";

function failureKind(status: number): AudioFailureKind {
  if (status === 401 || status === 403) return "not_configured";
  if (status === 402) return "quota";
  if (status === 429) return "rate_limited";
  if (status === 400 || status === 422) return "invalid";
  return "provider";
}
function headers(key: string) {
  return { authorization: `Bearer ${key}`, "content-type": "application/json", "x-title": "Amplify", "http-referer": "https://amplify.is" };
}
async function withTimeout<T>(ms: number, signal: AbortSignal | undefined, run: (s: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  const onAbort = () => controller.abort();
  if (signal?.aborted) controller.abort(); else signal?.addEventListener("abort", onAbort, { once: true });
  try { return await run(controller.signal); }
  catch (error) {
    if (error instanceof AudioGenerationError) throw error;
    throw new AudioGenerationError(controller.signal.aborted ? "timeout" : "provider");
  } finally { clearTimeout(timer); signal?.removeEventListener("abort", onAbort); }
}
function looksLikeMp3(b: Buffer) {
  return b.length > 2000 && ((b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0));
}

/** Parses the streamed chat-completions body of an audio model into audio bytes and the reported cost. */
export function parseAudioStream(raw: string): { audio: Buffer; costUsd: number | null } {
  const parts: Buffer[] = [];
  let costUsd: number | null = null;
  for (const line of raw.split("\n")) {
    if (!line.startsWith("data: ") || line.slice(6).trim() === "[DONE]") continue;
    let json: { usage?: { cost?: number }; choices?: Array<{ delta?: { audio?: { data?: string } } }> };
    try { json = JSON.parse(line.slice(6)); } catch { continue; }
    if (typeof json.usage?.cost === "number") costUsd = json.usage.cost;
    for (const choice of json.choices ?? []) {
      const data = choice.delta?.audio?.data;
      if (data) parts.push(Buffer.from(data, "base64"));
    }
  }
  return { audio: Buffer.concat(parts), costUsd };
}

/** ~30 s instrumental clip (about $0.04). Style memory contributes tone only. */
export async function generateMusicClip(input: { prompt: string; signal?: AbortSignal }, deps: AudioDeps = {}): Promise<GeneratedAudio> {
  const env = deps.env ?? process.env;
  if (!env.OPENROUTER_API_KEY) throw new AudioGenerationError("not_configured");
  assertWithinCostCap();
  const brief = styleBrief(currentProvenance()?.style, "audio");
  const prompt = `${input.prompt}\nInstrumental only, no vocals.${brief ? `\n${brief}` : ""}`;
  const started = Date.now();
  const fetchImpl = deps.fetchImpl ?? fetch;
  const result = await withTimeout(120_000, input.signal, async signal => {
    const response = await fetchImpl(`${BASE}/chat/completions`, {
      method: "POST", signal, headers: headers(env.OPENROUTER_API_KEY!),
      body: JSON.stringify({ model: MUSIC_MODEL, messages: [{ role: "user", content: prompt }], modalities: ["text", "audio"], stream: true, provider: { data_collection: "deny" } }),
    });
    if (!response.ok) throw new AudioGenerationError(failureKind(response.status), response.status);
    return parseAudioStream(await response.text());
  });
  if (!looksLikeMp3(result.audio)) throw new AudioGenerationError("invalid");
  const ms = Date.now() - started;
  addSpend(result.costUsd);
  void recordProvenance({ prompt, model: MUSIC_MODEL, costUsd: result.costUsd, durationMs: ms });
  return { buffer: result.audio, mime: "audio/mpeg", model: MUSIC_MODEL, costUsd: result.costUsd, ms };
}

/** Text-to-speech (English game voice-over). Cost is listed at $0.00004 per character; OpenRouter does not return it per call. */
export async function generateSpeech(input: { text: string; voiceId?: string; signal?: AbortSignal }, deps: AudioDeps = {}): Promise<GeneratedAudio> {
  const env = deps.env ?? process.env;
  if (!env.OPENROUTER_API_KEY) throw new AudioGenerationError("not_configured");
  const text = input.text.trim();
  if (!text || text.length > MAX_SPEECH_CHARS) throw new AudioGenerationError("invalid");
  assertWithinCostCap();
  const started = Date.now();
  const fetchImpl = deps.fetchImpl ?? fetch;
  const buffer = await withTimeout(60_000, input.signal, async signal => {
    const response = await fetchImpl(`${BASE}/audio/speech`, {
      method: "POST", signal, headers: headers(env.OPENROUTER_API_KEY!),
      body: JSON.stringify({ model: SPEECH_MODEL, input: text, voice: input.voiceId ?? DEFAULT_VOICE_ID, response_format: "mp3" }),
    });
    if (!response.ok) throw new AudioGenerationError(failureKind(response.status), response.status);
    return Buffer.from(await response.arrayBuffer());
  });
  if (!looksLikeMp3(buffer)) throw new AudioGenerationError("invalid");
  const costUsd = Math.round(text.length * 0.00004 * 1e6) / 1e6;
  const ms = Date.now() - started;
  addSpend(costUsd);
  void recordProvenance({ prompt: text, model: SPEECH_MODEL, costUsd, durationMs: ms });
  return { buffer, mime: "audio/mpeg", model: SPEECH_MODEL, costUsd, ms };
}
