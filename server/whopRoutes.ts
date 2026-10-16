/**
 * Phase 121 — Whop iframe identity. `POST /api/whop/session` verifies `x-whop-user-token`, creates or
 * refreshes the `wh_<id>` Amplify user and sets the normal session cookie. Gated by WHOP_ENABLED.
 * Payments (Phase 2) are NOT wired yet: this build never grants credits.
 */
import type { Express, Request, Response } from "express";
import { eq } from "drizzle-orm";
import { COOKIE_NAME } from "@shared/const";
import { parseWhopView } from "@shared/whop";
import { users } from "../drizzle/schema";
import { getSessionCookieOptions } from "./_core/cookies";
import { sdk } from "./_core/sdk";
import { getCreditBalance, getDb } from "./db";
import { verifyWhopUserToken, whopEnabled, whopTokenConfigFromEnv } from "./whopAuth";

const WHOP_SESSION_MS = 1000 * 60 * 60 * 24 * 7;

export async function whopSession(req: Request, res: Response) {
  if (!whopEnabled()) return res.status(404).json({ ok: false, error: "Not available." });
  const token = req.header("x-whop-user-token");
  const identity = await verifyWhopUserToken(token, await whopTokenConfigFromEnv());
  if (!identity) return res.status(401).json({ ok: false, error: "Open Amplify from inside Whop to sign in." });
  const view = parseWhopView(typeof req.body?.path === "string" ? req.body.path : "");
  const db = await getDb();
  if (!db) return res.status(503).json({ ok: false, error: "Try again shortly." });
  const now = new Date();
  await db.insert(users).values({ openId: identity.openId, name: "Whop member", loginMethod: "whop", lastSignedIn: now })
    .onConflictDoUpdate({ target: users.openId, set: { lastSignedIn: now } });
  const [row] = await db.select({ name: users.name }).from(users).where(eq(users.openId, identity.openId)).limit(1);
  const sessionToken = await sdk.createSessionToken(identity.openId, { name: row?.name ?? "Whop member", expiresInMs: WHOP_SESSION_MS });
  // The page is embedded cross-site, so the cookie must be SameSite=None; Secure (see getSessionCookieOptions).
  res.cookie(COOKIE_NAME, sessionToken, { ...getSessionCookieOptions(req), maxAge: WHOP_SESSION_MS });
  const balance = await getCreditBalance(identity.openId);
  return res.json({ ok: true, user: { name: row?.name ?? "Whop member" }, balance, view });
}

export function registerWhopRoutes(app: Express) {
  // Whop views are iframe-only and not meant for search.
  app.use(/^\/(experiences|dashboard|discover)(\/|$)/, (_req, res, next) => {
    res.setHeader("X-Robots-Tag", "noindex");
    next();
  });
  app.post("/api/whop/session", (req, res) => {
    whopSession(req, res).catch(error => {
      console.error("[whop] session error", error instanceof Error ? error.message : "unknown");
      if (!res.headersSent) res.status(500).json({ ok: false, error: "Unexpected server error." });
    });
  });
}
