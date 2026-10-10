import { isAiQuotaExhausted, isOpenRouterKeyLimit, reportAiQuotaExhausted } from "./aiQuota";

/**
 * Chat client for the small planning calls before a build: the Smiðsgreind suggestion, the design
 * planner and the App Architect. Models are tried in order until one returns a usable answer:
 *
 * - OpenRouter (when OPENROUTER_API_KEY is set), default Gemini 3.8 Flash: fast, cheap and good at Icelandic.
 * - Manus LLM proxy (MANUS_API_URL/MANUS_API_KEY), default gpt-5-mini (MANUS_LLM_MODEL overrides).
 *
 * PLANNING_MODELS (comma separated, "openrouter:" prefix for OpenRouter) overrides the chain.
 * Every caller supplies `parse`; an answer that fails to parse counts as a failed attempt, so a
 * malformed JSON plan from one provider falls through to the next instead of being accepted.
 */
export const PLANNING_OPENROUTER_DEFAULT_MODEL = "openrouter:google/gemini-3.8-flash";
export const PLANNING_MANUS_DEFAULT_MODEL = "gpt-5-mini";

const OPENROUTER_PREFIX = "openrouter:";
const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";
const MODEL_ID_PATTERN = /^[a-z0-9][a-z0-9._/-]{1,100}(?::[a-z]+)?$/i;
const MAX_CHAIN_LENGTH = 3;
const DEFAULT_TOTAL_TIMEOUT_MS = 60_000;
// GPT-5 style reasoning must stay low so it does not consume the completion budget.
const LOW_REASONING = { effort: "low" } as const;

export type PlanningContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } };
/** Content is plain text, or multimodal parts (vision calls: text + image_url data URLs). */
export type PlanningMessage = { role: "system" | "user"; content: string | PlanningContentPart[] };
export type PlanningUsage = { promptTokens: number | null; completionTokens: number | null; costUsd: number | null };
export type PlanningReply<T> = { value: T; content: string; model: string; finishReason: string | null; usage: PlanningUsage; ms: number };
export type PlanningUsageEvent = {
  ownerOpenId: string;
  projectId?: number | null;
  projectBuildId?: number | null;
  category: "suggestion" | "design_plan" | "architect" | "marketing_copy" | "visual";
  provider: "openrouter" | "manus";
  model: string;
  promptTokens: number;
  completionTokens: number;
  costMicroUsd: number | null;
  estimated: boolean;
  durationMs: number;
};

export type PlanningFailureKind = "not_configured" | "quota" | "openrouter_key_limit" | "rate_limited" | "timeout" | "provider" | "empty" | "invalid";
export type PlanningAttempt = { model: string; kind: PlanningFailureKind; status?: number; finishReason?: string | null };

export class PlanningLlmError extends Error {
  constructor(readonly kind: PlanningFailureKind, readonly attempts: PlanningAttempt[]) {
    super(`planning call failed: ${kind}`);
    this.name = "PlanningLlmError";
  }
}

export type PlanningRequest<T> = {
  /** Icelandic label used in logs and owner quota notifications, e.g. "Smiðsgreind". */
  purpose: string;
  messages: PlanningMessage[];
  maxTokens: number;
  json?: boolean;
  parse: (content: string) => T;
  /** Caller deadline for the whole chain. */
  signal?: AbortSignal;
  /** Upper bound for every attempt except the last, so a slow provider leaves time for the fallback. */
  attemptTimeoutMs?: number;
  /** Optional accounting context; prompts and replies are never recorded. */
  usage?: {
    ownerOpenId: string;
    projectId?: number | null;
    projectBuildId?: number | null;
    category: PlanningUsageEvent["category"];
  };
};

export type PlanningDeps = { fetchImpl?: typeof fetch; env?: NodeJS.ProcessEnv; now?: () => number; recordUsage?: (event: PlanningUsageEvent) => Promise<void> | void };

function providerOf(model: string): "openrouter" | "manus" {
  return model.startsWith(OPENROUTER_PREFIX) ? "openrouter" : "manus";
}

