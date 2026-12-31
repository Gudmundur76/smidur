import Stripe from "stripe";
import { PREVIEW_HOST, configuredOrigins } from "./_core/origin";
import { and, desc, eq, ne, sql } from "drizzle-orm";
import { creditPurchases, creditsLedger, stripeEvents, type CreditPurchase } from "../drizzle/schema";
import { formatIsk, getCreditPack, toStripeIskAmount } from "../shared/creditPacks";
import { getDb } from "./db";
import { notifyOwner } from "./_core/notification";
import { startsWith } from "./_core/sqlDialect";
import { alertOwner } from "./ownerAlerts";

/**
 * Stripe key selection. A live secret key with a test publishable key breaks embedded checkout,
 * so every key is chosen to match one mode (live/test), derived from the publishable key.
 * Owner-set names (STRIPE_SECRET / STRIPE_PUBLIC / STRIPE_WEBHOOK) are tried before the
 * sandbox-managed names (STRIPE_SECRET_KEY / VITE_STRIPE_PUBLISHABLE_KEY / STRIPE_WEBHOOK_SECRET).
 */
type StripeMode = "live" | "test";
const pickKey = (names: string[], re: RegExp): string | undefined =>
  names.map((n) => process.env[n]).find((k): k is string => typeof k === "string" && re.test(k));
function publishableCandidates() {
  return pickAll(["STRIPE_PUBLIC", "STRIPE_PUBLISHABLE_KEY", "VITE_STRIPE_PUBLISHABLE_KEY"], /^pk_(live|test)_/);
}
function pickAll(names: string[], re: RegExp): string[] {
  return names.map((n) => process.env[n]).filter((k): k is string => typeof k === "string" && re.test(k));
}
export function stripeMode(): StripeMode | null {
  const pk = publishableCandidates()[0];
  if (pk) return pk.startsWith("pk_live_") ? "live" : "test";
  const sk = pickKey(["STRIPE_SECRET", "STRIPE_SECRET_KEY"], /^(sk|rk)_(live|test)_/);
  return sk ? (sk.includes("_live_") ? "live" : "test") : null;
}
export function stripePublishableKey(): string | null {
  const m = stripeMode();
  return publishableCandidates().find((k) => k.includes(`_${m}_`)) ?? null;
}
export function stripeSecretKey(): string | undefined {
  const m = stripeMode();
  return m ? pickKey(["STRIPE_SECRET", "STRIPE_SECRET_KEY"], new RegExp(`^(sk|rk)_${m}_`)) : undefined;
}
export function stripeWebhookSecret(): string | undefined {
  // Live webhook secret is owner-set (STRIPE_WEBHOOK); the managed one belongs to the sandbox account.
  const names = stripeMode() === "live" ? ["STRIPE_WEBHOOK", "STRIPE_WEBHOOK_SECRET"] : ["STRIPE_WEBHOOK_SECRET", "STRIPE_WEBHOOK"];
  return pickKey(names, /^whsec_/);
}

// ---------------------------------------------------------------------------
// Errors (Icelandic messages are safe to show to the buyer)
// ---------------------------------------------------------------------------
export class BillingUnavailableError extends Error {
  constructor() {
    super("Greiðslur eru ekki virkar enn. Reyndu aftur síðar.");
    this.name = "BillingUnavailableError";
  }
}
export class UnknownPackError extends Error {
  constructor() {
    super("Þessi inneignapakki er ekki til.");
    this.name = "UnknownPackError";
  }
}
export class InvalidReturnOriginError extends Error {
  constructor() {
    super("Ógild vefslóð fyrir greiðsluskil.");
    this.name = "InvalidReturnOriginError";
  }
}
export class CheckoutRateLimitError extends Error {
  constructor() {
    super("Of margar greiðslutilraunir á stuttum tíma. Bíddu í nokkrar mínútur og reyndu aftur.");
    this.name = "CheckoutRateLimitError";
  }
}
export class PurchaseNotFoundError extends Error {
  constructor() {
    super("Þessi kaup fundust ekki á þínum aðgangi.");
    this.name = "PurchaseNotFoundError";
  }
}
export class WebhookSignatureError extends Error {
  constructor() {
    super("Invalid Stripe signature");
    this.name = "WebhookSignatureError";
  }
}

