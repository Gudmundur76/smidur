import { z } from "zod";

/** Public form submissions from published apps (no login). Two windows: per visitor+app and per app overall. */
const WINDOW_MS = 10 * 60_000;
const MAX_PER_VISITOR = 5;
const MAX_PER_APP = 60;

type Entry = { windowStart: number; count: number };
const entries = new Map<string, Entry>();

export class PublicSubmitRateLimitError extends Error {
  constructor() {
    super("Of margar sendingar á stuttum tíma. Reyndu aftur eftir nokkrar mínútur.");
    this.name = "PublicSubmitRateLimitError";
  }
}

function hit(key: string, max: number, now: number) {
  const entry = entries.get(key);
  if (!entry || now - entry.windowStart >= WINDOW_MS) {
    entries.set(key, { windowStart: now, count: 1 });
    return true;
  }
  if (entry.count >= max) return false;
  entry.count += 1;
  return true;
}

function prune(now: number) {
  if (entries.size <= 20_000) return;
  for (const [key, entry] of entries) if (now - entry.windowStart >= WINDOW_MS) entries.delete(key);
}

export function enforcePublicSubmitRateLimit(visitor: string, slug: string, now = Date.now()) {
  prune(now);
  const appKey = `app:${slug}`;
  const appEntry = entries.get(appKey);
  if (appEntry && now - appEntry.windowStart < WINDOW_MS && appEntry.count >= MAX_PER_APP) throw new PublicSubmitRateLimitError();
  if (!hit(`visitor:${visitor}:${slug}`, MAX_PER_VISITOR, now)) throw new PublicSubmitRateLimitError();
  hit(appKey, MAX_PER_APP, now);
}

/** Best-effort visitor key: first X-Forwarded-For hop (set by the platform proxy), else the socket address. */
export function visitorKey(req: { headers: Record<string, string | string[] | undefined>; socket?: { remoteAddress?: string } }) {
  const forwarded = req.headers["x-forwarded-for"];
  const first = (Array.isArray(forwarded) ? forwarded[0] : forwarded)?.split(",")[0]?.trim();
  return (first || req.socket?.remoteAddress || "unknown").slice(0, 64);
}

export const publicSubmitInputSchema = z.object({
  slug: z.string().regex(/^[a-z0-9-]{3,80}$/),
  entityId: z.string().regex(/^[a-z][a-z0-9-]{1,48}$/),
  data: z.record(z.string().max(64), z.union([z.string().max(2000), z.number().finite(), z.boolean(), z.null()]))
    .refine(data => Object.keys(data).length <= 30, "Formið má hafa að hámarki 30 reiti."),
});

export class PublicReadRateLimitError extends Error {
  constructor() {
    super("Of margar leitir á stuttum tíma. Reyndu aftur eftir nokkrar mínútur.");
    this.name = "PublicReadRateLimitError";
  }
}
const READ_MAX_PER_VISITOR = 30;
const READ_MAX_PER_APP = 300;
/** Looser read limiter for public leaderboards (GET /api/public/entries); same windows as submits. */
export function enforcePublicReadRateLimit(visitor: string, slug: string, now = Date.now()) {
  prune(now);
  const appKey = `read-app:${slug}`;
  const appEntry = entries.get(appKey);
  if (appEntry && now - appEntry.windowStart < WINDOW_MS && appEntry.count >= READ_MAX_PER_APP) throw new PublicReadRateLimitError();
  if (!hit(`read-visitor:${visitor}:${slug}`, READ_MAX_PER_VISITOR, now)) throw new PublicReadRateLimitError();
  hit(appKey, READ_MAX_PER_APP, now);
}
