import { afterEach, describe, expect, it, vi } from "vitest";
import { notifyOwner } from "./_core/notification";

const payload = { title: "Ný ábending", content: "Prófun á tímamörkum." };

function hangingFetchUntilAborted(_input: unknown, init?: RequestInit) {
  return new Promise<Response>((_resolve, reject) => {
    init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
  });
}

describe("notifyOwner timeout", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("aborts a hanging upstream request and reports non-delivery", async () => {
    vi.stubEnv("MANUS_API_URL", "https://api.example");
    vi.stubEnv("MANUS_API_KEY", "test-only");
    const fetchMock = vi.fn(hangingFetchUntilAborted);
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);

    const started = Date.now();
    await expect(notifyOwner(payload, { timeoutMs: 25 })).resolves.toBe(false);

    expect(Date.now() - started).toBeLessThan(2000);
    expect(fetchMock.mock.calls[0]?.[1]?.signal).toBeInstanceOf(AbortSignal);
  });

  it("still reports delivery when upstream answers in time", async () => {
    vi.stubEnv("MANUS_API_URL", "https://api.example");
    vi.stubEnv("MANUS_API_KEY", "test-only");
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200 })));

    await expect(notifyOwner(payload, { timeoutMs: 1000 })).resolves.toBe(true);
  });
});