// ---------------------------------------------------------------------------
// Persistence boundary. Production uses Drizzle/Neon; tests use memory.
// ---------------------------------------------------------------------------
export type NewCreditPurchase = Pick<CreditPurchase, "userOpenId" | "packId" | "credits" | "amountIsk" | "checkoutSessionId"> &
  Partial<Pick<CreditPurchase, "tenantId" | "currency" | "amountMinor">>;

export interface BillingTx {
  /** Records a processed Stripe event id. Returns false when it was already recorded. */
  recordEvent(eventId: string, type: string): Promise<boolean>;
  findPurchaseBySession(sessionId: string): Promise<CreditPurchase | undefined>;
  markExpired(purchaseId: number): Promise<void>;
  markFailed(purchaseId: number): Promise<void>;
  /** Moves a non-paid purchase to paid. Returns undefined when another writer already did. */
  markPaid(purchaseId: number, paymentIntentId: string | null, paidAt: Date): Promise<CreditPurchase | undefined>;
  /** Idempotent ledger credit keyed by (owner, idempotencyKey). */
  grantCredits(entry: { ownerOpenId: string; amount: number; idempotencyKey: string; reason: string }): Promise<void>;
  findPurchaseByPaymentIntent(paymentIntentId: string): Promise<CreditPurchase | undefined>;
  /** Current ledger balance of the owner (sum of all entries). */
  balanceOf(ownerOpenId: string): Promise<number>;
  /** Credits already taken back for this purchase by earlier refund events (positive number). */
  revokedForPurchase(ownerOpenId: string, purchaseId: number): Promise<number>;
}

export interface BillingStore {
  insertPurchase(row: NewCreditPurchase): Promise<void>;
  hasEvent(eventId: string): Promise<boolean>;
  findPurchaseForUser(sessionId: string, userOpenId: string): Promise<CreditPurchase | undefined>;
  listPurchases(userOpenId: string, limit: number): Promise<CreditPurchase[]>;
  transaction<T>(work: (tx: BillingTx) => Promise<T>): Promise<T>;
}

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;
type DrizzleTx = Parameters<Parameters<Db["transaction"]>[0]>[0];

async function requireDb(): Promise<Db> {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return db;
}

function drizzleTx(tx: DrizzleTx): BillingTx {
  return {
    async recordEvent(eventId, type) {
      const rows = await tx
        .insert(stripeEvents)
        .values({ eventId, type: type.slice(0, 80) })
        .onConflictDoNothing()
        .returning({ eventId: stripeEvents.eventId });
      return rows.length > 0;
    },
    async findPurchaseBySession(sessionId) {
      const [row] = await tx.select().from(creditPurchases).where(eq(creditPurchases.checkoutSessionId, sessionId)).limit(1);
      return row;
    },
    async markExpired(purchaseId) {
      await tx.update(creditPurchases).set({ status: "expired" }).where(and(eq(creditPurchases.id, purchaseId), eq(creditPurchases.status, "pending")));
    },
    async markFailed(purchaseId) {
      await tx.update(creditPurchases).set({ status: "failed" }).where(and(eq(creditPurchases.id, purchaseId), ne(creditPurchases.status, "paid")));
    },
    async markPaid(purchaseId, paymentIntentId, paidAt) {
      // Row lock + status predicate: a concurrent webhook/reconcile updates 0 rows.
      const [row] = await tx
        .update(creditPurchases)
        .set({ status: "paid", paidAt, paymentIntentId })
        .where(and(eq(creditPurchases.id, purchaseId), ne(creditPurchases.status, "paid")))
        .returning();
      return row;
    },
    async grantCredits(entry) {
      await tx.insert(creditsLedger).values(entry).onConflictDoNothing();
    },
    async findPurchaseByPaymentIntent(paymentIntentId) {
      const [row] = await tx.select().from(creditPurchases).where(eq(creditPurchases.paymentIntentId, paymentIntentId)).limit(1);
      return row;
    },
    async balanceOf(ownerOpenId) {
      const [row] = await tx.select({ total: sql<number>`cast(coalesce(sum(${creditsLedger.amount}), 0) as integer)` }).from(creditsLedger).where(eq(creditsLedger.ownerOpenId, ownerOpenId));
      return Number(row?.total ?? 0);
    },
    async revokedForPurchase(ownerOpenId, purchaseId) {
      const [row] = await tx
        .select({ total: sql<number>`cast(coalesce(sum(${creditsLedger.amount}), 0) as integer)` })
        .from(creditsLedger)
        .where(and(eq(creditsLedger.ownerOpenId, ownerOpenId), startsWith(creditsLedger.idempotencyKey, `stripe-refund:${purchaseId}:`)));
      return -Number(row?.total ?? 0);
    },
  };
}

