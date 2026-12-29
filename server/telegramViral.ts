/**
 * Phase 110 — Telegram growth loops.
 *  - Referrals: first touch wins (one row per invitee). The inviter earns TELEGRAM_REFERRAL_BONUS
 *    Studio credits once, when the invited friend makes a first Studio purchase.
 *  - Rich share cards: savePreparedInlineMessage → WebApp.shareMessage (photo + "Play" button).
 *  - Score challenges travel inside the deep link (<slug>__r<id>__s<score>).
 */
import { and, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { creditsLedger, telegramReferrals, users } from "../drizzle/schema";
import { getDb } from "./db";
import { SLUG_PATTERN, TELEGRAM_ID_PATTERN, encodeStartParam, telegramViralLink } from "@shared/telegram";
import { telegramOpenId } from "@shared/telegramStudio";
import { authenticateTelegram, botLinkMode, botUsername, telegramDeps, telegramFail, type TelegramReply } from "./telegram";

/** 6 credits = one full game build (BUILD_COST_CREDITS); paid out only when the invited friend buys. */
export const TELEGRAM_REFERRAL_BONUS = 6;
export type ReferralSource = "bot" | "game" | "studio";

export type ReferralStore = {
  /** Insert if the invitee has no referral yet. Returns true when a new row was created. */
  insert(row: { invitee: string; inviter: string; slug: string | null; source: ReferralSource }): Promise<boolean>;
  /** Whether the invitee was already an Amplify Studio user before this referral. */
  isExistingUser(invitee: string): Promise<boolean>;
  /** Marks the invitee's referral as qualified (first purchase). Returns the inviter or null. */
  qualify(invitee: string): Promise<string | null>;
  /** Grants every qualified-but-unrewarded referral of an inviter who has a user row. Returns credits granted. */
  grantPending(inviter: string, bonus: number): Promise<number>;
  stats(inviter: string): Promise<{ invited: number; qualified: number; creditsEarned: number }>;
};

async function db() {
  const handle = await getDb();
  if (!handle) throw new Error("Database is not available");
  return handle;
}

export const drizzleReferralStore: ReferralStore = {
  async insert(row) {
    const handle = await db();
    const inserted = await handle.insert(telegramReferrals).values({
      inviteeTelegramId: row.invitee, inviterTelegramId: row.inviter, slug: row.slug, source: row.source,
    }).onConflictDoNothing().returning({ id: telegramReferrals.id });
    return inserted.length > 0;
  },
  async isExistingUser(invitee) {
    const handle = await db();
    const [row] = await handle.select({ openId: users.openId }).from(users).where(eq(users.openId, telegramOpenId(invitee))).limit(1);
    return Boolean(row);
  },
  async qualify(invitee) {
    const handle = await db();
    const [row] = await handle.update(telegramReferrals).set({ qualifiedAt: new Date() })
      .where(and(eq(telegramReferrals.inviteeTelegramId, invitee), isNull(telegramReferrals.qualifiedAt)))
      .returning({ inviter: telegramReferrals.inviterTelegramId });
    return row?.inviter ?? null;
  },
  async grantPending(inviter, bonus) {
    const handle = await db();
    const openId = telegramOpenId(inviter);
    const [user] = await handle.select({ openId: users.openId }).from(users).where(eq(users.openId, openId)).limit(1);
    if (!user) return 0; // granted when the inviter first opens the Studio
    return handle.transaction(async tx => {
      const rows = await tx.update(telegramReferrals).set({ rewardedAt: new Date() })
        .where(and(eq(telegramReferrals.inviterTelegramId, inviter), isNotNull(telegramReferrals.qualifiedAt), isNull(telegramReferrals.rewardedAt)))
        .returning({ id: telegramReferrals.id });
      for (const row of rows) {
        await tx.insert(creditsLedger).values({
          ownerOpenId: openId, amount: bonus, idempotencyKey: `tg-ref:${row.id}`, reason: "Referral bonus: a friend joined Amplify Studio",
        }).onConflictDoNothing();
      }
      return rows.length * bonus;
    });
  },
  async stats(inviter) {
    const handle = await db();
    const [row] = await handle.select({
      invited: sql<number>`cast(count(*) as integer)`,
      qualified: sql<number>`cast(count(${telegramReferrals.qualifiedAt}) as integer)`,
      rewarded: sql<number>`cast(count(${telegramReferrals.rewardedAt}) as integer)`,
    }).from(telegramReferrals).where(eq(telegramReferrals.inviterTelegramId, inviter));
    return { invited: row?.invited ?? 0, qualified: row?.qualified ?? 0, creditsEarned: (row?.rewarded ?? 0) * TELEGRAM_REFERRAL_BONUS };
  },
};

let storeOverride: ReferralStore | null = null;
export function setReferralStoreForTests(next: ReferralStore | null) {
  storeOverride = next;
}
function store(): ReferralStore {
  return storeOverride ?? drizzleReferralStore;
}

/** Records a referral. Self-invites, malformed ids and people who already use Amplify are ignored. */
export async function recordReferral(input: { inviter: unknown; invitee: unknown; slug?: unknown; source: ReferralSource }): Promise<boolean> {
  const inviter = String(input.inviter ?? "");
  const invitee = String(input.invitee ?? "");
  if (!TELEGRAM_ID_PATTERN.test(inviter) || !TELEGRAM_ID_PATTERN.test(invitee) || inviter === invitee) return false;
  const slug = typeof input.slug === "string" && SLUG_PATTERN.test(input.slug) ? input.slug : null;
  try {
    if (await store().isExistingUser(invitee)) return false;
    return await store().insert({ invitee, inviter, slug, source: input.source });
  } catch (error) {
    console.warn("[telegram] referral not recorded", error instanceof Error ? error.message : "unknown");
    return false;
  }
}

/** Called after a Studio purchase is paid: qualifies the buyer's referral and rewards the inviter. */
export async function qualifyReferral(invitee: string): Promise<void> {
  try {
    const inviter = await store().qualify(invitee);
    if (inviter) await store().grantPending(inviter, TELEGRAM_REFERRAL_BONUS);
  } catch (error) {
    console.warn("[telegram] referral reward failed", error instanceof Error ? error.message : "unknown");
  }
}

/** Called when an inviter opens the Studio: grants rewards that were waiting for their account. */
export async function grantPendingReferralRewards(inviter: string): Promise<number> {
  try {
    return await store().grantPending(inviter, TELEGRAM_REFERRAL_BONUS);
  } catch {
    return 0;
  }
}

export async function referralSummary(inviter: string) {
  const username = await botUsername().catch(() => null);
  const stats = await store().stats(inviter).catch(() => ({ invited: 0, qualified: 0, creditsEarned: 0 }));
  return {
    bonus: TELEGRAM_REFERRAL_BONUS,
    link: username ? telegramViralLink(username, { studio: true, ref: inviter }, await botLinkMode()) : null,
    ...stats,
  };
}

// --- HTTP handlers ---------------------------------------------------------------------------------
/** POST /api/telegram/referral { initData, ref, slug } — a player opened a game from a friend's link. */
export async function telegramReferral(body: Record<string, unknown>): Promise<TelegramReply> {
  const auth = authenticateTelegram(body);
  if ("status" in auth) return auth;
  const created = await recordReferral({ inviter: body.ref, invitee: auth.user.id, slug: body.slug, source: "game" });
  return { status: 200, body: { ok: true, recorded: created } };
}

function clean(text: unknown, max: number) {
  return String(text ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

/**
 * POST /api/telegram/share { initData, slug, text?, score? } → { ok, id, link }
 * Prepares a rich message (key art + Play button) that WebApp.shareMessage(id) can send to any chat.
 * The link carries the sharer's referral and the score to beat.
 */
export async function telegramPrepareShare(body: Record<string, unknown>): Promise<TelegramReply> {
  const auth = authenticateTelegram(body);
  if ("status" in auth) return auth;
  const slug = String(body.slug ?? "");
  if (!SLUG_PATTERN.test(slug)) return telegramFail(400, "Unknown game.");
  const d = telegramDeps();
  const game = await d.store.findPublishedGame(slug);
  if (!game) return telegramFail(404, "This game is not published.");
  const username = await botUsername();
  if (!username) return telegramFail(503, "Telegram is not enabled on this server.");
  const score = Number(body.score);
  const beat = Number.isFinite(score) && score > 0 ? Math.floor(score) : null;
  const link = telegramViralLink(username, { slug, ref: auth.user.id, beat }, await botLinkMode());
  const name = clean(auth.user.firstName, 40) || "A friend";
  const fallback = beat ? `${name} scored ${beat.toLocaleString("en-US")} in ${game.title}. Can you beat it?` : `${name} challenges you to play ${game.title}.`;
  const caption = `${clean(body.text, 180) || fallback}\n\nFree to play right here in Telegram.`;
  const origin = d.origin.replace(/\/$/, "");
  const image = `${origin}/share/${encodeURIComponent(slug)}/og.jpg`;
  const keyboard = { inline_keyboard: [[{ text: beat ? "🏆 Beat this score" : `▶ Play ${game.title}`.slice(0, 60), url: link }]] };
  const resultId = `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  const response = await d.api("savePreparedInlineMessage", {
    user_id: Number(auth.user.id),
    result: { type: "photo", id: resultId, photo_url: image, thumbnail_url: image, caption, reply_markup: keyboard },
    allow_user_chats: true, allow_group_chats: true, allow_channel_chats: true, allow_bot_chats: false,
  });
  const prepared = response.ok ? (response.result as { id?: unknown } | undefined) : undefined;
  if (!prepared || typeof prepared.id !== "string") {
    // The client falls back to t.me/share/url with the same link.
    return { status: 200, body: { ok: false, link, text: caption, error: response.description ?? "Could not prepare the message." } };
  }
  return { status: 200, body: { ok: true, id: prepared.id, link, text: caption, image } };
}

/** Public growth config for the player page: story image, rewarded-ad block (AdsGram), deep link. */
export async function telegramGrowthConfig(slug: string, inviter?: string | null) {
  const username = await botUsername().catch(() => null);
  const block = (process.env.ADSGRAM_BLOCK_ID ?? "").trim();
  const origin = telegramDeps().origin.replace(/\/$/, "");
  return {
    adsBlockId: /^[A-Za-z0-9_-]{1,40}$/.test(block) ? block : null,
    storyImage: SLUG_PATTERN.test(slug) ? `${origin}/share/${encodeURIComponent(slug)}/og.jpg` : null,
    gameLink: username && SLUG_PATTERN.test(slug) ? telegramViralLink(username, { slug, ref: inviter ?? null }, await botLinkMode()) : null,
    startParam: encodeStartParam({ slug, ref: inviter ?? null }),
  };
}
