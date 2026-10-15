/**
 * Phase 105: PayPal credit-pack checkout (Orders v2).
 *
 * Stripe does not onboard Iceland-registered businesses, so PayPal is the live
 * payment route for Amplify's own credit packs. PayPal does not settle ISK, so
 * the pack's EUR price (shared/creditPacks.ts priceEurCents) is charged; the
 * ISK list price is kept on the purchase row for the history view.
 *
 * Flow: create order (server-side price) -> buyer approves on paypal.com ->
 * return to /inneign?pp=1&token=<orderId> -> capture (idempotent request id) ->
 * verify amount/currency/buyer -> markPaid + ledger grant in one transaction.
 * The signed webhook (CHECKOUT.ORDER.APPROVED / PAYMENT.CAPTURE.COMPLETED) runs
 * the same reconcile, so a closed tab still gets its credits.
 */
import type { CreditPurchase } from "../drizzle/schema";
import { getCreditPack, toPaypalValue } from "../shared/creditPacks";
import {
  BillingUnavailableError,
  PurchaseNotFoundError,
  UnknownPackError,
  WebhookSignatureError,
  billingStore,
  notifyPurchase,
  registerPaypalReconciler,
  resolveReturnOrigin,
  toPurchaseView,
  type CheckoutUser,
  type ReturnOriginContext,
} from "./billing";

export const PAYPAL_PREFIX = "paypal:";
export const PAYPAL_ORDER_ID_PATTERN = /^[A-Z0-9]{8,40}$/;
const UNAPPROVED_EXPIRY_MS = 6 * 60 * 60_000;

type PaypalEnv = "live" | "sandbox";
type Fetch = typeof fetch;

let fetchOverride: Fetch | null = null;
export function setPaypalFetchForTests(fn: Fetch | null) {
  fetchOverride = fn;
  tokenCache = null;
  healthCache = null;
  webhookIdCache = null;
}

function credentials() {
  const clientId = (process.env.PAYPAL_CLIENT_ID ?? "").trim();
  const secret = (process.env.PAYPAL_CLIENT_SECRET ?? "").trim();
  const env: PaypalEnv = (process.env.PAYPAL_ENV ?? "").trim().toLowerCase() === "sandbox" ? "sandbox" : "live";
  return { clientId, secret, env };
}

export function isPaypalConfigured(): boolean {
  const { clientId, secret } = credentials();
  return clientId.length > 0 && secret.length > 0;
}

let healthCache: { ok: boolean; at: number } | null = null;
/** Keys present AND PayPal accepts them (cached 5 min), so the UI never shows a PayPal button that cannot work. */
export async function isPaypalUsable(): Promise<boolean> {
  if (!isPaypalConfigured()) return false;
  if (healthCache && Date.now() - healthCache.at < 5 * 60_000) return healthCache.ok;
  let ok = false;
  try {
    await accessToken();
    ok = true;
  } catch {
    ok = false;
  }
  healthCache = { ok, at: Date.now() };
  return ok;
}

/** The REST client id is public by design (it is embedded in the PayPal JS SDK URL). */
export function paypalPublicClientId(): string {
  return (process.env.PAYPAL_CLIENT_ID ?? "").trim();
}

export function paypalEnvironment(): PaypalEnv {
  return credentials().env;
}

function apiBase(): string {
  return credentials().env === "sandbox" ? "https://api-m.sandbox.paypal.com" : "https://api-m.paypal.com";
}

let tokenCache: { token: string; expiresAt: number } | null = null;

