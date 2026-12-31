/**
 * Phase 108 — Amplify Game Studio in Telegram (English, 2D games).
 *
 * - Sign-in: verified Mini App initData → Amplify account `tg_<telegram id>` (provider
 *   "telegram") → normal Amplify session. Telegram accounts get NO free starting credits.
 * - Credits: Stars credit packs (shared/telegramStudio.ts). The invoice payload is "tc:<id>";
 *   successful_payment marks the row paid once and grants the credits in the same transaction.
 *   A Stars refund removes them again.
 * - Builds/edits/publishing reuse the regular tRPC procedures with that session, so the studio
 *   runs the same engine, QA loop and credit rules as amplify.is.
 * - studioEconomics() compares Stars revenue with the AI cost of Telegram users' builds so the
 *   pack prices can be validated.
 */
import { grantPendingReferralRewards, qualifyReferral, recordReferral, referralSummary } from "./telegramViral";
import { and, eq, gte, ne, sql } from "drizzle-orm";
import { authIdentities, creditsLedger, projectBuilds, projects, telegramCreditPurchases, users } from "../drizzle/schema";
import { ONE_YEAR_MS } from "@shared/const";
import { findStudioPack, STAR_NET_USD, STUDIO_PACKS, telegramOpenId, type StudioPack } from "../shared/telegramStudio";
import { TELEGRAM_CURRENCY } from "../shared/telegram";
import { getCreditBalance, getDb } from "./db";
import { sdk } from "./_core/sdk";
import { startsWith } from "./_core/sqlDialect";
import {
  authenticateTelegram,
  botUsername,
  registerTelegramPaymentHandler,
  telegramDeps,
  telegramFail,
  type TelegramReply,
  type TelegramUser,
} from "./telegram";
import { alertOwner } from "./ownerAlerts";

export type CreditPurchaseRow = {
  id: number; ownerOpenId: string; telegramUserId: string; packId: string; credits: number; stars: number;
  status: "pending" | "paid" | "failed" | "refunded"; chargeId: string | null;
};
export interface StudioStore {
  /** Creates or refreshes the Amplify account for a Telegram user; never grants credits. */
  ensureUser(user: TelegramUser): Promise<string>;
  insertPurchase(row: Omit<CreditPurchaseRow, "id" | "status" | "chargeId">): Promise<{ id: number }>;
  getPurchase(id: number): Promise<CreditPurchaseRow | null>;
  /** pending → paid and grant the credits atomically; false when it was not pending. */
  markPaidAndGrant(id: number, chargeId: string): Promise<boolean>;
  /** paid → refunded and remove the credits atomically; false when no paid row has that charge. */
  markRefundedAndRevoke(chargeId: string): Promise<boolean>;
  balance(openId: string): Promise<number>;
}

async function db() {
  const handle = await getDb();
  if (!handle) throw new Error("Database is not available");
  return handle;
}

