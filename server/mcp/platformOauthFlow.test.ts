/**
 * End-to-end test of the Amplify platform MCP: OAuth 2.1 (DCR + PKCE + consent + refresh) and the read / build tools.
 * It starts the real routes on a random port and uses the real database with a throwaway user, which it removes afterwards.
 * It never spends credits (the test user has none) and never starts a build.
 * Skipped automatically when there is no database or MANUS_JWT_SECRET is not set. Force a skip with OAUTH_E2E=off.
 */
import { createHash, randomBytes } from "node:crypto";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { COOKIE_NAME } from "@shared/const";

const enabled = !!(process.env.DATABASE_URL || process.env.AMPLIFY_DATABASE_URL) && !!process.env.MANUS_JWT_SECRET && process.env.OAUTH_E2E !== "off";
const REDIR = "https://client.example/cb";
const OPENID = `zz-oauth-e2e-${randomBytes(4).toString("hex")}`;
/** Each run pretends to be a different client IP (TEST-NET-3), so the shared per-IP rate limits never carry over between runs. */
const TEST_IP = `203.0.113.${1 + Math.floor(Math.random() * 254)}`;
const f = (url: string, init: RequestInit = {}) => fetch(url, { ...init, headers: { ...(init.headers as Record<string, string> | undefined), "x-forwarded-for": TEST_IP } });
const NAME = `zz-e2e-${randomBytes(3).toString("hex")}`;