const drizzleStore: BillingStore = {
  async insertPurchase(row) {
    await (await requireDb()).insert(creditPurchases).values(row);
  },
  async hasEvent(eventId) {
    const [row] = await (await requireDb()).select({ eventId: stripeEvents.eventId }).from(stripeEvents).where(eq(stripeEvents.eventId, eventId)).limit(1);
    return Boolean(row);
  },
  async findPurchaseForUser(sessionId, userOpenId) {
    const [row] = await (await requireDb())
      .select()
      .from(creditPurchases)
      .where(and(eq(creditPurchases.checkoutSessionId, sessionId), eq(creditPurchases.userOpenId, userOpenId)))
      .limit(1);
    return row;
  },
  async listPurchases(userOpenId, limit) {
    return (await requireDb()).select().from(creditPurchases).where(eq(creditPurchases.userOpenId, userOpenId)).orderBy(desc(creditPurchases.createdAt)).limit(limit);
  },
  async transaction(work) {
    return (await requireDb()).transaction(tx => work(drizzleTx(tx)));
  },
};

let storeOverride: BillingStore | null = null;
export function setBillingStoreForTests(store: BillingStore | null) {
  storeOverride = store;
}
/** Phase 105: shared with the PayPal flow so both providers use one purchase/ledger store. */
export function billingStore(): BillingStore {
  return store();
}
function store(): BillingStore {
  return storeOverride ?? drizzleStore;
}

// ---------------------------------------------------------------------------
// Stripe client (server-only secret; tests may inject a client)
// ---------------------------------------------------------------------------
let stripeClient: Stripe | null = null;
let stripeOverride: Stripe | null = null;

export function setStripeClientForTests(client: Stripe | null) {
  stripeOverride = client;
}

export function isBillingConfigured() {
  return Boolean(stripeOverride || stripeSecretKey());
}

/** Phase 88: shared Stripe client for app payments (same platform account and test override). */
export function platformStripe(): Stripe {
  return stripe();
}

function stripe(): Stripe {
  if (stripeOverride) return stripeOverride;
  const key = stripeSecretKey();
  if (!key) throw new BillingUnavailableError();
  if (!stripeClient) {
    stripeClient = new Stripe(key, { maxNetworkRetries: 2, timeout: 20_000, appInfo: { name: "Amplify" } });
  }
  return stripeClient;
}

// ---------------------------------------------------------------------------
// Guards
// ---------------------------------------------------------------------------
const CHECKOUT_WINDOW_MS = 10 * 60_000;
export const CHECKOUT_MAX_PER_WINDOW = 8;
const checkoutAttempts = new Map<string, { windowStart: number; count: number }>();

export function enforceCheckoutRateLimit(identity: string, now = Date.now()) {
  const current = checkoutAttempts.get(identity);
  if (!current || now - current.windowStart >= CHECKOUT_WINDOW_MS) {
    checkoutAttempts.set(identity, { windowStart: now, count: 1 });
    if (checkoutAttempts.size > 10_000) {
      for (const [key, entry] of checkoutAttempts) {
        if (now - entry.windowStart >= CHECKOUT_WINDOW_MS) checkoutAttempts.delete(key);
      }
    }
    return;
  }
  if (current.count >= CHECKOUT_MAX_PER_WINDOW) throw new CheckoutRateLimitError();
  current.count += 1;
}

export function resetCheckoutRateLimitForTests() {
  checkoutAttempts.clear();
}

function normalizeOrigin(candidate: string): { origin: string; host: string; url: URL } {
  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    throw new InvalidReturnOriginError();
  }
  if ((url.protocol !== "https:" && url.protocol !== "http:") || url.username || url.password) throw new InvalidReturnOriginError();
  const host = url.hostname.replace(/\.$/, "").toLowerCase();
  return { origin: `${url.protocol}//${host}${url.port ? `:${url.port}` : ""}`, host, url };
}

