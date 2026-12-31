/**
 * Phase 88 — payments inside generated apps.
 *
 * Funds flow: Stripe Connect *destination charges* on the Amplify platform account. The buyer pays
 * through Stripe Checkout, the sale is transferred to the app owner's Express account, and Amplify
 * keeps `application_fee_amount` (PLATFORM_FEE_BPS). No `on_behalf_of`, so cross-border payouts work
 * from the US platform to EEA/UK/CH/CA connected accounts.
 *
 * Generated apps never see Stripe keys or account ids: they call /api/app/:key/payments/* and get a
 * Checkout URL back; the host page performs the navigation.
 */
import type Stripe from "stripe";
import { and, desc, eq, sql } from "drizzle-orm";
import { appOrders, appProducts, payoutAccounts } from "../drizzle/schema";
import {
  CHECKOUT_SESSION_ID,
  formatMoney,
  isAppCurrency,
  MAX_QUANTITY,
  PAYMENT_CANCEL_PARAM,
  PAYMENT_RETURN_PARAM,
  platformFee,
  type AppCurrency,
  type AppOrderStatus,
  type AppProductInput,
  type PublicAppOrder,
  type PublicAppProduct,
} from "../shared/appPayments";
import type { AppApiResponse, AppContext, AppUser } from "./appBackend";
import { isBillingConfigured, platformStripe } from "./billing";
import { getDb } from "./db";

// --- types ---------------------------------------------------------------------------------------

export type PayoutAccount = {
  ownerOpenId: string;
  stripeAccountId: string;
  country: string;
  chargesEnabled: boolean;
  payoutsEnabled: boolean;
  detailsSubmitted: boolean;
};
export type AppProduct = {
  id: number;
  projectId: number;
  slug: string;
  name: string;
  description: string;
  amount: number;
  currency: AppCurrency;
  active: boolean;
};
export type AppOrder = {
  id: number;
  projectId: number;
  productId: number | null;
  productSlug: string;
  productName: string;
  quantity: number;
  amount: number;
  currency: AppCurrency;
  feeAmount: number;
  status: AppOrderStatus;
  appUserId: number | null;
  customerEmail: string | null;
  stripeAccountId: string;
  stripeSessionId: string | null;
  livemode: boolean;
  createdAt: Date;
  paidAt: Date | null;
};

export interface PaymentsStore {
  getAccount(ownerOpenId: string): Promise<PayoutAccount | undefined>;
  saveAccount(account: PayoutAccount): Promise<void>;
  findAccountByStripeId(stripeAccountId: string): Promise<PayoutAccount | undefined>;
  listProducts(projectId: number, activeOnly: boolean): Promise<AppProduct[]>;
  getProduct(projectId: number, slug: string): Promise<AppProduct | undefined>;
  upsertProduct(projectId: number, input: AppProductInput): Promise<AppProduct>;
  deleteProduct(projectId: number, slug: string): Promise<boolean>;
  insertOrder(order: Omit<AppOrder, "id" | "createdAt" | "paidAt" | "stripeSessionId" | "status">): Promise<AppOrder>;
  attachSession(orderId: number, sessionId: string): Promise<void>;
  deleteOrder(orderId: number): Promise<void>;
  findOrderBySession(sessionId: string): Promise<AppOrder | undefined>;
  markOrder(orderId: number, status: AppOrderStatus, facts: { paymentIntentId?: string | null; email?: string | null; paidAt?: Date | null }): Promise<boolean>;
  listOrders(projectId: number, filter: { appUserId?: number; limit: number }): Promise<AppOrder[]>;
  orderTotals(projectId: number): Promise<{ currency: AppCurrency; paid: number; fees: number; count: number }[]>;
}

export class PaymentsUnavailableError extends Error {
  constructor(message = "Greiðslur eru ekki virkar á þessum þjóni.") {
    super(message);
  }
}

// --- Drizzle store -------------------------------------------------------------------------------

