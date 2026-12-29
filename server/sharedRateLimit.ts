/**
 * Phase 93 — fixed-window rate limits shared by every server instance (table `rate_windows`).
 *
 * In-memory limits only hold per process; with several instances behind the load balancer an
 * attacker simply gets N× the budget. One atomic upsert per check keeps the count global. If the
 * database is unavailable the check falls back to a per-process window (fail-safe, never open).
 */
import { and, eq, gt, lt, lte, sql } from "drizzle-orm";
import { rateWindows } from "../drizzle/schema";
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
    const at = new Date(now);
    const over = lte(rateWindows.windowStart, new Date(now - windowMs));
    const [row] = await db.insert(rateWindows).values({ key: safeKey, windowStart: at, count: 1 }).onConflictDoUpdate({
      target: rateWindows.key,
      set: {
        count: sql`case when ${over} then 1 else ${rateWindows.count} + 1 end`,
        windowStart: sql`case when ${over} then ${sql.param(at, rateWindows.windowStart)} else ${rateWindows.windowStart} end`,
      },
    }).returning({ count: rateWindows.count, windowStart: rateWindows.windowStart });
    if (now - lastSweep > 10 * 60_000) {
      lastSweep = now;
      void db.delete(rateWindows).where(lt(rateWindows.windowStart, new Date(now - 60 * 60_000))).catch(() => undefined);
    }
    return { ok: row.count <= limit, count: row.count, retryAfterSec: Math.max(1, Math.ceil((row.windowStart.getTime() + windowMs - now) / 1000)) };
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
    const [row] = await db.select({ count: rateWindows.count }).from(rateWindows)
      .where(and(eq(rateWindows.key, safeKey), gt(rateWindows.windowStart, new Date(now - windowMs)))).limit(1);
    return (row?.count ?? 0) > limit;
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
