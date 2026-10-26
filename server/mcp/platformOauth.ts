/**
 * OAuth 2.1 for the Amplify platform MCP (https://amplify.is/api/mcp): lets ChatGPT, Claude, Cursor etc. connect a user's
 * Amplify account without pasting an API key. Identity is the normal Amplify session; each access token is an ordinary
 * short-lived `api_tokens` row (so the MCP server's checks, scopes and revocation are unchanged), refreshed through a grant.
 *
 * Flow: GET /oauth/authorize validates the client and stores the request as a pending row. Without a session the user is
 * sent to the SPA page /oauth/connect to sign in, then returns with ?pid=. The consent page POSTs back with a CSRF token.
 */
import express, { type Express, type Request, type Response } from "express";
import { createHmac, timingSafeEqual } from "node:crypto";
import { and, count, desc, eq, gt, isNull, lt } from "drizzle-orm";
import { apiTokens, mcpOauthClients, platformOauthGrants } from "../../drizzle/schema";
import { sdk } from "../_core/sdk";
import { getDb } from "../db";
import { clientIp, sharedRateHit } from "../sharedRateLimit";
const MCP_PATH = "/api/mcp"; // same value as server.ts (kept local to avoid an import cycle)
import { generateToken } from "./tokens";
import { ACCESS_TTL_MS, CODE_TTL_MS, REFRESH_TTL_MS, clientName, escapeHtml, isValidChallenge, newSecret, redirectWith, sha256Hex, validateRedirectUri, verifyPkce } from "./oauthCore";

export const PLATFORM_SCOPES = ["amplify:read", "amplify:build"] as const;
type PScope = (typeof PLATFORM_SCOPES)[number];
const API_SCOPES: Record<PScope, string[]> = { "amplify:read": ["read", "export"], "amplify:build": ["build"] };
const MAX_PLATFORM_CLIENTS = 500;
const PENDING_TTL_MS = 15 * 60_000;

export function parsePlatformScope(raw: unknown): { ok: true; scopes: PScope[] } | { ok: false } {
  if (raw === undefined || raw === null || raw === "") return { ok: true, scopes: ["amplify:read"] };
  if (typeof raw !== "string" || raw.length > 80) return { ok: false };
  const parts = [...new Set(raw.split(/\s+/).filter(Boolean))];
  if (!parts.every(p => (PLATFORM_SCOPES as readonly string[]).includes(p))) return { ok: false };
  const scopes = PLATFORM_SCOPES.filter(s => parts.includes(s));
  // Building implies reading; a build-only grant would be useless.
  return { ok: true, scopes: scopes.includes("amplify:build") && !scopes.includes("amplify:read") ? ["amplify:read", "amplify:build"] : scopes };
}
export const apiScopesFor = (scopes: string[]) => scopes.flatMap(s => API_SCOPES[s as PScope] ?? []).join(",");

export function origin(req: Request) {
  const proto = String(req.headers["x-forwarded-proto"] ?? req.protocol).split(",")[0].trim();
  const host = String(req.headers["x-forwarded-host"] ?? req.headers.host ?? "amplify.is").split(",")[0].trim();
  return `${proto === "http" && !/^(localhost|127\.)/.test(host) ? "https" : proto}://${host}`;
}
export const platformResourceMetadataUrl = (o: string) => `${o}/.well-known/oauth-protected-resource${MCP_PATH}`;
function cors(res: Response) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type, MCP-Protocol-Version");
}
const oerr = (res: Response, status: number, error: string, description: string) => {
  res.setHeader("Cache-Control", "no-store"); res.setHeader("Pragma", "no-cache");
  res.status(status).json({ error, error_description: description });
};
function secure(res: Response) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("X-Robots-Tag", "noindex");
}
function errorPage(res: Response, status: number, msg: string) {
  secure(res);
  res.status(status).setHeader("Content-Type", "text/html; charset=utf-8");
  res.send(`<!doctype html><meta charset="utf-8"><meta name="robots" content="noindex"><body style="font:16px system-ui;background:#1E2B1F;color:#E8E1D1;padding:40px"><h1 style="font-size:20px">Cannot connect</h1><p>${escapeHtml(msg)}</p>`);
}