async function database() {
  const db = await getDb();
  if (!db) throw new PaymentsUnavailableError("Gagnagrunnur er ekki tengdur.");
  return db;
}

function rowToProduct(row: typeof appProducts.$inferSelect): AppProduct {
  return { ...row, currency: (isAppCurrency(row.currency) ? row.currency : "isk") as AppCurrency };
}
function rowToOrder(row: typeof appOrders.$inferSelect): AppOrder {
  return {
    id: row.id,
    projectId: row.projectId,
    productId: row.productId,
    productSlug: row.productSlug,
    productName: row.productName,
    quantity: row.quantity,
    amount: row.amount,
    currency: (isAppCurrency(row.currency) ? row.currency : "isk") as AppCurrency,
    feeAmount: row.feeAmount,
    status: row.status,
    appUserId: row.appUserId,
    customerEmail: row.customerEmail,
    stripeAccountId: row.stripeAccountId,
    stripeSessionId: row.stripeSessionId,
    livemode: row.livemode,
    createdAt: row.createdAt,
    paidAt: row.paidAt,
  };
}

export const drizzlePaymentsStore: PaymentsStore = {
  async getAccount(ownerOpenId) {
    const db = await database();
    const [row] = await db.select().from(payoutAccounts).where(eq(payoutAccounts.ownerOpenId, ownerOpenId)).limit(1);
    return row ?? undefined;
  },
  async findAccountByStripeId(stripeAccountId) {
    const db = await database();
    const [row] = await db.select().from(payoutAccounts).where(eq(payoutAccounts.stripeAccountId, stripeAccountId)).limit(1);
    return row ?? undefined;
  },
  async saveAccount(account) {
    const db = await database();
    await db.insert(payoutAccounts).values({ ...account, provider: "stripe" }).onConflictDoUpdate({
      target: payoutAccounts.ownerOpenId,
      set: {
        stripeAccountId: account.stripeAccountId,
        country: account.country,
        chargesEnabled: account.chargesEnabled,
        payoutsEnabled: account.payoutsEnabled,
        detailsSubmitted: account.detailsSubmitted,
        updatedAt: new Date(),
      },
    });
  },
  async listProducts(projectId, activeOnly) {
    const db = await database();
    const where = activeOnly ? and(eq(appProducts.projectId, projectId), eq(appProducts.active, true)) : eq(appProducts.projectId, projectId);
    const rows = await db.select().from(appProducts).where(where).orderBy(appProducts.createdAt, appProducts.id).limit(200);
    return rows.map(rowToProduct);
  },
  async getProduct(projectId, slug) {
    const db = await database();
    const [row] = await db.select().from(appProducts).where(and(eq(appProducts.projectId, projectId), eq(appProducts.slug, slug))).limit(1);
    return row ? rowToProduct(row) : undefined;
  },
  async upsertProduct(projectId, input) {
    const db = await database();
    const [row] = await db.insert(appProducts).values({ projectId, ...input }).onConflictDoUpdate({
      target: [appProducts.projectId, appProducts.slug],
      set: { name: input.name, description: input.description, amount: input.amount, currency: input.currency, active: input.active, updatedAt: new Date() },
    }).returning();
    return rowToProduct(row);
  },
  async deleteProduct(projectId, slug) {
    const db = await database();
    const rows = await db.delete(appProducts).where(and(eq(appProducts.projectId, projectId), eq(appProducts.slug, slug))).returning({ id: appProducts.id });
    return rows.length > 0;
  },
  async insertOrder(order) {
    const db = await database();
    const [row] = await db.insert(appOrders).values({ ...order, status: "pending" }).returning();
    return rowToOrder(row);
  },
  async attachSession(orderId, sessionId) {
    const db = await database();
    await db.update(appOrders).set({ stripeSessionId: sessionId }).where(eq(appOrders.id, orderId));
  },
  async deleteOrder(orderId) {
    const db = await database();
    await db.delete(appOrders).where(and(eq(appOrders.id, orderId), eq(appOrders.status, "pending")));
  },
  async findOrderBySession(sessionId) {
    const db = await database();
    const [row] = await db.select().from(appOrders).where(eq(appOrders.stripeSessionId, sessionId)).limit(1);
    return row ? rowToOrder(row) : undefined;
  },
  async markOrder(orderId, status, facts) {
    const db = await database();
    // Only pending orders move; a paid order is never downgraded by a late "expired" event.
    const rows = await db.update(appOrders).set({
      status,
      ...(facts.paymentIntentId ? { stripePaymentIntentId: facts.paymentIntentId } : {}),
      ...(facts.email ? { customerEmail: facts.email.slice(0, 200) } : {}),
      ...(facts.paidAt ? { paidAt: facts.paidAt } : {}),
    }).where(and(eq(appOrders.id, orderId), eq(appOrders.status, "pending"))).returning({ id: appOrders.id });
    return rows.length > 0;
  },
  async listOrders(projectId, filter) {
    const db = await database();
    const where = filter.appUserId !== undefined
      ? and(eq(appOrders.projectId, projectId), eq(appOrders.appUserId, filter.appUserId))
      : eq(appOrders.projectId, projectId);
    const rows = await db.select().from(appOrders).where(where).orderBy(desc(appOrders.createdAt), desc(appOrders.id)).limit(filter.limit);
    return rows.map(rowToOrder);
  },
  async orderTotals(projectId) {
    const db = await database();
    const rows = await db.select({
      currency: appOrders.currency,
      paid: sql<number>`cast(coalesce(sum(${appOrders.amount}), 0) as integer)`,
      fees: sql<number>`cast(coalesce(sum(${appOrders.feeAmount}), 0) as integer)`,
      count: sql<number>`cast(count(*) as integer)`,
    }).from(appOrders).where(and(eq(appOrders.projectId, projectId), eq(appOrders.status, "paid"))).groupBy(appOrders.currency);
    return rows.filter(row => isAppCurrency(row.currency)).map(row => ({ ...row, currency: row.currency as AppCurrency }));
  },
};

