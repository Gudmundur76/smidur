/**
 * OAuth 2.1 authorization server for ONE project's MCP endpoint (MCP authorization spec: RFC 9728 resource metadata,
 * RFC 8414 server metadata, RFC 7591 dynamic client registration, authorization code + PKCE S256, public clients).
 *
 * Identity = the project's own app users (the same email/password accounts the published app uses), so every write is
 * made as a real member and goes through handleAppApi, which enforces the per-entity access rules. Access tokens live
 * 1 h, refresh tokens 30 d and rotate; only SHA-256 hashes are stored. Endpoints only exist while the owner has
 * enabled write tools, so projects that stay read-only expose no OAuth surface at all.
 */
import express, { type Express, type Request, type Response } from "express";
import { and, count, eq, gt, isNull } from "drizzle-orm";
import { appUsers, mcpOauthClients, mcpOauthGrants, projects } from "../../drizzle/schema";
import { WRITE_MCP_TOOLS, resolveMcpSettings, SITE_MCP_TOOLS, type ProjectMcpSettings } from "../../shared/projectMcp";
import { hashPassword, verifyPassword } from "../appBackend";
import { getDb } from "../db";
import { clientIp, sharedRateHit } from "../sharedRateLimit";
import {
  ACCESS_TTL_MS, CODE_TTL_MS, REFRESH_TTL_MS, clientName, escapeHtml, hasScope, isValidChallenge, newSecret, parseScope,
  redirectWith, sha256Hex, validateRedirectUri, verifyPkce, type OAuthScope,
} from "./oauthCore";

const SLUG = /^[a-z0-9-]{1,80}$/;
const MAX_CLIENTS_PER_PROJECT = 300;

export type OauthProject = { id: number; name: string; slug: string; settings: ProjectMcpSettings };
/** Null unless the project is a published site/app whose owner enabled MCP AND at least one write tool plus write collection. */
export async function loadOauthProject(slug: string): Promise<OauthProject | null> {
  if (!SLUG.test(slug)) return null;
  const db = await getDb();
  if (!db) return null;
  const [row] = await db.select({ id: projects.id, name: projects.name, slug: projects.publicSlug, mcp: projects.mcp, v: projects.publishedVersion, listing: projects.listing })
    .from(projects).where(eq(projects.publicSlug, slug)).limit(1);
  if (!row?.slug || !row.v || row.listing) return null;
  const settings = resolveMcpSettings(row.mcp, SITE_MCP_TOOLS.map(t => t.id));
  const writes = settings.tools.some(t => WRITE_MCP_TOOLS.includes(t)) && settings.writeEntities.length > 0;
  return settings.enabled && writes ? { id: row.id, name: row.name, slug: row.slug, settings } : null;
}

export const protectedResourceUrl = (origin: string, slug: string) => `${origin}/.well-known/oauth-protected-resource/share/${slug}/mcp`;
const issuer = (origin: string, slug: string) => `${origin}/share/${slug}`;

function origin(req: Request) {
  const proto = String(req.headers["x-forwarded-proto"] ?? req.protocol).split(",")[0].trim();
  const host = String(req.headers["x-forwarded-host"] ?? req.headers.host ?? "amplify.is").split(",")[0].trim();
  return `${proto === "http" && !/^(localhost|127\.)/.test(host) ? "https" : proto}://${host}`;
}
function cors(res: Response) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type, MCP-Protocol-Version");
}
const oauthError = (res: Response, status: number, error: string, description: string) => {
  res.setHeader("Cache-Control", "no-store"); res.setHeader("Pragma", "no-cache");
  res.status(status).json({ error, error_description: description });
};

