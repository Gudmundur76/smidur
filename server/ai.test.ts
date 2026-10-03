import { afterEach, describe, expect, it, vi } from "vitest";
import { generateBuildSuggestion } from "./ai";

const originalFetch = globalThis.fetch;
const originalApiUrl = process.env.MANUS_API_URL;
const originalApiKey = process.env.MANUS_API_KEY;

afterEach(() => {
  globalThis.fetch = originalFetch;
  process.env.MANUS_API_URL = originalApiUrl;
  process.env.MANUS_API_KEY = originalApiKey;
  vi.restoreAllMocks();
});

describe("Smiðsgreind client", () => {
  it("sendir hugmyndina server-side og skilar assistant svari", async () => {
    process.env.MANUS_API_URL = "https://manus.example";
    process.env.MANUS_API_KEY = "server-only-key";
    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify({
      choices: [{ message: { content: "HUGMYND\nBókunarkerfi." } }],
    }), { status: 200, headers: { "Content-Type": "application/json" } }));

    const result = await generateBuildSuggestion("Bókunarkerfi fyrir litla snyrtistofu");

    expect(result.suggestion).toContain("HUGMYND");
    expect(globalThis.fetch).toHaveBeenCalledWith(
      "https://manus.example/v1/chat/completions",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({ Authorization: "Bearer server-only-key" }),
      }),
    );
  });

  it("skilar skýrri villu þegar service er ekki uppsett", async () => {
    delete process.env.MANUS_API_URL;
    delete process.env.MANUS_API_KEY;

    await expect(generateBuildSuggestion("Ný hugmynd að appi")).rejects.toThrow(
      "Smiðsgreind er ekki tengd í þessu vinnuumhverfi enn.",
    );
  });
});
