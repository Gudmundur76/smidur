/** Phase 106 — HTTP surface for Telegram Mini Apps (same-origin calls from /tg/:slug + bot webhook). */
import { telegramChatBoard, telegramChatScore } from "./telegramChat";
import type { Express, Request, Response } from "express";
import {
  createTelegramInvoice,
  handleTelegramWebhook,
  telegramConfig,
  telegramPurchases, telegramConsume,
  telegramPurchaseStatus,
  telegramShop,
  type TelegramReply,
} from "./telegram";
import { COOKIE_NAME } from "@shared/const";
import { getSessionCookieOptions } from "./_core/cookies";
import { STUDIO_SESSION_MAX_AGE_MS, studioInvoice, studioPurchaseStatus, studioSession } from "./telegramStudio";
import { telegramGrowthConfig, telegramPrepareShare, telegramReferral } from "./telegramViral";
const growthWindows = new Map<string, number[]>();
/** Phase 110: cheap per-IP limiter for share/referral (Bot API calls) — 30 per 10 minutes. */
function allowGrowth(req: Request) {
  const key = String(req.ip ?? "unknown");
  const now = Date.now();
  const recent = (growthWindows.get(key) ?? []).filter(at => now - at < 10 * 60_000);
  if (recent.length >= 30) return false;
  recent.push(now);
  growthWindows.set(key, recent);
  if (growthWindows.size > 5000) growthWindows.clear();
  return true;
}

function bodyOf(req: Request): Record<string, unknown> {
  return req.body && typeof req.body === "object" && !Array.isArray(req.body) ? (req.body as Record<string, unknown>) : {};
}

function send(res: Response, reply: TelegramReply) {
  res.setHeader("Cache-Control", "no-store");
  res.status(reply.status).json(reply.body);
}

function wrap(handler: (req: Request) => Promise<TelegramReply>) {
  return async (req: Request, res: Response) => {
    try {
      send(res, await handler(req));
    } catch (error) {
      console.error("[telegram] route error", error instanceof Error ? error.message : "unknown");
      send(res, { status: 500, body: { ok: false, error: "Unexpected server error. Try again." } });
    }
  };
}

export function registerTelegramRoutes(app: Express) {
  // Mini App pages are for Telegram only; /share/:slug stays the indexable page.
  app.use("/tg/", (_req, res, next) => {
    res.setHeader("X-Robots-Tag", "noindex");
    next();
  });
  app.get("/api/telegram/config", wrap(async req => {
    const slug = typeof req.query.slug === "string" ? req.query.slug : undefined;
    const reply = await telegramConfig(slug);
    if (reply.status !== 200 || !slug) return reply;
    const growth = await telegramGrowthConfig(slug);
    return { status: 200, body: { ...reply.body, adsBlockId: growth.adsBlockId, storyImage: growth.storyImage } };
  }));
  // Phase 110: growth loops (referrals + rich share cards).
  app.post("/api/telegram/referral", wrap(async req => allowGrowth(req) ? telegramReferral(bodyOf(req)) : { status: 429, body: { ok: false, error: "Too many requests." } }));
  app.post("/api/telegram/share", wrap(async req => allowGrowth(req) ? telegramPrepareShare(bodyOf(req)) : { status: 429, body: { ok: false, error: "Too many requests." } }));
  app.post("/api/telegram/chat-board", wrap(async req => allowGrowth(req) ? telegramChatBoard(bodyOf(req)) : { status: 429, body: { ok: false, error: "Too many requests." } }));
  app.post("/api/telegram/chat-score", wrap(async req => allowGrowth(req) ? telegramChatScore(bodyOf(req)) : { status: 429, body: { ok: false, error: "Too many requests." } }));
  app.post("/api/telegram/shop", wrap(req => telegramShop(bodyOf(req))));
  app.post("/api/telegram/invoice", wrap(req => createTelegramInvoice(bodyOf(req))));
  app.post("/api/telegram/purchase", wrap(req => telegramPurchaseStatus(bodyOf(req))));
  app.post("/api/telegram/purchases", wrap(req => telegramPurchases(bodyOf(req))));
  app.post("/api/telegram/consume", wrap(req => telegramConsume(bodyOf(req))));
  // Phase 108: Amplify Game Studio (sign in with Telegram, buy credits with Stars).
  app.post("/api/telegram/studio/session", async (req, res) => {
    try {
      const reply = await studioSession(bodyOf(req));
      if (reply.status === 200 && reply.token) {
        res.cookie(COOKIE_NAME, reply.token, { ...getSessionCookieOptions(req), maxAge: STUDIO_SESSION_MAX_AGE_MS });
      }
      send(res, reply);
    } catch (error) {
      console.error("[telegram-studio] session error", error instanceof Error ? error.message : "unknown");
      send(res, { status: 500, body: { ok: false, error: "Could not sign in with Telegram. Try again." } });
    }
  });
  app.post("/api/telegram/studio/invoice", wrap(req => studioInvoice(bodyOf(req))));
  app.post("/api/telegram/studio/purchase", wrap(req => studioPurchaseStatus(bodyOf(req))));
  app.post("/api/telegram/webhook", wrap(req => {
    const header = req.headers["x-telegram-bot-api-secret-token"];
    return handleTelegramWebhook(req.body, typeof header === "string" ? header : undefined);
  }));
}