async function accessToken(): Promise<string> {
  if (!isPaypalConfigured()) throw new BillingUnavailableError();
  if (tokenCache && tokenCache.expiresAt > Date.now() + 60_000) return tokenCache.token;
  const { clientId, secret } = credentials();
  const res = await (fetchOverride ?? fetch)(`${apiBase()}/v1/oauth2/token`, {
    method: "POST",
    headers: { Authorization: `Basic ${Buffer.from(`${clientId}:${secret}`).toString("base64")}`, "Content-Type": "application/x-www-form-urlencoded" },
    body: "grant_type=client_credentials",
    signal: AbortSignal.timeout(20_000),
  });
  const body = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error?: string };
  if (!res.ok || !body.access_token) {
    console.error("[PayPal] OAuth failed", { status: res.status, error: body.error ?? "unknown" });
    throw new BillingUnavailableError();
  }
  tokenCache = { token: body.access_token, expiresAt: Date.now() + Math.max(60, body.expires_in ?? 300) * 1000 };
  return tokenCache.token;
}

export class PaypalApiError extends Error {
  constructor(
    readonly status: number,
    readonly issue: string | null,
  ) {
    super(`PayPal API error ${status}${issue ? ` (${issue})` : ""}`);
    this.name = "PaypalApiError";
  }
}

async function paypal<T>(path: string, init: { method?: string; body?: unknown; requestId?: string } = {}): Promise<T> {
  const token = await accessToken();
  const headers: Record<string, string> = { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Prefer: "return=representation" };
  if (init.requestId) headers["PayPal-Request-Id"] = init.requestId.slice(0, 108);
  const res = await (fetchOverride ?? fetch)(`${apiBase()}${path}`, {
    method: init.method ?? "GET",
    headers,
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    signal: AbortSignal.timeout(25_000),
  });
  const text = await res.text();
  const json = text ? (JSON.parse(text) as any) : {};
  if (!res.ok) {
    const issue = json?.details?.[0]?.issue ?? json?.name ?? null;
    throw new PaypalApiError(res.status, issue);
  }
  return json as T;
}

type PaypalAmount = { currency_code: string; value: string };
type PaypalCapture = { id: string; status: string; amount?: PaypalAmount; custom_id?: string };
export type PaypalOrder = {
  id: string;
  status: "CREATED" | "SAVED" | "APPROVED" | "VOIDED" | "COMPLETED" | "PAYER_ACTION_REQUIRED" | string;
  links?: Array<{ href: string; rel: string }>;
  purchase_units?: Array<{ reference_id?: string; custom_id?: string; amount?: PaypalAmount; payments?: { captures?: PaypalCapture[] } }>;
};

// ---------------------------------------------------------------------------
// Checkout
// ---------------------------------------------------------------------------
/**
 * Creates a server-priced EUR order. `embedded: true` is for the on-page PayPal JS SDK
 * buttons (PayPal wallet or guest card form inline): no payment_source, so the SDK picks
 * the funding source and no redirect link is needed. Otherwise a redirect approval URL is returned.
 */
export async function createPaypalCreditOrder(input: { user: CheckoutUser; packId: string; returnOrigin: string; originContext?: ReturnOriginContext; embedded?: boolean }) {
  if (!isPaypalConfigured()) throw new BillingUnavailableError();
  const pack = getCreditPack(input.packId);
  if (!pack) throw new UnknownPackError();
  const origin = resolveReturnOrigin(input.returnOrigin, input.originContext);
  const order = await paypal<PaypalOrder>("/v2/checkout/orders", {
    method: "POST",
    requestId: `amp-create-${input.user.openId}-${pack.id}-${Date.now()}`,
    body: {
      intent: "CAPTURE",
      purchase_units: [
        {
          reference_id: pack.id,
          custom_id: input.user.openId.slice(0, 127),
          description: `Amplify ${pack.name}: ${pack.credits} credits`.slice(0, 127),
          soft_descriptor: "AMPLIFY",
          amount: { currency_code: "EUR", value: toPaypalValue(pack.priceEurCents) },
        },
      ],
      ...(input.embedded
        ? { application_context: { brand_name: "Amplify", shipping_preference: "NO_SHIPPING", user_action: "PAY_NOW" } }
        : {
            payment_source: {
              paypal: {
                experience_context: {
                  brand_name: "Amplify",
                  shipping_preference: "NO_SHIPPING",
                  user_action: "PAY_NOW",
                  return_url: `${origin}/inneign?pp=1`,
                  cancel_url: `${origin}/inneign?stada=haett`,
                },
              },
            },
          }),
    },
  });
  const approve = order.links?.find(link => link.rel === "payer-action" || link.rel === "approve")?.href ?? "";
  if (!order.id || (!approve && !input.embedded)) {
    console.error("[PayPal] Order without approval link", { orderId: order.id, status: order.status });
    throw new BillingUnavailableError();
  }
  await billingStore().insertPurchase({
    userOpenId: input.user.openId,
    packId: pack.id,
    credits: pack.credits,
    amountIsk: pack.priceIsk,
    checkoutSessionId: `${PAYPAL_PREFIX}${order.id}`,
    currency: "eur",
    amountMinor: pack.priceEurCents,
  });
  return { url: approve, orderId: order.id };
}