// --- dependencies (overridable in tests) ---------------------------------------------------------

export type PaymentsDeps = { store: PaymentsStore; stripe: () => Stripe; configured: () => boolean; origin: string };

let depsOverride: Partial<PaymentsDeps> | null = null;
export function setPaymentsDepsForTests(deps: Partial<PaymentsDeps> | null) {
  depsOverride = deps;
}
function deps(): PaymentsDeps {
  return {
    store: depsOverride?.store ?? drizzlePaymentsStore,
    stripe: depsOverride?.stripe ?? platformStripe,
    configured: depsOverride?.configured ?? isBillingConfigured,
    origin: depsOverride?.origin ?? (process.env.PUBLIC_APP_ORIGIN || "https://amplify.is").replace(/\/+$/, ""),
  };
}

// --- presentation --------------------------------------------------------------------------------

export function publicProduct(product: AppProduct): PublicAppProduct {
  return {
    id: product.slug,
    name: product.name,
    description: product.description,
    amount: product.amount,
    currency: product.currency,
    price: formatMoney(product.amount, product.currency),
  };
}
export function publicOrder(order: AppOrder): PublicAppOrder {
  return {
    id: order.id,
    product: order.productSlug,
    productName: order.productName,
    quantity: order.quantity,
    amount: order.amount,
    currency: order.currency,
    total: formatMoney(order.amount, order.currency),
    status: order.status,
    createdAt: order.createdAt.toISOString(),
    paidAt: order.paidAt ? order.paidAt.toISOString() : null,
  };
}

// --- owner: Stripe Connect account ---------------------------------------------------------------

