import { describe, expect, it, vi } from "vitest";
import { createGeneratedAppSpec } from "../shared/appSpec";
import { generateNewApp } from "./codegen/generate";
import {
  callCodegenModel,
  CODEGEN_FALLBACK_MODEL,
  CODEGEN_PRIMARY_MODEL,
  CodegenModelError,
  OPENROUTER_DEFAULT_MODELS,
  providerOf,
  readOpenRouterStream,
  resolveCodegenModels,
  UsageMeter,
} from "./codegen/llm";

vi.mock("./_core/notification", () => ({ notifyOwner: vi.fn(async () => true) }));

const APP = `export default function App() { return <main>Halló</main>; }`;
const reply = (content: string) => `<plan>Plan</plan>\n<file path="src/App.tsx">\n${content}\n</file>`;
const ok = { ok: true as const, bundle: "bundle", css: "", warnings: [] };
const spec = createGeneratedAppSpec("website", "Prófun");
const OR_ENV = { OPENROUTER_API_KEY: "or-test-key", MANUS_API_URL: "https://manus.test", MANUS_API_KEY: "manus-test-key" } as NodeJS.ProcessEnv;

function sseResponse(chunks: string[]) {
  const encoder = new TextEncoder();
  return new Response(new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  }), { status: 200, headers: { "Content-Type": "text/event-stream" } });
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

describe("codegen model chain", () => {
  it("uses only the Manus chain when OpenRouter is not configured", () => {
    expect(resolveCodegenModels({} as NodeJS.ProcessEnv)).toEqual([CODEGEN_PRIMARY_MODEL, CODEGEN_FALLBACK_MODEL]);
  });

  it("tries OpenRouter models first and keeps Manus as the last resort when a key exists", () => {
    const chain = resolveCodegenModels(OR_ENV);
    expect(chain.slice(0, 2)).toEqual([...OPENROUTER_DEFAULT_MODELS]);
    expect(chain).toContain(CODEGEN_PRIMARY_MODEL);
    expect(chain.length).toBeLessThanOrEqual(4);
  });

  it("honours CODEGEN_MODELS, drops OpenRouter entries without a key and ignores invalid ids", () => {
    const env = { CODEGEN_MODELS: "openrouter:deepseek/deepseek-v4.1-flash, bad model!, gemini-3-flash-preview, gemini-3-flash-preview" } as NodeJS.ProcessEnv;
    expect(resolveCodegenModels(env)).toEqual(["gemini-3-flash-preview"]);
    expect(resolveCodegenModels({ ...env, OPENROUTER_API_KEY: "k" })).toEqual(["openrouter:deepseek/deepseek-v4.1-flash", "gemini-3-flash-preview"]);
  });

  it("falls back to the default chain when every configured entry is unusable", () => {
    expect(resolveCodegenModels({ CODEGEN_MODELS: "openrouter:x/y" } as NodeJS.ProcessEnv)).toEqual([CODEGEN_PRIMARY_MODEL, CODEGEN_FALLBACK_MODEL]);
  });

  it("detects the provider from the model ref", () => {
    expect(providerOf("openrouter:anthropic/claude-sonnet-5.5")).toBe("openrouter");
    expect(providerOf(CODEGEN_PRIMARY_MODEL)).toBe("manus");
  });
});