/** CSRF token bound to the signed-in user and this pending request (the session cookie alone must not authorise a consent POST). */
const csrfSecret = () => process.env.MANUS_JWT_SECRET || process.env.DATABASE_URL || "dev-secret";
export const csrfFor = (openId: string, pid: string) => createHmac("sha256", csrfSecret()).update(`oauth-consent|${openId}|${pid}`).digest("base64url");
export function csrfValid(openId: string, pid: string, given: unknown) {
  if (typeof given !== "string") return false;
  const a = Buffer.from(csrfFor(openId, pid)), b = Buffer.from(given);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function sessionUser(req: Request) {
  try { return await sdk.authenticateRequest(req); } catch { return null; }
}

function consentPage(req: Request, p: { pid: string; csrf: string; client: string; host: string; scopes: string[]; userName: string }) {
  const is = /^is\b/i.test(String(req.headers["accept-language"] ?? ""));
  const t = (a: string, b: string) => escapeHtml(is ? a : b);
  const perms = p.scopes.map(s => `<li>${s === "amplify:read" ? t("Skoða verkefnin þín og sækja útflutning", "See your projects and download exports") : t("Smíða ný verkefni og birta þau (smíði notar einingar af þinni stöðu)", "Build and publish projects (builds spend credits from your balance)")}</li>`).join("");
  return `<!doctype html><html lang="${is ? "is" : "en"}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Amplify</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#1E2B1F;color:#E8E1D1;font:16px/1.5 system-ui,sans-serif}main{width:min(92vw,420px);background:#162017;border:1px solid #2f4231;border-radius:14px;padding:28px}h1{font-size:20px;margin:0 0 6px}p,li{color:#c9c3b3;font-size:14px}ul{padding-left:18px}.row{display:flex;gap:10px;margin-top:20px}button{flex:1;padding:12px;border-radius:8px;border:0;font-size:15px;cursor:pointer}.ok{background:#E0622A;color:#fff}.no{background:#2f4231;color:#E8E1D1}small{color:#8f9a8b}</style></head><body><main>
<h1>${t("Tengja", "Connect")} ${escapeHtml(p.client)} ${t("við Amplify", "to Amplify")}</h1>
<p>${t("Skráð(ur) inn sem", "Signed in as")} <b>${escapeHtml(p.userName)}</b>. ${t("Appið mun skila þér á", "The app will return you to")} <b>${escapeHtml(p.host)}</b>.</p>
<ul>${perms}</ul>
<form method="post" action="/oauth/authorize"><input type="hidden" name="pid" value="${escapeHtml(p.pid)}"><input type="hidden" name="csrf" value="${escapeHtml(p.csrf)}">
<div class="row"><button class="no" name="action" value="deny">${t("Hætta við", "Cancel")}</button><button class="ok" name="action" value="approve">${t("Leyfa", "Allow")}</button></div></form>
<p><small>${t("Þú getur afturkallað aðganginn hvenær sem er undir Tengingar á amplify.is.", "You can revoke access any time under Connections on amplify.is.")}</small></p></main></body></html>`;
}

export function registerPlatformOauthRoutes(app: Express) {
  const form = express.urlencoded({ extended: false, limit: "8kb" });
  const json = express.json({ limit: "16kb" });
  const WK_RES = `/.well-known/oauth-protected-resource${MCP_PATH}`;
  app.options([WK_RES, "/.well-known/oauth-authorization-server", "/oauth/register", "/oauth/token"], (_req, res) => { cors(res); res.status(204).end(); });

  app.get([WK_RES, "/.well-known/oauth-protected-resource"], (req, res) => {
    cors(res); res.setHeader("Cache-Control", "public, max-age=300");
    const o = origin(req);
    res.json({ resource: `${o}${MCP_PATH}`, authorization_servers: [o], scopes_supported: [...PLATFORM_SCOPES], bearer_methods_supported: ["header"], resource_name: "Amplify" });
  });
  app.get("/.well-known/oauth-authorization-server", (req, res) => {
    cors(res); res.setHeader("Cache-Control", "public, max-age=300");
    const o = origin(req);
    res.json({
      issuer: o, authorization_endpoint: `${o}/oauth/authorize`, token_endpoint: `${o}/oauth/token`, registration_endpoint: `${o}/oauth/register`,
      response_types_supported: ["code"], grant_types_supported: ["authorization_code", "refresh_token"], code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"], scopes_supported: [...PLATFORM_SCOPES], authorization_response_iss_parameter_supported: true,
    });
  });

  app.post("/oauth/register", json, async (req, res) => {
    cors(res);
    try {
      const rl = await sharedRateHit(`poauth:reg:${clientIp(req)}`, 10, 60 * 60_000);
      if (!rl.ok) { res.setHeader("Retry-After", String(rl.retryAfterSec)); return oerr(res, 429, "slow_down", "Too many registrations."); }
      const uris = Array.isArray(req.body?.redirect_uris) ? (req.body.redirect_uris as unknown[]) : [];
      const valid = uris.map(validateRedirectUri);
      if (!uris.length || uris.length > 5 || valid.some(v => !v)) return oerr(res, 400, "invalid_redirect_uri", "Provide 1-5 https (or loopback http) redirect URIs.");
      const db = await getDb();
      if (!db) return oerr(res, 500, "server_error", "Unavailable.");
      const [{ n }] = await db.select({ n: count() }).from(mcpOauthClients).where(isNull(mcpOauthClients.projectId));
      if (n >= MAX_PLATFORM_CLIENTS) return oerr(res, 429, "slow_down", "Client limit reached.");
      const clientId = newSecret(18), name = clientName(req.body?.client_name);
      await db.insert(mcpOauthClients).values({ clientId, projectId: null, name, redirectUris: valid as string[] });
      res.setHeader("Cache-Control", "no-store");
      res.status(201).json({ client_id: clientId, client_name: name, redirect_uris: valid, grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none" });
    } catch (e) { console.error("[platform-oauth] register", e instanceof Error ? e.message : e); oerr(res, 500, "server_error", "Unavailable."); }
  });

  const consentFor = async (req: Request, res: Response, pid: string) => {
    secure(res);
    const db = await getDb();
    if (!db || !/^[A-Za-z0-9_-]{20,40}$/.test(pid)) return errorPage(res, 400, "This sign-in request is invalid or has expired. Start again from your AI app.");
    const [g] = await db.select().from(platformOauthGrants).where(and(eq(platformOauthGrants.pendingId, pid), gt(platformOauthGrants.expiresAt, new Date()))).limit(1);
    if (!g) return errorPage(res, 400, "This sign-in request is invalid or has expired. Start again from your AI app.");
    const user = await sessionUser(req);
    if (!user) return void res.redirect(302, `/oauth/connect?pid=${encodeURIComponent(pid)}`);
    const [client] = await db.select().from(mcpOauthClients).where(eq(mcpOauthClients.clientId, g.clientId)).limit(1);
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.send(consentPage(req, { pid, csrf: csrfFor(user.openId, pid), client: client?.name ?? "AI assistant", host: new URL(g.redirectUri).host, scopes: g.scope.split(" "), userName: user.name || user.email || "your account" }));
  };

  app.get("/oauth/authorize", async (req, res) => {
    secure(res);
    try {
      const q = req.query as Record<string, unknown>;
      const s = (k: string) => (typeof q[k] === "string" ? (q[k] as string) : "");
      if (s("pid")) return await consentFor(req, res, s("pid"));
      const db = await getDb();
      if (!db) return errorPage(res, 500, "Unavailable.");
      const clientId = s("client_id"), redirect = s("redirect_uri");
      const [client] = /^[A-Za-z0-9_-]{10,64}$/.test(clientId) ? await db.select().from(mcpOauthClients).where(and(eq(mcpOauthClients.clientId, clientId), isNull(mcpOauthClients.projectId))).limit(1) : [];
      if (!client) return errorPage(res, 400, "Unknown client.");
      if (!redirect || !client.redirectUris.includes(redirect)) return errorPage(res, 400, "The redirect address is not registered for this client.");
      const state = s("state").slice(0, 500);
      const bad = (error: string) => res.redirect(302, redirectWith(redirect, { error, state: state || undefined }));
      if (s("response_type") && s("response_type") !== "code") return bad("unsupported_response_type");
      if (s("code_challenge_method") && s("code_challenge_method") !== "S256") return bad("invalid_request");
      if (!isValidChallenge(s("code_challenge"))) return bad("invalid_request");
      const scope = parsePlatformScope(s("scope"));
      if (!scope.ok) return bad("invalid_scope");
      const rl = await sharedRateHit(`poauth:auth:${clientIp(req)}`, 30);
      if (!rl.ok) return errorPage(res, 429, "Too many attempts. Wait a minute.");
      await db.delete(platformOauthGrants).where(and(isNull(platformOauthGrants.refreshHash), isNull(platformOauthGrants.codeHash), lt(platformOauthGrants.expiresAt, new Date())));
      const pid = newSecret(24);
      await db.insert(platformOauthGrants).values({ pendingId: pid, clientId, scope: scope.scopes.join(" "), redirectUri: redirect, state, codeChallenge: s("code_challenge"), expiresAt: new Date(Date.now() + PENDING_TTL_MS) });
      return await consentFor(req, res, pid);
    } catch (e) { console.error("[platform-oauth] authorize", e instanceof Error ? e.message : e); errorPage(res, 500, "Something went wrong."); }
  });

  app.post("/oauth/authorize", form, async (req, res) => {
    secure(res);
    try {
      const user = await sessionUser(req);
      const pid = typeof req.body?.pid === "string" ? req.body.pid : "";
      if (!user || !csrfValid(user.openId, pid, req.body?.csrf)) return errorPage(res, 403, "Your session could not be verified. Start again from your AI app.");
      const db = await getDb();
      if (!db) return errorPage(res, 500, "Unavailable.");
      const [g] = await db.select().from(platformOauthGrants).where(and(eq(platformOauthGrants.pendingId, pid), gt(platformOauthGrants.expiresAt, new Date()))).limit(1);
      if (!g) return errorPage(res, 400, "This request has expired. Start again from your AI app.");
      const iss = origin(req);
      const back = (p: Record<string, string | undefined>) => redirectWith(g.redirectUri, { ...p, state: g.state || undefined, iss });
      if (req.body?.action !== "approve") {
        await db.delete(platformOauthGrants).where(eq(platformOauthGrants.id, g.id));
        return void res.redirect(303, back({ error: "access_denied" }));
      }
      const code = newSecret();
      // Single use of the pending row: only the request that clears pendingId proceeds.
      const [done] = await db.update(platformOauthGrants).set({ pendingId: null, userOpenId: user.openId, codeHash: sha256Hex(code), expiresAt: new Date(Date.now() + CODE_TTL_MS) })
        .where(and(eq(platformOauthGrants.id, g.id), eq(platformOauthGrants.pendingId, pid))).returning({ id: platformOauthGrants.id });
      if (!done) return errorPage(res, 400, "This request was already used.");
      res.redirect(303, back({ code }));
    } catch (e) { console.error("[platform-oauth] consent", e instanceof Error ? e.message : e); errorPage(res, 500, "Something went wrong."); }
  });

  app.post("/oauth/token", form, json, async (req, res) => {
    cors(res);
    try {
      const rl = await sharedRateHit(`poauth:token:${clientIp(req)}`, 60);
      if (!rl.ok) { res.setHeader("Retry-After", String(rl.retryAfterSec)); return oerr(res, 429, "slow_down", "Too many requests."); }
      const db = await getDb();
      if (!db) return oerr(res, 500, "server_error", "Unavailable.");
      const b = (req.body ?? {}) as Record<string, unknown>;
      const s = (k: string) => (typeof b[k] === "string" ? (b[k] as string) : "");
      const issue = async (g: typeof platformOauthGrants.$inferSelect) => {
        if (!g.userOpenId) return oerr(res, 400, "invalid_grant", "Grant has no user.");
        const [client] = await db.select({ name: mcpOauthClients.name }).from(mcpOauthClients).where(eq(mcpOauthClients.clientId, g.clientId)).limit(1);
        if (g.accessTokenId) await db.update(apiTokens).set({ revokedAt: new Date() }).where(and(eq(apiTokens.id, g.accessTokenId), isNull(apiTokens.revokedAt)));
        const tok = generateToken();
        const [row] = await db.insert(apiTokens).values({ userOpenId: g.userOpenId, name: `OAuth: ${client?.name ?? "AI app"}`.slice(0, 80), tokenHash: tok.hash, prefix: tok.prefix, scopes: apiScopesFor(g.scope.split(" ")), expiresAt: new Date(Date.now() + ACCESS_TTL_MS) }).returning({ id: apiTokens.id });
        const refresh = newSecret();
        await db.update(platformOauthGrants).set({ codeHash: null, codeChallenge: null, accessTokenId: row.id, refreshHash: sha256Hex(refresh), refreshExpiresAt: new Date(Date.now() + REFRESH_TTL_MS), expiresAt: null }).where(eq(platformOauthGrants.id, g.id));
        res.setHeader("Cache-Control", "no-store"); res.setHeader("Pragma", "no-cache");
        res.json({ access_token: tok.token, token_type: "Bearer", expires_in: ACCESS_TTL_MS / 1000, refresh_token: refresh, scope: g.scope });
      };
      if (s("grant_type") === "authorization_code") {
        if (!/^[A-Za-z0-9_-]{20,200}$/.test(s("code"))) return oerr(res, 400, "invalid_grant", "Invalid code.");
        const [g] = await db.update(platformOauthGrants).set({ codeHash: null }).where(and(eq(platformOauthGrants.codeHash, sha256Hex(s("code"))), gt(platformOauthGrants.expiresAt, new Date()))).returning();
        if (!g || g.clientId !== s("client_id") || g.redirectUri !== s("redirect_uri") || !verifyPkce(s("code_verifier"), g.codeChallenge)) {
          if (g) await db.delete(platformOauthGrants).where(eq(platformOauthGrants.id, g.id));
          return oerr(res, 400, "invalid_grant", "Code, client, redirect URI or PKCE verifier does not match.");
        }
        return await issue(g);
      }
      if (s("grant_type") === "refresh_token") {
        if (!/^[A-Za-z0-9_-]{20,200}$/.test(s("refresh_token"))) return oerr(res, 400, "invalid_grant", "Invalid refresh token.");
        const [g] = await db.select().from(platformOauthGrants).where(eq(platformOauthGrants.refreshHash, sha256Hex(s("refresh_token")))).limit(1);
        if (!g?.refreshExpiresAt || g.refreshExpiresAt.getTime() <= Date.now() || g.clientId !== s("client_id")) return oerr(res, 400, "invalid_grant", "Refresh token is invalid or expired.");
        return await issue(g);
      }
      return oerr(res, 400, "unsupported_grant_type", "Use authorization_code or refresh_token.");
    } catch (e) { console.error("[platform-oauth] token", e instanceof Error ? e.message : e); oerr(res, 500, "server_error", "Unavailable."); }
  });
}

// --- owner-facing: list and revoke connected AI apps -------------------------------------------------
export async function listOauthConnections(openId: string) {
  const db = await getDb();
  if (!db) return [];
  const rows = await db.select({ id: platformOauthGrants.id, scope: platformOauthGrants.scope, createdAt: platformOauthGrants.createdAt, name: mcpOauthClients.name })
    .from(platformOauthGrants).innerJoin(mcpOauthClients, eq(mcpOauthClients.clientId, platformOauthGrants.clientId))
    .where(and(eq(platformOauthGrants.userOpenId, openId), gt(platformOauthGrants.refreshExpiresAt, new Date()))).orderBy(desc(platformOauthGrants.createdAt)).limit(50);
  return rows;
}
export async function revokeOauthConnection(openId: string, id: number) {
  const db = await getDb();
  if (!db) return false;
  const [g] = await db.select().from(platformOauthGrants).where(and(eq(platformOauthGrants.id, id), eq(platformOauthGrants.userOpenId, openId))).limit(1);
  if (!g) return false;
  if (g.accessTokenId) await db.update(apiTokens).set({ revokedAt: new Date() }).where(and(eq(apiTokens.id, g.accessTokenId), isNull(apiTokens.revokedAt)));
  await db.delete(platformOauthGrants).where(eq(platformOauthGrants.id, g.id));
  return true;
}
