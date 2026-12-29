/**
 * Sign-in with the account people already have on app.amplify.is, for hosting outside Manus where the Manus login
 * does not work. Active when AMPLIFY_LOGIN_ISSUER is set to that builder's address.
 *
 * It is an ordinary OAuth 2.1 login (authorization code + PKCE). The builder tells us who signed in, its token is
 * revoked at once, and the browser gets the same session cookie as every other login.
 *
 * AMPLIFY_LOGIN_EMAILS (comma separated) decides who gets in. Empty means nobody.
 *   anna@example.is                    signs in to the account that has this address here, or to a new one
 *   anna@example.is=old@example.com    signs in to the account that has old@example.com here
 *   *                                  everyone else gets in too, always with an account of their own
 * The builder lets people sign up before they confirm their address, so an address opens an existing account here
 * only when it is listed. List an address only if its owner already has an account on the builder.
 */
import { createHash, randomBytes } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { AMPLIFY_LOGIN_PATH, COOKIE_NAME, ONE_YEAR_MS } from "@shared/const";
import { parse as parseCookieHeader } from "cookie";
import type { Express, Request, Response } from "express";
import { z } from "zod";
import * as db from "../db";
import { escapeHtml } from "../mcp/oauthCore";
import { safeNextPath } from "../whiteLabel/http";
import { getSessionCookieOptions } from "./cookies";
import { publicOrigin, secureOrigin } from "./origin";
import { sdk } from "./sdk";
import { openToken, sealToken } from "./tokenSeal";

const APP_NAME = "Upprunalegi smiðurinn";
const CALLBACK_PATH = `${AMPLIFY_LOGIN_PATH}/callback`;
const LOGIN_COOKIE = "__Host-amplify_login";
const LOGIN_COOKIE_MS = 10 * 60_000;
const TIMEOUT_MS = 20_000;
/** The builder forgets an app nobody has used for 30 days, so a long-lived server registers again well before that. */
const REGISTRATION_MS = 14 * 24 * 60 * 60_000;

const redirectUri = () => `${publicOrigin()}${CALLBACK_PATH}`;
const pendingSchema = z.object({ state: z.string(), verifier: z.string(), clientId: z.string(), returnTo: z.string() });
const tokenSchema = z.object({ access_token: z.string(), refresh_token: z.string().optional() });
const accountSchema = z.object({ user: z.object({ id: z.string().regex(/^[\w-]{1,60}$/), email: z.string() }) });
type Account = z.infer<typeof accountSchema>["user"];
type Users = Pick<typeof db, "getUserByEmail" | "upsertUser">;

/** Null when this address may not sign in; otherwise the address of the account here that it may open, if any. */
export function loginAccess(email: string, list = process.env.AMPLIFY_LOGIN_EMAILS ?? ""): { accountEmail: string | null } | null {
  const wanted = email.trim().toLowerCase();
  const entries = list.toLowerCase().replace(/\s*=\s*/g, "=").split(/[\s,]+/).filter(Boolean).map(entry => entry.split("="));
  const listed = entries.find(([signInEmail]) => signInEmail === wanted && wanted.includes("@"));
  if (listed) return { accountEmail: listed[1] || wanted };
  return entries.some(([entry]) => entry === "*") ? { accountEmail: null } : null;
}

async function registerApp(issuer: string): Promise<string> {
  const response = await fetch(new URL("/oauth/register", issuer), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ client_name: APP_NAME, redirect_uris: [redirectUri()], grant_types: ["authorization_code"], response_types: ["code"], token_endpoint_auth_method: "none" }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`registration was refused (${response.status})`);
  return z.object({ client_id: z.string().min(1) }).parse(await response.json()).client_id;
}

let registration: { at: number; clientId: Promise<string> } | null = null;
function appClientId(issuer: string): Promise<string> {
  if (!registration || Date.now() - registration.at > REGISTRATION_MS) {
    const clientId = registerApp(issuer);
    registration = { at: Date.now(), clientId };
    clientId.catch(() => { registration = null; });
  }
  return registration.clientId;
}

const tokenRequest = (issuer: string, params: Record<string, string>) =>
  fetch(new URL("/oauth/token", issuer), { method: "POST", body: new URLSearchParams(params), signal: AbortSignal.timeout(TIMEOUT_MS) });

/** The builder's OAuth tokens only open its MCP endpoint, so asking who signed in is one tool call. */
async function accountOf(issuer: string, accessToken: string): Promise<Account> {
  const client = new Client({ name: APP_NAME, version: "1.0.0" });
  const giveUp = setTimeout(() => void client.close(), TIMEOUT_MS);
  try {
    await client.connect(new StreamableHTTPClientTransport(new URL("/mcp", issuer), { requestInit: { headers: { Authorization: `Bearer ${accessToken}` } } }));
    const result = await client.callTool({ name: "get_account", arguments: {} });
    const [first] = result.content as Array<{ text?: string }>;
    if (result.isError || !first?.text) throw new Error("get_account gave no answer");
    return accountSchema.parse(JSON.parse(first.text)).user;
  } finally {
    clearTimeout(giveUp);
    await client.close();
  }
}

