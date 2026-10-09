import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("./aiQuota", async importOriginal => {
  const actual = await importOriginal<typeof import("./aiQuota")>();
  return { ...actual, reportAiQuotaExhausted: vi.fn() };
});

import { reportAiQuotaExhausted } from "./aiQuota";
import {
  PLANNING_OPENROUTER_DEFAULT_MODEL,
  PlanningLlmError,
  planningChat,
  resolvePlanningModels,
  type PlanningRequest,
} from "./planningLlm";

const BOTH = { OPENROUTER_API_KEY: "sk-or-test", MANUS_API_URL: "https://manus.example/", MANUS_API_KEY: "manus-key" };
const MANUS_ONLY = { MANUS_API_URL: "https://manus.example", MANUS_API_KEY: "manus-key" };

function reply(content: string, extra: Record<string, unknown> = {}, status = 200) {
  return new Response(JSON.stringify({ choices: [{ finish_reason: "stop", message: { content } }], ...extra }), { status, headers: { "Content-Type": "application/json" } });
}

function request<T = string>(overrides: Partial<PlanningRequest<T>> = {}): PlanningRequest<T> {
  return {
    purpose: "próf",
    messages: [{ role: "system", content: "kerfi" }, { role: "user", content: "hugmynd" }],
    maxTokens: 2000,
    parse: (content: string) => content as unknown as T,
    ...overrides,
  };
}

type Call = { url: string; body: Record<string, unknown>; headers: Record<string, string> };
function recorder(responses: Array<Response | ((signal: AbortSignal) => Promise<Response>)>) {
  const calls: Call[] = [];
  const fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, body: JSON.parse(String(init.body)), headers: init.headers as Record<string, string> });
    const next = responses.shift();
    if (!next) throw new Error("unexpected call");
    return typeof next === "function" ? next(init.signal as AbortSignal) : next;
  });
  return { calls, fetchImpl: fetchImpl as unknown as typeof fetch };
}

function hangUntilAborted(signal: AbortSignal) {
  return new Promise<Response>((_, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason ?? new DOMException("aborted", "AbortError")), { once: true });
  });
}

afterEach(() => vi.mocked(reportAiQuotaExhausted).mockClear());

describe("resolvePlanningModels", () => {
  it("prefers OpenRouter and keeps Manus as the fallback", () => {
    expect(resolvePlanningModels(BOTH)).toEqual([PLANNING_OPENROUTER_DEFAULT_MODEL, "gpt-5-mini"]);
    expect(resolvePlanningModels(MANUS_ONLY)).toEqual(["gpt-5-mini"]);
    expect(resolvePlanningModels({ ...MANUS_ONLY, MANUS_LLM_MODEL: "gpt-5" })).toEqual(["gpt-5"]);
    expect(resolvePlanningModels({ OPENROUTER_API_KEY: "sk-or-test" })).toEqual([PLANNING_OPENROUTER_DEFAULT_MODEL]);
    expect(resolvePlanningModels({})).toEqual([]);
  });

  it("honours PLANNING_MODELS but drops unusable or malformed entries", () => {
    expect(resolvePlanningModels({ ...BOTH, PLANNING_MODELS: "openrouter:deepseek/deepseek-v4.1-flash, gpt-5-mini" })).toEqual(["openrouter:deepseek/deepseek-v4.1-flash", "gpt-5-mini"]);
    expect(resolvePlanningModels({ ...MANUS_ONLY, PLANNING_MODELS: "openrouter:google/gemini-3.8-flash,bad model!" })).toEqual(["gpt-5-mini"]);
  });
});

describe("planningChat requests", () => {
  it("sends OpenRouter requests with max_tokens, data-collection deny, JSON mode and usage accounting", async () => {
    const { calls, fetchImpl } = recorder([reply('{"ok":true}', { usage: { prompt_tokens: 900, completion_tokens: 300, cost: 0.0012 } })]);
    const result = await planningChat(request({ json: true, parse: content => JSON.parse(content) as { ok: boolean } }), { fetchImpl, env: BOTH });
    expect(result.value).toEqual({ ok: true });
    expect(result.model).toBe(PLANNING_OPENROUTER_DEFAULT_MODEL);
    expect(result.usage).toEqual({ promptTokens: 900, completionTokens: 300, costUsd: 0.0012 });
    const [call] = calls;
    expect(call.url).toBe("https://openrouter.ai/api/v1/chat/completions");
    expect(call.headers.Authorization).toBe("Bearer sk-or-test");
    expect(call.body).toMatchObject({
      model: "google/gemini-3.8-flash",
      max_tokens: 2000,
      response_format: { type: "json_object" },
      usage: { include: true },
      reasoning: { effort: "low", exclude: true },
      provider: { data_collection: "deny" },
    });
    expect(call.body).not.toHaveProperty("max_completion_tokens");
  });

  it("keeps the GPT-5 parameters for the Manus proxy and never reports a cost for it", async () => {
    const { calls, fetchImpl } = recorder([reply("HUGMYND", { usage: { prompt_tokens: 10, completion_tokens: 5, cost: 9 } })]);
    const result = await planningChat(request(), { fetchImpl, env: MANUS_ONLY });
    expect(calls[0].url).toBe("https://manus.example/v1/chat/completions");
    expect(calls[0].headers.Authorization).toBe("Bearer manus-key");
    expect(calls[0].body).toMatchObject({ model: "gpt-5-mini", max_completion_tokens: 2000, reasoning: { effort: "low" } });
    expect(calls[0].body).not.toHaveProperty("max_tokens");
    expect(calls[0].body).not.toHaveProperty("response_format");
    expect(result.usage.costUsd).toBeNull();
  });
});