/** Countries offered in the dashboard (Stripe Connect Express + cross-border payouts from a US platform). */
export const PAYOUT_COUNTRIES = ["IS", "DK", "NO", "SE", "FI", "DE", "GB", "IE", "NL", "FR", "ES", "IT", "PL", "US", "CA", "CH"] as const;

function accountFlags(account: Stripe.Account) {
  return {
    chargesEnabled: Boolean(account.charges_enabled),
    payoutsEnabled: Boolean(account.payouts_enabled),
    detailsSubmitted: Boolean(account.details_submitted),
  };
}

export type PayoutStatus = {
  configured: boolean;
  connected: boolean;
  country: string | null;
  chargesEnabled: boolean;
  payoutsEnabled: boolean;
  detailsSubmitted: boolean;
  feePercent: number;
};

export async function getPayoutStatus(ownerOpenId: string, refresh = false): Promise<PayoutStatus> {
  const d = deps();
  let account = await d.store.getAccount(ownerOpenId);
  if (account && refresh && d.configured() && !(account.chargesEnabled && account.payoutsEnabled)) {
    try {
      const live = await d.stripe().accounts.retrieve(account.stripeAccountId);
      account = { ...account, ...accountFlags(live) };
      await d.store.saveAccount(account);
    } catch (error) {
      console.error("[payments] account refresh failed", error instanceof Error ? error.message : error);
    }
  }
  return {
    configured: d.configured(),
    connected: Boolean(account),
    country: account?.country ?? null,
    chargesEnabled: account?.chargesEnabled ?? false,
    payoutsEnabled: account?.payoutsEnabled ?? false,
    detailsSubmitted: account?.detailsSubmitted ?? false,
    feePercent: 3,
  };
}

/** Creates (once) the owner's Express account and returns a fresh Stripe-hosted onboarding link. */
export async function startPayoutOnboarding(input: { ownerOpenId: string; email: string | null; country: string; returnPath: string }) {
  const d = deps();
  if (!d.configured()) throw new PaymentsUnavailableError();
  let account = await d.store.getAccount(input.ownerOpenId);
  const stripe = d.stripe();
  if (!account) {
    const created = await stripe.accounts.create({
      type: "express",
      country: input.country,
      ...(input.email ? { email: input.email } : {}),
      capabilities: { card_payments: { requested: true }, transfers: { requested: true } },
      business_profile: { product_description: "Sales through an app built with Amplify (amplify.is)." },
      metadata: { amplify_owner: input.ownerOpenId },
    });
    account = { ownerOpenId: input.ownerOpenId, stripeAccountId: created.id, country: input.country, ...accountFlags(created) };
    await d.store.saveAccount(account);
  }
  const back = `${d.origin}${input.returnPath.startsWith("/") ? input.returnPath : "/"}`;
  const link = await stripe.accountLinks.create({
    account: account.stripeAccountId,
    type: "account_onboarding",
    refresh_url: `${back}${back.includes("?") ? "&" : "?"}stripe=refresh`,
    return_url: `${back}${back.includes("?") ? "&" : "?"}stripe=return`,
  });
  return { url: link.url };
}

export async function payoutDashboardLink(ownerOpenId: string) {
  const d = deps();
  if (!d.configured()) throw new PaymentsUnavailableError();
  const account = await d.store.getAccount(ownerOpenId);
  if (!account) throw new PaymentsUnavailableError("Enginn Stripe-reikningur er tengdur.");
  const link = await d.stripe().accounts.createLoginLink(account.stripeAccountId);
  return { url: link.url };
}

/** `account.updated` from Connect webhooks keeps the flags fresh without polling. */
export async function applyAccountUpdated(account: Stripe.Account) {
  const d = deps();
  const known = await d.store.findAccountByStripeId(account.id);
  if (!known) return false;
  await d.store.saveAccount({ ...known, ...accountFlags(account) });
  return true;
}

// --- owner: products and orders ------------------------------------------------------------------