export type ReturnOriginContext = {
  /** Browser-sent Origin header of the checkout request. */
  requestOrigin?: string | null;
  /** Defaults to NODE_ENV === "production". */
  production?: boolean;
};

/**
 * Stripe redirects the buyer back to this origin, so it must be an origin the
 * app is actually served from — never an arbitrary value from the browser.
 * Production accepts only the exact configured origins. Development also
 * accepts localhost and the Cloud Preview origin the request came from.
 */
export function resolveReturnOrigin(candidate: string, context: ReturnOriginContext = {}): string {
  const { origin, host, url } = normalizeOrigin(candidate);
  if (configuredOrigins().has(origin)) return origin;
  const production = context.production ?? process.env.NODE_ENV === "production";
  if (!production) {
    const isLocal = host === "localhost" || host === "127.0.0.1";
    if (isLocal) return origin;
    const sameAsRequest = (() => {
      try {
        return Boolean(context.requestOrigin) && normalizeOrigin(context.requestOrigin!).origin === origin;
      } catch {
        return false;
      }
    })();
    if (url.protocol === "https:" && !url.port && PREVIEW_HOST.test(host) && sameAsRequest) return origin;
  }
  throw new InvalidReturnOriginError();
}

// ---------------------------------------------------------------------------
// Checkout
// ---------------------------------------------------------------------------
export type CheckoutUser = { openId: string; email?: string | null; name?: string | null };

export async function createCreditCheckout(input: { user: CheckoutUser; packId: string; returnOrigin: string; originContext?: ReturnOriginContext; now?: number; embedded?: boolean; currency?: "isk" | "usd" }) {
  const pack = getCreditPack(input.packId);
  if (!pack) throw new UnknownPackError();
  const origin = resolveReturnOrigin(input.returnOrigin, input.originContext);

  const email = input.user.email?.trim() || undefined;
  const nowSeconds = Math.floor((input.now ?? Date.now()) / 1000);
  const embedded = input.embedded === true;
  const usd = input.currency === "usd";
  const session = await stripe().checkout.sessions.create({
    mode: "payment",
    line_items: [
      {
        quantity: 1,
        price_data: {
          currency: usd ? "usd" : "isk",
          unit_amount: usd ? pack.priceUsdCents : toStripeIskAmount(pack.priceIsk),
          product_data: usd
            ? { name: `Amplify credits — ${pack.nameEn}`, description: `${pack.credits} build credits for Amplify` }
            : { name: `Amplify inneign — ${pack.name}`, description: `${pack.credits} inneignir fyrir Amplify` },
        },
      },
    ],
    customer_email: email,
    client_reference_id: input.user.openId,
    metadata: {
      user_id: input.user.openId,
      pack_id: pack.id,
      credits: String(pack.credits),
      customer_email: email ?? "",
      customer_name: (input.user.name ?? "").slice(0, 200),
    },
    payment_intent_data: { metadata: { user_id: input.user.openId, pack_id: pack.id } },
    allow_promotion_codes: true,
    // Stripe's minimum is 30 minutes; a short window keeps "pending" honest.
    expires_at: nowSeconds + 31 * 60,
    ...(embedded
      ? { ui_mode: "embedded_page" as const, return_url: `${origin}/inneign?kaup={CHECKOUT_SESSION_ID}` }
      : { success_url: `${origin}/inneign?kaup={CHECKOUT_SESSION_ID}`, cancel_url: `${origin}/inneign?stada=haett` }),
  });
  if (embedded ? !session.client_secret : !session.url) throw new Error("Stripe returned a session without a checkout target");

  try {
    await store().insertPurchase({
      userOpenId: input.user.openId,
      packId: pack.id,
      credits: pack.credits,
      amountIsk: pack.priceIsk,
      checkoutSessionId: session.id,
      ...(usd ? { currency: "usd", amountMinor: pack.priceUsdCents } : {}),
    });
  } catch (error) {
    // Phase 66: never leave a payable session without a purchase row (it could never be fulfilled).
    await stripe().checkout.sessions.expire(session.id).catch(() => undefined);
    throw error;
  }
  return { url: session.url ?? null, clientSecret: embedded ? session.client_secret : null, sessionId: session.id };
}

