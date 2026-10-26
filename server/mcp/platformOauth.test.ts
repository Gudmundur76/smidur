import { describe, expect, it } from "vitest";
import { apiScopesFor, csrfFor, csrfValid, parsePlatformScope } from "./platformOauth";

describe("platform OAuth scopes", () => {
  it("defaults to read-only and rejects unknown or foreign scopes", () => {
    expect(parsePlatformScope(undefined)).toEqual({ ok: true, scopes: ["amplify:read"] });
    expect(parsePlatformScope("")).toEqual({ ok: true, scopes: ["amplify:read"] });
    expect(parsePlatformScope("admin").ok).toBe(false);
    expect(parsePlatformScope("amplify:read data:write").ok).toBe(false);
    expect(parsePlatformScope("x".repeat(200)).ok).toBe(false);
    expect(parsePlatformScope(42).ok).toBe(false);
  });
  it("building always implies reading and is de-duplicated", () => {
    expect(parsePlatformScope("amplify:build")).toEqual({ ok: true, scopes: ["amplify:read", "amplify:build"] });
    expect(parsePlatformScope("amplify:build amplify:read amplify:build")).toEqual({ ok: true, scopes: ["amplify:read", "amplify:build"] });
  });
  it("maps OAuth scopes onto the existing API-key scopes", () => {
    expect(apiScopesFor(["amplify:read"])).toBe("read,export");
    expect(apiScopesFor(["amplify:read", "amplify:build"])).toBe("read,export,build");
    expect(apiScopesFor(["bogus"])).toBe("");
  });
});

describe("consent CSRF token", () => {
  it("is bound to the user and the pending request", () => {
    const t = csrfFor("user-a", "pid-1");
    expect(csrfValid("user-a", "pid-1", t)).toBe(true);
    expect(csrfValid("user-b", "pid-1", t)).toBe(false);
    expect(csrfValid("user-a", "pid-2", t)).toBe(false);
    expect(csrfValid("user-a", "pid-1", "")).toBe(false);
    expect(csrfValid("user-a", "pid-1", undefined)).toBe(false);
    expect(csrfValid("user-a", "pid-1", t + "x")).toBe(false);
  });
});

import { isKnownSpaRoute, NOINDEX_APP_ROUTES } from "../_core/static";
describe("OAuth sign-in page routing", () => {
  it("is a known SPA route (not a 404) and stays out of the index", () => {
    expect(isKnownSpaRoute("/oauth/connect?pid=abc")).toBe(true);
    expect(NOINDEX_APP_ROUTES.test("/oauth/connect")).toBe(true);
  });
});
