/**
 * Phase 121 — Whop iframe identity. `POST /api/whop/session` verifies `x-whop-user-token`, creates or
 * refreshes the `wh_<id>` Amplify user and sets the normal session cookie. Gated by WHOP_ENABLED.
 * Phase 122 adds pack payments: POST /api/whop/checkout and the signed POST /api/whop/webhook (whopPay.ts).
 */
import express, { type Express, type Request, type Response } from "express";
import { eq } from "drizzle-orm";
import { COOKIE_NAME } from "@shared/const";
import { isWhopOpenId, parseWhopView } from "@shared/whop";
import { users } from "../drizzle/schema";
import { getSessionCookieOptions } from "./_core/cookies";
import { sdk } from "./_core/sdk";
import { getCreditBalance, getDb } from "./db";
import { verifyWhopUserToken, whopEnabled, whopTokenConfigFromEnv } from "./whopAuth";
import { applyWhopEvent, startWhopCheckout, whopPaymentsEnabled, type WhopEvent } from "./whopPay";
import { alertOwner } from "./ownerAlerts";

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


/** Phase 122: signed webhook. MUST be registered before the global JSON parser (needs the raw body). */
export function registerWhopWebhook(app: Express) {
  app.post("/api/whop/webhook", express.raw({ type: "*/*", limit: "1mb" }), async (req, res) => {
    // The live endpoint secret first; an optional sandbox endpoint secret lets the Whop sandbox webhook be tested
    // against production code. Remove WHOP_SANDBOX_WEBHOOK_SECRET once the sandbox test is done.
    const secrets = [process.env.WHOP_WEBHOOK_SECRET, process.env.WHOP_SANDBOX_WEBHOOK_SECRET].filter((v): v is string => !!v);
    if (!whopPaymentsEnabled() || !secrets.length) return res.status(404).json({ error: "Not available." });
    let event: WhopEvent | null = null;
    let reason = "unknown";
    const raw = Buffer.isBuffer(req.body) ? req.body.toString("utf8") : "";
    const { unwrapWebhook } = await import("@whop/sdk/helpers");
    for (const key of secrets) {
      try {
        event = unwrapWebhook(raw, { headers: req.headers as Record<string, string>, key }) as WhopEvent;
        break;
      } catch (error) {
        reason = error instanceof Error ? error.message.slice(0, 120) : "unknown";
      }
    }
    if (!event) {
      const h = req.headers;
      // Never log the secret or the signature value: only which headers exist and why verification failed.
      console.warn("[whop] webhook rejected", {
        reason, bytes: raw.length, secretsTried: secrets.length,
        hasId: !!h["webhook-id"], hasTimestamp: !!h["webhook-timestamp"], hasSignature: !!h["webhook-signature"],
      });
      return res.status(400).json({ error: "Invalid signature" });
    }
    try {
      const outcome = await applyWhopEvent(event);
      if (outcome === "granted") alertOwner("Ný Whop-kaup í Amplify", [`Atburður: ${event.type}`, "Inneign var bætt við reikning kaupanda."], `whop:${String((event.data as {id?: unknown} | undefined)?.id ?? event.type)}`);
      else if (outcome === "refunded") alertOwner("Whop-endurgreiðsla í Amplify", ["Inneign var tekin til baka vegna endurgreiðslu."], `whop-refund:${String((event.data as {id?: unknown} | undefined)?.id ?? event.type)}`);
      else if (outcome === "mismatch") alertOwner("Whop-greiðsla samræmist ekki verði", ["Greiðsla var hunsuð (rangur gjaldmiðill eða upphæð yfir verði). Athugaðu í Whop."], `whop-mismatch:${String((event.data as {id?: unknown} | undefined)?.id ?? event.type)}`);
      console.log("[whop] webhook", { type: event.type, outcome });
      return res.status(200).json({ ok: true });
    } catch (error) {
      console.error("[whop] webhook failed", error instanceof Error ? error.message : "unknown");
      return res.status(500).json({ error: "Webhook processing failed" });
    }
  });
}

async function whopCheckout(req: Request, res: Response) {
  if (!whopPaymentsEnabled()) return res.status(404).json({ ok: false, error: "Payments are not available yet." });
  // Identity comes from the session cookie set by /api/whop/session (the token header is only sent on the first request).
  const user = await sdk.authenticateRequest(req).catch(() => null);
  if (!user || !isWhopOpenId(user.openId)) return res.status(401).json({ ok: false, error: "Open Amplify from inside Whop to buy credits." });
  const result = await startWhopCheckout({ ownerOpenId: user.openId, packId: req.body?.packId, redirectUrl: "https://amplify.is/whop/thanks" });
  if (!result.ok) return res.status(result.status).json({ ok: false, error: result.error });
  return res.json({ ok: true, url: result.url });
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
  app.post("/api/whop/checkout", (req, res) => {
    whopCheckout(req, res).catch(error => {
      console.error("[whop] checkout error", error instanceof Error ? error.message : "unknown");
      if (!res.headersSent) res.status(500).json({ ok: false, error: "Unexpected server error." });
    });
  });
}