// ---------------------------------------------------------------------------
// Fulfilment — the only place credits are granted for a purchase.
// Called from the signed webhook and from server-side reconciliation that
// retrieves the session from Stripe; never from redirect parameters.
// ---------------------------------------------------------------------------
export type SessionFacts = Pick<
  Stripe.Checkout.Session,
  "id" | "mode" | "status" | "payment_status" | "amount_subtotal" | "currency" | "client_reference_id" | "payment_intent"
>;
export type FulfilOutcome = "fulfilled" | "already_paid" | "pending" | "expired" | "rejected" | "unknown_session";

export function checkSessionMatchesPurchase(
  session: SessionFacts,
  purchase: Pick<CreditPurchase, "packId" | "amountIsk" | "userOpenId"> & Partial<Pick<CreditPurchase, "tenantId" | "currency" | "amountMinor">>,
) {
  if (purchase.tenantId) {
    // Phase 84: white-label sale. The pack was validated against the tenant's own price list at
    // checkout and its exact currency/minor amount stored; Stripe must agree with both.
    if (!purchase.currency || !purchase.amountMinor) return false;
    if ((session.currency ?? "").toLowerCase() !== purchase.currency.toLowerCase()) return false;
    if (session.amount_subtotal !== purchase.amountMinor) return false;
    if (session.client_reference_id && session.client_reference_id !== purchase.userOpenId) return false;
    return true;
  }
  const ownPack = getCreditPack(purchase.packId);
  if (!ownPack) return false;
  if ((purchase.currency ?? "isk").toLowerCase() === "usd") {
    // International checkout: Stripe must agree with the pack's USD price and the stored amount.
    if ((session.currency ?? "").toLowerCase() !== "usd") return false;
    if (session.amount_subtotal !== ownPack.priceUsdCents || purchase.amountMinor !== ownPack.priceUsdCents) return false;
    if (session.client_reference_id && session.client_reference_id !== purchase.userOpenId) return false;
    return true;
  }
  if ((session.currency ?? "").toLowerCase() !== "isk") return false;
  // Subtotal is before promotion codes, so discounts do not break the match.
  if (session.amount_subtotal !== toStripeIskAmount(purchase.amountIsk)) return false;
  if (session.client_reference_id && session.client_reference_id !== purchase.userOpenId) return false;
  return true;
}

async function applySession(tx: BillingTx, session: SessionFacts, now: Date): Promise<{ outcome: FulfilOutcome; purchase?: CreditPurchase }> {
  const purchase = await tx.findPurchaseBySession(session.id);
  if (!purchase) {
    console.warn("[Billing] Checkout session without a stored purchase", { sessionId: session.id });
    return { outcome: "unknown_session" };
  }
  if (purchase.status === "paid") return { outcome: "already_paid", purchase };
  if (session.status === "expired") {
    if (purchase.status === "pending") await tx.markExpired(purchase.id);
    return { outcome: "expired", purchase };
  }
  if (session.mode !== "payment" || session.payment_status !== "paid") return { outcome: "pending", purchase };
  if (!checkSessionMatchesPurchase(session, purchase)) {
    console.error("[Billing] Paid session does not match stored purchase", { sessionId: session.id, purchaseId: purchase.id });
    await tx.markFailed(purchase.id);
    return { outcome: "rejected", purchase };
  }
  const paymentIntentId = typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id ?? null;
  const updated = await tx.markPaid(purchase.id, paymentIntentId, now);
  if (!updated) return { outcome: "already_paid", purchase };
  const packName = purchase.tenantId ? purchase.packId : getCreditPack(purchase.packId)?.name ?? purchase.packId;
  await tx.grantCredits({
    ownerOpenId: purchase.userOpenId,
    amount: purchase.credits,
    idempotencyKey: `stripe:${session.id}`.slice(0, 128),
    reason: `Inneignakaup: ${packName}`.slice(0, 120),
  });
  return { outcome: "fulfilled", purchase: updated };
}