describe("planningChat fallback", () => {
  it("falls back to Manus when OpenRouter refuses the request", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { calls, fetchImpl } = recorder([new Response("no credits", { status: 402 }), reply("HUGMYND")]);
    const result = await planningChat(request(), { fetchImpl, env: BOTH });
    expect(result).toMatchObject({ value: "HUGMYND", model: "gpt-5-mini" });
    expect(calls.map(call => call.url)).toEqual(["https://openrouter.ai/api/v1/chat/completions", "https://manus.example/v1/chat/completions"]);
  });

  it("treats an answer that fails validation as a failed attempt and tries the next model", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const parse = (content: string) => {
      const value = JSON.parse(content) as { appType?: string };
      if (!value.appType) throw new Error("missing appType");
      return value;
    };
    const ok = recorder([reply("ekki JSON"), reply('{"appType":"website"}')]);
    expect((await planningChat(request({ json: true, parse }), { fetchImpl: ok.fetchImpl, env: BOTH })).value).toEqual({ appType: "website" });

    const bad = recorder([reply("ekki JSON"), reply("{}")]);
    const error = await planningChat(request({ json: true, parse }), { fetchImpl: bad.fetchImpl, env: BOTH }).catch(e => e);
    expect(error).toBeInstanceOf(PlanningLlmError);
    expect(error).toMatchObject({ kind: "invalid" });
    expect((error as PlanningLlmError).attempts.map(attempt => attempt.kind)).toEqual(["invalid", "invalid"]);
  });

  it("moves on when the first provider exceeds its attempt budget", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { fetchImpl } = recorder([hangUntilAborted, reply("HUGMYND")]);
    const result = await planningChat(request({ attemptTimeoutMs: 20, signal: AbortSignal.timeout(2_000) }), { fetchImpl, env: BOTH });
    expect(result.model).toBe("gpt-5-mini");
  });

  it("reports a timeout and stops when the caller's deadline passes", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { calls, fetchImpl } = recorder([hangUntilAborted, reply("HUGMYND")]);
    const error = await planningChat(request({ signal: AbortSignal.timeout(20) }), { fetchImpl, env: BOTH }).catch(e => e);
    expect(error).toMatchObject({ kind: "timeout" });
    expect(calls).toHaveLength(1);
  });
});

describe("planningChat failure kinds", () => {
  it("prefers the OpenRouter key-limit explanation when Manus fallback is also exhausted", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const openRouter = new Response(JSON.stringify({ error: { message: "Key limit exceeded (monthly limit)" } }), { status: 403 });
    const manus = new Response(JSON.stringify({ code: 9, message: "your account has hit a usage exhausted" }), { status: 412 });
    const error = await planningChat(request(), { fetchImpl: recorder([openRouter, manus]).fetchImpl, env: BOTH }).catch(e => e);
    expect(error).toMatchObject({ kind: "openrouter_key_limit" });
    expect(reportAiQuotaExhausted).not.toHaveBeenCalled();
  });

  it("reports an exhausted Manus quota (and notifies the owner) only when it is the final failure", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const quota = () => new Response(JSON.stringify({ code: 9, message: "your account has hit a usage exhausted" }), { status: 412 });
    const manusOnly = recorder([quota()]);
    expect(await planningChat(request(), { fetchImpl: manusOnly.fetchImpl, env: MANUS_ONLY }).catch(e => e)).toMatchObject({ kind: "quota" });
    expect(reportAiQuotaExhausted).toHaveBeenCalledWith("próf");

    const rescued = recorder([reply("HUGMYND")]);
    expect((await planningChat(request(), { fetchImpl: rescued.fetchImpl, env: BOTH })).model).toBe(PLANNING_OPENROUTER_DEFAULT_MODEL);
  });

  it("maps 429 to rate_limited, empty content to empty and a missing provider to not_configured", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const limited = recorder([new Response("slow down", { status: 429 })]);
    expect(await planningChat(request(), { fetchImpl: limited.fetchImpl, env: MANUS_ONLY }).catch(e => e)).toMatchObject({ kind: "rate_limited" });
    const empty = recorder([reply("   ")]);
    expect(await planningChat(request(), { fetchImpl: empty.fetchImpl, env: MANUS_ONLY }).catch(e => e)).toMatchObject({ kind: "empty" });
    const none = recorder([]);
    expect(await planningChat(request(), { fetchImpl: none.fetchImpl, env: {} }).catch(e => e)).toMatchObject({ kind: "not_configured" });
    expect(none.calls).toHaveLength(0);
  });
});
