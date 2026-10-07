import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const tokenMock = vi.fn();
// Vitest reports rejections from a vi.fn result even when the caller handles them, so the
// failing-client case throws outside the spy.
const neonState = { failing: false };
vi.mock("@neondatabase/neon-js/auth", () => ({
  createAuthClient: () => ({
    token: () => (neonState.failing ? Promise.reject(new Error("network")) : tokenMock()),
  }),
}));

function jwt(payload: Record<string, unknown>) {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${encode({ alg: "EdDSA" })}.${encode(payload)}.signature`;
}

async function loadModule() {
  vi.resetModules();
  vi.stubEnv("VITE_NEON_AUTH_URL", "https://neon-auth.example.test/amplify/auth");
  return import("../client/src/lib/neonAuth");
}

describe("neonTokenCacheUntil", () => {
  const now = 1_800_000_000_000;

  it("reuses a missing session for 30 seconds", async () => {
    const { neonTokenCacheUntil } = await loadModule();
    expect(neonTokenCacheUntil(null, now)).toBe(now + 30_000);
  });

  it("stops 30 seconds before the JWT expiry and never exceeds five minutes", async () => {
    const { neonTokenCacheUntil } = await loadModule();
    const soon = jwt({ exp: Math.floor(now / 1000) + 120 });
    expect(neonTokenCacheUntil(soon, now)).toBe(now + 90_000);
    const later = jwt({ exp: Math.floor(now / 1000) + 3600 });
    expect(neonTokenCacheUntil(later, now)).toBe(now + 5 * 60_000);
  });

  it("falls back to one minute for tokens it cannot read", async () => {
    const { neonTokenCacheUntil } = await loadModule();
    expect(neonTokenCacheUntil("not-a-jwt", now)).toBe(now + 60_000);
    expect(neonTokenCacheUntil(jwt({ sub: "x" }), now)).toBe(now + 60_000);
  });
});

describe("getNeonBearerToken", () => {
  beforeEach(() => {
    tokenMock.mockReset();
    neonState.failing = false;
  });
  afterEach(() => vi.unstubAllEnvs());

  it("shares one Neon request between concurrent callers and reuses the answer", async () => {
    const { getNeonBearerToken } = await loadModule();
    tokenMock.mockResolvedValue({ data: null, error: { status: 401 } });
    const results = await Promise.all([getNeonBearerToken(), getNeonBearerToken(), getNeonBearerToken()]);
    expect(results).toEqual([null, null, null]);
    expect(await getNeonBearerToken()).toBeNull();
    expect(tokenMock).toHaveBeenCalledTimes(1);
  });

  it("caches a valid token and asks again when fresh is requested", async () => {
    const { getNeonBearerToken } = await loadModule();
    const token = jwt({ exp: Math.floor(Date.now() / 1000) + 900 });
    tokenMock.mockResolvedValue({ data: { token } });
    expect(await getNeonBearerToken()).toBe(token);
    expect(await getNeonBearerToken()).toBe(token);
    expect(tokenMock).toHaveBeenCalledTimes(1);
    expect(await getNeonBearerToken({ fresh: true })).toBe(token);
    expect(tokenMock).toHaveBeenCalledTimes(2);
  });

  it("does not store an answer that was invalidated while in flight", async () => {
    const { getNeonBearerToken, invalidateNeonToken } = await loadModule();
    let release: (value: unknown) => void = () => undefined;
    tokenMock.mockReturnValueOnce(new Promise(resolve => { release = resolve; }));
    const stale = getNeonBearerToken();
    invalidateNeonToken();
    release({ data: null });
    expect(await stale).toBeNull();
    const token = jwt({ exp: Math.floor(Date.now() / 1000) + 900 });
    tokenMock.mockResolvedValue({ data: { token } });
    expect(await getNeonBearerToken()).toBe(token);
    expect(tokenMock).toHaveBeenCalledTimes(2);
  });

  it("stops waiting after the budget and serves the late answer from the cache", async () => {
    const { getNeonBearerToken } = await loadModule();
    const token = jwt({ exp: Math.floor(Date.now() / 1000) + 900 });
    let release: (value: unknown) => void = () => undefined;
    tokenMock.mockReturnValueOnce(new Promise(resolve => { release = resolve; }));
    const started = Date.now();
    expect(await getNeonBearerToken({ maxWaitMs: 20 })).toBeNull();
    expect(Date.now() - started).toBeLessThan(500);
    expect(await getNeonBearerToken({ maxWaitMs: 0 })).toBeNull();
    release({ data: { token } });
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(await getNeonBearerToken({ maxWaitMs: 0 })).toBe(token);
    expect(tokenMock).toHaveBeenCalledTimes(1);
  });

  it("waits for the full answer when fresh is requested, whatever the budget", async () => {
    const { getNeonBearerToken } = await loadModule();
    const token = jwt({ exp: Math.floor(Date.now() / 1000) + 900 });
    tokenMock.mockImplementationOnce(() => new Promise(resolve => setTimeout(() => resolve({ data: { token } }), 30)));
    expect(await getNeonBearerToken({ fresh: true, maxWaitMs: 0 })).toBe(token);
  });

  it("uses the default wait when no session hint is stored", async () => {
    const { neonWaitBudgetMs } = await loadModule();
    expect(neonWaitBudgetMs()).toBe(1_500);
  });

  it("treats a failing Neon client as no session", async () => {
    const { getNeonBearerToken } = await loadModule();
    neonState.failing = true;
    expect(await getNeonBearerToken()).toBeNull();
  });
});