// --- bearer validation (used by the MCP route) ----------------------------------------------------
export type McpGrant = { grantId: number; appUserId: number; scope: string; expiresAt: Date; token: string };
export async function verifyMcpBearer(token: string, projectId: number): Promise<McpGrant | null> {
  if (!/^[A-Za-z0-9_-]{20,200}$/.test(token)) return null;
  const db = await getDb();
  if (!db) return null;
  const [g] = await db.select().from(mcpOauthGrants).where(and(eq(mcpOauthGrants.accessHash, sha256Hex(token)), eq(mcpOauthGrants.projectId, projectId))).limit(1);
  if (!g?.accessExpiresAt || g.accessExpiresAt.getTime() <= Date.now()) return null;
  const [u] = await db.select({ disabled: appUsers.disabled, projectId: appUsers.projectId }).from(appUsers).where(eq(appUsers.id, g.appUserId)).limit(1);
  if (!u || u.disabled || u.projectId !== projectId) return null;
  return { grantId: g.id, appUserId: g.appUserId, scope: g.scope, expiresAt: g.accessExpiresAt, token };
}
export function bearerFrom(req: Request) {
  const h = req.headers.authorization;
  return typeof h === "string" && /^Bearer\s+/i.test(h) ? h.replace(/^Bearer\s+/i, "").trim() : null;
}
export function unauthorized(res: Response, o: string, slug: string, error?: "invalid_token" | "insufficient_scope") {
  cors(res);
  const parts = [`resource_metadata="${protectedResourceUrl(o, slug)}"`];
  if (error) parts.push(`error="${error}"`);
  if (error === "insufficient_scope") parts.push('scope="data:write"');
  res.setHeader("WWW-Authenticate", `Bearer ${parts.join(", ")}`);
  res.setHeader("Access-Control-Expose-Headers", "WWW-Authenticate");
  res.status(error === "insufficient_scope" ? 403 : 401).json({ jsonrpc: "2.0", error: { code: -32001, message: error === "insufficient_scope" ? "This token cannot write. Reconnect and allow changes." : "Sign in required to use write tools." }, id: null });
}

// --- consent page ---------------------------------------------------------------------------------
type AuthParams = { client_id: string; redirect_uri: string; code_challenge: string; state: string; scope: string };
function page(req: Request, p: { project: OauthProject; client: string; host: string; params: AuthParams; scopes: OAuthScope[]; error?: string; email?: string; slug: string; origin: string }) {
  const is = /^is\b/i.test(String(req.headers["accept-language"] ?? ""));
  const t = (a: string, b: string) => escapeHtml(is ? a : b);
  const hidden = Object.entries(p.params).map(([k, v]) => `<input type="hidden" name="${k}" value="${escapeHtml(v)}">`).join("");
  const perms = p.scopes.map(s => `<li>${s === "data:read" ? t("Lesa gögn sem þú hefur aðgang að", "Read the data you can access") : t("Búa til og breyta færslum fyrir þína hönd (hver aðgerð er staðfest sérstaklega)", "Create and edit records on your behalf (every action is confirmed separately)")}</li>`).join("");
  return `<!doctype html><html lang="${is ? "is" : "en"}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${escapeHtml(p.project.name)}</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#1E2B1F;color:#E8E1D1;font:16px/1.5 system-ui,sans-serif}main{width:min(92vw,420px);background:#162017;border:1px solid #2f4231;border-radius:14px;padding:28px}h1{font-size:20px;margin:0 0 6px}p,li{color:#c9c3b3;font-size:14px}ul{padding-left:18px}label{display:block;font-size:13px;margin:14px 0 4px}input[type=email],input[type=password]{width:100%;box-sizing:border-box;padding:11px;border-radius:8px;border:1px solid #3b5140;background:#0f1810;color:#E8E1D1;font-size:16px}.row{display:flex;gap:10px;margin-top:20px}button{flex:1;padding:12px;border-radius:8px;border:0;font-size:15px;cursor:pointer}.ok{background:#E0622A;color:#fff}.no{background:#2f4231;color:#E8E1D1}.err{background:#4a1f1a;border-radius:8px;padding:10px;color:#ffd9cf;font-size:14px}small{color:#8f9a8b}a{color:#7FB7C9}</style></head><body><main>
<h1>${t("Tengja", "Connect")} ${escapeHtml(p.client)}</h1>
<p>${t("Þetta forrit vill nota", "This app wants to use")} <b>${escapeHtml(p.project.name)}</b> ${t("sem þú", "as you")}. ${t("Það mun skila þér á", "It will return you to")} <b>${escapeHtml(p.host)}</b>.</p>
<ul>${perms}</ul>${p.error ? `<div class="err">${escapeHtml(p.error)}</div>` : ""}
<form method="post" action="${escapeHtml(`/share/${p.slug}/oauth/authorize`)}">${hidden}
<label for="e">${t("Netfang í appinu", "Email in the app")}</label><input id="e" name="email" type="email" autocomplete="username" required value="${escapeHtml(p.email ?? "")}">
<label for="p">${t("Lykilorð", "Password")}</label><input id="p" name="password" type="password" autocomplete="current-password" required>
<div class="row"><button class="no" name="action" value="deny" formnovalidate>${t("Hætta við", "Cancel")}</button><button class="ok" name="action" value="approve">${t("Leyfa", "Allow")}</button></div></form>
<p><small>${t("Ekki með aðgang? Stofnaðu hann fyrst í", "No account? Create one first in")} <a href="${escapeHtml(`${p.origin}/share/${p.slug}`)}">${escapeHtml(p.project.name)}</a>. ${t("Þú getur afturkallað aðganginn síðar.", "Access expires automatically.")}</small></p></main></body></html>`;
}
function errorPage(res: Response, status: number, msg: string) {
  res.status(status).setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.send(`<!doctype html><meta charset="utf-8"><meta name="robots" content="noindex"><body style="font:16px system-ui;background:#1E2B1F;color:#E8E1D1;padding:40px"><h1 style="font-size:20px">Cannot connect</h1><p>${escapeHtml(msg)}</p>`);
}
function secure(res: Response) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'");
  res.setHeader("Referrer-Policy", "no-referrer");
}