function centsFromValue(value: string | undefined): number | null {
  if (!value || !/^\d+(\.\d{1,2})?$/.test(value)) return null;
  const [whole, frac = ""] = value.split(".");
  return Number(whole) * 100 + Number(frac.padEnd(2, "0"));
}

/** A completed capture must match what the server priced and who bought it. */
export function captureMatchesPurchase(capture: PaypalCapture, unitCustomId: string | undefined, purchase: CreditPurchase): boolean {
  if (capture.status !== "COMPLETED") return false;
  if ((capture.amount?.currency_code ?? "").toUpperCase() !== "EUR") return false;
  if ((purchase.currency ?? "").toLowerCase() !== "eur") return false;
  if (centsFromValue(capture.amount?.value) !== purchase.amountMinor) return false;
  const buyer = capture.custom_id ?? unitCustomId;
  if (buyer && buyer !== purchase.userOpenId.slice(0, 127)) return false;
  return true;
}

/** Orders whose last capture attempt was declined (bounded; per instance). */
const declinedCaptures = new Map<string, number>();

export type PaypalOutcome = "fulfilled" | "already_paid" | "pending" | "expired" | "rejected" | "declined" | "unknown_order";

/** Brings a stored PayPal purchase in line with PayPal: captures approved orders and grants credits once. */
export async function reconcilePaypalOrder(orderId: string, now = new Date()): Promise<PaypalOutcome> {
  if (!PAYPAL_ORDER_ID_PATTERN.test(orderId)) return "unknown_order";
  const store = billingStore();
  const sessionId = `${PAYPAL_PREFIX}${orderId}`;
  const existing = await store.transaction(tx => tx.findPurchaseBySession(sessionId));
  if (!existing) return "unknown_order";
  if (existing.status === "paid") return "already_paid";

  let order: PaypalOrder;
  try {
    order = await paypal<PaypalOrder>(`/v2/checkout/orders/${orderId}`);
  } catch (error) {
    if (error instanceof PaypalApiError && error.status === 404) {
      await store.transaction(tx => tx.markExpired(existing.id));
      return "expired";
    }
    throw error;
  }
  if (order.status === "APPROVED") {
    try {
      // PayPal replays the stored response for a repeated PayPal-Request-Id, so a retry after a
      // declined card must use a fresh id or it would see the old decline again.
      const retry = declinedCaptures.get(orderId) ?? 0;
      const requestId = retry ? `amp-capture-${orderId}-r${retry}` : `amp-capture-${orderId}`;
      order = await paypal<PaypalOrder>(`/v2/checkout/orders/${orderId}/capture`, { method: "POST", body: {}, requestId });
    } catch (error) {
      // Card/wallet refused: the order stays usable, the buyer can pick another funding source.
      if (error instanceof PaypalApiError && error.issue === "INSTRUMENT_DECLINED") {
        declinedCaptures.set(orderId, (declinedCaptures.get(orderId) ?? 0) + 1);
        if (declinedCaptures.size > 500) declinedCaptures.delete(declinedCaptures.keys().next().value as string);
        return "declined";
      }
      if (!(error instanceof PaypalApiError && error.issue === "ORDER_ALREADY_CAPTURED")) throw error;
      order = await paypal<PaypalOrder>(`/v2/checkout/orders/${orderId}`);
    }
  }
  if (order.status === "VOIDED") {
    await store.transaction(tx => tx.markExpired(existing.id));
    return "expired";
  }
  if (order.status !== "COMPLETED") {
    if (now.getTime() - existing.createdAt.getTime() > UNAPPROVED_EXPIRY_MS) {
      await store.transaction(tx => tx.markExpired(existing.id));
      return "expired";
    }
    return "pending";
  }
  const unit = order.purchase_units?.[0];
  const capture = unit?.payments?.captures?.[0];
  if (!capture) return "pending";
  if (capture.status === "PENDING") return "pending";
  if (!captureMatchesPurchase(capture, unit?.custom_id, existing)) {
    console.error("[PayPal] Capture does not match stored purchase", { orderId, purchaseId: existing.id, status: capture.status });
    await store.transaction(tx => tx.markFailed(existing.id));
    return "rejected";
  }
  const result = await store.transaction(async tx => {
    const purchase = await tx.findPurchaseBySession(sessionId);
    if (!purchase) return { outcome: "unknown_order" as const };
    if (purchase.status === "paid") return { outcome: "already_paid" as const };
    const updated = await tx.markPaid(purchase.id, capture.id, now);
    if (!updated) return { outcome: "already_paid" as const };
    const packName = getCreditPack(purchase.packId)?.name ?? purchase.packId;
    await tx.grantCredits({
      ownerOpenId: purchase.userOpenId,
      amount: purchase.credits,
      idempotencyKey: `${PAYPAL_PREFIX}${orderId}`.slice(0, 128),
      reason: `Inneignakaup (PayPal): ${packName}`.slice(0, 120),
    });
    return { outcome: "fulfilled" as const, purchase: updated };
  });
  if (result.outcome === "fulfilled" && result.purchase) notifyPurchase(result.purchase);
  return result.outcome;
}