export function notifyPurchase(purchase: CreditPurchase) {
  if (purchase.tenantId) {
    void notifyOwner({
      title: "Ný white-label sala",
      content: `${purchase.credits} inneignir (${purchase.packId}, ${((purchase.amountMinor ?? 0) / 100).toLocaleString("is-IS")} ${purchase.currency.toUpperCase()}) seldar á white-label síðu #${purchase.tenantId}.`,
    }).catch(() => undefined);
    return;
  }
  const packName = getCreditPack(purchase.packId)?.name ?? purchase.packId;
  void notifyOwner({
    title: "Ný inneignakaup í Amplify",
    content: `${purchase.credits} inneignir (${packName}, ${formatIsk(purchase.amountIsk)}) voru greiddar.`,
  }).catch(() => undefined);
}

// The platform webhook subscription delivers checkout.session.completed and
// payment_intent.* events; the other session events are handled if sent.
const SESSION_EVENTS = new Set(["checkout.session.completed", "checkout.session.async_payment_succeeded", "checkout.session.expired"]);

async function routeAppPaymentEvent(event: Pick<Stripe.Event, "type" | "data">): Promise<boolean> {
  const { applyAccountUpdated, applyAppOrderSession } = await import("./appPayments");
  if (event.type === "account.updated") {
    await applyAccountUpdated(event.data.object as Stripe.Account);
    return true;
  }
  if (SESSION_EVENTS.has(event.type)) {
    const session = event.data.object as Stripe.Checkout.Session;
    if (session.metadata?.kind !== "app_order") return false;
    await applyAppOrderSession(session);
    return true;
  }
  if (event.type.startsWith("payment_intent.")) {
    const intent = event.data.object as Stripe.PaymentIntent;
    if (intent.metadata?.kind !== "app_order") return false;
    if (event.type === "payment_intent.succeeded") {
      const sessions = await stripe().checkout.sessions.list({ payment_intent: intent.id, limit: 1 });
      if (sessions.data[0]) await applyAppOrderSession(sessions.data[0]);
    }
    return true;
  }
  return false;
}

/** Resolves the Checkout Session an event refers to, or null when it is not an Amplify credit purchase. */
async function resolveSessionForEvent(event: Pick<Stripe.Event, "type" | "data">): Promise<SessionFacts | null> {
  if (SESSION_EVENTS.has(event.type)) return event.data.object as Stripe.Checkout.Session;
  if (event.type === "payment_intent.succeeded") {
    const intent = event.data.object as Stripe.PaymentIntent;
    if (!intent.metadata?.pack_id) return null;
    const sessions = await stripe().checkout.sessions.list({ payment_intent: intent.id, limit: 1 });
    return sessions.data[0] ?? null;
  }
  return null;
}

/**
 * charge.refunded: takes back the UNUSED part of the credits (policy: 14-day refund on unused credits).
 * Never drives the balance negative; partial refunds revoke proportionally; repeats are idempotent per amount.
 * Purchase status stays "paid" (no enum change); the ledger row stripe-refund:<purchaseId>:<amountRefunded> is the record.
 */
