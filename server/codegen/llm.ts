import { AI_QUOTA_MESSAGE, isAiQuotaExhausted, isOpenRouterKeyLimit, OPENROUTER_KEY_LIMIT_MESSAGE, reportAiQuotaExhausted } from "../aiQuota";
/**
 * Chat-completions client for code generation.
 *
 * Two OpenAI-compatible providers are supported:
 * - Manus LLM proxy (always available on the platform). Model refs without a prefix, e.g. "claude-sonnet-4-6".
 * - OpenRouter (optional, when OPENROUTER_API_KEY is set). Model refs prefixed "openrouter:", e.g.
 *   "openrouter:anthropic/claude-sonnet-5.5". OpenRouter passes provider prices through without markup
 *   and reports the exact cost of every call in `usage.cost`.
 *
 * The model chain is resolved per build from the environment (CODEGEN_MODELS overrides the default).
 * No streaming, so each call waits for the full answer; timeouts are generous but bounded.
 */
export const CODEGEN_PRIMARY_MODEL = "claude-sonnet-4-6";
export const CODEGEN_FALLBACK_MODEL = "gemini-3-flash-preview";
/** Manus-only chain (used when OpenRouter is not configured). */
export const CODEGEN_MODELS = [CODEGEN_PRIMARY_MODEL, CODEGEN_FALLBACK_MODEL] as const;
/**
 * Default OpenRouter models tried before the Manus chain when OPENROUTER_API_KEY is configured.
 * Benchmarked 7 Oct 2026 on the same architecture-office build: Gemini 3.8 Flash had the strongest
 * design (183 s, $0.11); DeepSeek V4.1 Flash was fastest and cheapest (81 s, $0.03). Claude Sonnet 5.5
 * exceeded the 32k output cap and Qwen 3.8 Max exceeded the time cap.
 */
export const OPENROUTER_DEFAULT_MODELS = ["openrouter:google/gemini-3.8-flash", "openrouter:deepseek/deepseek-v4.1-flash"] as const;

const OPENROUTER_PREFIX = "openrouter:";
const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";
const MAX_OUTPUT_TOKENS = 32_000;
/** Headroom for verbose OpenRouter models; the size budget in the prompt targets ~18k tokens. */
const OPENROUTER_MAX_OUTPUT_TOKENS = 48_000;
/**
 * Phase 97b: reasoning is mandatory on current Claude endpoints and counts against max_tokens —
 * unbounded thinking made whole game stages end with finish_reason "length" (~10 min each).
 *
 * Phase 98b: measured on claude-sonnet-5.5 — `reasoning.max_tokens` is NOT honoured (2k budget →
 * 11.7k thinking tokens, finish "length"), while `effort: "low"` yields ~0 thinking tokens, 3× faster
 * and 3× cheaper with the same code output. Use effort, and exclude thinking text from the stream.
 */
export const OPENROUTER_REASONING = { effort: "low", exclude: true } as const;
export function openRouterReasoning(model: string): typeof OPENROUTER_REASONING | undefined {
  return /^(anthropic|google)\//.test(model) ? OPENROUTER_REASONING : undefined;
}
const TIMEOUT_MS = 200_000;
/**
 * OpenRouter is streamed: long generations (30k tokens can take 3–5 minutes) are bounded by an
 * idle limit between chunks plus a total cap that stays below BUILD_STALE_MS (10 min).
 */
export const OPENROUTER_STREAM_LIMITS = { idleMs: 90_000, totalMs: 360_000 };
const MAX_CHAIN_LENGTH = 4;
const MODEL_ID_PATTERN = /^[a-z0-9][a-z0-9._/-]{1,100}(?::[a-z]+)?$/i;

export type CodegenProvider = "openrouter" | "manus";

export class CodegenModelError extends Error {
  /**
   * retryable=false stops the whole build (e.g. the shared Manus quota is exhausted).
   * providerDown=true skips every remaining model of the same provider (bad key, no credits, quota).
   */
  /** Usage of a call that reached the provider but produced no usable answer (still billed). */
  usage?: ModelUsage;

  constructor(message: string, readonly retryable = true, readonly providerDown = false, readonly issue?: "openrouter_key_limit") {
    super(message);
    this.name = "CodegenModelError";
  }
}

/**
 * Phase 109: a build hit its cost cap (USD reported by the provider). Not retryable — every later model
 * call of the same build fails immediately, so retry/fallback loops end without spending more.
 */
export class BuildBudgetError extends CodegenModelError {
  constructor(readonly limitUsd: number, readonly spentUsd: number) {
    super(`kostnaðarþak smíðar náð [budget-cap] (${spentUsd.toFixed(2)} $ af ${limitUsd.toFixed(2)} $)`, false, false);
    this.name = "BuildBudgetError";
  }
}