function modelLabel(model: string) {
  return model.startsWith(OPENROUTER_PREFIX) ? model.slice(OPENROUTER_PREFIX.length) : model;
}

/** Ordered planning model chain for the current environment (empty when no provider is configured). */
export function resolvePlanningModels(env: NodeJS.ProcessEnv = process.env): string[] {
  const hasOpenRouter = Boolean(env.OPENROUTER_API_KEY?.trim());
  const hasManus = Boolean(env.MANUS_API_URL?.trim() && env.MANUS_API_KEY?.trim());
  const usable = (model: string) =>
    MODEL_ID_PATTERN.test(modelLabel(model)) && (providerOf(model) === "openrouter" ? hasOpenRouter : hasManus);
  const configured = (env.PLANNING_MODELS ?? "").split(",").map(entry => entry.trim()).filter(Boolean).filter(usable);
  const manusModel = env.MANUS_LLM_MODEL?.trim() || PLANNING_MANUS_DEFAULT_MODEL;
  const chain = configured.length
    ? configured
    : [hasOpenRouter ? PLANNING_OPENROUTER_DEFAULT_MODEL : null, hasManus && usable(manusModel) ? manusModel : null].filter((model): model is string => Boolean(model));
  return [...new Set(chain)].slice(0, MAX_CHAIN_LENGTH);
}

type ProviderRequest = { url: string; headers: Record<string, string>; body: Record<string, unknown> };

function buildRequest(model: string, input: PlanningRequest<unknown>, env: NodeJS.ProcessEnv): ProviderRequest {
  const responseFormat = input.json ? { response_format: { type: "json_object" } } : {};
  if (providerOf(model) === "openrouter") {
    return {
      url: OPENROUTER_URL,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${env.OPENROUTER_API_KEY?.trim() ?? ""}`,
        "HTTP-Referer": "https://amplify.is",
        "X-OpenRouter-Title": "Amplify",
        "X-Title": "Amplify",
      },
      body: {
        model: modelLabel(model),
        messages: input.messages,
        max_tokens: input.maxTokens,
        reasoning: { ...LOW_REASONING, exclude: true },
        usage: { include: true },
        ...responseFormat,
        // Ideas may contain personal data: only providers that neither store nor train on prompts.
        provider: { data_collection: "deny", sort: "throughput", ...(env.OPENROUTER_ZDR === "true" ? { zdr: true } : {}) },
      },
    };
  }
  return {
    url: `${(env.MANUS_API_URL ?? "").replace(/\/$/, "")}/v1/chat/completions`,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${env.MANUS_API_KEY ?? ""}` },
    body: {
      model,
      messages: input.messages,
      // GPT-5 models on the proxy need max_completion_tokens; max_tokens would let reasoning eat the answer.
      max_completion_tokens: input.maxTokens,
      reasoning: LOW_REASONING,
      ...responseFormat,
    },
  };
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

function isAbort(error: unknown) {
  return error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError");
}

function failureFromStatus(model: string, status: number, detail: string): PlanningFailureKind {
  if (providerOf(model) === "openrouter" && status === 403 && isOpenRouterKeyLimit(detail)) return "openrouter_key_limit";
  if (providerOf(model) === "manus" && isAiQuotaExhausted(status, detail)) return "quota";
  if (status === 429) return "rate_limited";
  return "provider";
}

/**
 * Per-attempt deadline. `AbortSignal.any()` holds its sources weakly, so an inline
 * `AbortSignal.timeout()` could be garbage-collected before it fired and a hanging provider would
 * then use the caller's whole budget. The timer keeps this controller alive until it fires.
 */
function attemptTimeoutSignal(ms: number): AbortSignal {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new DOMException("Planning attempt timed out", "TimeoutError")), ms);
  timer.unref?.();
  return controller.signal;
}

