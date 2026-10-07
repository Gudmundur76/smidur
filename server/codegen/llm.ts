import { AI_QUOTA_MESSAGE, isAiQuotaExhausted, reportAiQuotaExhausted } from "../aiQuota";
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
/** Default OpenRouter models tried before the Manus chain when OPENROUTER_API_KEY is configured. */
export const OPENROUTER_DEFAULT_MODELS = ["openrouter:anthropic/claude-sonnet-5.5", "openrouter:google/gemini-3.8-flash"] as const;

const OPENROUTER_PREFIX = "openrouter:";
const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";
const MAX_OUTPUT_TOKENS = 32_000;
const TIMEOUT_MS = 200_000;
const MAX_CHAIN_LENGTH = 4;
const MODEL_ID_PATTERN = /^[a-z0-9][a-z0-9._/-]{1,100}(?::[a-z]+)?$/i;

export type CodegenProvider = "openrouter" | "manus";

export class CodegenModelError extends Error {
  /**
   * retryable=false stops the whole build (e.g. the shared Manus quota is exhausted).
   * providerDown=true skips every remaining model of the same provider (bad key, no credits, quota).
   */
  constructor(message: string, readonly retryable = true, readonly providerDown = false) {
    super(message);
    this.name = "CodegenModelError";
  }
}

export type ModelUsage = { promptTokens: number | null; completionTokens: number | null; costUsd: number | null };
export type ModelReply = { text: string; model: string; finishReason: string | null; outputTokens: number | null; usage?: ModelUsage };

type ChatResponse = {
  choices?: Array<{ finish_reason?: string | null; message?: { content?: unknown } }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number };
};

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

function buildProviderRequest(input: { model: string; system: string; user: string }, env: NodeJS.ProcessEnv): ProviderRequest {
  const messages = [
    { role: "system", content: input.system },
    { role: "user", content: input.user },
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
        max_tokens: MAX_OUTPUT_TOKENS,
        messages,
        // Customer prompts may contain personal data: only route to providers that do not store or train on it.
        provider: { data_collection: "deny", ...(env.OPENROUTER_ZDR === "true" ? { zdr: true } : {}) },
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

export async function callCodegenModel(
  input: { model: string; system: string; user: string },
  fetchImpl: typeof fetch = fetch,
  env: NodeJS.ProcessEnv = process.env,
): Promise<ModelReply> {
  const label = modelLabel(input.model);
  const request = buildProviderRequest(input, env);

  let response: Response;
  try {
    response = await fetchImpl(request.url, {
      method: "POST",
      headers: request.headers,
      body: JSON.stringify(request.body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    const timedOut = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
    throw new CodegenModelError(timedOut ? `${label} svaraði ekki innan tímamarka.` : `${label}: tenging mistókst.`);
  }
  if (!response.ok) {
    const detail = (await response.text().catch(() => "")).slice(0, 200);
    console.warn(`[Codegen] ${input.model} HTTP ${response.status}: ${detail}`);
    throw providerFailure(input.model, response.status, detail);
  }
  const payload = (await response.json().catch(() => null)) as ChatResponse | null;
  const choice = payload?.choices?.[0];
  const text = readContent(choice?.message?.content).trim();
  const finishReason = choice?.finish_reason ?? null;
  const usage: ModelUsage = {
    promptTokens: finiteOrNull(payload?.usage?.prompt_tokens),
    completionTokens: finiteOrNull(payload?.usage?.completion_tokens),
    costUsd: providerOf(input.model) === "openrouter" ? finiteOrNull(payload?.usage?.cost) : null,
  };
  if (finishReason === "length") throw new CodegenModelError(`${label} kláraði ekki kóðann (úttak of langt).`);
  if (!text) throw new CodegenModelError(`${label} skilaði tómu svari.`);
  return { text, model: input.model, finishReason, outputTokens: usage.completionTokens, usage };
}

/** Accumulates token usage and provider-reported cost over every model call of one build. */
export class UsageMeter {
  promptTokens = 0;
  completionTokens = 0;
  costUsd = 0;
  calls = 0;
  /** Calls whose provider did not report a cost (Manus proxy); their cost is not included in costUsd. */
  unpricedCalls = 0;

  add(usage: ModelUsage | undefined) {
    this.calls += 1;
    this.promptTokens += usage?.promptTokens ?? 0;
    this.completionTokens += usage?.completionTokens ?? 0;
    if (usage?.costUsd == null) this.unpricedCalls += 1;
    else this.costUsd += usage.costUsd;
  }

  /** Wraps a model caller so every successful reply is metered. */
  wrap(call: typeof callCodegenModel): typeof callCodegenModel {
    return async (...args) => {
      const reply = await call(...args);
      this.add(reply.usage);
      return reply;
    };
  }
}
