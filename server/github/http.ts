import type { Express, Request, Response } from "express";
import { parse as parseCookieHeader } from "cookie";
import { safeReturnPath } from "../../shared/social";
import { createContext } from "../_core/context";
import { getSessionCookieOptions } from "../_core/cookies";
import { PREVIEW_HOST, configuredOrigins, parseOrigin } from "../_core/origin";
import { exchangeGithubCode, GithubClient, githubAuthorizeUrl, githubOAuthConfig } from "./client";
import { claimGithubOauthState, saveGithubConnection, saveGithubOauthState } from "./store";
import { githubReturnPath } from "./service";
import { isSameOriginStart, requestOrigin } from "../social/http";
import { newOauthState } from "../social/crypto";

export const GITHUB_STATE_COOKIE = "amp_github_state";
const COOKIE_PATH = "/api/github";
export const GITHUB_CALLBACK_PATH = `${COOKIE_PATH}/callback`;
type Outcome = "connected" | "error" | "cancelled" | "not-configured";
function withOutcome(path: string, outcome: Outcome) {
  const safe = safeReturnPath(path);
  return `${safe}${safe.includes("?") ? "&" : "?"}github=${outcome}`;
}
async function sessionUser(req: Request, res: Response) {
  const ctx = await createContext({ req, res } as Parameters<typeof createContext>[0]);
  return ctx.user ?? null;
}
function callbackUriFor(origin: string | null, env: NodeJS.ProcessEnv = process.env) {
  if (!origin) return null;
  const parsed = parseOrigin(origin);
  if (!parsed) return null;
  const production = env.NODE_ENV === "production";
  const trusted = configuredOrigins(env).has(parsed.origin)
    || (!production && (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1" || (parsed.url.protocol === "https:" && PREVIEW_HOST.test(parsed.hostname))));
  return trusted ? `${parsed.origin}${GITHUB_CALLBACK_PATH}` : null;
}
export function registerGithubRoutes(app: Express) {
  app.get(`${COOKIE_PATH}/start`, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const returnPath = githubReturnPath(typeof req.query.return === "string" ? req.query.return : undefined);
    const origin = requestOrigin(req);
    const config = githubOAuthConfig();
    if (!config || !isSameOriginStart(req, origin)) return res.redirect(302, withOutcome(returnPath, !config ? "not-configured" : "error"));
    const redirectUri = callbackUriFor(origin);
    if (!redirectUri) return res.redirect(302, withOutcome(returnPath, "error"));
    try {
      const user = await sessionUser(req, res);
      if (!user) return res.redirect(302, withOutcome(returnPath, "error"));
      const state = newOauthState();
      await saveGithubOauthState({ ownerOpenId: user.openId, state, returnPath, expiresAt: new Date(Date.now() + 10 * 60 * 1000) });
      res.cookie(GITHUB_STATE_COOKIE, state, { ...getSessionCookieOptions(req), path: COOKIE_PATH, maxAge: 10 * 60 * 1000 });
      return res.redirect(302, githubAuthorizeUrl(config, redirectUri, state));
    } catch (error) {
      console.error("[GitHub] OAuth start failed", error instanceof Error ? error.message : error);
      return res.redirect(302, withOutcome(returnPath, "error"));
    }
  });
  app.get(GITHUB_CALLBACK_PATH, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    const cookieState = parseCookieHeader(req.headers.cookie ?? "")[GITHUB_STATE_COOKIE];
    res.clearCookie(GITHUB_STATE_COOKIE, { ...getSessionCookieOptions(req), path: COOKIE_PATH });
    try {
      const user = await sessionUser(req, res);
      if (!user || !cookieState) return res.redirect(302, withOutcome("/", "error"));
      const claimed = await claimGithubOauthState({ state: cookieState, ownerOpenId: user.openId });
      if (!claimed) return res.redirect(302, withOutcome("/", "error"));
      const origin = requestOrigin(req);
      const redirectUri = callbackUriFor(origin);
      const config = githubOAuthConfig();
      if (!config || !redirectUri || typeof req.query.code !== "string") {
        return res.redirect(302, withOutcome(claimed.returnPath, req.query.error === "access_denied" ? "cancelled" : "error"));
      }
      const exchanged = await exchangeGithubCode(config, req.query.code, redirectUri);
      const githubUser = await new GithubClient(exchanged.token).me();
      await saveGithubConnection({ ownerOpenId: user.openId, githubUserId: String(githubUser.id), githubLogin: githubUser.login, token: exchanged.token, scopes: exchanged.scopes });
      return res.redirect(302, withOutcome(claimed.returnPath, "connected"));
    } catch (error) {
      console.error("[GitHub] OAuth callback failed", error instanceof Error ? error.message : error);
      return res.redirect(302, withOutcome("/", "error"));
    }
  });
}
