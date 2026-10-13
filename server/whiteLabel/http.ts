import type { Express } from "express";
import { COOKIE_NAME, ONE_YEAR_MS } from "@shared/const";
import { getSessionCookieOptions } from "../_core/cookies";
import { sdk } from "../_core/sdk";
import { getUserByOpenId } from "../db";
import { consumeHandoff } from "./router";
import { findTenantByHost, normalizeHost } from "./store";

export function safeNextPath(raw: unknown): string {
  const value = typeof raw === "string" ? raw : "/";
  if (!value.startsWith("/") || value.startsWith("//") || value.includes("\\") || /[\r\n]/.test(value)) return "/";
  return value.slice(0, 500);
}

/** Phase 84: finishes the amplify.is → partner-domain sign-in handoff by setting a first-party session cookie. */
export function registerWhiteLabelRoutes(app: Express) {
  app.get("/api/wl/claim", async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const host = normalizeHost(String(req.headers["x-forwarded-host"] ?? req.headers.host ?? ""));
    const tenant = await findTenantByHost(host).catch(() => null);
    if (!tenant) {
      res.status(404).send("Unknown builder.");
      return;
    }
    const code = typeof req.query.code === "string" ? req.query.code : "";
    const openId = code ? await consumeHandoff(code, host, tenant.id) : null;
    const next = safeNextPath(req.query.next);
    if (!openId) {
      res.redirect(302, "/?signin=expired");
      return;
    }
    const user = await getUserByOpenId(openId).catch(() => undefined);
    if (!user) {
      res.redirect(302, "/?signin=expired");
      return;
    }
    const token = await sdk.createSessionToken(openId, { name: user.name ?? "", expiresInMs: ONE_YEAR_MS });
    res.cookie(COOKIE_NAME, token, { ...getSessionCookieOptions(req), maxAge: ONE_YEAR_MS });
    res.redirect(302, next);
  });
}