registerPaypalReconciler(orderId => reconcilePaypalOrder(orderId));

/** Return-page confirmation: only the buyer can confirm their own order. */
export async function confirmPaypalForUser(userOpenId: string, orderId: string) {
  const store = billingStore();
  const sessionId = `${PAYPAL_PREFIX}${orderId}`;
  const purchase = await store.findPurchaseForUser(sessionId, userOpenId);
  if (!purchase) throw new PurchaseNotFoundError();
  let declined = false;
  if (purchase.status === "pending" && isPaypalConfigured()) {
    try {
      declined = (await reconcilePaypalOrder(orderId)) === "declined";
    } catch (error) {
      console.error("[PayPal] Reconcile failed", { orderId, message: error instanceof Error ? error.message : String(error) });
    }
  }
  const fresh = (await store.findPurchaseForUser(sessionId, userOpenId)) ?? purchase;
  return { ...toPurchaseView(fresh), declined };
}

// ---------------------------------------------------------------------------
// Webhook
// ---------------------------------------------------------------------------
let webhookIdCache: { id: string | null; at: number } | null = null;

/** PAYPAL_WEBHOOK_ID when set; otherwise the account's webhook whose URL ends with /api/paypal/webhook. */
async function webhookId(): Promise<string | null> {
  const configured = (process.env.PAYPAL_WEBHOOK_ID ?? "").trim();
  if (configured) return configured;
  if (webhookIdCache && Date.now() - webhookIdCache.at < 10 * 60_000) return webhookIdCache.id;
  const list = await paypal<{ webhooks?: Array<{ id: string; url: string }> }>("/v1/notifications/webhooks");
  const hook = (list.webhooks ?? []).find(w => /\/api\/paypal\/webhook\/?$/.test(w.url));
  webhookIdCache = { id: hook?.id ?? null, at: Date.now() };
  return webhookIdCache.id;
}

