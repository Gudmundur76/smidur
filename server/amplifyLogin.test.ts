import { createHash } from "node:crypto";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { inArray } from "drizzle-orm";
import express, { type Express } from "express";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { COOKIE_NAME } from "@shared/const";
import { users as usersTable, type InsertUser, type User } from "../drizzle/schema";
import { loginAccess, registerAmplifyLogin } from "./_core/amplifyLogin";
import { sdk } from "./_core/sdk";

const PUBLIC = "https://trial.example";
const listen = (app: Express) => new Promise<{ server: Server; url: string }>(resolve => {
  const server = app.listen(0, "127.0.0.1", () => resolve({ server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` }));
});

/** A stand-in for app.amplify.is: app registration, a token endpoint that checks PKCE, and the get_account tool. */
const builder = { account: { id: "usr_1", email: "anna@example.is" }, challenge: "", registered: [] as Array<Record<string, unknown>>, revoked: [] as string[], codes: 0 };
function builderApp() {
  const app = express();
  app.post("/oauth/register", express.json(), (req, res) => {
    builder.registered.push(req.body);
    res.status(201).json({ client_id: "client-1" });
  });
  app.post("/oauth/token", express.urlencoded({ extended: false }), (req, res) => {
    if (!req.body.grant_type) {
      builder.revoked.push(req.body.token);
      return void res.status(200).end();
    }
    builder.codes += 1;
    const proof = createHash("sha256").update(String(req.body.code_verifier)).digest("base64url");
    const valid = req.body.code === "good-code" && req.body.client_id === "client-1" && req.body.redirect_uri === `${PUBLIC}/api/login/callback` && proof === builder.challenge;
    if (!valid) return void res.status(400).json({ error: "invalid_grant" });
    res.json({ access_token: "access-1", refresh_token: "refresh-1", token_type: "bearer", expires_in: 3600 });
  });
  app.all("/mcp", express.json(), async (req, res) => {
    if (req.headers.authorization !== "Bearer access-1") return void res.status(401).json({ error: "invalid_token" });
    if (req.method !== "POST") return void res.status(405).end();
    const server = new McpServer({ name: "builder", version: "1.0.0" });
    server.registerTool("get_account", { description: "Who this connection acts as", inputSchema: {} }, async () => ({ content: [{ type: "text" as const, text: JSON.stringify({ user: builder.account, creditBalance: 5 }) }] }));
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  });
  return app;
}

describe("sign-in through app.amplify.is", () => {
  const servers: Server[] = [];
  const existing = new Map<string, Partial<User>>();
  const saved: InsertUser[] = [];
  const users = {
    getUserByEmail: async (email: string) => existing.get(email) as User | undefined,
    upsertUser: async (user: InsertUser) => void saved.push(user),
  };
  let site = "";

  beforeAll(async () => {
    const issuer = await listen(builderApp());
    vi.stubEnv("MANUS_JWT_SECRET", "test-secret-that-is-long-enough");
    vi.stubEnv("MANUS_PROJECT_ID", "test-project");
    vi.stubEnv("AMPLIFY_PUBLIC_ORIGIN", PUBLIC);
    vi.stubEnv("AMPLIFY_LOGIN_ISSUER", issuer.url);
    const app = express();
    registerAmplifyLogin(app, users);
    const own = await listen(app);
    site = own.url;
    servers.push(issuer.server, own.server);
  });
  afterAll(() => {
    vi.unstubAllEnvs();
    for (const server of servers) server.close();
  });
  beforeEach(() => {
    vi.stubEnv("AMPLIFY_LOGIN_EMAILS", "anna@example.is");
    builder.account = { id: "usr_1", email: "anna@example.is" };
    Object.assign(builder, { revoked: [], codes: 0 });
    existing.clear();
    saved.length = 0;
  });

  /** What a browser gets from "Sign in", up to the builder's own page. */
  async function start(returnTo = "/stofa?x=1") {
    const res = await fetch(`${site}/api/login?returnTo=${encodeURIComponent(returnTo)}`, { redirect: "manual" });
    const url = new URL(res.headers.get("location")!);
    builder.challenge = url.searchParams.get("code_challenge")!;
    const setCookie = res.headers.getSetCookie()[0];
    return { url, setCookie, cookie: setCookie.split(";")[0], state: url.searchParams.get("state")! };
  }
  const finish = (cookie: string, query: Record<string, string>) =>
    fetch(`${site}/api/login/callback?${new URLSearchParams(query)}`, { redirect: "manual", headers: { cookie } });
  async function signIn(returnTo?: string) {
    const { cookie, state } = await start(returnTo);
    const res = await finish(cookie, { code: "good-code", state, iss: process.env.AMPLIFY_LOGIN_ISSUER! });
    const session = res.headers.getSetCookie().find(value => value.startsWith(`${COOKIE_NAME}=`))?.split(";")[0].slice(COOKIE_NAME.length + 1);
    return { res, openId: session ? (await sdk.verifySession(session))?.openId : undefined };
  }

  it("sends the browser to the builder and ties the login to that browser", async () => {
    const { url, setCookie } = await start();
    await start();
    expect(url.origin + url.pathname).toBe(`${process.env.AMPLIFY_LOGIN_ISSUER}/oauth/authorize`);
    expect(Object.fromEntries(url.searchParams)).toMatchObject({ response_type: "code", client_id: "client-1", redirect_uri: `${PUBLIC}/api/login/callback`, scope: "read", code_challenge_method: "S256" });
    expect(setCookie).toMatch(/^__Host-amplify_login=/);
    for (const flag of ["HttpOnly", "Secure", "SameSite=Lax", "Path=/"]) expect(setCookie).toContain(flag);
    // One registration serves every login of this process.
    expect(builder.registered).toHaveLength(1);
    expect(builder.registered[0]).toMatchObject({ redirect_uris: [`${PUBLIC}/api/login/callback`], token_endpoint_auth_method: "none" });
  });

  it("gives somebody new an account of their own and ends the connection to the builder", async () => {
    const { res, openId } = await signIn();
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/stofa?x=1");
    expect(openId).toBe("am_usr_1");
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ openId: "am_usr_1", email: "anna@example.is", loginMethod: "amplify" });
    await vi.waitFor(() => expect(builder.revoked).toEqual(["refresh-1"]));
  });

  it("opens the existing account that the list points to and leaves its details alone", async () => {
    existing.set("old@example.com", { openId: "owner-1", name: "Anna" });
    vi.stubEnv("AMPLIFY_LOGIN_EMAILS", "jon@example.is, Anna@example.is = old@example.com");
    expect((await signIn()).openId).toBe("owner-1");
    expect(saved).toHaveLength(1);
    expect(Object.keys(saved[0]).sort()).toEqual(["lastSignedIn", "openId"]);
  });

  it("fails instead of making a second account when the address after = is not found", async () => {
    vi.stubEnv("AMPLIFY_LOGIN_EMAILS", "anna@example.is=typo@example.com");
    const { res, openId } = await signIn();
    expect([res.status, openId, saved.length]).toEqual([502, undefined, 0]);
  });

  it("does not open an existing account for an address that only * lets in", async () => {
    existing.set("anna@example.is", { openId: "owner-1", name: "Anna" });
    vi.stubEnv("AMPLIFY_LOGIN_EMAILS", "*");
    expect((await signIn()).openId).toBe("am_usr_1");
  });

  it("turns away everybody who is not listed", async () => {
    builder.account = { id: "usr_2", email: "<b>x@example.is" };
    const { res, openId } = await signIn();
    expect([res.status, openId, saved.length]).toEqual([403, undefined, 0]);
    expect(await res.text()).toContain("&lt;b&gt;x@example.is");
  });

  it("rejects a callback that this browser did not start", async () => {
    const { cookie, state } = await start();
    const good = { code: "good-code", state };
    const attempts = [finish("", good), finish(`${cookie}x`, good), finish(cookie, { ...good, state: "other" }), finish(cookie, { ...good, iss: "https://evil.example" })];
    expect((await Promise.all(attempts)).map(res => res.status)).toEqual([403, 403, 403, 403]);
    expect(builder.codes).toBe(0);
  });

  it("goes back to the front page when the person says no, and never to another site", async () => {
    const { cookie, state } = await start();
    const denied = await finish(cookie, { error: "access_denied", state });
    expect([denied.status, denied.headers.get("location")]).toEqual([302, "/"]);
    expect((await signIn("//evil.example/x")).res.headers.get("location")).toBe("/");
  });

  it("does not exist on Manus, where the issuer is not set", async () => {
    vi.stubEnv("AMPLIFY_LOGIN_ISSUER", "");
    const app = express();
    registerAmplifyLogin(app, users);
    const { server, url } = await listen(app);
    expect((await fetch(`${url}/api/login`, { redirect: "manual" })).status).toBe(404);
    server.close();
  });
});

describe("AMPLIFY_LOGIN_EMAILS", () => {
  it("lets nobody in while it is empty", () => {
    expect(loginAccess("anna@example.is", "")).toBeNull();
    expect(loginAccess("", "")).toBeNull();
  });
  it("matches whole addresses in any case", () => {
    expect(loginAccess("Anna@Example.is", "anna@example.is")).toEqual({ accountEmail: "anna@example.is" });
    expect(loginAccess("nna@example.is", "anna@example.is")).toBeNull();
    expect(loginAccess("old@example.com", "anna@example.is=old@example.com")).toBeNull();
  });
  it("only names an existing account for listed addresses", () => {
    expect(loginAccess("anna@example.is", "*, anna@example.is=old@example.com")).toEqual({ accountEmail: "old@example.com" });
    expect(loginAccess("jon@example.is", "*, anna@example.is=old@example.com")).toEqual({ accountEmail: null });
    expect(loginAccess("", "*")).toEqual({ accountEmail: null });
  });
});

/** Adds four throwaway accounts and removes them again. Skipped when there is no database, like the other database tests. */
describe.skipIf(!process.env.DATABASE_URL && !process.env.AMPLIFY_DATABASE_URL)("the account that an address opens (real database)", () => {
  const run = Date.now().toString(36);
  const openIds = ["partner", "first", "second", "similar"].map(name => `zz-mail-${name}-${run}`);

  afterAll(async () => {
    const { getDb } = await import("./db");
    await (await getDb())!.delete(usersTable).where(inArray(usersTable.openId, openIds));
  });

  it("is the oldest one with exactly that address in any case, and never one inside a partner's builder", async () => {
    const { getDb, getUserByEmail } = await import("./db");
    const [partner, first, second, similar] = openIds;
    await (await getDb())!.insert(usersTable).values([
      { openId: partner, email: `zz-${run}@example.is`, tenantId: 1 },
      { openId: first, email: `ZZ-${run}@Example.is` },
      { openId: second, email: `zz-${run}@example.is` },
      { openId: similar, email: `x-zz-${run}@example.is` },
    ]);
    expect((await getUserByEmail(` zz-${run}@EXAMPLE.is`))?.openId).toBe(first);
    expect(await getUserByEmail(`zz-${run}@example`)).toBeUndefined();
  });
});