/** Runs the planning chain and returns the first answer that `parse` accepts. */
export async function planningChat<T>(input: PlanningRequest<T>, deps: PlanningDeps = {}): Promise<PlanningReply<T>> {
  const env = deps.env ?? process.env;
  const fetchImpl = deps.fetchImpl ?? fetch;
  const now = deps.now ?? Date.now;
  const models = resolvePlanningModels(env);
  if (!models.length) throw new PlanningLlmError("not_configured", []);
  const callerSignal = input.signal ?? AbortSignal.timeout(DEFAULT_TOTAL_TIMEOUT_MS);
  const attempts: PlanningAttempt[] = [];

  for (const [index, model] of models.entries()) {
    if (callerSignal.aborted) break;
    const last = index === models.length - 1;
    const signal = !last && input.attemptTimeoutMs
      ? AbortSignal.any([callerSignal, attemptTimeoutSignal(input.attemptTimeoutMs)])
      : callerSignal;
    const request = buildRequest(model, input as PlanningRequest<unknown>, env);
    const started = now();
    let response: Response;
    try {
      response = await fetchImpl(request.url, { method: "POST", headers: request.headers, body: JSON.stringify(request.body), signal });
    } catch (error) {
      attempts.push({ model, kind: isAbort(error) ? "timeout" : "provider" });
      console.warn(`[Planning] ${input.purpose}: ${model} ${isAbort(error) ? "timed out" : "connection failed"}`);
      continue;
    }
    if (!response.ok) {
      const detail = (await response.text().catch(() => "")).slice(0, 200);
      const kind = failureFromStatus(model, response.status, detail);
      attempts.push({ model, kind, status: response.status });
      console.warn(`[Planning] ${input.purpose}: ${model} HTTP ${response.status}`);
      continue;
    }
    let payload: { choices?: Array<{ finish_reason?: string | null; message?: { content?: unknown } }>; usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number } } | null;
    try {
      payload = await response.json();
    } catch (error) {
      attempts.push({ model, kind: isAbort(error) ? "timeout" : "invalid" });
      console.warn(`[Planning] ${input.purpose}: ${model} returned an unreadable body`);
      continue;
    }
    const choice = payload?.choices?.[0];
    const finishReason = choice?.finish_reason ?? null;
    const content = readContent(choice?.message?.content).trim();
    if (!content) {
      attempts.push({ model, kind: "empty", finishReason });
      console.warn(`[Planning] ${input.purpose}: ${model} returned empty content`, { finishReason });
      continue;
    }
    let value: T;
    try {
      value = input.parse(content);
    } catch {
      attempts.push({ model, kind: "invalid", finishReason });
      console.warn(`[Planning] ${input.purpose}: ${model} returned an answer that failed validation`, { finishReason });
      continue;
    }
    const usage: PlanningUsage = {
      promptTokens: finiteOrNull(payload?.usage?.prompt_tokens),
      completionTokens: finiteOrNull(payload?.usage?.completion_tokens),
      costUsd: providerOf(model) === "openrouter" ? finiteOrNull(payload?.usage?.cost) : null,
    };
    const ms = now() - started;
    if (input.usage && deps.recordUsage) {
      const provider = providerOf(model);
      await Promise.resolve(deps.recordUsage({
        ...input.usage,
        provider,
        model,
        promptTokens: usage.promptTokens ?? 0,
        completionTokens: usage.completionTokens ?? 0,
        costMicroUsd: usage.costUsd === null ? null : Math.round(usage.costUsd * 1_000_000),
        estimated: usage.costUsd === null,
        durationMs: Math.max(0, Math.round(ms)),
      })).catch(error => console.warn("[Planning] Could not record AI usage", error instanceof Error ? error.message : error));
    }
    console.info(`[Planning] ${input.purpose} via ${model}`, { ms, completionTokens: usage.completionTokens, costUsd: usage.costUsd, fallbackFrom: attempts.map(attempt => attempt.model) });
    return { value, content, model, finishReason, usage, ms };
  }

  // The caller's deadline wins; otherwise report why the last provider (the final fallback) failed.
  const kind: PlanningFailureKind = callerSignal.aborted
    ? "timeout"
    : attempts.some(attempt => attempt.kind === "openrouter_key_limit")
      ? "openrouter_key_limit"
      : attempts.at(-1)?.kind ?? "provider";
  if (kind === "quota") reportAiQuotaExhausted(input.purpose);
  throw new PlanningLlmError(kind, attempts);
}
