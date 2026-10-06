import { afterEach, describe, expect, it, vi } from "vitest";
import { authenticateNeonRequest, extractBearerToken, verifyNeonRequest } from "./_core/neonAuth";

afterEach(() => vi.unstubAllEnvs());

describe("optional Neon Auth boundary", () => {
  it("accepts only a non-empty Bearer token", () => {
    expect(extractBearerToken({ headers: {} } as never)).toBeNull();
    expect(extractBearerToken({ headers: { authorization: "Basic abc" } } as never)).toBeNull();
    expect(extractBearerToken({ headers: { authorization: "Bearer   token-123 " } } as never)).toBe("token-123");
  });

  it("does not change Manus-only runtime when Neon Auth is not configured", async () => {
    vi.stubEnv("NEON_AUTH_BASE_URL", "");
    vi.stubEnv("NEON_AUTH_JWKS_URL", "");
    await expect(authenticateNeonRequest({ headers: { authorization: "Bearer token" } } as never)).resolves.toBeNull();
  });

  it("does not expose Neon claims unless the verifier is configured", async () => {
    vi.stubEnv("NEON_AUTH_BASE_URL", "");
    vi.stubEnv("NEON_AUTH_JWKS_URL", "");
    await expect(verifyNeonRequest({ headers: { authorization: "Bearer token" } } as never)).resolves.toBeNull();
  });
});
