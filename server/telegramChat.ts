/**
 * Phase 111: per-chat game boards.
 * When a game is opened from a direct link inside a chat (Main Mini App, `?startapp=`), Telegram signs
 * `chat_instance` into initData. Every chat therefore gets its own board ("This chat"), which turns each
 * group into a running tournament without a BotFather /newgame registration per game.
 */
import { and, desc, eq, sql } from "drizzle-orm";
import { telegramChatScores } from "../drizzle/schema";
import { getDb } from "./db";
import { authenticateTelegram, telegramDeps, telegramFail, type TelegramReply } from "./telegram";
import { SLUG_PATTERN } from "@shared/telegram";

export const CHAT_BOARD_SIZE = 10;
export const MAX_CHAT_SCORE = 999_999_999;

export type ChatBoardEntry = { telegramUserId: string; name: string; bestScore: number };

export type ChatScoreStore = {
  top(slug: string, chat: string, limit: number): Promise<ChatBoardEntry[]>;
  get(slug: string, chat: string, user: string): Promise<ChatBoardEntry | null>;
  /** Keeps the best score (GREATEST) and counts plays. */
  upsert(slug: string, chat: string, user: string, name: string, score: number): Promise<void>;
  rank(slug: string, chat: string, score: number): Promise<number>;
  players(slug: string, chat: string): Promise<number>;
};

async function db() {
  const handle = await getDb();
  if (!handle) throw new Error("Database is not available");
  return handle;
}

export const drizzleChatScoreStore: ChatScoreStore = {
  async top(slug, chat, limit) {
    const rows = await (await db()).select({ telegramUserId: telegramChatScores.telegramUserId, name: telegramChatScores.name, bestScore: telegramChatScores.bestScore })
      .from(telegramChatScores)
      .where(and(eq(telegramChatScores.slug, slug), eq(telegramChatScores.chatInstance, chat)))
      .orderBy(desc(telegramChatScores.bestScore), telegramChatScores.updatedAt)
      .limit(limit);
    return rows;
  },
  async get(slug, chat, user) {
    const [row] = await (await db()).select({ telegramUserId: telegramChatScores.telegramUserId, name: telegramChatScores.name, bestScore: telegramChatScores.bestScore })
      .from(telegramChatScores)
      .where(and(eq(telegramChatScores.slug, slug), eq(telegramChatScores.chatInstance, chat), eq(telegramChatScores.telegramUserId, user)))
      .limit(1);
    return row ?? null;
  },
  async upsert(slug, chat, user, name, score) {
    await (await db()).insert(telegramChatScores)
      .values({ slug, chatInstance: chat, telegramUserId: user, name, bestScore: score })
      .onConflictDoUpdate({
        target: [telegramChatScores.slug, telegramChatScores.chatInstance, telegramChatScores.telegramUserId],
        set: {
          bestScore: sql`case when ${telegramChatScores.bestScore} > ${score} then ${telegramChatScores.bestScore} else ${score} end`,
          plays: sql`${telegramChatScores.plays} + 1`,
          name,
          updatedAt: new Date(),
        },
      });
  },
  async rank(slug, chat, score) {
    const [row] = await (await db()).select({ n: sql<number>`cast(count(*) as integer)` }).from(telegramChatScores)
      .where(and(eq(telegramChatScores.slug, slug), eq(telegramChatScores.chatInstance, chat), sql`${telegramChatScores.bestScore} > ${score}`));
    return (row?.n ?? 0) + 1;
  },
  async players(slug, chat) {
    const [row] = await (await db()).select({ n: sql<number>`cast(count(*) as integer)` }).from(telegramChatScores)
      .where(and(eq(telegramChatScores.slug, slug), eq(telegramChatScores.chatInstance, chat)));
    return row?.n ?? 0;
  },
};

let override: ChatScoreStore | null = null;
export function setChatScoreStoreForTests(next: ChatScoreStore | null) {
  override = next;
}
function store(): ChatScoreStore {
  return override ?? drizzleChatScoreStore;
}

function displayName(user: { firstName?: string; username?: string }) {
  const raw = (user.firstName || user.username || "Player").replace(/[\u0000-\u001f\u007f<>]/g, "").trim();
  return (raw || "Player").slice(0, 40);
}

type Prepared = { slug: string; chat: string | null; user: { id: string; firstName?: string; username?: string }; chatType?: string };

async function prepare(body: Record<string, unknown>): Promise<Prepared | TelegramReply> {
  const auth = authenticateTelegram(body);
  if ("status" in auth) return auth;
  const slug = String(body.slug ?? "");
  if (!SLUG_PATTERN.test(slug)) return telegramFail(400, "Unknown game.");
  const game = await telegramDeps().store.findPublishedGame(slug);
  if (!game) return telegramFail(404, "This game is not published.");
  // A private chat with the bot itself ("sender") is not a shared board.
  const chat = auth.chatInstance && auth.chatType !== "sender" ? auth.chatInstance : null;
  return { slug, chat, user: auth.user, chatType: auth.chatType };
}

async function board(p: Prepared, me: string) {
  if (!p.chat) return { inChat: false, entries: [] as Array<ChatBoardEntry & { me: boolean }>, players: 0, myBest: null as number | null, myRank: null as number | null };
  const s = store();
  const [entries, mine, players] = await Promise.all([s.top(p.slug, p.chat, CHAT_BOARD_SIZE), s.get(p.slug, p.chat, me), s.players(p.slug, p.chat)]);
  const myRank = mine ? await s.rank(p.slug, p.chat, mine.bestScore) : null;
  return {
    inChat: true,
    chatType: p.chatType ?? null,
    entries: entries.map(entry => ({ ...entry, me: entry.telegramUserId === me })),
    players,
    myBest: mine?.bestScore ?? null,
    myRank,
  };
}

/** POST /api/telegram/chat-board { initData, slug } → { ok, inChat, entries[{name,bestScore,me}], players, myBest, myRank } */
export async function telegramChatBoard(body: Record<string, unknown>): Promise<TelegramReply> {
  const p = await prepare(body);
  if ("status" in p) return p;
  return { status: 200, body: { ok: true, ...(await board(p, p.user.id)) } };
}

/**
 * POST /api/telegram/chat-score { initData, slug, score } → board + { improved, passed[] }
 * `passed` lists the players this run overtook, so games can say "You passed Anna!".
 */
export async function telegramChatScore(body: Record<string, unknown>): Promise<TelegramReply> {
  const p = await prepare(body);
  if ("status" in p) return p;
  const raw = Number(body.score);
  if (!Number.isFinite(raw) || raw < 0) return telegramFail(400, "Invalid score.");
  const score = Math.min(Math.floor(raw), MAX_CHAT_SCORE);
  if (!p.chat) return { status: 200, body: { ok: true, ...(await board(p, p.user.id)), improved: false, passed: [] } };
  const s = store();
  const before = await s.top(p.slug, p.chat, CHAT_BOARD_SIZE);
  const previous = await s.get(p.slug, p.chat, p.user.id);
  const improved = !previous || score > previous.bestScore;
  if (score > 0 || previous) await s.upsert(p.slug, p.chat, p.user.id, displayName(p.user), score);
  const oldBest = previous?.bestScore ?? -1;
  const passed = improved
    ? before.filter(entry => entry.telegramUserId !== p.user.id && entry.bestScore >= oldBest && entry.bestScore < score).map(entry => entry.name).slice(0, 3)
    : [];
  return { status: 200, body: { ok: true, ...(await board(p, p.user.id)), improved, passed } };
}