export async function applyChargeRefund(tx: BillingTx, charge: Pick<Stripe.Charge, "payment_intent" | "amount" | "amount_refunded">): Promise<"revoked" | "nothing" | "unknown"> {
  const intentId = typeof charge.payment_intent === "string" ? charge.payment_intent : charge.payment_intent?.id;
  if (!intentId || !charge.amount) return "unknown";
  const purchase = await tx.findPurchaseByPaymentIntent(intentId);
  if (!purchase || purchase.status !== "paid") return "unknown";
  const share = Math.min(1, Math.max(0, charge.amount_refunded / charge.amount));
  const shouldRevoke = Math.floor(purchase.credits * share);
  const already = await tx.revokedForPurchase(purchase.userOpenId, purchase.id);
  const wanted = Math.max(0, shouldRevoke - already);
  const balance = await tx.balanceOf(purchase.userOpenId);
  const take = Math.min(wanted, Math.max(0, balance));
  if (take <= 0) return "nothing";
  await tx.grantCredits({
    ownerOpenId: purchase.userOpenId, amount: -take,
    idempotencyKey: `stripe-refund:${purchase.id}:${charge.amount_refunded}`.slice(0, 128),
    reason: "Stripe refund (unused credits)",
  });
  return "revoked";
}
export async function processStripeEvent(event: Pick<Stripe.Event, "id" | "type" | "data">, now = new Date()) {
  const billing = store();
  if (event.type === "charge.refunded") {
    if (await billing.hasEvent(event.id)) return { duplicate: true, outcome: null as FulfilOutcome | null };
    await billing.transaction(async tx => {
      if (!(await tx.recordEvent(event.id, event.type))) return;
      const refundResult = await applyChargeRefund(tx, event.data.object as Stripe.Charge);
      alertOwner("Stripe-endurgreiðsla í Amplify", [`Niðurstaða: ${refundResult}`], `stripe-refund:${event.id}`);
    });
    return { duplicate: false, outcome: null as FulfilOutcome | null };
  }
  // Phase 88: purchases inside generated apps and Connect account updates.
  const appEvent = await routeAppPaymentEvent(event);
  if (appEvent) return { duplicate: false, outcome: null as FulfilOutcome | null };
  if (await billing.hasEvent(event.id)) return { duplicate: true, outcome: null as FulfilOutcome | null };
  // Stripe lookups happen before the transaction so no row lock is held across the network.
  const session = await resolveSessionForEvent(event);
  const result = await billing.transaction(async tx => {
    if (!(await tx.recordEvent(event.id, event.type))) return { duplicate: true, outcome: null, purchase: undefined };
    if (!session) return { duplicate: false, outcome: null, purchase: undefined };
    const applied = await applySession(tx, session, now);
    return { duplicate: false, outcome: applied.outcome, purchase: applied.purchase };
  });
  if (result.outcome === "fulfilled" && result.purchase) notifyPurchase(result.purchase);
  return { duplicate: result.duplicate, outcome: result.outcome as FulfilOutcome | null };
}

export async function handleStripeWebhook(rawBody: Buffer, signature: string | undefined) {
  const secret = stripeWebhookSecret();
  if (!secret) throw new BillingUnavailableError();
  if (!signature || !Buffer.isBuffer(rawBody)) throw new WebhookSignatureError();
  let event: Stripe.Event;
  try {
    event = stripe().webhooks.constructEvent(rawBody, signature, secret);
  } catch {
    throw new WebhookSignatureError();
  }
  return { eventId: event.id, type: event.type, ...(await processStripeEvent(event)) };
}

// ---------------------------------------------------------------------------
// Buyer-facing reads
// ---------------------------------------------------------------------------
async function reconcileWithStripe(sessionId: string) {
  const session = await stripe().checkout.sessions.retrieve(sessionId);
  const applied = await store().transaction(tx => applySession(tx, session, new Date()));
  if (applied.outcome === "fulfilled" && applied.purchase) notifyPurchase(applied.purchase);
  return applied.outcome;
}

export async function confirmCheckoutForUser(userOpenId: string, sessionId: string) {
  const billing = store();
  const purchase = await billing.findPurchaseForUser(sessionId, userOpenId);
  if (!purchase) throw new PurchaseNotFoundError();
  if (purchase.status === "pending" && isBillingConfigured()) {
    try {
      await reconcileWithStripe(sessionId);
    } catch (error) {
      console.error("[Billing] Reconcile failed", { sessionId, message: error instanceof Error ? error.message : String(error) });
    }
  }
  const fresh = (await billing.findPurchaseForUser(sessionId, userOpenId)) ?? purchase;
  return toPurchaseView(fresh);
}

const STALE_PENDING_MS = 32 * 60_000;
const HISTORY_LIMIT = 50;