export type ModelUsage = { promptTokens: number | null; completionTokens: number | null; costUsd: number | null };
export type ModelReply = { text: string; model: string; finishReason: string | null; outputTokens: number | null; usage?: ModelUsage };

type ChatResponse = {
  choices?: Array<{ finish_reason?: string | null; message?: { content?: unknown } }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number };
};

type RawUsage = ChatResponse["usage"];
type ParsedReply = { text: string; finishReason: string | null; usage: RawUsage };

class StreamTimeoutError extends Error {
  constructor() {
    super("stream timeout");
    this.name = "TimeoutError";
  }
}

export function providerOf(model: string): CodegenProvider {
  return model.startsWith(OPENROUTER_PREFIX) ? "openrouter" : "manus";
}

/** Human-readable model name without the provider prefix (used in logs and error messages). */
export function modelLabel(model: string) {
  return model.startsWith(OPENROUTER_PREFIX) ? model.slice(OPENROUTER_PREFIX.length) : model;
}

function isValidModelRef(model: string) {
  return MODEL_ID_PATTERN.test(modelLabel(model));
}

/**
 * Ordered model chain for one build. CODEGEN_MODELS (comma separated) overrides the default;
 * OpenRouter entries are dropped when no OpenRouter key is configured, and invalid entries are ignored.
 */
export function resolveCodegenModels(env: NodeJS.ProcessEnv = process.env): string[] {
  const hasOpenRouter = Boolean(env.OPENROUTER_API_KEY?.trim());
  const usable = (model: string) => isValidModelRef(model) && (providerOf(model) !== "openrouter" || hasOpenRouter);
  const configured = (env.CODEGEN_MODELS ?? "")
    .split(",")
    .map(entry => entry.trim())
    .filter(Boolean)
    .filter(usable);
  const chain = configured.length
    ? configured
    : [...(hasOpenRouter ? OPENROUTER_DEFAULT_MODELS : []), ...CODEGEN_MODELS];
  return [...new Set(chain)].slice(0, MAX_CHAIN_LENGTH);
}

function readContent(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content.map(part => (part && typeof part === "object" && "text" in part && typeof part.text === "string" ? part.text : "")).join("");
  }
  return "";
}

function finiteOrNull(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

type ProviderRequest = { url: string; headers: Record<string, string>; body: Record<string, unknown> };

/** Phase 99: models that accept image parts (screenshots for QA polish); others get text only. */
export function codegenSupportsVision(model: string) {
  return /(^|:)(anthropic|google|openai)\/|claude|gemini|gpt-/i.test(model);
}
function buildProviderRequest(input: { model: string; system: string; user: string; images?: string[] }, env: NodeJS.ProcessEnv): ProviderRequest {
  const images = (input.images ?? []).filter(url => /^data:image\/(jpeg|png|webp);base64,/.test(url) || /^https:\/\//.test(url)).slice(0, 4);
  const userContent = images.length && codegenSupportsVision(input.model)
    ? [{ type: "text", text: input.user }, ...images.map(url => ({ type: "image_url", image_url: { url } }))]
    : input.user;
  const messages = [
    { role: "system", content: input.system },
    { role: "user", content: userContent },
  ];
  if (providerOf(input.model) === "openrouter") {
    const apiKey = env.OPENROUTER_API_KEY?.trim();
    if (!apiKey) throw new CodegenModelError("OpenRouter er ekki stillt á þjóninum.", true, true);
    return {
      url: OPENROUTER_URL,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
        "HTTP-Referer": "https://amplify.is",
        "X-OpenRouter-Title": "Amplify",
        "X-Title": "Amplify",
      },
      body: {
        model: modelLabel(input.model),
        max_tokens: OPENROUTER_MAX_OUTPUT_TOKENS,
        messages,
        stream: true,
        ...(openRouterReasoning(modelLabel(input.model)) ? { reasoning: openRouterReasoning(modelLabel(input.model)) } : {}),
        // Customer prompts may contain personal data: only route to providers that do not store or train on it.
        // Builds are interactive, so prefer the fastest endpoint among those allowed.
        provider: { data_collection: "deny", sort: "throughput", ...(env.OPENROUTER_ZDR === "true" ? { zdr: true } : {}) },
      },
    };
  }
  const apiUrl = env.MANUS_API_URL;
  const apiKey = env.MANUS_API_KEY;
  if (!apiUrl || !apiKey) throw new CodegenModelError("Kóðagerð er ekki stillt á þjóninum.", false);
  return {
    url: `${apiUrl.replace(/\/$/, "")}/v1/chat/completions`,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
    // Claude and Gemini on the proxy use max_tokens (never max_completion_tokens).
    body: { model: input.model, max_tokens: MAX_OUTPUT_TOKENS, messages },
  };
}

function providerFailure(model: string, status: number, detail: string): CodegenModelError {
  const label = modelLabel(model);
  if (providerOf(model) === "openrouter") {
    // 401 bad key, 402 no OpenRouter credits, 403 key/guardrail blocked: no OpenRouter model can succeed now.
    if (status === 401 || status === 402 || status === 403) {
      if (isOpenRouterKeyLimit(detail)) return new CodegenModelError(OPENROUTER_KEY_LIMIT_MESSAGE, true, true, "openrouter_key_limit");
      return new CodegenModelError(`OpenRouter hafnaði beiðninni (${status}).`, true, true);
    }
    return new CodegenModelError(`${label} skilaði villu (${status}).`);
  }
  if (isAiQuotaExhausted(status, detail)) {
    reportAiQuotaExhausted("kóðagerð");
    // Every Manus model shares the same quota, so trying another Manus model would only fail again.
    return new CodegenModelError(AI_QUOTA_MESSAGE, false, true);
  }
  return new CodegenModelError(`${label} skilaði villu (${status}).`);
}

async function readChunk(reader: ReadableStreamDefaultReader<Uint8Array>, timeoutMs: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      reader.read(),
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new StreamTimeoutError()), timeoutMs); }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Reads an OpenRouter SSE stream: `data: {chunk}` lines, `: OPENROUTER PROCESSING` keep-alive comments
 * and a final `data: [DONE]`. Usage (tokens + cost) arrives in the last chunk.
 */
