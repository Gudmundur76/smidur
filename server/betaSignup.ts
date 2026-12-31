import { and, desc, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { betaCodes, betaSignups, projects } from "../drizzle/schema";
import { forUpdate } from "./_core/sqlDialect";
import { getDb } from "./db";
import { metaDescription } from "./publishedPages";

/** Phase 64 — beta: landing signup, public gallery of published projects, invite-code redemption. */

const signupSchema = z.object({
  name: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(200),
  note: z.string().trim().max(500).optional().default(""),
});

const WINDOW_MS = 10 * 60_000;
type Entry = { windowStart: number; count: number };
const entries = new Map<string, Entry>();
function hit(key: string, max: number, now = Date.now()) {
  // Phase 66: evict expired windows so the map cannot grow without bound.
  if (entries.size > 10_000) {
    for (const [k, e] of entries) if (now - e.windowStart >= WINDOW_MS) entries.delete(k);
  }
  const entry = entries.get(key);
  if (!entry || now - entry.windowStart >= WINDOW_MS) {
    entries.set(key, { windowStart: now, count: 1 });
    return true;
  }
  if (entry.count >= max) return false;
  entry.count += 1;
  return true;
}

export class BetaRateLimitError extends Error {
  constructor() {
    super("Of margar beiðnir á stuttum tíma. Reyndu aftur eftir stundu.");
    this.name = "BetaRateLimitError";
  }
}

const GALLERY_CACHE_MS = 60_000;
let galleryCache: { items: GalleryItem[]; at: number } | null = null;

export type GalleryItem = { name: string; slug: string; description: string };

export async function galleryItems(limit = 8): Promise<GalleryItem[]> {
  if (galleryCache && Date.now() - galleryCache.at < GALLERY_CACHE_MS) return galleryCache.items;
  let items: GalleryItem[] = [];
  try {
    const db = await getDb();
    if (db) {
      const rows = await db
        .select({ name: projects.name, publicSlug: projects.publicSlug, suggestion: projects.suggestion })
        .from(projects)
        .where(and(isNotNull(projects.publicSlug), isNotNull(projects.publishedAt)))
        .orderBy(desc(projects.publishedAt))
        .limit(limit);
      items = rows
        .filter((row): row is { name: string; publicSlug: string; suggestion: string | null } => Boolean(row.publicSlug))
        .map(row => ({
          name: row.name,
          slug: row.publicSlug!,
          description: metaDescription(row.suggestion ?? "", 140),
        }));
    }
  } catch (error) {
    console.warn("[Beta] gallery failed", error instanceof Error ? error.message : "unknown");
  }
  galleryCache = { items, at: Date.now() };
  return items;
}

export async function insertSignup(input: z.infer<typeof signupSchema>): Promise<"created" | "duplicate"> {
  const db = await getDb();
  if (!db) throw new Error("Gagnagrunnur ekki í boði");
  const inserted = await db
    .insert(betaSignups)
    .values({ name: input.name, email: input.email.toLowerCase(), note: input.note || null })
    .onConflictDoNothing({ target: betaSignups.email })
    .returning({ id: betaSignups.id });
  return inserted.length > 0 ? "created" : "duplicate";
}

export async function hasBetaAccess(openId: string): Promise<boolean> {
  // The studio is open to customers. Set STUDIO_BETA_GATE=on to require an invite code again.
  if (process.env.STUDIO_BETA_GATE !== "on") return true;
  const { DEV_OPEN_ID_PREFIX, isLocalDevMode } = await import("./_core/devMode");
  if (isLocalDevMode() && openId.startsWith(DEV_OPEN_ID_PREFIX)) return true;
  const db = await getDb();
  if (!db) return false;
  const [row] = await db
    .select({ id: betaCodes.id })
    .from(betaCodes)
    .where(and(eq(betaCodes.usedByOpenId, openId), isNotNull(betaCodes.usedAt)))
    .limit(1);
  return Boolean(row);
}

export class BetaCodeInvalidError extends Error {
  constructor() {
    super("Kóðinn er ógildur eða hefur þegar verið nýttur.");
    this.name = "BetaCodeInvalidError";
  }
}

export async function redeemBetaCode(openId: string, rawCode: string): Promise<{ code: string }> {
  const db = await getDb();
  if (!db) throw new BetaCodeInvalidError();
  const code = rawCode.trim().toUpperCase();
  if (!/^[A-Z0-9-]{6,24}$/.test(code)) throw new BetaCodeInvalidError();
  return db.transaction(async tx => {
    // Phase 66: one code per user — reject a second redeem cleanly instead of a raw 23505.
    const [already] = await tx.select({ id: betaCodes.id }).from(betaCodes).where(eq(betaCodes.usedByOpenId, openId)).limit(1);
    if (already) throw new BetaCodeInvalidError();
    const [row] = await forUpdate(tx
      .select({ id: betaCodes.id })
      .from(betaCodes)
      .where(and(eq(betaCodes.code, code), isNull(betaCodes.usedByOpenId)))
      .limit(1));
    if (!row) throw new BetaCodeInvalidError();
    await tx
      .update(betaCodes)
      .set({ usedByOpenId: openId, usedAt: new Date() })
      .where(and(eq(betaCodes.id, row.id), isNull(betaCodes.usedByOpenId)));
    return { code };
  }).catch((error: unknown) => {
    if ((error as { code?: string; cause?: { code?: string } })?.code === "23505" || (error as { cause?: { code?: string } })?.cause?.code === "23505") throw new BetaCodeInvalidError();
    throw error;
  });
}

/** Generates unused invite codes; returns them for the owner to hand out. */
export async function generateBetaCodes(count: number, label?: string): Promise<string[]> {
  const db = await getDb();
  if (!db) throw new Error("Gagnagrunnur ekki í boði");
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const values = Array.from({ length: count }, () => {
    const body = Array.from({ length: 8 }, () => alphabet[Math.floor(Math.random() * alphabet.length)]).join("");
    return { code: `AMP-${body.slice(0, 4)}-${body.slice(4)}`, label: label ?? null };
  });
  await db.insert(betaCodes).values(values).onConflictDoNothing({ target: betaCodes.code });
  const codes = await db
    .select({ code: betaCodes.code })
    .from(betaCodes)
    .where(isNull(betaCodes.usedByOpenId))
    .orderBy(desc(betaCodes.createdAt))
    .limit(count);
  return codes.map(row => row.code);
}

export { signupSchema, hit as betaRateLimitHit };