export const drizzleStudioStore: StudioStore = {
  async ensureUser(user) {
    const openId = telegramOpenId(user.id);
    const name = [user.firstName, user.lastName].filter(Boolean).join(" ").slice(0, 120) || (user.username ? `@${user.username}` : "Telegram player");
    const now = new Date();
    const handle = await db();
    await handle.transaction(async tx => {
      await tx.insert(users).values({ openId, name, loginMethod: "telegram", lastSignedIn: now })
        .onConflictDoUpdate({ target: users.openId, set: { name, lastSignedIn: now } });
      const [row] = await tx.select({ id: users.id }).from(users).where(eq(users.openId, openId)).limit(1);
      if (!row) throw new Error("Telegram user could not be resolved");
      await tx.insert(authIdentities).values({ userId: row.id, provider: "telegram", providerSubject: String(user.id), lastSeenAt: now })
        .onConflictDoUpdate({ target: [authIdentities.userId, authIdentities.provider], set: { lastSeenAt: now } });
    });
    return openId;
  },
  async insertPurchase(row) {
    const handle = await db();
    const [inserted] = await handle.insert(telegramCreditPurchases).values(row).returning({ id: telegramCreditPurchases.id });
    return inserted;
  },
  async getPurchase(id) {
    const handle = await db();
    const [row] = await handle.select().from(telegramCreditPurchases).where(eq(telegramCreditPurchases.id, id)).limit(1);
    return row ?? null;
  },
  async markPaidAndGrant(id, chargeId) {
    const handle = await db();
    return handle.transaction(async tx => {
      const [row] = await tx.update(telegramCreditPurchases).set({ status: "paid", chargeId, paidAt: new Date() })
        .where(and(eq(telegramCreditPurchases.id, id), eq(telegramCreditPurchases.status, "pending"))).returning();
      if (!row) return false;
      const pack = findStudioPack(row.packId);
      await tx.insert(creditsLedger).values({
        ownerOpenId: row.ownerOpenId, amount: row.credits, idempotencyKey: `tg-stars:${row.id}`,
        reason: `Telegram Stars: ${pack?.title ?? row.packId}`.slice(0, 120),
      }).onConflictDoNothing();
      return true;
    });
  },
  async markRefundedAndRevoke(chargeId) {
    const handle = await db();
    return handle.transaction(async tx => {
      const [row] = await tx.update(telegramCreditPurchases).set({ status: "refunded" })
        .where(and(eq(telegramCreditPurchases.chargeId, chargeId), eq(telegramCreditPurchases.status, "paid"))).returning();
      if (!row) return false;
      await tx.insert(creditsLedger).values({
        ownerOpenId: row.ownerOpenId, amount: -row.credits, idempotencyKey: `tg-stars-refund:${row.id}`, reason: "Telegram Stars refund",
      }).onConflictDoNothing();
      return true;
    });
  },
  balance: openId => getCreditBalance(openId),
};

let storeOverride: StudioStore | null = null;
export function setStudioStoreForTests(next: StudioStore | null) {
  storeOverride = next;
}
function store(): StudioStore {
  return storeOverride ?? drizzleStudioStore;
}

const invoiceWindows = new Map<string, number[]>();
function allowInvoice(userId: string, now: number) {
  const recent = (invoiceWindows.get(userId) ?? []).filter(at => now - at < 10 * 60_000);
  if (recent.length >= 10) {
    invoiceWindows.set(userId, recent);
    return false;
  }
  recent.push(now);
  invoiceWindows.set(userId, recent);
  if (invoiceWindows.size > 5000) invoiceWindows.clear();
  return true;
}

function publicPack(pack: StudioPack) {
  return { id: pack.id, title: pack.title, description: pack.description, stars: pack.stars, credits: pack.credits, games: pack.games };
}

/** Studio sessions last 30 days; reopening the studio from Telegram renews them. */
const STUDIO_SESSION_MS = Math.min(30 * 24 * 60 * 60_000, ONE_YEAR_MS);
export const STUDIO_SESSION_MAX_AGE_MS = STUDIO_SESSION_MS;

export type StudioSessionReply = TelegramReply & { token?: string };

export async function studioSession(body: Record<string, unknown>): Promise<StudioSessionReply> {
  const auth = authenticateTelegram(body);
  if ("status" in auth) return auth;
  // Phase 110: a friend's invite link (?ref= on the studio URL) — must run before the user row exists.
  if (body.ref != null) await recordReferral({ inviter: body.ref, invitee: auth.user.id, source: "studio" });
  const openId = await store().ensureUser(auth.user);
  await grantPendingReferralRewards(auth.user.id);
  const name = auth.user.firstName || auth.user.username || "Player";
  const token = await sdk.createSessionToken(openId, { name, expiresInMs: STUDIO_SESSION_MS });
  const [balance, username, referrals] = await Promise.all([store().balance(openId), botUsername().catch(() => null), referralSummary(auth.user.id)]);
  return {
    status: 200,
    token,
    body: {
      ok: true,
      token,
      user: { name, username: auth.user.username ?? null },
      balance,
      packs: STUDIO_PACKS.map(publicPack),
      botUsername: username,
      startParam: auth.startParam ?? null,
      referrals,
    },
  };
}