describe.skipIf(!enabled)("platform MCP: OAuth flow and tools (live routes, throwaway user)", { timeout: 60_000 }, () => {
  let server: Server;
  let B = "";
  let cookie = "";
  let clientId = "";
  const verifier = randomBytes(40).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");

  const post = (path: string, body: Record<string, string>, withCookie = false) =>
    f(B + path, { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded", ...(withCookie ? { cookie } : {}) }, body: new URLSearchParams(body) });
  const authorize = (o: Record<string, string> = {}, withCookie = false) =>
    f(`${B}/oauth/authorize?${new URLSearchParams({ response_type: "code", client_id: clientId, redirect_uri: REDIR, code_challenge: challenge, code_challenge_method: "S256", state: "st1", scope: "amplify:read", ...o })}`, { redirect: "manual", headers: withCookie ? { cookie } : {} });
  const token = (o: Record<string, string>) => post("/oauth/token", { client_id: clientId, ...o });
  const rpc = (accessToken: string | null, method = "tools/list") =>
    f(`${B}/api/mcp`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...(accessToken ? { authorization: `Bearer ${accessToken}` } : {}) }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method }) });
  /** Runs authorize -> consent -> approve and returns the authorization code. */
  async function approve(scope: string) {
    const start = await authorize({ scope });
    const pid = new URL(start.headers.get("location")!, B).searchParams.get("pid")!;
    const page = await (await f(`${B}/oauth/authorize?pid=${pid}`, { headers: { cookie } })).text();
    const csrf = /name="csrf" value="([^"]+)"/.exec(page)![1];
    const res = await post("/oauth/authorize", { pid, csrf, action: "approve" }, true);
    expect(res.status).toBe(303);
    const u = new URL(res.headers.get("location")!);
    expect(u.searchParams.get("state")).toBe("st1");
    return { code: u.searchParams.get("code")!, pid, csrf };
  }
  async function exchange(code: string) {
    const r = await token({ grant_type: "authorization_code", code, redirect_uri: REDIR, code_verifier: verifier });
    return { status: r.status, body: await r.json() as Record<string, string> };
  }
  async function connect(accessToken: string) {
    const c = new Client({ name: "e2e", version: "1" });
    await c.connect(new StreamableHTTPClientTransport(new URL(`${B}/api/mcp`), { requestInit: { headers: { authorization: `Bearer ${accessToken}`, "x-forwarded-for": TEST_IP } } }));
    return c;
  }
  /** Safety guard: refuse to call a spending tool unless the throwaway user provably has 0 credits. */
  async function requireZeroCredits(c: Client) {
    const p = JSON.parse(text(await c.callTool({ name: "amplify_create_project", arguments: { description: "A tiny quiz game about Iceland with two questions only.", kind: "game" } })));
    if (p.yourCreditBalance !== 0) throw new Error(`Refusing to run: test user has ${p.yourCreditBalance} credits`);
  }
  const text = (r: unknown) => ((r as { content: Array<{ text: string }> }).content[0]?.text ?? "");

  beforeAll(async () => {
    const { registerMcpRoutes } = await import("./server");
    const { registerPlatformOauthRoutes } = await import("./platformOauth");
    const { registerProjectMcpRoutes } = await import("./projectMcp");
    const { upsertUser, getCreditBalance, getDb } = await import("../db");
    const { creditsLedger } = await import("../../drizzle/schema");
    const { sdk } = await import("../_core/sdk");
    await upsertUser({ openId: OPENID, name: "OAuth E2E", email: null, loginMethod: "dev", lastSignedIn: new Date() });
    // New users get starter credits; remove them so a "confirm" build call can never spend real money.
    const starter = await getCreditBalance(OPENID);
    if (starter > 0) await (await getDb())!.insert(creditsLedger).values({ ownerOpenId: OPENID, amount: -starter, idempotencyKey: `e2e-drain:${OPENID}`, reason: "e2e test: drain starter credits" });
    expect(await getCreditBalance(OPENID)).toBe(0);
    cookie = `${COOKIE_NAME}=${await sdk.createSessionToken(OPENID, { name: "OAuth E2E", expiresInMs: 3_600_000 })}`;
    const app = express();
    app.set("trust proxy", true);
    registerMcpRoutes(app);
    registerPlatformOauthRoutes(app);
    registerProjectMcpRoutes(app);
    await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", resolve); });
    B = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }, 60_000);

  afterAll(async () => {
    await new Promise<void>(resolve => (server ? server.close(() => resolve()) : resolve()));
    const { getDb } = await import("../db");
    const { apiTokens, platformOauthGrants, mcpOauthClients, users } = await import("../../drizzle/schema");
    const db = await getDb();
    if (!db) return;
    await db.delete(apiTokens).where(eq(apiTokens.userOpenId, OPENID));
    await db.delete(platformOauthGrants).where(eq(platformOauthGrants.userOpenId, OPENID));
    if (clientId) await db.delete(mcpOauthClients).where(inArray(mcpOauthClients.clientId, [clientId]));
    await db.delete(users).where(eq(users.openId, OPENID));
  }, 60_000);

  it("advertises discovery metadata and a 401 that points at it", async () => {
    const meta = await (await f(`${B}/.well-known/oauth-authorization-server`)).json() as Record<string, unknown>;
    expect(meta.code_challenge_methods_supported).toEqual(["S256"]);
    expect(String(meta.registration_endpoint)).toMatch(/\/oauth\/register$/);
    const res = await f(`${B}/.well-known/oauth-protected-resource/api/mcp`);
    expect(res.status).toBe(200);
    const unauth = await rpc(null);
    expect(unauth.status).toBe(401);
    expect(unauth.headers.get("www-authenticate")).toContain("resource_metadata=");
    expect((await rpc("amp_not-a-real-token")).status).toBe(401);
  });

  it("describes OAuth (not only personal keys) in /.well-known/mcp.json", async () => {
    const card = await (await f(`${B}/.well-known/mcp.json`)).json() as { platform: { authentication: Record<string, unknown> } };
    const auth = card.platform.authentication;
    expect(auth.type).toBe("oauth2");
    expect(auth.pkce).toEqual(["S256"]);
    expect(String(auth.protected_resource_metadata)).toContain("/.well-known/oauth-protected-resource/api/mcp");
    expect(String(auth.dynamic_client_registration)).toMatch(/\/oauth\/register$/);
  });

  it("registers a client only with safe redirect URIs", async () => {
    const bad = await f(`${B}/oauth/register`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ client_name: NAME, redirect_uris: ["http://evil.example/cb"] }) });
    expect(bad.status).toBe(400);
    const ok = await f(`${B}/oauth/register`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ client_name: NAME, redirect_uris: [REDIR] }) });
    expect(ok.status).toBe(201);
    clientId = ((await ok.json()) as { client_id: string }).client_id;
    expect(clientId.length).toBeGreaterThan(15);
  });

  it("refuses unsafe authorize requests without redirecting to attacker URLs", async () => {
    const evil = await authorize({ redirect_uri: "https://evil.example/cb" });
    expect(evil.status).toBe(400);
    expect(evil.headers.get("location")).toBeNull();
    expect((await authorize({ client_id: "nonexistentclient123" })).status).toBe(400);
    expect((await authorize({ code_challenge_method: "plain" })).headers.get("location")).toContain("error=invalid_request");
    expect((await authorize({ scope: "data:write" })).headers.get("location")).toContain("error=invalid_scope");
  });

  it("requires a signed-in user and a bound CSRF token on the consent step", async () => {
    const start = await authorize();
    expect(start.status).toBe(302);
    const loc = start.headers.get("location")!;
    expect(loc).toContain("/oauth/connect?pid=");
    const pid = new URL(loc, B).searchParams.get("pid")!;
    const anon = await f(`${B}/oauth/authorize?pid=${pid}`, { redirect: "manual" });
    expect(anon.headers.get("location")).toContain("/oauth/connect");
    const page = await f(`${B}/oauth/authorize?pid=${pid}`, { headers: { cookie } });
    expect(page.status).toBe(200);
    expect(page.headers.get("x-frame-options")).toBe("DENY");
    const html = await page.text();
    expect(html).toContain(NAME);
    const csrf = /name="csrf" value="([^"]+)"/.exec(html)![1];
    expect((await post("/oauth/authorize", { pid, csrf, action: "approve" })).status).toBe(403);
    expect((await post("/oauth/authorize", { pid, csrf: "forged-token-forged-token", action: "approve" }, true)).status).toBe(403);
    const deny = await post("/oauth/authorize", { pid, csrf, action: "deny" }, true);
    expect(deny.headers.get("location")).toContain("error=access_denied");
    expect((await post("/oauth/authorize", { pid, csrf, action: "approve" }, true)).status).toBe(400);
  });

  it("rejects bad token exchanges: wrong verifier, burned code, wrong redirect, wrong client", async () => {
    const a = await approve("amplify:read");
    const wrong = await token({ grant_type: "authorization_code", code: a.code, redirect_uri: REDIR, code_verifier: randomBytes(40).toString("base64url") });
    expect(wrong.status).toBe(400);
    expect((await exchange(a.code)).status).toBe(400); // the code is burned after a failed attempt
    const b = await approve("amplify:read");
    expect((await token({ grant_type: "authorization_code", code: b.code, redirect_uri: "https://client.example/other", code_verifier: verifier })).status).toBe(400);
    const c = await approve("amplify:read");
    const other = await post("/oauth/token", { client_id: "someotherclient1234567", grant_type: "authorization_code", code: c.code, redirect_uri: REDIR, code_verifier: verifier });
    expect(other.status).toBe(400);
  });

  it("read scope: lists tools, reads projects, previews a build, but cannot build or publish", async () => {
    const { status, body } = await exchange((await approve("amplify:read")).code);
    expect(status).toBe(200);
    expect(body.scope).toBe("amplify:read");
    expect(body.access_token.startsWith("amp_")).toBe(true);
    const c = await connect(body.access_token);
    const names = (await c.listTools()).tools.map(t => t.name);
    for (const n of ["amplify_list_projects", "amplify_list_templates", "amplify_create_project", "amplify_publish_project", "amplify_get_project_status"]) expect(names).toContain(n);
    expect(JSON.parse(text(await c.callTool({ name: "amplify_list_projects", arguments: {} }))).total).toBe(0);
    expect(text(await c.callTool({ name: "amplify_list_templates", arguments: {} }))).toContain("template");
    const preview = JSON.parse(text(await c.callTool({ name: "amplify_create_project", arguments: { description: "A tiny quiz game about Iceland with two questions only.", kind: "game" } })));
    expect(preview.preview).toBe(true);
    expect(preview.started).toBe(false);
    await requireZeroCredits(c);
    const denied = await c.callTool({ name: "amplify_create_project", arguments: { description: "A tiny quiz game about Iceland with two questions only.", kind: "game", confirm: true } });
    expect((denied as { isError?: boolean }).isError).toBe(true);
    expect(text(denied)).toContain("read-only");
    const pub = await c.callTool({ name: "amplify_publish_project", arguments: { projectId: 2147483000, confirm: true } });
    expect((pub as { isError?: boolean }).isError).toBe(true);
    expect(text(pub)).not.toMatch(/published/i);
    await c.close();
  }, 60_000);

  it("rotates refresh tokens and kills the old pair", async () => {
    const t1 = (await exchange((await approve("amplify:read")).code)).body;
    const r = await token({ grant_type: "refresh_token", refresh_token: t1.refresh_token });
    expect(r.status).toBe(200);
    const t2 = await r.json() as Record<string, string>;
    expect(t2.refresh_token).not.toBe(t1.refresh_token);
    expect((await rpc(t1.access_token)).status).toBe(401);
    expect((await rpc(t2.access_token)).status).toBe(200);
    expect((await token({ grant_type: "refresh_token", refresh_token: t1.refresh_token })).status).toBe(400);
  });

  it("build scope passes the permission check (and stops at credits, spending nothing); revoking cuts access", async () => {
    const { body } = await exchange((await approve("amplify:build")).code);
    expect(body.scope).toBe("amplify:read amplify:build");
    const c = await connect(body.access_token);
    await requireZeroCredits(c);
    const res = await c.callTool({ name: "amplify_create_project", arguments: { description: "A tiny quiz game about Iceland with two questions only.", kind: "game", confirm: true } });
    expect((res as { isError?: boolean }).isError).toBe(true);
    expect(text(res)).not.toContain("started");
    expect(text(res)).toMatch(/Not enough credits/); // proves the scope check passed; the throwaway user has 0 credits
    expect(text(res)).not.toContain("read-only");
    await c.close();

    const { listOauthConnections, revokeOauthConnection } = await import("./platformOauth");
    const apps = await listOauthConnections(OPENID);
    expect(apps.length).toBeGreaterThan(0);
    expect(apps.every(a => a.name === NAME)).toBe(true);
    for (const a of apps) expect(await revokeOauthConnection(OPENID, a.id)).toBe(true);
    expect((await rpc(body.access_token)).status).toBe(401);
  }, 60_000);

  it("never lets another user revoke someone else's connection", async () => {
    const { revokeOauthConnection } = await import("./platformOauth");
    expect(await revokeOauthConnection("someone-else", 2147483000)).toBe(false);
  });
});
