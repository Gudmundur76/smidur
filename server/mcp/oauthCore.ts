/**
 * Pure OAuth 2.1 helpers for the per-project MCP authorization server (public clients, authorization code + PKCE S256).
 * No I/O here so every rule is unit-tested; routes live in oauth.ts.
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

export const OAUTH_SCOPES = ["data:read", "data:write"] as const;
export type OAuthScope = (typeof OAUTH_SCOPES)[number];
export const CODE_TTL_MS = 10 * 60_000;
export const ACCESS_TTL_MS = 60 * 60_000;
export const REFRESH_TTL_MS = 30 * 24 * 60 * 60_000;

export const sha256Hex = (value: string) => createHash("sha256").update(value).digest("hex");
export const newSecret = (bytes = 32) => randomBytes(bytes).toString("base64url");

/** RFC 7636: verifier is 43-128 unreserved chars; S256 is the only method accepted (OAuth 2.1). */
export function isValidVerifier(v: unknown): v is string {
  return typeof v === "string" && /^[A-Za-z0-9\-._~]{43,128}$/.test(v);
}
export function pkceChallenge(verifier: string) {
  return createHash("sha256").update(verifier).digest("base64url");
}
export function verifyPkce(verifier: unknown, challenge: string | null) {
  if (!challenge || !isValidVerifier(verifier)) return false;
  const a = Buffer.from(pkceChallenge(verifier));
  const b = Buffer.from(challenge);
  return a.length === b.length && timingSafeEqual(a, b);
}
export function isValidChallenge(c: unknown): c is string {
  return typeof c === "string" && /^[A-Za-z0-9\-_]{43}$/.test(c);
}

/** Redirect URIs: https, or http only for loopback (native clients). No fragments, no credentials. Compared exactly later. */
export function validateRedirectUri(uri: unknown): string | null {
  if (typeof uri !== "string" || uri.length > 400) return null;
  let u: URL;
  try { u = new URL(uri); } catch { return null; }
  if (u.hash || u.username || u.password) return null;
  const loopback = u.hostname === "localhost" || u.hostname === "127.0.0.1" || u.hostname === "[::1]";
  if (u.protocol === "https:") return uri;
  if (u.protocol === "http:" && loopback) return uri;
  return null;
}

/** Requested scope string -> allowed, ordered subset. Unknown scopes are an error; empty = read only. */
export function parseScope(raw: unknown): { ok: true; scopes: OAuthScope[] } | { ok: false } {
  if (raw === undefined || raw === null || raw === "") return { ok: true, scopes: ["data:read"] };
  if (typeof raw !== "string" || raw.length > 80) return { ok: false };
  const parts = [...new Set(raw.split(/\s+/).filter(Boolean))];
  if (!parts.every(p => (OAUTH_SCOPES as readonly string[]).includes(p))) return { ok: false };
  return { ok: true, scopes: OAUTH_SCOPES.filter(s => parts.includes(s)) };
}
export const hasScope = (scope: string, wanted: OAuthScope) => scope.split(" ").includes(wanted);

export function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);
}

/** Append OAuth params to a registered redirect URI (query component). */
export function redirectWith(uri: string, params: Record<string, string | undefined>) {
  const u = new URL(uri);
  for (const [k, v] of Object.entries(params)) if (v !== undefined) u.searchParams.set(k, v);
  return u.toString();
}

export function clientName(raw: unknown) {
  const s = typeof raw === "string" ? raw.replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, 80) : "";
  return s || "AI assistant";
}
