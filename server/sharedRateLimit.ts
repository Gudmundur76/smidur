/**
 * Phase 93 — fixed-window rate limits shared by every server instance (Postgres `rate_windows`).
 *
 * In-memory limits only hold per process; with several instances behind the load balancer an
 * attacker simply gets N× the budget. One atomic upsert per check keeps the count global. If the
 * database is unavailable the check falls back to a per-process window (fail-safe, never open).
 */
import { sql } from "drizzle-orm";
import { getDb } from "./db";

export type RateResult = { ok: boolean; count: number; retryAfterSec: number };

const memory = new Map<string, { start: number; count: number }>();

function memoryHit(key: string, limit: number, windowMs: number, now: number, increment: boolean): RateResult {
  if (memory.size > 20_000) for (const [k, v] of memory) if (now - v.start >= windowMs) memory.delete(k);
  let entry = memory.get(key);
  if (!entry || now - entry.start >= windowMs) entry = { start: now, count: 0 };
  if (increment) entry.count += 1;
  memory.set(key, entry);
  return { ok: entry.count <= limit, count: entry.count, retryAfterSec: Math.max(1, Math.ceil((entry.start + windowMs - now) / 1000)) };
}

let lastSweep = 0;

/** Counts one hit for `key`; ok=false once more than `limit` hits fall in the current window. */
export async function sharedRateHit(key: string, limit: number, windowMs = 60_000, now = Date.now()): Promise<RateResult> {
  const safeKey = key.slice(0, 160);
  try {
    const db = await getDb();
    if (!db) throw new Error("no db");
    const seconds = windowMs / 1000;
    const rows = await db.execute(sql`
      INSERT INTO "rate_windows" ("key", "windowStart", "count") VALUES (${safeKey}, now(), 1)
      ON CONFLICT ("key") DO UPDATE SET
        "count" = CASE WHEN "rate_windows"."windowStart" <= now() - make_interval(secs => ${seconds}) THEN 1 ELSE "rate_windows"."count" + 1 END,
        "windowStart" = CASE WHEN "rate_windows"."windowStart" <= now() - make_interval(secs => ${seconds}) THEN now() ELSE "rate_windows"."windowStart" END
      RETURNING "count", GREATEST(1, CEIL(EXTRACT(EPOCH FROM ("windowStart" + make_interval(secs => ${seconds}) - now()))))::int AS "retry"`);
    const row = (Array.isArray(rows) ? rows[0] : (rows as any).rows?.[0]) as { count: number; retry: number } | undefined;
    if (now - lastSweep > 10 * 60_000) {
      lastSweep = now;
      void db.execute(sql`DELETE FROM "rate_windows" WHERE "windowStart" < now() - interval '1 hour'`).catch(() => undefined);
    }
    const count = Number(row?.count ?? 1);
    return { ok: count <= limit, count, retryAfterSec: Number(row?.retry ?? 1) };
  } catch {
    return memoryHit(safeKey, limit, windowMs, now, true);
  }
}

/** True when `key` is already over `limit` in its current window (does not count a hit). */
export async function sharedRateBlocked(key: string, limit: number, windowMs = 60_000, now = Date.now()): Promise<boolean> {
  const safeKey = key.slice(0, 160);
  try {
    const db = await getDb();
    if (!db) throw new Error("no db");
    const seconds = windowMs / 1000;
    const rows = await db.execute(sql`
      SELECT "count" FROM "rate_windows"
      WHERE "key" = ${safeKey} AND "windowStart" > now() - make_interval(secs => ${seconds})`);
    const row = (Array.isArray(rows) ? rows[0] : (rows as any).rows?.[0]) as { count: number } | undefined;
    return Number(row?.count ?? 0) > limit;
  } catch {
    const entry = memory.get(safeKey);
    return Boolean(entry && now - entry.start < windowMs && entry.count > limit);
  }
}

const IP_SHAPE = /^[0-9a-fA-F:.]{3,45}$/;

/**
 * Client address for rate limiting that a caller cannot spoof by sending its own
 * X-Forwarded-For: Cloudflare (in front of amplify.is) overwrites CF-Connecting-IP; otherwise the
 * right-most X-Forwarded-For entry is the one appended by our own proxy, not by the client.
 */
export function clientIp(req: { headers: Record<string, string | string[] | undefined>; socket?: { remoteAddress?: string } }) {
  const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[value.length - 1] : value)?.trim();
  const cf = one(req.headers["cf-connecting-ip"]);
  if (cf && IP_SHAPE.test(cf)) return cf;
  const chain = (one(req.headers["x-forwarded-for"]) ?? "").split(",").map(part => part.trim()).filter(Boolean);
  const last = chain[chain.length - 1];
  if (last && IP_SHAPE.test(last)) return last;
  return (req.socket?.remoteAddress ?? "unknown").slice(0, 64);
}