const WEBHOOK_EVENTS = ["CHECKOUT.ORDER.APPROVED", "PAYMENT.CAPTURE.COMPLETED", "PAYMENT.CAPTURE.DENIED", "PAYMENT.CAPTURE.REFUNDED", "PAYMENT.CAPTURE.REVERSED"];

/** Registers https://<origin>/api/paypal/webhook on the PayPal app if it is not there yet. */
export async function ensurePaypalWebhook(origin: string): Promise<{ id: string; created: boolean }> {
  const url = `${origin.replace(/\/$/, "")}/api/paypal/webhook`;
  const list = await paypal<{ webhooks?: Array<{ id: string; url: string }> }>("/v1/notifications/webhooks");
  const found = (list.webhooks ?? []).find(w => w.url === url);
  if (found) return { id: found.id, created: false };
  const created = await paypal<{ id: string }>("/v1/notifications/webhooks", {
    method: "POST",
    body: { url, event_types: WEBHOOK_EVENTS.map(name => ({ name })) },
  });
  webhookIdCache = null;
  return { id: created.id, created: true };
}

type PaypalEvent = { id: string; event_type: string; resource?: any };

export async function handlePaypalWebhook(raw: Buffer, headers: Record<string, string | undefined>) {
  if (!isPaypalConfigured()) throw new BillingUnavailableError();
  let event: PaypalEvent;
  try {
    event = JSON.parse(raw.toString("utf8")) as PaypalEvent;
  } catch {
    throw new WebhookSignatureError();
  }
  const id = await webhookId();
  const needed = ["paypal-auth-algo", "paypal-cert-url", "paypal-transmission-id", "paypal-transmission-sig", "paypal-transmission-time"];
  if (!id || needed.some(h => !headers[h]) || !event?.id) throw new WebhookSignatureError();
  const verdict = await paypal<{ verification_status?: string }>("/v1/notifications/verify-webhook-signature", {
    method: "POST",
    body: {
      auth_algo: headers["paypal-auth-algo"],
      cert_url: headers["paypal-cert-url"],
      transmission_id: headers["paypal-transmission-id"],
      transmission_sig: headers["paypal-transmission-sig"],
      transmission_time: headers["paypal-transmission-time"],
      webhook_id: id,
      webhook_event: event,
    },
  });
  if (verdict.verification_status !== "SUCCESS") throw new WebhookSignatureError();

  const store = billingStore();
  const eventKey = `${PAYPAL_PREFIX}${event.id}`.slice(0, 255);
  if (await store.hasEvent(eventKey)) return { eventId: event.id, type: event.event_type, duplicate: true, outcome: "duplicate" as const };

  let outcome: PaypalOutcome | "ignored" = "ignored";
  const type = event.event_type;
  if (type === "CHECKOUT.ORDER.APPROVED" && typeof event.resource?.id === "string") {
    outcome = await reconcilePaypalOrder(event.resource.id);
  } else if (type.startsWith("PAYMENT.CAPTURE.")) {
    const orderId = event.resource?.supplementary_data?.related_ids?.order_id;
    if (type === "PAYMENT.CAPTURE.COMPLETED" && typeof orderId === "string") outcome = await reconcilePaypalOrder(orderId);
    if (type === "PAYMENT.CAPTURE.REFUNDED" || type === "PAYMENT.CAPTURE.REVERSED") {
      // Credits are not clawed back automatically; the owner reviews refunds/chargebacks.
      console.warn("[PayPal] Capture refunded/reversed — review manually", { type, captureId: event.resource?.id, orderId });
    }
  }
  // Recorded after processing: a failure above returns 500 and PayPal retries (fulfilment is idempotent).
  await store.transaction(tx => tx.recordEvent(eventKey, type));
  return { eventId: event.id, type, duplicate: false, outcome };
}
