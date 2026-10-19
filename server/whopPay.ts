/**
 * Phase 122 — Whop pack payments.
 *   1. POST /api/whop/checkout (verified Whop user) inserts a `pending` row and asks Whop for a hosted
 *      checkout (inline one-time plan priced from OUR pack table, metadata.purchase_id).
 *   2. Whop calls POST /api/whop/webhook. The raw body is verified with the Standard Webhooks helper from
 *      @whop/sdk (WHOP_WEBHOOK_SECRET). `payment.succeeded` marks the row paid ONCE and writes one ledger row
 *      in the same transaction. The return URL never grants anything.
 * Env: WHOP_API_KEY, WHOP_WEBHOOK_SECRET (both server-only), WHOP_ENABLED, WHOP_APP_ID, optional WHOP_ENV=sandbox.
 */
import { and, eq } from "drizzle-orm";
import { creditsLedger, whopCreditPurchases } from "../drizzle/schema";
import { findWhopPack, whopPlanIdFor, type WhopPack } from "@shared/whop";
import { getCreditBalance, getDb } from "./db";

export type WhopPurchaseRow = typeof whopCreditPurchases.$inferSelect;

export type WhopPayStore = {
  insertPending(row: { ownerOpenId: string; pack: WhopPack }): Promise<{ id: number }>;
  setCheckoutConfig(id: number, checkoutConfigId: string): Promise<void>;
  markFailed(id: number): Promise<void>;
  getPurchase(id: number): Promise<WhopPurchaseRow | null>;
  /** Pending -> paid and the ledger credit in ONE transaction. false = already paid / unknown / wrong state. */
  markPaidAndGrant(id: number, paymentId: string): Promise<boolean>;
  markRefundedAndRevoke(paymentId: string): Promise<boolean>;
  balance(openId: string): Promise<number>;
};

async function db() {
  const handle = await getDb();
  if (!handle) throw new Error("Database unavailable");
  return handle;
}

export const drizzleWhopStore: WhopPayStore = {
  async insertPending({ ownerOpenId, pack }) {
    const [row] = await (await db()).insert(whopCreditPurchases).values({
      ownerOpenId, packId: pack.id, credits: pack.credits, priceCents: pack.priceCents,
    }).returning({ id: whopCreditPurchases.id });
    return row;
  },
  async setCheckoutConfig(id, checkoutConfigId) {
    await (await db()).update(whopCreditPurchases).set({ checkoutConfigId }).where(eq(whopCreditPurchases.id, id));
  },
  async markFailed(id) {
    await (await db()).update(whopCreditPurchases).set({ status: "failed" })
      .where(and(eq(whopCreditPurchases.id, id), eq(whopCreditPurchases.status, "pending")));
  },
  async getPurchase(id) {
    const [row] = await (await db()).select().from(whopCreditPurchases).where(eq(whopCreditPurchases.id, id)).limit(1);
    return row ?? null;
  },
  async markPaidAndGrant(id, paymentId) {
    return (await db()).transaction(async tx => {
      const [row] = await tx.update(whopCreditPurchases).set({ status: "paid", paymentId, paidAt: new Date() })
        .where(and(eq(whopCreditPurchases.id, id), eq(whopCreditPurchases.status, "pending"))).returning();
      if (!row) return false;
      const pack = findWhopPack(row.packId);
      await tx.insert(creditsLedger).values({
        ownerOpenId: row.ownerOpenId, amount: row.credits, idempotencyKey: `whop:${row.id}`,
        reason: `Whop: ${pack?.title ?? row.packId}`.slice(0, 120),
      }).onConflictDoNothing();
      return true;
    });
  },
  async markRefundedAndRevoke(paymentId) {
    return (await db()).transaction(async tx => {
      const [row] = await tx.update(whopCreditPurchases).set({ status: "refunded" })
        .where(and(eq(whopCreditPurchases.paymentId, paymentId), eq(whopCreditPurchases.status, "paid"))).returning();
      if (!row) return false;
      await tx.insert(creditsLedger).values({
        ownerOpenId: row.ownerOpenId, amount: -row.credits, idempotencyKey: `whop-refund:${row.id}`, reason: "Whop refund",
      }).onConflictDoNothing();
      return true;
    });
  },
  balance: openId => getCreditBalance(openId),
};

let storeOverride: WhopPayStore | null = null;
export function setWhopStoreForTests(next: WhopPayStore | null) {
  storeOverride = next;
}
export const whopStore = (): WhopPayStore => storeOverride ?? drizzleWhopStore;

export function whopPaymentsEnabled(env: NodeJS.ProcessEnv = process.env) {
  return env.WHOP_ENABLED === "true" && !!env.WHOP_APP_ID && !!env.WHOP_API_KEY && !!env.WHOP_WEBHOOK_SECRET;
}

export type CreateCheckoutFn = (input: { pack: WhopPack; purchaseId: number; ownerOpenId: string; redirectUrl: string }) => Promise<{ id: string; url: string }>;

