/**
 * Connects the builder to the owner's account on OpenRouter with one press (OAuth with PKCE), so that nobody has to copy
 * a key. Only an admin can do it, and only where the builder has its own database, which keeps the key encrypted.
 * A key in the settings (OPENROUTER_API_KEY) is used instead when there is one.
 */
import { createHash, randomBytes } from "node:crypto";
import { AMPLIFY_LOGIN_PATH } from "@shared/const";
import { parse as parseCookieHeader } from "cookie";
import type { Express, Request } from "express";
import { z } from "zod";
import { message } from "./amplifyLogin";
import { publicOrigin } from "./origin";
import { sdk } from "./sdk";
import type { Ask } from "./sqliteDb";
import { openToken, sealToken } from "./tokenSeal";

const START_PATH = "/api/openrouter/connect";
const CALLBACK_PATH = "/api/openrouter/callback";
const COOKIE = "__Host-openrouter_connect";
const COOKIE_MS = 10 * 60_000;
const NAME = "openrouter-key";

const pendingSchema = z.object({ state: z.string(), verifier: z.string() });
const cookieOptions = { httpOnly: true, secure: true, sameSite: "lax", path: "/" } as const;
type SignedIn = (req: Request) => Promise<{ role: string }>;

async function savedKey(ask: Ask): Promise<string | undefined> {
  await ask({ sql: `CREATE TABLE IF NOT EXISTS "server_settings" ("name" TEXT PRIMARY KEY NOT NULL, "value" TEXT NOT NULL) STRICT`, params: [] });
  const [row] = (await ask({ sql: `SELECT "value" FROM "server_settings" WHERE "name" = ?`, params: [NAME] })).rows;
  return row && openToken(row[0] as string, NAME);
}

/** The rest of the builder finds the key in the environment, like any other setting. */
export async function registerOpenRouterConnect(app: Express, ask: Ask, signedIn: SignedIn = req => sdk.authenticateRequest(req)) {
  try {
    process.env.OPENROUTER_API_KEY ||= (await savedKey(ask)) ?? "";
  } catch (error) {
    console.warn("[OpenRouter] the saved key could not be read:", error instanceof Error ? error.message : error);
  }

  app.get(START_PATH, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const user = await signedIn(req).catch(() => null);
    if (!user) return void res.redirect(302, `${AMPLIFY_LOGIN_PATH}?returnTo=${encodeURIComponent(START_PATH)}`);
    if (user.role !== "admin") return void message(req, res, 403, "Aðeins stjórnandi getur tengt OpenRouter.", "Only an admin can connect OpenRouter.");
    const state = randomBytes(24).toString("base64url");
    const verifier = randomBytes(32).toString("base64url");
    res.cookie(COOKIE, sealToken(JSON.stringify({ state, verifier }), COOKIE), { ...cookieOptions, maxAge: COOKIE_MS });
    const url = new URL("https://openrouter.ai/auth");
    url.search = new URLSearchParams({
      callback_url: `${publicOrigin()}${CALLBACK_PATH}`,
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256",
      key_label: "Upprunalegi smiðurinn",
      state,
    }).toString();
    res.redirect(302, url.toString());
  });

  app.get(CALLBACK_PATH, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const query = (name: string) => (typeof req.query[name] === "string" ? (req.query[name] as string) : "");
    const user = await signedIn(req).catch(() => null);
    let pending: z.infer<typeof pendingSchema> | null = null;
    try {
      pending = pendingSchema.parse(JSON.parse(openToken(parseCookieHeader(req.headers.cookie ?? "")[COOKIE] ?? "", COOKIE)));
    } catch {
      // Too old, or it was never started in this browser.
    }
    res.clearCookie(COOKIE, cookieOptions);
    if (user?.role !== "admin" || !pending || !query("code") || query("state") !== pending.state) {
      return void message(req, res, 403, "Tengingin við OpenRouter var ekki kláruð. Reyndu aftur.", "The connection to OpenRouter was not completed. Please try again.");
    }
    try {
      const reply = await fetch("https://openrouter.ai/api/v1/auth/keys", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: query("code"), code_verifier: pending.verifier, code_challenge_method: "S256" }),
        signal: AbortSignal.timeout(20_000),
      });
      if (!reply.ok) throw new Error(`the code was refused (${reply.status})`);
      const { key } = z.object({ key: z.string().min(10) }).parse(await reply.json());
      await ask({ sql: `INSERT INTO "server_settings" ("name", "value") VALUES (?, ?) ON CONFLICT ("name") DO UPDATE SET "value" = excluded."value"`, params: [NAME, sealToken(key, NAME)] });
      process.env.OPENROUTER_API_KEY = key;
      message(req, res, 200, "OpenRouter er tengt. Nú getur smiðurinn smíðað.", "OpenRouter is connected. The builder can build now.");
    } catch (error) {
      console.error("[OpenRouter] could not connect:", error instanceof Error ? error.message : "unknown error");
      message(req, res, 502, "Tengingin við OpenRouter tókst ekki. Reyndu aftur eftir smástund.", "Connecting to OpenRouter failed. Please try again in a moment.");
    }
  });
}
