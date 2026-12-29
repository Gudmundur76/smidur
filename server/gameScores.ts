/**
 * Web scores for published games.
 *
 * Scores are SELF-REPORTED by the game running in the visitor's browser, so they can be faked by anyone who
 * knows how. We therefore treat them as casual bragging-rights data: bounded, rate limited, anonymous
 * (random browser id + a nickname, never an account) and always labelled "self-reported" when shown.
 */
import { and, desc, eq, sql } from "drizzle-orm";
import type { Express } from "express";
import { gameScores } from "../drizzle/schema";
import { getDb, getPublishedProjectBySlug } from "./db";
import { clientIp, sharedRateHit } from "./sharedRateLimit";

export const MAX_WEB_SCORE = 999_999_999;
const SLUG = /^[a-z0-9-]{3,80}$/;
const VISITOR = /^[a-f0-9]{16,32}$/;

/** UTC calendar day, e.g. "2026-10-26". Daily boards reset at 00:00 UTC. */
export function utcDay(now = new Date()) {
  return now.toISOString().slice(0, 10);
}
/** Letters, digits, spaces and a few separators only; never URLs or markup. */
export function cleanNick(raw: unknown) {
  const s = typeof raw === "string" ? raw.normalize("NFKC").replace(/[^\p{L}\p{N} _.-]/gu, "").replace(/\s+/g, " ").trim().slice(0, 16) : "";
  return s.length >= 2 ? s : "Player";
}
export type ScoreInput = { slug: unknown; visitorId: unknown; score: unknown; nick?: unknown };
export type ParsedScore = { slug: string; visitorId: string; score: number; nick: string };
export function parseScoreInput(input: ScoreInput): ParsedScore | null {
  const score = typeof input.score === "number" ? input.score : NaN;
  if (typeof input.slug !== "string" || !SLUG.test(input.slug)) return null;
  if (typeof input.visitorId !== "string" || !VISITOR.test(input.visitorId)) return null;
  if (!Number.isFinite(score) || score < 0 || score > MAX_WEB_SCORE) return null;
  return { slug: input.slug, visitorId: input.visitorId, score: Math.floor(score), nick: cleanNick(input.nick) };
}

export type BoardRow = { rank: number; score: number; nick: string };
export async function submitWebScore(p: ParsedScore, now = new Date()) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const day = utcDay(now);
  await db.insert(gameScores).values({ slug: p.slug, visitorId: p.visitorId, day, nick: p.nick, bestScore: p.score })
    .onConflictDoUpdate({
      target: [gameScores.slug, gameScores.visitorId, gameScores.day],
      set: { bestScore: sql`case when ${gameScores.bestScore} > ${p.score} then ${gameScores.bestScore} else ${p.score} end`, plays: sql`${gameScores.plays} + 1`, nick: p.nick, updatedAt: now },
    });
  const [better] = await db.select({ n: sql<number>`cast(count(distinct ${gameScores.visitorId}) as integer)` }).from(gameScores)
    .where(and(eq(gameScores.slug, p.slug), sql`${gameScores.bestScore} > ${p.score}`));
  return { rankAllTime: (better?.n ?? 0) + 1 };
}

/** Best score per visitor (all-time, or just one UTC day), anonymised except the self-chosen nickname. */
export async function webTop(slug: string, limit: number, day?: string): Promise<{ rows: BoardRow[]; players: number; plays: number }> {
  const db = await getDb();
  if (!db) return { rows: [], players: 0, plays: 0 };
  const where = day ? and(eq(gameScores.slug, slug), eq(gameScores.day, day)) : eq(gameScores.slug, slug);
  // Each visitor's rows, best first; the first one gives the nickname and the score.
  const ranked = db.select({
    nick: gameScores.nick,
    best: gameScores.bestScore,
    plays: sql<number>`sum(${gameScores.plays}) over (partition by ${gameScores.visitorId})`.as("total_plays"),
    place: sql<number>`row_number() over (partition by ${gameScores.visitorId} order by ${gameScores.bestScore} desc)`.as("place"),
  }).from(gameScores).where(where).as("ranked");
  const per = await db.select({ nick: ranked.nick, best: ranked.best, plays: ranked.plays }).from(ranked).where(eq(ranked.place, 1)).orderBy(desc(ranked.best));
  return {
    rows: per.slice(0, limit).map((r, i) => ({ rank: i + 1, score: Number(r.best), nick: r.nick })),
    players: per.length,
    plays: per.reduce((n, r) => n + Number(r.plays), 0),
  };
}

export function registerGameScoreRoutes(app: Express) {
  /** POST /api/public/game-score { slug, visitorId, score, nick? } -> { ok, rankAllTime } */
  app.post("/api/public/game-score", async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const parsed = parseScoreInput(typeof req.body === "object" && req.body ? req.body : {});
    if (!parsed) return void res.status(400).json({ ok: false, error: "Invalid score." });
    try {
      const ip = clientIp(req);
      const ipHit = await sharedRateHit(`score:ip:${ip}:${parsed.slug}`, 30, 60_000);
      const visitorHit = await sharedRateHit(`score:v:${parsed.visitorId}:${parsed.slug}`, 12, 60_000);
      if (!ipHit.ok || !visitorHit.ok) return void res.status(429).json({ ok: false, error: "Too many scores. Slow down." });
      const published = await getPublishedProjectBySlug(parsed.slug);
      if (!published) return void res.status(404).json({ ok: false, error: "Game not found." });
      res.json({ ok: true, ...(await submitWebScore(parsed)) });
    } catch (error) {
      console.error("[game-score]", error instanceof Error ? error.message : error);
      res.status(500).json({ ok: false, error: "Unavailable." });
    }
  });
}