export async function readOpenRouterStream(
  response: Response,
  label: string,
  limits: { idleMs: number; totalMs: number } = OPENROUTER_STREAM_LIMITS,
  onText?: (text: string) => void,
): Promise<ParsedReply> {
  const reader = response.body?.getReader();
  if (!reader) throw new CodegenModelError(`${label} skilaði tómu svari.`);
  const decoder = new TextDecoder();
  const deadline = Date.now() + limits.totalMs;
  let buffer = "";
  let text = "";
  let finishReason: string | null = null;
  let usage: RawUsage;
  let done = false;
  try {
    while (!done) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw new StreamTimeoutError();
      const chunk = await readChunk(reader, Math.min(limits.idleMs, remaining));
      if (chunk.done) break;
      buffer += decoder.decode(chunk.value, { stream: true });
      let newline: number;
      while ((newline = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        if (!line.startsWith("data:")) continue;
        const data = line.slice(5).trim();
        if (data === "[DONE]") {
          done = true;
          break;
        }
        let event: { error?: unknown; usage?: RawUsage; choices?: Array<{ delta?: { content?: unknown }; finish_reason?: string | null }> };
        try {
          event = JSON.parse(data);
        } catch {
          continue;
        }
        if (event.error) throw new CodegenModelError(`${label} rofnaði í miðju svari.`);
        const choice = event.choices?.[0];
        if (typeof choice?.delta?.content === "string" && choice.delta.content) {
          text += choice.delta.content;
          // Live progress is best effort; a failing listener must never break the stream.
          if (onText) {
            try { onText(text); } catch { /* ignore */ }
          }
        }
        if (choice?.finish_reason) finishReason = choice.finish_reason;
        if (event.usage) usage = event.usage;
      }
    }
  } finally {
    if (!done) await reader.cancel().catch(() => undefined);
  }
  return { text, finishReason, usage };
}

async function readJsonReply(response: Response): Promise<ParsedReply> {
  const payload = (await response.json()) as ChatResponse | null;
  const choice = payload?.choices?.[0];
  return { text: readContent(choice?.message?.content), finishReason: choice?.finish_reason ?? null, usage: payload?.usage };
}

function isTimeout(error: unknown) {
  return error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
}

