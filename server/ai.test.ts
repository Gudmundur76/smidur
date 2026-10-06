import { afterEach, describe, expect, it, vi } from "vitest";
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

afterEach(() => {
  globalThis.fetch = originalFetch;
  process.env.MANUS_API_URL = originalApiUrl;
  process.env.MANUS_API_KEY = originalApiKey;
  process.env.MANUS_JWT_SECRET = originalJwtSecret;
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