export async function studioInvoice(body: Record<string, unknown>): Promise<TelegramReply> {
  const auth = authenticateTelegram(body);
  if ("status" in auth) return auth;
  const pack = findStudioPack(body.pack);
  if (!pack) return telegramFail(400, "Unknown credit pack.");
  const d = telegramDeps();
  if (!allowInvoice(auth.user.id, d.now())) return telegramFail(429, "Too many purchase attempts. Try again in a few minutes.");
  const ownerOpenId = await store().ensureUser(auth.user);
  const row = await store().insertPurchase({
    ownerOpenId, telegramUserId: auth.user.id, packId: pack.id, credits: pack.credits, stars: pack.stars,
  });
  const link = await d.api("createInvoiceLink", {
    title: `Amplify ${pack.title}`.slice(0, 32),
    description: `${pack.description} Credits are added to your Amplify Game Studio account. Terms: amplify.is/terms`.slice(0, 255),
    payload: `tc:${row.id}`,
    currency: TELEGRAM_CURRENCY,
    prices: [{ label: `${pack.credits} credits`, amount: pack.stars }],
  });
  if (!link.ok || typeof link.result !== "string") {
    console.warn("[telegram-studio] createInvoiceLink failed", link.description ?? "unknown");
    return telegramFail(502, "Telegram could not create the invoice. Try again.");
  }
  return { status: 200, body: { ok: true, purchaseId: row.id, link: link.result, stars: pack.stars, credits: pack.credits } };
}

export async function studioPurchaseStatus(body: Record<string, unknown>): Promise<TelegramReply> {
  const auth = authenticateTelegram(body);
  if ("status" in auth) return auth;
  const id = Number(body.purchaseId);
  if (!Number.isInteger(id) || id <= 0) return telegramFail(400, "Invalid purchase.");
  const row = await store().getPurchase(id);
  if (!row || row.telegramUserId !== auth.user.id) return telegramFail(404, "Purchase not found.");
  const balance = await store().balance(row.ownerOpenId);
  return { status: 200, body: { ok: true, status: row.status, credits: row.credits, balance } };
}

registerTelegramPaymentHandler("tc", {
  async preCheckout(id, fromUserId, currency, totalAmount) {
    const row = await store().getPurchase(id);
    return Boolean(row && row.status === "pending" && row.telegramUserId === fromUserId
      && currency === TELEGRAM_CURRENCY && totalAmount === row.stars);
  },
  async paid(id, payment) {
    const row = await store().getPurchase(id);
    if (!row || payment.currency !== TELEGRAM_CURRENCY || payment.total_amount !== row.stars) return false;
    const granted = await store().markPaidAndGrant(row.id, payment.telegram_payment_charge_id.slice(0, 255));
    if (granted) { await qualifyReferral(row.telegramUserId); alertOwner("Ný Telegram-kaup í Amplify", [`${row.stars} Stars greiddar.`], `tg:${row.id}`); }
    return granted;
  },
  refunded: async chargeId => { const ok = await store().markRefundedAndRevoke(chargeId); if (ok) alertOwner("Telegram-endurgreiðsla í Amplify", ["Inneign var tekin til baka vegna endurgreiðslu."], `tg-refund:${chargeId}`); return ok; },
});

// --- economics (admin) ----------------------------------------------------------------------------
export type StudioEconomics = {
  days: number;
  telegramUsers: number;
  buyers: number;
  purchases: number;
  starsSold: number;
  creditsSold: number;
  revenueUsd: number;
  builds: number;
  failedBuilds: number;
  creditsSpent: number;
  aiCostUsd: number;
  marginUsd: number;
  /** Revenue / AI cost; ≥ 3 is the target. Null until there is cost. */
  costCoverage: number | null;
  /** Average AI cost of one successful create build by Telegram users. */
  avgCreateCostUsd: number | null;
  starNetUsd: number;
  packs: Array<{ id: string; title: string; stars: number; credits: number; sold: number }>;
};