/** Phase 105: the PayPal module registers its order reconciler here (avoids an import cycle). */
let paypalReconciler: ((orderId: string) => Promise<unknown>) | null = null;
export function registerPaypalReconciler(fn: ((orderId: string) => Promise<unknown>) | null) {
  paypalReconciler = fn;
}
export async function listCreditPurchases(userOpenId: string, now = Date.now()) {
  const billing = store();
  let rows = await billing.listPurchases(userOpenId, HISTORY_LIMIT);
  // The platform webhook does not deliver checkout.session.expired, so stale
  // pending rows are reconciled against Stripe here (a few per request).
  const stale = rows.filter(row => row.status === "pending" && now - row.createdAt.getTime() > STALE_PENDING_MS).slice(0, 3);
  const canReconcile = (row: CreditPurchase) => (row.checkoutSessionId.startsWith("paypal:") ? Boolean(paypalReconciler) : isBillingConfigured());
  if (stale.some(canReconcile)) {
    for (const row of stale.filter(canReconcile)) {
      try {
        if (row.checkoutSessionId.startsWith("paypal:")) await paypalReconciler!(row.checkoutSessionId.slice("paypal:".length));
        else await reconcileWithStripe(row.checkoutSessionId);
      } catch (error) {
        console.error("[Billing] Stale reconcile failed", { purchaseId: row.id, message: error instanceof Error ? error.message : String(error) });
      }
    }
    rows = await billing.listPurchases(userOpenId, HISTORY_LIMIT);
  }
  return rows.map(toPurchaseView);
}

export function toPurchaseView(row: CreditPurchase) {
  return {
    id: row.id,
    sessionId: row.checkoutSessionId,
    packId: row.packId,
    packName: getCreditPack(row.packId)?.name ?? row.packId,
    credits: row.credits,
    amountIsk: row.amountIsk,
    currency: row.currency,
    amountMinor: row.amountMinor,
    provider: row.checkoutSessionId.startsWith("paypal:") ? ("paypal" as const) : ("stripe" as const),
    status: row.status,
    createdAt: row.createdAt,
    paidAt: row.paidAt,
  };
}

// ---------------------------------------------------------------------------
// Phase 84: white-label checkout — the partner's own packs, currency and domain.
// ---------------------------------------------------------------------------
export type TenantCheckoutInput = {
  user: CheckoutUser;
  tenant: { id: number; name: string; currency: string; packs: Array<{ id: string; name: string; credits: number; price: number }>; origins: string[]; basePath: string };
  packId: string;
  returnOrigin: string;
  originContext?: ReturnOriginContext;
  now?: number;
};

export async function createTenantCheckout(input: TenantCheckoutInput) {
  const pack = input.tenant.packs.find(item => item.id === input.packId);
  if (!pack) throw new UnknownPackError();
  const { origin } = normalizeOrigin(input.returnOrigin);
  const allowed = new Set(input.tenant.origins.map(item => normalizeOrigin(item).origin));
  const returnOrigin = allowed.has(origin) ? origin : resolveReturnOrigin(input.returnOrigin, input.originContext);
  const currency = input.tenant.currency.toLowerCase();
  const amountMinor = Math.round(pack.price * 100);
  const { amountMinorToIsk } = await import("../shared/whiteLabel");
  const email = input.user.email?.trim() || undefined;
  const nowSeconds = Math.floor((input.now ?? Date.now()) / 1000);
  const base = `${returnOrigin}${input.tenant.basePath}`;
  const session = await stripe().checkout.sessions.create({
    mode: "payment",
    line_items: [{
      quantity: 1,
      price_data: {
        currency,
        unit_amount: amountMinor,
        product_data: { name: `${input.tenant.name} — ${pack.name}`, description: `${pack.credits} credits` },
      },
    }],
    customer_email: email,
    client_reference_id: input.user.openId,
    metadata: { user_id: input.user.openId, pack_id: pack.id, credits: String(pack.credits), tenant_id: String(input.tenant.id) },
    payment_intent_data: { metadata: { user_id: input.user.openId, pack_id: pack.id, tenant_id: String(input.tenant.id) } },
    expires_at: nowSeconds + 31 * 60,
    success_url: `${base}/credits?purchase={CHECKOUT_SESSION_ID}`,
    cancel_url: `${base}/credits?cancelled=1`,
  });
  if (!session.url) throw new Error("Stripe returned a session without a URL");
  try {
    await store().insertPurchase({
      userOpenId: input.user.openId,
      packId: pack.id,
      credits: pack.credits,
      amountIsk: amountMinorToIsk(amountMinor, currency as Parameters<typeof amountMinorToIsk>[1]),
      checkoutSessionId: session.id,
      tenantId: input.tenant.id,
      currency,
      amountMinor,
    });
  } catch (error) {
    await stripe().checkout.sessions.expire(session.id).catch(() => undefined);
    throw error;
  }
  return { url: session.url, sessionId: session.id };
}