describe("OpenRouter client", () => {
  it("sends the model without prefix, a privacy-preserving provider policy and reads the reported cost", async () => {
    const fetchImpl = vi.fn(async (_url: string, _init: RequestInit) => jsonResponse({
      choices: [{ finish_reason: "stop", message: { content: reply(APP) } }],
      usage: { prompt_tokens: 8000, completion_tokens: 14000, cost: 0.156 },
    }));
    const result = await callCodegenModel({ model: "openrouter:anthropic/claude-sonnet-5.5", system: "s", user: "u" }, fetchImpl as unknown as typeof fetch, OR_ENV);
    const [url, init] = fetchImpl.mock.calls[0];
    const body = JSON.parse(String(init.body));
    expect(url).toBe("https://openrouter.ai/api/v1/chat/completions");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer or-test-key");
    expect(body.model).toBe("anthropic/claude-sonnet-5.5");
    expect(body.provider).toEqual({ data_collection: "deny", sort: "throughput" });
    expect(body.max_tokens).toBeGreaterThan(0);
    expect(result.usage).toEqual({ promptTokens: 8000, completionTokens: 14000, costUsd: 0.156 });
  });

  it("can require zero-data-retention endpoints", async () => {
    const fetchImpl = vi.fn(async (_url: string, _init: RequestInit) => jsonResponse({ choices: [{ finish_reason: "stop", message: { content: "x" } }] }));
    await callCodegenModel({ model: "openrouter:a/b", system: "s", user: "u" }, fetchImpl as unknown as typeof fetch, { ...OR_ENV, OPENROUTER_ZDR: "true" });
    expect(JSON.parse(String(fetchImpl.mock.calls[0][1].body)).provider).toEqual({ data_collection: "deny", sort: "throughput", zdr: true });
  });

  it("never sends the OpenRouter key to the Manus proxy (and vice versa)", async () => {
    const fetchImpl = vi.fn(async (_url: string, _init: RequestInit) => jsonResponse({ choices: [{ finish_reason: "stop", message: { content: "x" } }], usage: { cost: 9 } }));
    const result = await callCodegenModel({ model: CODEGEN_PRIMARY_MODEL, system: "s", user: "u" }, fetchImpl as unknown as typeof fetch, OR_ENV);
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe("https://manus.test/v1/chat/completions");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer manus-test-key");
    expect(JSON.parse(String(init.body)).provider).toBeUndefined();
    // Manus does not report a trustworthy per-call price, so cost stays unknown.
    expect(result.usage?.costUsd).toBeNull();
  });

  it.each([401, 402, 403])("marks OpenRouter as down on HTTP %i without leaking provider details", async status => {
    const fetchImpl = vi.fn(async () => jsonResponse({ error: { message: "secret provider detail" } }, status));
    const error = await callCodegenModel({ model: "openrouter:a/b", system: "s", user: "u" }, fetchImpl as unknown as typeof fetch, OR_ENV).catch(e => e);
    expect(error).toBeInstanceOf(CodegenModelError);
    expect(error.retryable).toBe(true);
    expect(error.providerDown).toBe(true);
    expect(error.message).not.toContain("secret provider detail");
  });

  it("identifies a per-key monthly limit without exposing the provider response", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ error: { message: "Key limit exceeded (monthly limit)." } }, 403));
    const error = await callCodegenModel({ model: "openrouter:a/b", system: "s", user: "u" }, fetchImpl as unknown as typeof fetch, OR_ENV).catch(e => e);
    expect(error).toMatchObject({ issue: "openrouter_key_limit", providerDown: true });
    expect(error.message).toContain("mánaðartakmörkuninni");
    expect(error.message).not.toContain("monthly limit");
  });

  it("treats other OpenRouter failures as model-level (try the next model)", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ error: "busy" }, 503));
    const error = await callCodegenModel({ model: "openrouter:a/b", system: "s", user: "u" }, fetchImpl as unknown as typeof fetch, OR_ENV).catch(e => e);
    expect(error.providerDown).toBe(false);
    expect(error.retryable).toBe(true);
  });

  it("refuses OpenRouter models when no key is configured", async () => {
    const fetchImpl = vi.fn();
    const error = await callCodegenModel({ model: "openrouter:a/b", system: "s", user: "u" }, fetchImpl as unknown as typeof fetch, {} as NodeJS.ProcessEnv).catch(e => e);
    expect(error.providerDown).toBe(true);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe("provider fallback in the pipeline", () => {
  it("skips the remaining OpenRouter models after a provider-level failure and finishes on Manus", async () => {
    const callModel = vi.fn(async ({ model }: { model: string }) => {
      if (providerOf(model) === "openrouter") throw new CodegenModelError("OpenRouter hafnaði beiðninni (402).", true, true);
      return { text: reply(APP), model, finishReason: "stop", outputTokens: 1 };
    });
    const result = await generateNewApp({ prompt: "p", suggestion: "s", name: "n", spec }, () => undefined, {
      callModel,
      compile: vi.fn().mockResolvedValue(ok),
      models: ["openrouter:a/one", "openrouter:a/two", CODEGEN_PRIMARY_MODEL],
    });
    expect(result.model).toBe(CODEGEN_PRIMARY_MODEL);
    expect(callModel.mock.calls.map(call => call[0].model)).toEqual(["openrouter:a/one", CODEGEN_PRIMARY_MODEL]);
  });

  it("still succeeds on OpenRouter when the shared Manus quota is exhausted", async () => {
    const callModel = vi.fn(async ({ model }: { model: string }) => {
      if (providerOf(model) === "manus") throw new CodegenModelError("Kvóti búinn", false, true);
      return { text: reply(APP), model, finishReason: "stop", outputTokens: 1 };
    });
    const result = await generateNewApp({ prompt: "p", suggestion: "s", name: "n", spec }, () => undefined, {
      callModel,
      compile: vi.fn().mockResolvedValue(ok),
      models: [CODEGEN_PRIMARY_MODEL, CODEGEN_FALLBACK_MODEL, "openrouter:a/one"],
    });
    expect(result.model).toBe("openrouter:a/one");
    expect(callModel).toHaveBeenCalledTimes(2);
  });

  it("surfaces the fatal Manus error when no other provider is available", async () => {
    const callModel = vi.fn().mockRejectedValue(new CodegenModelError("Kvóti búinn", false, true));
    await expect(generateNewApp({ prompt: "p", suggestion: "s", name: "n", spec }, () => undefined, {
      callModel,
      compile: vi.fn(),
      models: [CODEGEN_PRIMARY_MODEL, CODEGEN_FALLBACK_MODEL],
    })).rejects.toThrow("Kvóti búinn");
    expect(callModel).toHaveBeenCalledTimes(1);
  });

  it("surfaces the OpenRouter key-limit cause when the Manus fallback is exhausted", async () => {
    const limit = new CodegenModelError("OpenRouter-lykillinn hefur náð mánaðartakmörkuninni.", true, true, "openrouter_key_limit");
    const callModel = vi.fn(async ({ model }: { model: string }) => {
      if (providerOf(model) === "openrouter") throw limit;
      throw new CodegenModelError("Kvóti búinn", false, true);
    });
    await expect(generateNewApp({ prompt: "p", suggestion: "s", name: "n", spec }, () => undefined, {
      callModel,
      compile: vi.fn(),
      models: ["openrouter:a/one", CODEGEN_PRIMARY_MODEL],
    })).rejects.toThrow("mánaðartakmörkuninni");
  });
});

describe("UsageMeter", () => {
  it("also meters billed calls that ended without a usable answer", async () => {
    const meter = new UsageMeter();
    const fetchImpl = vi.fn(async () => jsonResponse({ choices: [{ finish_reason: "length", message: { content: "<plan>" } }], usage: { prompt_tokens: 2500, completion_tokens: 32000, cost: 0.325 } }));
    const call = meter.wrap((input, _fetch, env) => callCodegenModel(input, fetchImpl as unknown as typeof fetch, env ?? OR_ENV));
    await expect(call({ model: "openrouter:a/b", system: "s", user: "u" }, undefined, OR_ENV)).rejects.toThrow("úttak of langt");
    expect(meter).toMatchObject({ calls: 1, completionTokens: 32000, costUsd: 0.325, unpricedCalls: 0 });
  });

  it("sums tokens and reported cost, and counts calls without a price", async () => {
    const meter = new UsageMeter();
    const call = meter.wrap(vi.fn()
      .mockResolvedValueOnce({ text: "a", model: "openrouter:a/b", finishReason: "stop", outputTokens: 10, usage: { promptTokens: 100, completionTokens: 10, costUsd: 0.25 } })
      .mockResolvedValueOnce({ text: "b", model: CODEGEN_PRIMARY_MODEL, finishReason: "stop", outputTokens: 20, usage: { promptTokens: 200, completionTokens: 20, costUsd: null } }));
    await call({ model: "openrouter:a/b", system: "s", user: "u" });
    await call({ model: CODEGEN_PRIMARY_MODEL, system: "s", user: "u" });
    expect(meter).toMatchObject({ calls: 2, promptTokens: 300, completionTokens: 30, costUsd: 0.25, unpricedCalls: 1 });
  });
});

describe("OpenRouter streaming", () => {
  it("assembles content across split chunks, ignores keep-alive comments and reads usage from the last chunk", async () => {
    const delta = (content: string) => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`;
    const full = delta("<plan>P</plan>") + ": OPENROUTER PROCESSING\n\n" + delta("<file path=\"src/App.tsx\">x</file>")
      + `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 2479, completion_tokens: 29673, cost: 0.1131 } })}\n\n`
      + "data: [DONE]\n\n";
    // Split at awkward places, including inside a JSON line.
    const chunks = [full.slice(0, 17), full.slice(17, 90), full.slice(90, 91), full.slice(91)];
    const fetchImpl = vi.fn(async () => sseResponse(chunks));
    const result = await callCodegenModel({ model: "openrouter:anthropic/claude-sonnet-5.5", system: "s", user: "u" }, fetchImpl as unknown as typeof fetch, OR_ENV);
    expect(result.text).toBe("<plan>P</plan><file path=\"src/App.tsx\">x</file>");
    expect(result.finishReason).toBe("stop");
    expect(result.usage).toEqual({ promptTokens: 2479, completionTokens: 29673, costUsd: 0.1131 });
  });

  it("requests a stream from OpenRouter", async () => {
    const fetchImpl = vi.fn(async (_url: string, _init: RequestInit) => sseResponse([`data: ${JSON.stringify({ choices: [{ delta: { content: "x" }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`]));
    await callCodegenModel({ model: "openrouter:a/b", system: "s", user: "u" }, fetchImpl as unknown as typeof fetch, OR_ENV);
    expect(JSON.parse(String(fetchImpl.mock.calls[0][1].body)).stream).toBe(true);
  });

  it("stops after the idle limit instead of hanging", async () => {
    const silent = new Response(new ReadableStream({ start() { /* never sends */ } }), { headers: { "Content-Type": "text/event-stream" } });
    const error = await readOpenRouterStream(silent, "m", { idleMs: 20, totalMs: 1000 }).catch(e => e);
    expect(error.name).toBe("TimeoutError");
  });

  it("enforces the total cap even when keep-alive comments keep arriving", async () => {
    const encoder = new TextEncoder();
    let timer: ReturnType<typeof setInterval> | undefined;
    const chatty = new Response(new ReadableStream({
      start(controller) { timer = setInterval(() => controller.enqueue(encoder.encode(": OPENROUTER PROCESSING\n\n")), 5); },
      cancel() { clearInterval(timer); },
    }), { headers: { "Content-Type": "text/event-stream" } });
    const error = await readOpenRouterStream(chatty, "m", { idleMs: 1000, totalMs: 60 }).catch(e => e);
    clearInterval(timer);
    expect(error.name).toBe("TimeoutError");
  });

  it("turns a mid-stream provider error into a model error without leaking details", async () => {
    const fetchImpl = vi.fn(async () => sseResponse([`data: ${JSON.stringify({ error: { message: "upstream secret" } })}\n\n`]));
    const error = await callCodegenModel({ model: "openrouter:a/b", system: "s", user: "u" }, fetchImpl as unknown as typeof fetch, OR_ENV).catch(e => e);
    expect(error).toBeInstanceOf(CodegenModelError);
    expect(error.message).not.toContain("upstream secret");
  });

  it("reports a body-read timeout as a timeout, not as an empty answer", async () => {
    const aborted = new Response(new ReadableStream({
      start(controller) { controller.error(Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" })); },
    }), { headers: { "Content-Type": "application/json" } });
    const fetchImpl = vi.fn(async () => aborted);
    const error = await callCodegenModel({ model: CODEGEN_PRIMARY_MODEL, system: "s", user: "u" }, fetchImpl as unknown as typeof fetch, OR_ENV).catch(e => e);
    expect(error.message).toContain("tímamarka");
  });
});