export async function listOwnerProducts(projectId: number) {
  return (await deps().store.listProducts(projectId, false)).map(product => ({ ...product, price: formatMoney(product.amount, product.currency) }));
}
export async function saveOwnerProduct(projectId: number, input: AppProductInput) {
  const product = await deps().store.upsertProduct(projectId, input);
  return { ...product, price: formatMoney(product.amount, product.currency) };
}
export async function deleteOwnerProduct(projectId: number, slug: string) {
  return deps().store.deleteProduct(projectId, slug);
}
export async function listOwnerOrders(projectId: number, limit = 100) {
  const d = deps();
  const [orders, totals] = await Promise.all([d.store.listOrders(projectId, { limit }), d.store.orderTotals(projectId)]);
  return {
    orders: orders.map(order => ({
      ...publicOrder(order),
      customerEmail: order.customerEmail,
      fee: formatMoney(order.feeAmount, order.currency),
      livemode: order.livemode,
    })),
    totals: totals.map(total => ({
      ...total,
      paidLabel: formatMoney(total.paid, total.currency),
      feesLabel: formatMoney(total.fees, total.currency),
      netLabel: formatMoney(total.paid - total.fees, total.currency),
    })),
  };
}

// --- checkout ------------------------------------------------------------------------------------

/** Where Stripe sends the buyer back: the published share page (or the owner's preview). */
export function checkoutReturnBase(appKey: string, projectId: number, origin: string, returnOrigin?: string) {
  if (returnOrigin) return `${returnOrigin}/`;
  return /^p\d+$/.test(appKey) ? `${origin}/projects/${projectId}` : `${origin}/share/${encodeURIComponent(appKey)}`;
}

async function createCheckout(app: AppContext & { appKey: string }, user: AppUser | null, body: Record<string, unknown>, returnOrigin?: string): Promise<AppApiResponse> {
  const d = deps();
  if (!d.configured()) return fail(503, "Greiðslur eru ekki virkar.");
  const slug = typeof body.product === "string" ? body.product.trim() : "";
  const quantity = body.quantity === undefined ? 1 : Number(body.quantity);
  if (!slug) return fail(400, "Vantar vöru.");
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_QUANTITY) return fail(400, `Magn verður að vera 1–${MAX_QUANTITY}.`);
  const product = await d.store.getProduct(app.projectId, slug);
  if (!product || !product.active) return fail(404, "Varan fannst ekki.");
  const account = await d.store.getAccount(app.ownerOpenId);
  if (!account || !account.chargesEnabled) return fail(409, "Seljandinn hefur ekki virkjað greiðslur enn.");
  const total = product.amount * quantity;
  const fee = platformFee(total, product.currency);
  const order = await d.store.insertOrder({
    projectId: app.projectId,
    productId: product.id,
    productSlug: product.slug,
    productName: product.name,
    quantity,
    amount: total,
    currency: product.currency,
    feeAmount: fee,
    appUserId: user?.id ?? null,
    customerEmail: user?.email ?? null,
    stripeAccountId: account.stripeAccountId,
    livemode: false,
  });
  const base = checkoutReturnBase(app.appKey, app.projectId, d.origin, returnOrigin);
  const join = base.includes("?") ? "&" : "?";
  try {
    const session = await d.stripe().checkout.sessions.create({
      mode: "payment",
      line_items: [{
        quantity,
        price_data: {
          currency: product.currency,
          unit_amount: product.amount,
          product_data: { name: product.name, ...(product.description ? { description: product.description } : {}) },
        },
      }],
      payment_intent_data: {
        application_fee_amount: fee,
        transfer_data: { destination: account.stripeAccountId },
        metadata: { kind: "app_order", order_id: String(order.id), project_id: String(app.projectId) },
      },
      ...(user?.email ? { customer_email: user.email } : {}),
      client_reference_id: `app-order-${order.id}`,
      metadata: { kind: "app_order", order_id: String(order.id), project_id: String(app.projectId) },
      success_url: `${base}${join}${PAYMENT_RETURN_PARAM}={CHECKOUT_SESSION_ID}`,
      cancel_url: `${base}${join}${PAYMENT_CANCEL_PARAM}=1`,
    }, { idempotencyKey: `app-order-${order.id}` });
    if (!session.url) throw new Error("Checkout session has no URL");
    await d.store.attachSession(order.id, session.id);
    return { status: 200, body: { ok: true, url: session.url, order: order.id } };
  } catch (error) {
    await d.store.deleteOrder(order.id).catch(() => undefined);
    console.error("[payments] checkout failed", error instanceof Error ? error.message : error);
    return fail(502, "Ekki tókst að opna greiðslusíðu. Reyndu aftur.");
  }
}

