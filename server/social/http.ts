/**
 * Phase 35 — Postiz OAuth consent routes.
 *
 * `/start` is opened by the signed-in user as a top-level window from Amplify; it stores a hashed
 * state server-side, puts the raw state in an HttpOnly cookie scoped to these routes and redirects
 * to Postiz. `/callback` requires that cookie, the stored state and the same signed-in user before
 * any token is exchanged, then returns to a same-site path with a short outcome flag.
 *
 * Session and state cookies are host-only, so the callback must land on the host the flow started
 * on. Unless POSTIZ_REDIRECT_URI pins one registered callback, the callback is derived from the
 * request host — but only for Amplify's exact production origins (and Preview/localhost outside
 * production). The same URI is sent in the authorization request and the token exchange.
 */
import type { Express, Request, Response } from "express";
import { parse as parseCookieHeader } from "cookie";
import { safeReturnPath } from "../../shared/social";
import { createContext } from "../_core/context";
import { getSessionCookieOptions } from "../_core/cookies";
import { PREVIEW_HOST, configuredOrigins, parseOrigin } from "../_core/origin";
import { ENV } from "../_core/env";
import { postizConfig, type PostizConfig } from "./postiz";
import { SocialError, beginOauth, completeOauth, type OauthOutcome } from "./service";

export const POSTIZ_STATE_COOKIE = "amp_postiz_state";
const COOKIE_PATH = "/api/social/postiz";
export const POSTIZ_CALLBACK_PATH = `${COOKIE_PATH}/callback`;

function withOutcome(path: string, outcome: OauthOutcome) {
  const safe = safeReturnPath(path);
  return `${safe}${safe.includes("?") ? "&" : "?"}postiz=${outcome}`;
}

async function sessionUser(req: Request, res: Response) {
  const ctx = await createContext({ req, res } as Parameters<typeof createContext>[0]);
  return ctx.user ?? null;
}

type RequestLike = { protocol?: string; get(name: string): string | undefined };

/** Public origin of the request as the browser sees it (proxy host first). */
export function requestOrigin(req: RequestLike) {
  const host = (req.get("x-forwarded-host") ?? req.get("host") ?? "").split(",")[0].trim().replace(/\.$/, "").toLowerCase();
  if (!host) return null;
  const hostname = host.replace(/:\d+$/, "");
  const local = hostname === "localhost" || hostname === "127.0.0.1";
  return parseOrigin(`${local ? req.protocol ?? "http" : "https"}://${host}`)?.origin ?? null;
}

/** Callback URI for a flow on `origin`; null when that origin may not receive a Postiz callback. */
export function callbackUriFor(config: PostizConfig, origin: string | null, env: NodeJS.ProcessEnv = process.env) {
  if ((env.POSTIZ_REDIRECT_URI ?? "").trim()) {
    // A pinned callback only works for flows started on the same host (host-only cookies).
    return origin && parseOrigin(config.redirectUri)?.origin === origin ? config.redirectUri : null;
  }
  if (!origin) return null;
  const parsed = parseOrigin(origin);
  if (!parsed) return null;
  const production = env.NODE_ENV === "production";
  const trusted = configuredOrigins(env).has(parsed.origin)
    || (!production && (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1" || (parsed.url.protocol === "https:" && PREVIEW_HOST.test(parsed.hostname))));
  return trusted ? `${parsed.origin}${POSTIZ_CALLBACK_PATH}` : null;
}

/**
 * Fail-closed CSRF check for the GET that starts a consent: Fetch Metadata must say the request
 * came from Amplify itself (or was typed by the user); without Fetch Metadata the Referer must be
 * this exact origin. A cross-site link, form or image cannot start a flow.
 */
export function isSameOriginStart(req: RequestLike, origin: string | null) {
  const site = req.get("sec-fetch-site");
  if (site) return site === "same-origin" || site === "none";
  const referer = parseOrigin(req.get("referer") ?? "")?.origin ?? null;
  return Boolean(origin && referer && referer === origin);
}

export function registerSocialRoutes(app: Express) {
  app.get(`${COOKIE_PATH}/start`, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const returnPath = safeReturnPath(req.query.return);
    const origin = requestOrigin(req);
    if (!isSameOriginStart(req, origin)) return res.redirect(302, withOutcome(returnPath, "villa"));
    try {
      const user = await sessionUser(req, res);
      if (!user || !(user.role === "admin" || (ENV.ownerOpenId !== "" && user.openId === ENV.ownerOpenId))) return res.redirect(302, withOutcome(returnPath, "villa"));
      const config = postizConfig();
      const redirectUri = config ? callbackUriFor(config, origin) : null;
      if (config && !redirectUri) {
        console.warn("[Social] OAuth start refused: host cannot receive the Postiz callback");
        return res.redirect(302, withOutcome(returnPath, "villa"));
      }
      const { url, state } = await beginOauth(user.openId, returnPath, {}, redirectUri ?? undefined);
      res.cookie(POSTIZ_STATE_COOKIE, state, { ...getSessionCookieOptions(req), path: COOKIE_PATH, maxAge: 10 * 60 * 1000 });
      return res.redirect(302, url);
    } catch (error) {
      if (!(error instanceof SocialError)) console.error("[Social] OAuth start failed", error instanceof Error ? error.message : error);
      return res.redirect(302, withOutcome(returnPath, "villa"));
    }
  });

  app.get(POSTIZ_CALLBACK_PATH, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    const cookieState = parseCookieHeader(req.headers.cookie ?? "")[POSTIZ_STATE_COOKIE];
    res.clearCookie(POSTIZ_STATE_COOKIE, { ...getSessionCookieOptions(req), path: COOKIE_PATH });
    try {
      const user = await sessionUser(req, res);
      const config = postizConfig();
      const redirectUri = config ? callbackUriFor(config, requestOrigin(req)) : null;
      const result = await completeOauth({
        state: req.query.state,
        cookieState,
        code: req.query.code,
        error: req.query.error,
        sessionOpenId: user?.openId ?? null,
        redirectUri: redirectUri ?? undefined,
      });
      return res.redirect(302, withOutcome(result.returnPath, result.outcome));
    } catch (error) {
      console.error("[Social] OAuth callback failed", error instanceof Error ? error.message : error);
      return res.redirect(302, withOutcome("/", "villa"));
    }
  });
}