async function readAuthParams(src: Record<string, unknown>, project: OauthProject) {
  const str = (k: string) => (typeof src[k] === "string" ? (src[k] as string) : "");
  const clientId = str("client_id"), redirect = str("redirect_uri");
  const db = await getDb();
  if (!db || !/^[A-Za-z0-9_-]{10,64}$/.test(clientId)) return { kind: "bad" as const, msg: "Unknown client." };
  const [client] = await db.select().from(mcpOauthClients).where(and(eq(mcpOauthClients.clientId, clientId), eq(mcpOauthClients.projectId, project.id))).limit(1);
  if (!client) return { kind: "bad" as const, msg: "Unknown client." };
  // Exact match against the registered list; never redirect to an unregistered URI.
  if (!redirect || !client.redirectUris.includes(redirect)) return { kind: "bad" as const, msg: "The redirect address is not registered for this client." };
  const state = str("state").slice(0, 500);
  const fail = (error: string) => ({ kind: "redirect" as const, url: redirectWith(redirect, { error, state: state || undefined, iss: undefined }) });
  if (str("response_type") && str("response_type") !== "code") return fail("unsupported_response_type");
  const method = str("code_challenge_method");
  if (method && method !== "S256") return fail("invalid_request");
  if (!isValidChallenge(str("code_challenge"))) return fail("invalid_request");
  const scope = parseScope(str("scope"));
  if (!scope.ok) return fail("invalid_scope");
  const allowed = project.settings.tools.some(t => WRITE_MCP_TOOLS.includes(t)) ? scope.scopes : scope.scopes.filter(s => s !== "data:write");
  return { kind: "ok" as const, client, redirect, state, params: { client_id: clientId, redirect_uri: redirect, code_challenge: str("code_challenge"), state, scope: allowed.join(" ") }, scopes: allowed };
}