/** Applies a Checkout Session to its order (webhook or read-time reconcile). Idempotent. */
export async function applyAppOrderSession(session: Pick<Stripe.Checkout.Session, "id" | "status" | "payment_status" | "payment_intent" | "customer_details" | "metadata">) {
  const d = deps();
  if (session.metadata?.kind !== "app_order") return null;
  const order = await d.store.findOrderBySession(session.id);
  if (!order) return null;
  const intent = typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id ?? null;
  if (session.payment_status === "paid" || session.payment_status === "no_payment_required") {
    const moved = await d.store.markOrder(order.id, "paid", { paymentIntentId: intent, email: session.customer_details?.email ?? null, paidAt: new Date() });
    return moved ? "paid" : order.status;
  }
  if (session.status === "expired") {
    const moved = await d.store.markOrder(order.id, "expired", {});
    return moved ? "expired" : order.status;
  }
  return order.status;
}

async function orderStatus(app: AppContext, sessionId: string): Promise<AppApiResponse> {
  const d = deps();
  if (!CHECKOUT_SESSION_ID.test(sessionId)) return fail(400, "Ógild greiðsla.");
  let order = await d.store.findOrderBySession(sessionId);
  if (!order || order.projectId !== app.projectId) return fail(404, "Greiðslan fannst ekki.");
  if (order.status === "pending" && d.configured()) {
    try {
      const session = await d.stripe().checkout.sessions.retrieve(sessionId);
      await applyAppOrderSession(session);
      order = (await d.store.findOrderBySession(sessionId)) ?? order;
    } catch (error) {
      console.error("[payments] reconcile failed", error instanceof Error ? error.message : error);
    }
  }
  return { status: 200, body: { ok: true, order: publicOrder(order) } };
}

// --- generated-app API (/api/app/:key/payments/*) ------------------------------------------------

function fail(status: number, error: string): AppApiResponse {
  return { status, body: { ok: false, error } };
}

export async function handlePaymentsApi(
  request: { method: string; segments: string[]; body: Record<string, unknown>; returnOrigin?: string },
  app: AppContext & { appKey: string },
  user: AppUser | null,
): Promise<AppApiResponse> {
  const d = deps();
  const method = request.method.toUpperCase();
  const [, action, arg] = request.segments;
  if (action === "products" && method === "GET") {
    const products = await d.store.listProducts(app.projectId, true);
    const account = await d.store.getAccount(app.ownerOpenId);
    return { status: 200, body: { ok: true, enabled: Boolean(d.configured() && account?.chargesEnabled), items: products.map(publicProduct) } };
  }
  if (action === "checkout" && method === "POST") return createCheckout(app, user, request.body, request.returnOrigin);
  if (action === "order" && method === "GET" && arg) return orderStatus(app, arg);
  if (action === "orders" && method === "GET") {
    if (!user) return fail(401, "Skráðu þig inn til að sjá pantanir.");
    const orders = await d.store.listOrders(app.projectId, { appUserId: user.id, limit: 50 });
    return { status: 200, body: { ok: true, items: orders.map(publicOrder) } };
  }
  return fail(404, "Óþekkt slóð.");
}