async function signIn(users: Users, account: Account, accountEmail: string | null): Promise<{ openId: string; name: string }> {
  const lastSignedIn = new Date();
  const existing = accountEmail ? await users.getUserByEmail(accountEmail) : undefined;
  if (existing) {
    await users.upsertUser({ openId: existing.openId, lastSignedIn });
    return { openId: existing.openId, name: existing.name ?? "" };
  }
  if (accountEmail && accountEmail !== account.email.trim().toLowerCase()) throw new Error("no account here has the address listed after =");
  const user = { openId: `am_${account.id}`, name: account.email.split("@")[0] };
  await users.upsertUser({ ...user, email: account.email, loginMethod: "amplify", lastSignedIn });
  return user;
}

/** A page with one sentence and a way back. */
export function message(req: Request, res: Response, status: number, is: string, en: string) {
  const icelandic = /^is\b/i.test(req.get("accept-language") ?? "");
  res.setHeader("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'");
  res.status(status).type("html").send(`<!doctype html><html lang="${icelandic ? "is" : "en"}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Amplify</title>
<body style="font:16px/1.5 system-ui;background:#1E2B1F;color:#E8E1D1;padding:40px"><p>${escapeHtml(icelandic ? is : en)}</p><p><a style="color:#7FB7C9" href="/">${icelandic ? "Til baka" : "Back"}</a></p>`);
}
const failed = (req: Request, res: Response) => message(req, res, 502, "Innskráningin tókst ekki. Reyndu aftur eftir smástund.", "Sign-in failed. Please try again in a moment.");

function readPending(req: Request) {
  try {
    return pendingSchema.parse(JSON.parse(openToken(parseCookieHeader(req.headers.cookie ?? "")[LOGIN_COOKIE] ?? "", LOGIN_COOKIE)));
  } catch {
    return null;
  }
}

export function registerAmplifyLogin(app: Express, users: Users = db) {
  const issuer = secureOrigin(process.env.AMPLIFY_LOGIN_ISSUER);
  if (!issuer) return;

  app.get(AMPLIFY_LOGIN_PATH, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      const clientId = await appClientId(issuer);
      const state = randomBytes(24).toString("base64url");
      const verifier = randomBytes(32).toString("base64url");
      const pending = sealToken(JSON.stringify({ state, verifier, clientId, returnTo: safeNextPath(req.query.returnTo) }), LOGIN_COOKIE);
      // Lax: the browser must send it when the builder redirects back here.
      res.cookie(LOGIN_COOKIE, pending, { httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge: LOGIN_COOKIE_MS });
      const url = new URL("/oauth/authorize", issuer);
      url.search = new URLSearchParams({
        response_type: "code",
        client_id: clientId,
        redirect_uri: redirectUri(),
        scope: "read",
        state,
        code_challenge: createHash("sha256").update(verifier).digest("base64url"),
        code_challenge_method: "S256",
      }).toString();
      res.redirect(302, url.toString());
    } catch (error) {
      console.error("[Login] could not start", error instanceof Error ? error.message : "unknown error");
      failed(req, res);
    }
  });

  app.get(CALLBACK_PATH, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const query = (name: string) => (typeof req.query[name] === "string" ? (req.query[name] as string) : "");
    const pending = readPending(req);
    res.clearCookie(LOGIN_COOKIE, { httpOnly: true, secure: true, sameSite: "lax", path: "/" });
    if (!pending || query("state") !== pending.state || (query("iss") && query("iss") !== issuer)) {
      return void message(req, res, 403, "Innskráningin rann út. Reyndu aftur.", "This sign-in has expired. Please try again.");
    }
    // No code: the person pressed Deny on the builder's page.
    if (!query("code")) return void res.redirect(302, "/");
    try {
      const reply = await tokenRequest(issuer, { grant_type: "authorization_code", code: query("code"), redirect_uri: redirectUri(), client_id: pending.clientId, code_verifier: pending.verifier });
      if (!reply.ok) throw new Error(`the code was refused (${reply.status})`);
      const tokens = tokenSchema.parse(await reply.json());
      const account = await accountOf(issuer, tokens.access_token).finally(() => {
        // Only the identity was needed. Revoking the refresh token ends the whole connection.
        void tokenRequest(issuer, { token: tokens.refresh_token ?? tokens.access_token, client_id: pending.clientId }).catch(() => undefined);
      });
      const access = loginAccess(account.email);
      if (!access) {
        console.warn("[Login] refused: the address is not in AMPLIFY_LOGIN_EMAILS");
        return void message(req, res, 403, `Netfangið ${account.email} hefur ekki aðgang hér.`, `${account.email} does not have access here.`);
      }
      const user = await signIn(users, account, access.accountEmail);
      const session = await sdk.createSessionToken(user.openId, { name: user.name, expiresInMs: ONE_YEAR_MS });
      res.cookie(COOKIE_NAME, session, { ...getSessionCookieOptions(req), maxAge: ONE_YEAR_MS });
      res.redirect(302, pending.returnTo);
    } catch (error) {
      console.error("[Login] failed", error instanceof Error ? error.message : "unknown error");
      failed(req, res);
    }
  });
}