export async function studioEconomics(days = 30): Promise<StudioEconomics> {
  const handle = await db();
  const since = new Date(Date.now() - days * 24 * 60 * 60_000);
  const tgOwner = startsWith(projects.ownerOpenId, "tg_");
  const [purchaseRows, buildRows, userRows] = await Promise.all([
    handle.select({
      packId: telegramCreditPurchases.packId,
      sold: sql<number>`cast(count(*) as integer)`,
      stars: sql<number>`cast(coalesce(sum(${telegramCreditPurchases.stars}), 0) as integer)`,
      credits: sql<number>`cast(coalesce(sum(${telegramCreditPurchases.credits}), 0) as integer)`,
      buyers: sql<number>`cast(count(distinct ${telegramCreditPurchases.ownerOpenId}) as integer)`,
    }).from(telegramCreditPurchases)
      .where(and(eq(telegramCreditPurchases.status, "paid"), gte(telegramCreditPurchases.paidAt, since)))
      .groupBy(telegramCreditPurchases.packId),
    handle.select({
      kind: projectBuilds.kind,
      status: projectBuilds.status,
      n: sql<number>`cast(count(*) as integer)`,
      cost: sql<number>`cast(coalesce(sum(${projectBuilds.costMicroUsd}), 0) as bigint)`,
      credits: sql<number>`cast(coalesce(sum(${projectBuilds.creditsCharged}), 0) as integer)`,
    }).from(projectBuilds).innerJoin(projects, eq(projects.id, projectBuilds.projectId))
      .where(and(tgOwner, gte(projectBuilds.createdAt, since), ne(projectBuilds.kind, "manual")))
      .groupBy(projectBuilds.kind, projectBuilds.status),
    handle.select({ n: sql<number>`cast(count(*) as integer)` }).from(users).where(startsWith(users.openId, "tg_")),
  ]);
  const starsSold = purchaseRows.reduce((sum, row) => sum + Number(row.stars), 0);
  const revenueUsd = round2(starsSold * STAR_NET_USD);
  let builds = 0, failedBuilds = 0, creditsSpent = 0, costMicro = 0, createCost = 0, creates = 0;
  for (const row of buildRows) {
    const n = Number(row.n);
    builds += n;
    if (row.status === "failed") failedBuilds += n;
    else creditsSpent += Number(row.credits);
    costMicro += Number(row.cost);
    if (row.kind === "create" && row.status === "succeeded") { creates += n; createCost += Number(row.cost); }
  }
  const aiCostUsd = round2(costMicro / 1e6);
  return {
    days,
    telegramUsers: Number(userRows[0]?.n ?? 0),
    buyers: purchaseRows.reduce((max, row) => Math.max(max, Number(row.buyers)), 0),
    purchases: purchaseRows.reduce((sum, row) => sum + Number(row.sold), 0),
    starsSold,
    creditsSold: purchaseRows.reduce((sum, row) => sum + Number(row.credits), 0),
    revenueUsd,
    builds,
    failedBuilds,
    creditsSpent,
    aiCostUsd,
    marginUsd: round2(revenueUsd - aiCostUsd),
    costCoverage: aiCostUsd > 0 ? round2(revenueUsd / aiCostUsd) : null,
    avgCreateCostUsd: creates > 0 ? round2(createCost / creates / 1e6) : null,
    starNetUsd: STAR_NET_USD,
    packs: STUDIO_PACKS.map(pack => ({
      id: pack.id, title: pack.title, stars: pack.stars, credits: pack.credits,
      sold: Number(purchaseRows.find(row => row.packId === pack.id)?.sold ?? 0),
    })),
  };
}
function round2(value: number) {
  return Math.round(value * 100) / 100;
}
