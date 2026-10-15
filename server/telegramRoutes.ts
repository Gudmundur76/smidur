/** Phase 106 — HTTP surface for Telegram Mini Apps (same-origin calls from /tg/:slug + bot webhook). */
import type { Express, Request, Response } from "express";
import {
  createTelegramInvoice,
  handleTelegramWebhook,
  telegramConfig,
  telegramPurchases,
  telegramPurchaseStatus,
  telegramShop,
  type TelegramReply,
} from "./telegram";
import { COOKIE_NAME } from "@shared/const";
import { getSessionCookieOptions } from "./_core/cookies";
import { STUDIO_SESSION_MAX_AGE_MS, studioInvoice, studioPurchaseStatus, studioSession } from "./telegramStudio";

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
  app.get("/api/telegram/config", wrap(req => telegramConfig(typeof req.query.slug === "string" ? req.query.slug : undefined)));
  app.post("/api/telegram/shop", wrap(req => telegramShop(bodyOf(req))));
  app.post("/api/telegram/invoice", wrap(req => createTelegramInvoice(bodyOf(req))));
  app.post("/api/telegram/purchase", wrap(req => telegramPurchaseStatus(bodyOf(req))));
  app.post("/api/telegram/purchases", wrap(req => telegramPurchases(bodyOf(req))));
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
