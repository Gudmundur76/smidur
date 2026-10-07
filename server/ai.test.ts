import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createSuggestionToken,
  enforceAiRateLimit,
  generateBuildSuggestion,
  verifySuggestionToken,
} from "./ai";

const originalFetch = globalThis.fetch;
const originalApiUrl = process.env.MANUS_API_URL;
const originalApiKey = process.env.MANUS_API_KEY;
const originalJwtSecret = process.env.MANUS_JWT_SECRET;
const originalOpenRouterKey = process.env.OPENROUTER_API_KEY;
const originalPlanningModels = process.env.PLANNING_MODELS;

// These tests cover the Manus provider path; the OpenRouter chain is covered in planningLlm.test.ts.
beforeEach(() => {
  delete process.env.OPENROUTER_API_KEY;
  delete process.env.PLANNING_MODELS;
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  process.env.MANUS_API_URL = originalApiUrl;
  process.env.MANUS_API_KEY = originalApiKey;
  process.env.MANUS_JWT_SECRET = originalJwtSecret;
  if (originalOpenRouterKey === undefined) delete process.env.OPENROUTER_API_KEY;
  else process.env.OPENROUTER_API_KEY = originalOpenRouterKey;
  if (originalPlanningModels === undefined) delete process.env.PLANNING_MODELS;
  else process.env.PLANNING_MODELS = originalPlanningModels;
  vi.restoreAllMocks();
});

describe("Smiðsgreind client", () => {
  it("sendir hugmyndina server-side og skilar assistant svari með token", async () => {
    process.env.MANUS_API_URL = "https://manus.example";
    process.env.MANUS_API_KEY = "server-only-key";
    process.env.MANUS_JWT_SECRET = "test-secret";
    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify({
      choices: [{ message: { content: "HUGMYND\nBókunarkerfi." } }],
    }), { status: 200, headers: { "Content-Type": "application/json" } }));

    const prompt = "Bókunarkerfi fyrir litla snyrtistofu";
    const result = await generateBuildSuggestion(prompt, "user-1");

    expect(result.suggestion).toContain("HUGMYND");
    expect(result.designPlan.appType).toBe("booking");
    expect(result.designPlan.themeId).toBe("amplify-ember");
    expect(verifySuggestionToken(result.suggestionToken, "user-1", prompt, result.suggestion)).toBe(true);
    expect(verifySuggestionToken(result.suggestionToken, "user-2", prompt, result.suggestion)).toBe(false);
    expect(globalThis.fetch).toHaveBeenCalledWith(
      "https://manus.example/v1/chat/completions",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({ Authorization: "Bearer server-only-key" }),
      }),
    );
  });

  it("notar gilt structured planner svar þegar það fæst", async () => {
    process.env.MANUS_API_URL = "https://manus.example";
    process.env.MANUS_API_KEY = "server-only-key";
    process.env.MANUS_JWT_SECRET = "test-secret";
    let calls = 0;
    globalThis.fetch = vi.fn(async () => {
      calls += 1;
      const payload = calls === 1
        ? { choices: [{ message: { content: "HUGMYND\nEditorial app." } }] }
        : { choices: [{ message: { content: JSON.stringify({ appType: "generic", themeId: "amplify-editorial", locale: "is-IS", components: ["navbar", "hero", "card", "button"], rationale: "Dökkt skapandi theme." }) } }] };
      return new Response(JSON.stringify(payload), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await generateBuildSuggestion("Dökkt editorial portfolio fyrir arkitekt", "user-structured");

    expect(calls).toBe(2);
    expect(result.designPlan.themeId).toBe("amplify-editorial");
    expect(result.designPlan.components).toContain("hero");
  });

  it("lætur reasoning ekki éta svarið: bæði köll nota max_completion_tokens og lágt reasoning", async () => {
    process.env.MANUS_API_URL = "https://manus.example";
    process.env.MANUS_API_KEY = "server-only-key";
    process.env.MANUS_JWT_SECRET = "test-secret";
    const bodies: Array<Record<string, unknown>> = [];
    globalThis.fetch = vi.fn(async (_url: unknown, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body ?? "{}")));
      return new Response(JSON.stringify({ choices: [{ message: { content: "HUGMYND\nBókunarkerfi." } }] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });

    await generateBuildSuggestion("Bókunarkerfi fyrir jógastúdíó", "user-budget");

    expect(bodies).toHaveLength(2);
    for (const body of bodies) {
      expect(body).not.toHaveProperty("max_tokens");
      expect(body.max_completion_tokens).toBeGreaterThanOrEqual(2000);
      expect(body.reasoning).toEqual({ effort: "low" });
    }
  });

  it("skráir finish_reason þegar líkanið skilar tómu svari", async () => {
    process.env.MANUS_API_URL = "https://manus.example";
    process.env.MANUS_API_KEY = "server-only-key";
    process.env.MANUS_JWT_SECRET = "test-secret";
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify({
      choices: [{ finish_reason: "length", message: { content: "" } }],
    }), { status: 200, headers: { "Content-Type": "application/json" } }));

    await expect(generateBuildSuggestion("Bókunarkerfi fyrir jógastúdíó", "user-empty")).rejects.toThrow("skilaði engu svari");
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("returned empty content"), expect.objectContaining({ finishReason: "length" }));
  });

  it("hafnar breyttri tillögu þó hún komi með gilt token fyrir annað svar", () => {
    process.env.MANUS_JWT_SECRET = "test-secret";
    const prompt = "Bókunarkerfi fyrir litla snyrtistofu";
    const token = createSuggestionToken("user-1", prompt, "Rétt server-svar", 1_000);

    expect(verifySuggestionToken(token, "user-1", prompt, "Breytt svar", 1_001)).toBe(false);
    expect(verifySuggestionToken(token, "user-1", prompt, "Rétt server-svar", 1_001)).toBe(true);
    expect(verifySuggestionToken(token, "user-2", prompt, "Rétt server-svar", 1_001)).toBe(false);
    expect(verifySuggestionToken(token, "user-1", prompt, "Rétt server-svar", 601_001)).toBe(false);
  });

  it("takmarkar AI-köll á hvern notanda", () => {
    const now = Date.now() + 10_000_000;
    for (let i = 0; i < 5; i += 1) enforceAiRateLimit(`rate-test-${now}`, now);
    expect(() => enforceAiRateLimit(`rate-test-${now}`, now)).toThrow("náð hámarki");
  });

  it("skilar skýrri villu þegar service er ekki uppsett", async () => {
    delete process.env.MANUS_API_URL;
    delete process.env.MANUS_API_KEY;

    await expect(generateBuildSuggestion("Ný hugmynd að appi", "user-1")).rejects.toThrow(
      "Smiðsgreind er ekki tengd í þessu vinnuumhverfi enn.",
    );
  });
});

describe("Smiðsgreind þegar gervigreindarkvóti er uppurinn", () => {
  it("skilar PRECONDITION_FAILED með skýrum íslenskum skilaboðum í stað almennrar villu", async () => {
    process.env.MANUS_API_URL = "https://manus.example";
    process.env.MANUS_API_KEY = "server-only-key";
    process.env.MANUS_JWT_SECRET = "test-secret";
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify({ code: 9, message: "your account has hit a usage exhausted" }), { status: 412 }));
    const { AI_QUOTA_MESSAGE } = await import("./aiQuota");
    const error = await generateBuildSuggestion("Vefsíða fyrir arkitektastofu", "user-quota").catch(e => e);
    expect(error).toMatchObject({ code: "PRECONDITION_FAILED", message: AI_QUOTA_MESSAGE });
  });
});