export function registerMcpOauthRoutes(app: Express) {
  const form = express.urlencoded({ extended: false, limit: "8kb" });
  const json = express.json({ limit: "16kb" });
  app.options(["/.well-known/oauth-protected-resource/share/:slug/mcp", "/.well-known/oauth-authorization-server/share/:slug", "/share/:slug/oauth/register", "/share/:slug/oauth/token"], (_req, res) => { cors(res); res.status(204).end(); });

  app.get("/.well-known/oauth-protected-resource/share/:slug/mcp", async (req, res) => {
    cors(res);
    const p = await loadOauthProject(String(req.params.slug));
    if (!p) return void res.status(404).json({ error: "not_found" });
    const o = origin(req);
    res.setHeader("Cache-Control", "public, max-age=300");
    res.json({ resource: `${o}/share/${p.slug}/mcp`, authorization_servers: [issuer(o, p.slug)], scopes_supported: ["data:read", "data:write"], bearer_methods_supported: ["header"], resource_name: p.name });
  });
  app.get("/.well-known/oauth-authorization-server/share/:slug", async (req, res) => {
    cors(res);
    const p = await loadOauthProject(String(req.params.slug));
    if (!p) return void res.status(404).json({ error: "not_found" });
    const base = issuer(origin(req), p.slug);
    res.setHeader("Cache-Control", "public, max-age=300");
    res.json({
      issuer: base, authorization_endpoint: `${base}/oauth/authorize`, token_endpoint: `${base}/oauth/token`, registration_endpoint: `${base}/oauth/register`,
      response_types_supported: ["code"], grant_types_supported: ["authorization_code", "refresh_token"], code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"], scopes_supported: ["data:read", "data:write"], authorization_response_iss_parameter_supported: true,
    });
  });

  app.post("/share/:slug/oauth/register", json, async (req, res) => {
    cors(res);
    try {
      const rl = await sharedRateHit(`oauth:reg:${clientIp(req)}`, 10, 60 * 60_000);
      if (!rl.ok) { res.setHeader("Retry-After", String(rl.retryAfterSec)); return oauthError(res, 429, "slow_down", "Too many registrations."); }
      const p = await loadOauthProject(String(req.params.slug));
      if (!p) return oauthError(res, 404, "not_found", "OAuth is not enabled for this project.");
      const uris = Array.isArray(req.body?.redirect_uris) ? (req.body.redirect_uris as unknown[]) : [];
      const valid = uris.map(validateRedirectUri);
      if (!uris.length || uris.length > 5 || valid.some(v => !v)) return oauthError(res, 400, "invalid_redirect_uri", "Provide 1-5 https (or loopback http) redirect URIs.");
      const db = await getDb();
      if (!db) return oauthError(res, 500, "server_error", "Unavailable.");
      const [{ n }] = await db.select({ n: count() }).from(mcpOauthClients).where(eq(mcpOauthClients.projectId, p.id));
      if (n >= MAX_CLIENTS_PER_PROJECT) return oauthError(res, 429, "slow_down", "Client limit reached for this project.");
      const clientId = newSecret(18);
      const name = clientName(req.body?.client_name);
      await db.insert(mcpOauthClients).values({ clientId, projectId: p.id, name, redirectUris: valid as string[] });
      res.setHeader("Cache-Control", "no-store");
      res.status(201).json({ client_id: clientId, client_name: name, redirect_uris: valid, grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none" });
    } catch (e) { console.error("[mcp-oauth] register", e instanceof Error ? e.message : e); oauthError(res, 500, "server_error", "Unavailable."); }
  });

  app.get("/share/:slug/oauth/authorize", async (req, res) => {
    secure(res);
    try {
      const p = await loadOauthProject(String(req.params.slug));
      if (!p) return errorPage(res, 404, "Sign-in for AI assistants is not enabled for this project.");
      const r = await readAuthParams(req.query as Record<string, unknown>, p);
      if (r.kind === "bad") return errorPage(res, 400, r.msg);
      if (r.kind === "redirect") return void res.redirect(302, r.url);
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.send(page(req, { project: p, client: r.client.name, host: new URL(r.redirect).host, params: r.params, scopes: r.scopes, slug: p.slug, origin: origin(req) }));
    } catch (e) { console.error("[mcp-oauth] authorize", e instanceof Error ? e.message : e); errorPage(res, 500, "Something went wrong."); }
  });

  app.post("/share/:slug/oauth/authorize", form, async (req, res) => {
    secure(res);
    try {
      const p = await loadOauthProject(String(req.params.slug));
      if (!p) return errorPage(res, 404, "Sign-in for AI assistants is not enabled for this project.");
      const r = await readAuthParams(req.body as Record<string, unknown>, p);
      if (r.kind === "bad") return errorPage(res, 400, r.msg);
      if (r.kind === "redirect") return void res.redirect(303, r.url);
      const iss = issuer(origin(req), p.slug);
      if (req.body?.action === "deny") return void res.redirect(303, redirectWith(r.redirect, { error: "access_denied", state: r.state || undefined, iss }));
      const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase().slice(0, 200) : "";
      const password = typeof req.body?.password === "string" ? req.body.password.slice(0, 200) : "";
      const show = (error: string, status = 401) => { res.status(status).setHeader("Content-Type", "text/html; charset=utf-8"); res.send(page(req, { project: p, client: r.client.name, host: new URL(r.redirect).host, params: r.params, scopes: r.scopes, slug: p.slug, origin: origin(req), error, email })); };
      const ip = await sharedRateHit(`oauth:login:ip:${clientIp(req)}`, 10);
      const acct = await sharedRateHit(`oauth:login:${p.id}:${email}`, 6);
      if (!ip.ok || !acct.ok) { res.setHeader("Retry-After", String(Math.max(ip.retryAfterSec, acct.retryAfterSec))); return show("Too many attempts. Wait a minute and try again.", 429); }
      const db = await getDb();
      if (!db) return errorPage(res, 500, "Unavailable.");
      const [user] = email ? await db.select().from(appUsers).where(and(eq(appUsers.projectId, p.id), eq(appUsers.email, email))).limit(1) : [];
      dummy ??= hashPassword("amplify-dummy-password");
      const valid = await verifyPassword(password, user?.passwordHash ?? (await dummy));
      if (!user || !valid) return show("Wrong email or password.");
      if (user.disabled) return show("This account has been disabled.", 403);
      const code = newSecret();
      await db.insert(mcpOauthGrants).values({
        projectId: p.id, clientId: r.client.clientId, appUserId: user.id, scope: r.scopes.join(" "), redirectUri: r.redirect,
        codeHash: sha256Hex(code), codeChallenge: r.params.code_challenge, codeExpiresAt: new Date(Date.now() + CODE_TTL_MS),
      });
      res.redirect(303, redirectWith(r.redirect, { code, state: r.state || undefined, iss }));
    } catch (e) { console.error("[mcp-oauth] consent", e instanceof Error ? e.message : e); errorPage(res, 500, "Something went wrong."); }
  });

  app.post("/share/:slug/oauth/token", form, json, async (req, res) => {
    cors(res);
    try {
      const rl = await sharedRateHit(`oauth:token:${clientIp(req)}`, 60);
      if (!rl.ok) { res.setHeader("Retry-After", String(rl.retryAfterSec)); return oauthError(res, 429, "slow_down", "Too many requests."); }
      const p = await loadOauthProject(String(req.params.slug));
      if (!p) return oauthError(res, 404, "invalid_request", "OAuth is not enabled for this project.");
      const db = await getDb();
      if (!db) return oauthError(res, 500, "server_error", "Unavailable.");
      const b = (req.body ?? {}) as Record<string, unknown>;
      const s = (k: string) => (typeof b[k] === "string" ? (b[k] as string) : "");
      const issue = async (grantId: number, scope: string) => {
        const access = newSecret(), refresh = newSecret();
        await db.update(mcpOauthGrants).set({
          codeHash: null, codeChallenge: null, codeExpiresAt: null, accessHash: sha256Hex(access), accessExpiresAt: new Date(Date.now() + ACCESS_TTL_MS),
          refreshHash: sha256Hex(refresh), refreshExpiresAt: new Date(Date.now() + REFRESH_TTL_MS),
        }).where(eq(mcpOauthGrants.id, grantId));
        res.setHeader("Cache-Control", "no-store"); res.setHeader("Pragma", "no-cache");
        res.json({ access_token: access, token_type: "Bearer", expires_in: ACCESS_TTL_MS / 1000, refresh_token: refresh, scope });
      };
      if (s("grant_type") === "authorization_code") {
        if (!/^[A-Za-z0-9_-]{20,200}$/.test(s("code"))) return oauthError(res, 400, "invalid_grant", "Invalid code.");
        // Single use: clear the code in the same statement that selects it.
        const [g] = await db.update(mcpOauthGrants).set({ codeHash: null }).where(and(eq(mcpOauthGrants.codeHash, sha256Hex(s("code"))), eq(mcpOauthGrants.projectId, p.id), gt(mcpOauthGrants.codeExpiresAt, new Date()))).returning();
        if (!g || g.clientId !== s("client_id") || g.redirectUri !== s("redirect_uri") || !verifyPkce(s("code_verifier"), g.codeChallenge)) {
          if (g) await db.delete(mcpOauthGrants).where(eq(mcpOauthGrants.id, g.id));
          return oauthError(res, 400, "invalid_grant", "Code, client, redirect URI or PKCE verifier does not match.");
        }
        return await issue(g.id, g.scope);
      }
      if (s("grant_type") === "refresh_token") {
        if (!/^[A-Za-z0-9_-]{20,200}$/.test(s("refresh_token"))) return oauthError(res, 400, "invalid_grant", "Invalid refresh token.");
        const [g] = await db.select().from(mcpOauthGrants).where(and(eq(mcpOauthGrants.refreshHash, sha256Hex(s("refresh_token"))), eq(mcpOauthGrants.projectId, p.id), isNull(mcpOauthGrants.codeHash))).limit(1);
        if (!g?.refreshExpiresAt || g.refreshExpiresAt.getTime() <= Date.now() || g.clientId !== s("client_id")) return oauthError(res, 400, "invalid_grant", "Refresh token is invalid or expired.");
        const [u] = await db.select({ disabled: appUsers.disabled }).from(appUsers).where(eq(appUsers.id, g.appUserId)).limit(1);
        if (!u || u.disabled) return oauthError(res, 400, "invalid_grant", "Account unavailable.");
        return await issue(g.id, g.scope);
      }
      return oauthError(res, 400, "unsupported_grant_type", "Use authorization_code or refresh_token.");
    } catch (e) { console.error("[mcp-oauth] token", e instanceof Error ? e.message : e); oauthError(res, 500, "server_error", "Unavailable."); }
  });
}
let dummy: Promise<string> | null = null;
export { hasScope };
