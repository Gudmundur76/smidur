import { describe, expect, it } from "vitest";
import { clientName, escapeHtml, hasScope, isValidChallenge, parseScope, pkceChallenge, redirectWith, validateRedirectUri, verifyPkce } from "./oauthCore";

describe("oauth core", () => {
  const verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"; // RFC 7636 appendix B
  it("matches the RFC 7636 S256 example", () => {
    expect(pkceChallenge(verifier)).toBe("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
    expect(verifyPkce(verifier, "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM")).toBe(true);
  });
  it("rejects wrong, short or missing verifiers", () => {
    expect(verifyPkce(verifier + "x", "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM")).toBe(false);
    expect(verifyPkce("short", pkceChallenge("short"))).toBe(false);
    expect(verifyPkce(undefined, "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM")).toBe(false);
    expect(verifyPkce(verifier, null)).toBe(false);
  });
  it("only accepts a well-formed S256 challenge", () => {
    expect(isValidChallenge("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM")).toBe(true);
    expect(isValidChallenge("plain-text-verifier")).toBe(false);
  });
  it("accepts https and loopback http redirects only", () => {
    expect(validateRedirectUri("https://claude.ai/api/mcp/auth_callback")).toBeTruthy();
    expect(validateRedirectUri("http://localhost:8080/cb")).toBeTruthy();
    expect(validateRedirectUri("http://127.0.0.1:3000/cb")).toBeTruthy();
    expect(validateRedirectUri("http://evil.example/cb")).toBeNull();
    expect(validateRedirectUri("javascript:alert(1)")).toBeNull();
    expect(validateRedirectUri("https://a.example/cb#frag")).toBeNull();
    expect(validateRedirectUri("https://user:pw@a.example/cb")).toBeNull();
    expect(validateRedirectUri(42)).toBeNull();
  });
  it("parses scopes strictly and defaults to read-only", () => {
    expect(parseScope(undefined)).toEqual({ ok: true, scopes: ["data:read"] });
    expect(parseScope("data:write data:read")).toEqual({ ok: true, scopes: ["data:read", "data:write"] });
    expect(parseScope("data:read admin")).toEqual({ ok: false });
    expect(hasScope("data:read", "data:write")).toBe(false);
    expect(hasScope("data:read data:write", "data:write")).toBe(true);
  });
  it("escapes HTML, builds redirects and sanitises client names", () => {
    expect(escapeHtml(`<a href="x">&'`)).toBe("&lt;a href=&quot;x&quot;&gt;&amp;&#39;");
    expect(redirectWith("https://a.example/cb?x=1", { code: "c", state: "s", none: undefined })).toBe("https://a.example/cb?x=1&code=c&state=s");
    expect(clientName("<script>Claude</script>")).toBe("scriptClaude/script");
    expect(clientName(undefined)).toBe("AI assistant");
  });
});