/** Real Whop call: inline one-time plan from our own price table (the browser never sends an amount). */
export const createWhopCheckoutConfig: CreateCheckoutFn = async ({ pack, purchaseId, ownerOpenId, redirectUrl }) => {
  const apiKey = process.env.WHOP_API_KEY;
  if (!apiKey) throw new Error("WHOP_API_KEY is not configured");
  const { WhopClient, WhopEnvironment } = await import("@whop/sdk");
  // WHOP_ENV=sandbox points every request at sandbox.whop.com (test cards, no real money). Anything else is live.
  const client = new WhopClient({ token: apiKey, ...(process.env.WHOP_ENV === "sandbox" ? { environment: WhopEnvironment.Sandbox } : {}) });
  const planId = whopPlanIdFor(pack.id, process.env);
  const created = await client.checkoutConfigurations.create({
    ...(planId ? { plan_id: planId } : {}),
    ...(planId ? {} : { plan: { title: `${pack.title} (${pack.credits} credits)`, plan_type: "one_time", initial_price: pack.priceCents / 100, currency: "usd" } }),
    metadata: { purchase_id: String(purchaseId), owner: ownerOpenId, pack: pack.id },
    redirect_url: redirectUrl,
  } as never) as { id?: string; purchase_url?: string | null };
  if (!created.id || !created.purchase_url) throw new Error("Whop returned no checkout URL");
  return { id: created.id, url: created.purchase_url };
};

const windows = new Map<string, number[]>();
function allow(userId: string, now: number) {
  const recent = (windows.get(userId) ?? []).filter(at => now - at < 10 * 60_000);
  if (recent.length >= 10) { windows.set(userId, recent); return false; }
  recent.push(now); windows.set(userId, recent);
  if (windows.size > 5000) windows.clear();
  return true;
}

export type CheckoutResult = { ok: true; url: string; purchaseId: number } | { ok: false; status: number; error: string };

export async function startWhopCheckout(
  input: { ownerOpenId: string; packId: unknown; redirectUrl: string; now?: number },
  deps: { store?: WhopPayStore; create?: CreateCheckoutFn } = {},
): Promise<CheckoutResult> {
  const pack = findWhopPack(input.packId);
  if (!pack) return { ok: false, status: 400, error: "Unknown pack." };
  if (!allow(input.ownerOpenId, input.now ?? Date.now())) return { ok: false, status: 429, error: "Too many checkout attempts. Try again in a few minutes." };
  const store = deps.store ?? whopStore();
  const { id } = await store.insertPending({ ownerOpenId: input.ownerOpenId, pack });
  try {
    const cfg = await (deps.create ?? createWhopCheckoutConfig)({ pack, purchaseId: id, ownerOpenId: input.ownerOpenId, redirectUrl: input.redirectUrl });
    await store.setCheckoutConfig(id, cfg.id);
    return { ok: true, url: cfg.url, purchaseId: id };
  } catch (error) {
    console.error("[whop] checkout creation failed", error instanceof Error ? error.message : "unknown");
    await store.markFailed(id).catch(() => undefined);
    return { ok: false, status: 502, error: "Could not open checkout. Please try again." };
  }
}

export type WhopEvent = { type?: string; data?: Record<string, unknown> };
export type WebhookOutcome = "granted" | "duplicate" | "ignored" | "mismatch" | "refunded";

/** Pure fulfilment for an already-verified event. Never trusts the browser; only our own metadata + price table. */
export async function applyWhopEvent(event: WhopEvent, store: WhopPayStore = whopStore()): Promise<WebhookOutcome> {
  const data = event.data ?? {};
  if (event.type === "payment.succeeded") {
    const meta = (data.metadata ?? {}) as Record<string, unknown>;
    const purchaseId = Number(meta.purchase_id);
    const paymentId = typeof data.id === "string" ? data.id : "";
    if (!Number.isInteger(purchaseId) || purchaseId <= 0 || !paymentId) return "ignored";
    const row = await store.getPurchase(purchaseId);
    if (!row) return "ignored";
    if (row.status !== "pending") return "duplicate";
    const currency = typeof data.currency === "string" ? data.currency.toLowerCase() : "usd";
    const total = typeof data.total === "number" ? data.total : typeof data.usd_total === "number" ? data.usd_total : null;
    // Promo codes may lower the price; anything above the list price or in another currency is not ours.
    if (currency !== "usd" || (total !== null && total > row.priceCents / 100 + 0.01)) return "mismatch";
    return (await store.markPaidAndGrant(purchaseId, paymentId)) ? "granted" : "duplicate";
  }
  if (event.type === "refund.created" || event.type === "refund.updated" || event.type === "payment.refunded") {
    // refund.updated also fires for pending/failed/canceled states: only a completed refund revokes credits.
    const refundStatus = typeof data.status === "string" ? data.status.toLowerCase() : "";
    if (event.type === "refund.updated" && !["succeeded", "refunded", "completed", "processed"].includes(refundStatus)) return "ignored";
    if (event.type === "refund.created" && ["failed", "canceled", "cancelled"].includes(refundStatus)) return "ignored";
    const paymentId = typeof data.payment_id === "string" ? data.payment_id : typeof (data.payment as { id?: unknown } | undefined)?.id === "string" ? (data.payment as { id: string }).id : typeof data.id === "string" && event.type === "payment.refunded" ? data.id : "";
    if (!paymentId) return "ignored";
    return (await store.markRefundedAndRevoke(paymentId)) ? "refunded" : "ignored";
  }
  return "ignored";
}
