import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Express } from "express";

/**
 * Local developer mode (Phase 85).
 *
 * Lets contributors run Amplify on their own machine with only their own keys
 * (OpenRouter, a Neon branch) — no Manus OAuth or Manus storage needed.
 *
 * Hard guarantees:
 *  - Never active when NODE_ENV === "production", whatever else is set.
 *  - Requires an explicit AMPLIFY_DEV_MODE=1.
 *  - Refuses to start against a database URL that matches AMPLIFY_PROD_DB_HOSTS.
 */
export const DEV_OPEN_ID_PREFIX = "dev:";
export const DEV_SIGNUP_CREDITS = 500;

export function isLocalDevMode(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.NODE_ENV === "production") return false;
  return env.AMPLIFY_DEV_MODE === "1";
}

export function devStorageRoot(env: NodeJS.ProcessEnv = process.env): string {
  return path.resolve(env.AMPLIFY_DEV_STORAGE_DIR || ".local-storage");
}

/** True when uploads should go to the local disk instead of Manus storage. */
export function useLocalStorage(env: NodeJS.ProcessEnv = process.env): boolean {
  return isLocalDevMode(env) && !(env.MANUS_API_URL && env.MANUS_API_KEY);
}

export function devOrigin(env: NodeJS.ProcessEnv = process.env): string {
  return (env.PUBLIC_SITE_ORIGIN || `http://localhost:${env.PORT || 3000}`).replace(/\/+$/, "");
}

/** Normalises a storage key and rejects traversal. */
export function safeStorageKey(raw: string): string | null {
  const key = raw.replace(/^\/+/, "");
  if (!key || key.length > 400) return null;
  if (key.split("/").some(part => !part || part === "." || part === "..")) return null;
  if (!/^[A-Za-z0-9._\-/]+$/.test(key)) return null;
  return key;
}

export async function devStorageWrite(key: string, data: Buffer | Uint8Array | string): Promise<void> {
  const safe = safeStorageKey(key);
  if (!safe) throw new Error("Invalid storage key");
  const file = path.join(devStorageRoot(), safe);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, typeof data === "string" ? data : Buffer.from(data));
}

const TYPES: Record<string, string> = {
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif",
  ".svg": "image/svg+xml", ".json": "application/json", ".glb": "model/gltf-binary", ".zip": "application/zip",
  ".mp3": "audio/mpeg", ".wav": "audio/wav", ".ogg": "audio/ogg", ".html": "text/html; charset=utf-8", ".txt": "text/plain; charset=utf-8",
};

/** Serves /manus-storage/* from the local disk in dev mode. Registered before any platform proxy. */
export function registerDevStorage(app: Express) {
  if (!useLocalStorage()) return;
  app.get("/manus-storage/*", async (req, res) => {
    const key = safeStorageKey((req.params as Record<string, string>)[0] ?? "");
    if (!key) return void res.status(400).send("Invalid key");
    const file = path.join(devStorageRoot(), key);
    try {
      const info = await stat(file);
      if (!info.isFile()) return void res.status(404).send("Not found");
      res.set("Content-Type", TYPES[path.extname(file).toLowerCase()] ?? "application/octet-stream");
      res.set("Cache-Control", "no-store");
      res.set("Access-Control-Allow-Origin", "*");
      res.send(await readFile(file));
    } catch {
      res.status(404).send("Not found");
    }
  });
}

/** Throws at boot when dev mode is pointed at a production database. */
export function assertSafeDevDatabase(env: NodeJS.ProcessEnv = process.env) {
  if (!isLocalDevMode(env)) return;
  const hosts = (env.AMPLIFY_PROD_DB_HOSTS ?? "").split(",").map(item => item.trim().toLowerCase()).filter(Boolean);
  if (!hosts.length || !env.DATABASE_URL) return;
  let host = "";
  try {
    host = new URL(env.DATABASE_URL).hostname.toLowerCase();
  } catch {
    return;
  }
  if (hosts.some(item => host === item || host.startsWith(item))) {
    throw new Error("AMPLIFY_DEV_MODE=1 is pointed at the production database. Use your own Neon branch.");
  }
}

export function devOpenId(name: string): string {
  const slug = name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
  return `${DEV_OPEN_ID_PREFIX}${slug || "developer"}`;
}

/**
 * GET /api/dev/login?name=Anna&returnTo=/stofa — signs in a local developer.
 * Creates the user on first login with DEV_SIGNUP_CREDITS so builds can run.
 */
export function registerDevLogin(app: Express) {
  if (!isLocalDevMode()) return;
  app.get("/api/dev/login", async (req, res) => {
    const [{ sdk }, db, { getSessionCookieOptions }, { COOKIE_NAME, ONE_YEAR_MS }] = await Promise.all([
      import("./sdk"),
      import("../db"),
      import("./cookies"),
      import("@shared/const"),
    ]);
    const name = String(req.query.name || process.env.AMPLIFY_DEV_USER || "Developer").slice(0, 60);
    const returnTo = String(req.query.returnTo || "/");
    const openId = devOpenId(name);
    try {
      await db.upsertUser({ openId, name, email: null, loginMethod: "dev", lastSignedIn: new Date(), role: process.env.AMPLIFY_DEV_ADMIN === "1" ? "admin" : undefined });
      const { getDb } = db;
      const d = await getDb();
      const { creditsLedger } = await import("../../drizzle/schema");
      await d?.insert(creditsLedger).values({ ownerOpenId: openId, amount: DEV_SIGNUP_CREDITS, idempotencyKey: `dev-signup:${openId}`, reason: "admin_grant" }).onConflictDoNothing();
      const token = await sdk.createSessionToken(openId, { name, expiresInMs: ONE_YEAR_MS });
      res.cookie(COOKIE_NAME, token, { ...getSessionCookieOptions(req), maxAge: ONE_YEAR_MS });
      res.redirect(302, returnTo.startsWith("/") && !returnTo.startsWith("//") ? returnTo : "/");
    } catch (error) {
      console.error("[DevLogin] failed", error);
      res.status(500).send(`Dev login failed: ${error instanceof Error ? error.message : "unknown"}`);
    }
  });
}