export async function callCodegenModel(
  input: { model: string; system: string; user: string; images?: string[]; onText?: (text: string) => void },
  fetchImpl: typeof fetch = fetch,
  env: NodeJS.ProcessEnv = process.env,
): Promise<ModelReply> {
  const label = modelLabel(input.model);
  const streamed = providerOf(input.model) === "openrouter";
  const request = buildProviderRequest(input, env);

  let response: Response;
  try {
    response = await fetchImpl(request.url, {
      method: "POST",
      headers: request.headers,
      body: JSON.stringify(request.body),
      signal: AbortSignal.timeout(streamed ? OPENROUTER_STREAM_LIMITS.totalMs + 5_000 : TIMEOUT_MS),
    });
  } catch (error) {
    throw new CodegenModelError(isTimeout(error) ? `${label} svaraði ekki innan tímamarka.` : `${label}: tenging mistókst.`);
  }
  if (!response.ok) {
    const detail = (await response.text().catch(() => "")).slice(0, 200);
    console.warn(`[Codegen] ${input.model} HTTP ${response.status}: ${detail}`);
    throw providerFailure(input.model, response.status, detail);
  }
  let parsed: ParsedReply;
  try {
    const isEventStream = (response.headers.get("content-type") ?? "").includes("text/event-stream");
    parsed = streamed && isEventStream ? await readOpenRouterStream(response, label, OPENROUTER_STREAM_LIMITS, input.onText) : await readJsonReply(response);
  } catch (error) {
    if (error instanceof CodegenModelError) throw error;
    // Reading the body can outlast the deadline; that is a timeout, not an empty answer.
    throw new CodegenModelError(isTimeout(error) ? `${label} svaraði ekki innan tímamarka.` : `${label} skilaði ólæsilegu svari.`);
  }
  const text = parsed.text.trim();
  const finishReason = parsed.finishReason;
  const usage: ModelUsage = {
    promptTokens: finiteOrNull(parsed.usage?.prompt_tokens),
    completionTokens: finiteOrNull(parsed.usage?.completion_tokens),
    costUsd: streamed ? finiteOrNull(parsed.usage?.cost) : null,
  };
  if (finishReason === "length") {
    // Phase 97b diagnostics: was the budget spent on thinking or on code?
    const details = (parsed.usage as { completion_tokens_details?: { reasoning_tokens?: number } } | undefined)?.completion_tokens_details;
    console.warn(`[Codegen] ${input.model} length stop: completion ${usage.completionTokens ?? "?"} tokens, reasoning ${details?.reasoning_tokens ?? "?"}, text ${text.length} chars, files ${(text.match(/<file /g) ?? []).length}`);
  }
  const unusable = finishReason === "length"
    ? new CodegenModelError(`${label} kláraði ekki kóðann (úttak of langt).`)
    : !text ? new CodegenModelError(`${label} skilaði tómu svari.`) : null;
  if (unusable) {
    unusable.usage = usage;
    throw unusable;
  }
  return { text, model: input.model, finishReason, outputTokens: usage.completionTokens, usage };
}

/** Accumulates token usage and provider-reported cost over every model call of one build. */
export type CodegenUsageEvent = {
  provider: CodegenProvider;
  model: string;
  promptTokens: number;
  completionTokens: number;
  costMicroUsd: number | null;
  estimated: boolean;
};
export class UsageMeter {
  /** Phase 109: optional per-build cost cap in USD (null = no cap). */
  constructor(public limitUsd: number | null = null) {}
  promptTokens = 0;
  completionTokens = 0;
  costUsd = 0;
  calls = 0;
  /** Phase 114: non-LLM spend in this build (Tripo meshes); counts toward the cap, logged separately. */
  externalUsd = 0;
  /** Calls whose provider did not report a cost (Manus proxy); their cost is not included in costUsd. */
  unpricedCalls = 0;
  events: CodegenUsageEvent[] = [];

  add(model: string, usage: ModelUsage | undefined) {
    this.calls += 1;
    this.promptTokens += usage?.promptTokens ?? 0;
    this.completionTokens += usage?.completionTokens ?? 0;
    if (usage?.costUsd == null) this.unpricedCalls += 1;
    else this.costUsd += usage.costUsd;
    this.events.push({
      provider: providerOf(model),
      model,
      promptTokens: usage?.promptTokens ?? 0,
      completionTokens: usage?.completionTokens ?? 0,
      costMicroUsd: usage?.costUsd == null ? null : Math.round(usage.costUsd * 1_000_000),
      estimated: usage?.costUsd == null,
    });
  }

  /** Average reported cost of one priced call so far (0 before the first). */
  get averageCallUsd() {
    const priced = this.calls - this.unpricedCalls;
    return priced > 0 ? this.costUsd / priced : 0;
  }
  /** True when the next call would likely push the build past its cap (10 % tolerance). */
  get overBudget() {
    if (this.limitUsd == null) return false;
    const spent = this.costUsd + this.externalUsd;
    return spent >= this.limitUsd || spent + this.averageCallUsd > this.limitUsd * 1.1;
  }
  /** Share of the cap already spent (0 without a cap). */
  get budgetUsed() {
    return this.limitUsd ? (this.costUsd + this.externalUsd) / this.limitUsd : 0;
  }
  /** Wraps a model caller so every successful reply is metered and the cost cap is enforced. */
  wrap(call: typeof callCodegenModel): typeof callCodegenModel {
    return async (...args) => {
      if (this.overBudget) throw new BuildBudgetError(this.limitUsd!, this.costUsd);
      try {
        const reply = await call(...args);
        this.add(args[0].model, reply.usage);
        return reply;
      } catch (error) {
        // Truncated/empty answers are still billed by the provider.
        if (error instanceof CodegenModelError && error.usage) this.add(args[0].model, error.usage);
        throw error;
      }
    };
  }
}
