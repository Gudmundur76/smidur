import Stripe from "stripe";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CreditPurchase } from "../drizzle/schema";
import { CREDIT_PACKS, buildsForCredits, formatCount, formatIsk, getCreditPack, toStripeIskAmount } from "../shared/creditPacks";
import {
  BillingUnavailableError,
  CHECKOUT_MAX_PER_WINDOW,
  CheckoutRateLimitError,
  InvalidReturnOriginError,
  PurchaseNotFoundError,
  UnknownPackError,
  WebhookSignatureError,
  confirmCheckoutForUser,
  createCreditCheckout,
  enforceCheckoutRateLimit,
  handleStripeWebhook,
  listCreditPurchases,
  processStripeEvent,
  resetCheckoutRateLimitForTests,
  resolveReturnOrigin,
  setBillingStoreForTests,
  setStripeClientForTests,
  type BillingStore,
  type BillingTx,
  type NewCreditPurchase,
} from "./billing";

vi.mock("./_core/notification", () => ({ notifyOwner: vi.fn(async () => true) }));

const WEBHOOK_SECRET = "whsec_test_amplify_unit";
const BUYER = "user_buyer";

// --- In-memory store with all-or-nothing transactions ---------------------
function createMemoryStore() {
  const state = {
    purchases: [] as CreditPurchase[],
    events: new Set<string>(),
    ledger: [] as { ownerOpenId: string; amount: number; idempotencyKey: string; reason: string }[],
  };
  let nextId = 1;
  const clone = () => ({ purchases: state.purchases.map(p => ({ ...p })), events: new Set(state.events), ledger: state.ledger.map(l => ({ ...l })) });
  const tx: BillingTx = {
    async recordEvent(eventId) {
      if (state.events.has(eventId)) return false;
      state.events.add(eventId);
      return true;
    },
    async findPurchaseBySession(sessionId) {
      return state.purchases.find(p => p.checkoutSessionId === sessionId);
    },
    async markExpired(id) {
      const row = state.purchases.find(p => p.id === id);
      if (row && row.status === "pending") row.status = "expired";
    },
    async markFailed(id) {
      const row = state.purchases.find(p => p.id === id);
      if (row && row.status !== "paid") row.status = "failed";
    },
    async markPaid(id, paymentIntentId, paidAt) {
      const row = state.purchases.find(p => p.id === id);
      if (!row || row.status === "paid") return undefined;
      Object.assign(row, { status: "paid", paymentIntentId, paidAt });
      return { ...row };
    },
    async grantCredits(entry) {
      if (state.ledger.some(l => l.ownerOpenId === entry.ownerOpenId && l.idempotencyKey === entry.idempotencyKey)) return;
      state.ledger.push(entry);
    },
    async findPurchaseByPaymentIntent(pi) {
      return state.purchases.find(p => p.paymentIntentId === pi);
    },
    async balanceOf(owner) {
      return state.ledger.filter(l => l.ownerOpenId === owner).reduce((a, l) => a + l.amount, 0);
    },
    async revokedForPurchase(owner, purchaseId) {
      return -state.ledger.filter(l => l.ownerOpenId === owner && l.idempotencyKey.startsWith(`stripe-refund:${purchaseId}:`)).reduce((a, l) => a + l.amount, 0);
    },
  };
  const store: BillingStore = {
    async insertPurchase(row: NewCreditPurchase) {
      const now = new Date();
      state.purchases.push({ id: nextId++, status: "pending", paymentIntentId: null, paidAt: null, createdAt: now, updatedAt: now, tenantId: null, currency: "isk", amountMinor: null, ...row });
    },
    async hasEvent(eventId) {
      return state.events.has(eventId);
    },
    async findPurchaseForUser(sessionId, userOpenId) {
      const row = state.purchases.find(p => p.checkoutSessionId === sessionId && p.userOpenId === userOpenId);
      return row ? { ...row } : undefined;
    },
    async listPurchases(userOpenId, limit) {
      return state.purchases.filter(p => p.userOpenId === userOpenId).slice(0, limit).map(p => ({ ...p }));
    },
    async transaction(work) {
      const snapshot = clone();
      try {
        return await work(tx);
      } catch (error) {
        state.purchases = snapshot.purchases;
        state.events = snapshot.events;
        state.ledger = snapshot.ledger;
        throw error;
      }
    },
  };
  const balance = (openId: string) => state.ledger.filter(l => l.ownerOpenId === openId).reduce((sum, l) => sum + l.amount, 0);
  return { store, state, balance, tx };
}

// --- Stripe double: real webhook crypto, fake network calls ---------------
const realStripe = new Stripe("sk_test_unit_only_not_a_real_key");
function createStripeDouble() {
  const sessions = new Map<string, Partial<Stripe.Checkout.Session>>();
  let counter = 0;
  const create = vi.fn(async (params: Stripe.Checkout.SessionCreateParams) => {
    counter += 1;
    const id = `cs_test_unit${String(counter).padStart(6, "0")}`;
    const amount = params.line_items?.[0]?.price_data?.unit_amount ?? 0;
    const session = {
      id,
      url: params.ui_mode === "embedded_page" ? null : `https://checkout.stripe.com/c/pay/${id}`,
      client_secret: params.ui_mode === "embedded_page" ? `${id}_secret_abc` : null,
      mode: "payment" as const,
      status: "open" as const,
      payment_status: "unpaid" as const,
      amount_subtotal: amount,
      currency: "isk",
      client_reference_id: params.client_reference_id ?? null,
      payment_intent: null,
    };
    sessions.set(id, session);
    return session;
  });
  const retrieve = vi.fn(async (id: string) => {
    const session = sessions.get(id);
    if (!session) throw new Error("No such checkout session");
    return session;
  });
  const list = vi.fn(async (params: { payment_intent?: string }) => ({
    data: [...sessions.values()].filter(s => s.payment_intent === params.payment_intent),
  }));
  const client = { checkout: { sessions: { create, retrieve, list } }, webhooks: realStripe.webhooks } as unknown as Stripe;
  const pay = (id: string, paymentIntent = `pi_${id.slice(3)}`) => {
    const session = sessions.get(id)!;
    Object.assign(session, { status: "complete", payment_status: "paid", payment_intent: paymentIntent });
    return session;
  };
  const expire = (id: string) => Object.assign(sessions.get(id)!, { status: "expired" });
  return { client, create, retrieve, list, sessions, pay, expire };
}

function signedWebhook(event: object) {
  const payload = JSON.stringify(event);
  const header = realStripe.webhooks.generateTestHeaderString({ payload, secret: WEBHOOK_SECRET });
  return { body: Buffer.from(payload), header };
}

function sessionEvent(id: string, session: object, type = "checkout.session.completed") {
  return { id, object: "event", type, data: { object: session } };
}

let memory: ReturnType<typeof createMemoryStore>;
let stripeDouble: ReturnType<typeof createStripeDouble>;

beforeEach(() => {
  memory = createMemoryStore();
  stripeDouble = createStripeDouble();
  setBillingStoreForTests(memory.store);
  setStripeClientForTests(stripeDouble.client);
  resetCheckoutRateLimitForTests();
  delete process.env.STRIPE_WEBHOOK;
  process.env.STRIPE_WEBHOOK_SECRET = WEBHOOK_SECRET;
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  setBillingStoreForTests(null);
  setStripeClientForTests(null);
  delete process.env.STRIPE_WEBHOOK_SECRET;
  vi.restoreAllMocks();
});

async function checkout(packId = "voxtur") {
  return createCreditCheckout({ user: { openId: BUYER, email: "kaupandi@example.is", name: "Kaupandi" }, packId, returnOrigin: "https://amplify.is" });
}

describe("credit packs", () => {
  it("keeps whole-krónu prices and converts ISK to Stripe's two-decimal unit", () => {
    expect(toStripeIskAmount(4900)).toBe(490000);
    expect(() => toStripeIskAmount(49.5)).toThrow();
    expect(() => toStripeIskAmount(0)).toThrow();
    for (const pack of CREDIT_PACKS) {
      expect(Number.isInteger(pack.priceIsk)).toBe(true);
      expect(pack.credits).toBeGreaterThan(0);
      expect(toStripeIskAmount(pack.priceIsk) % 100).toBe(0);
    }
    expect(new Set(CREDIT_PACKS.map(pack => pack.id)).size).toBe(CREDIT_PACKS.length);
  });

  it("formats Icelandic amounts deterministically and looks packs up by id", () => {
    expect(formatIsk(14900)).toBe("14.900 kr.");
    expect(formatIsk(4900)).toBe("4.900 kr.");
    expect(formatCount(1500)).toBe("1.500");
    expect(formatCount(100)).toBe("100");
    expect(buildsForCredits(100)).toBe(16);
    expect(getCreditPack("stofa")?.credits).toBe(1500);
    expect(getCreditPack("ókeypis")).toBeUndefined();
  });
});

describe("checkout guards", () => {
  it("accepts only Amplify's exact origins in production", () => {
    const prod = { production: true };
    expect(resolveReturnOrigin("https://amplify.is/inneign?x=1", prod)).toBe("https://amplify.is");
    expect(resolveReturnOrigin("https://www.amplify.is", prod)).toBe("https://www.amplify.is");
    expect(resolveReturnOrigin("https://smidur-ontgpr4b.manus.space./", prod)).toBe("https://smidur-ontgpr4b.manus.space");
    const preview = "https://8328-ivd9jtw0e3j2pbhtetvdf-38c25422.us4.manus.computer";
    for (const bad of [
      "https://attacker.manus.space",
      "https://attacker.manus.computer",
      preview,
      "http://localhost:3000",
      "https://evil.example",
      "https://amplify.is.evil.example",
      "http://amplify.is",
      "https://amplify.is:8443",
      "https://user:pw@amplify.is",
      "javascript:alert(1)",
      "not a url",
    ]) {
      expect(() => resolveReturnOrigin(bad, { ...prod, requestOrigin: bad })).toThrow(InvalidReturnOriginError);
    }
  });

  it("allows localhost and the requesting Cloud Preview only outside production", () => {
    const preview = "https://8328-ivd9jtw0e3j2pbhtetvdf-38c25422.us4.manus.computer";
    const dev = { production: false };
    expect(resolveReturnOrigin("http://localhost:3000/inneign", dev)).toBe("http://localhost:3000");
    expect(resolveReturnOrigin(`${preview}/inneign`, { ...dev, requestOrigin: preview })).toBe(preview);
    expect(() => resolveReturnOrigin(preview, dev)).toThrow(InvalidReturnOriginError);
    expect(() => resolveReturnOrigin(preview, { ...dev, requestOrigin: "https://amplify.is" })).toThrow(InvalidReturnOriginError);
    expect(() => resolveReturnOrigin("https://attacker.manus.computer", { ...dev, requestOrigin: "https://attacker.manus.computer" })).toThrow(InvalidReturnOriginError);
    expect(() => resolveReturnOrigin("https://attacker.manus.space", { ...dev, requestOrigin: "https://attacker.manus.space" })).toThrow(InvalidReturnOriginError);
  });

  it("accepts additional exact origins from APP_PUBLIC_ORIGINS", () => {
    process.env.APP_PUBLIC_ORIGINS = "https://app.amplify.is, not-a-url";
    try {
      expect(resolveReturnOrigin("https://app.amplify.is/x", { production: true })).toBe("https://app.amplify.is");
      expect(() => resolveReturnOrigin("https://other.amplify.is", { production: true })).toThrow(InvalidReturnOriginError);
    } finally {
      delete process.env.APP_PUBLIC_ORIGINS;
    }
  });

  it("rate-limits checkout creation per user", () => {
    const start = 1_000_000;
    for (let i = 0; i < CHECKOUT_MAX_PER_WINDOW; i++) enforceCheckoutRateLimit("u1", start + i);
    expect(() => enforceCheckoutRateLimit("u1", start + 100)).toThrow(CheckoutRateLimitError);
    expect(() => enforceCheckoutRateLimit("u2", start + 100)).not.toThrow();
    expect(() => enforceCheckoutRateLimit("u1", start + 10 * 60_000 + 1)).not.toThrow();
  });
});

describe("createCreditCheckout", () => {
  it("embedded mode creates an embedded_page session with a return_url and returns the client secret", async () => {
    const result = await createCreditCheckout({ user: { openId: BUYER }, packId: "grunnur", returnOrigin: "https://amplify.is", embedded: true });
    expect(result.clientSecret).toMatch(/_secret_abc$/);
    expect(result.url).toBeNull();
    const params = stripeDouble.create.mock.calls[0][0];
    expect(params).toMatchObject({ ui_mode: "embedded_page", return_url: "https://amplify.is/inneign?kaup={CHECKOUT_SESSION_ID}" });
    expect(params).not.toHaveProperty("success_url");
  });
  it("derives the amount on the server and links the session to the buyer", async () => {
    const result = await checkout("voxtur");
    expect(result.url).toMatch(/^https:\/\/checkout\.stripe\.com\//);
    const params = stripeDouble.create.mock.calls[0][0];
    expect(params.mode).toBe("payment");
    expect(params.line_items?.[0]?.price_data).toMatchObject({ currency: "isk", unit_amount: 1490000 });
    expect(params.client_reference_id).toBe(BUYER);
    expect(params.customer_email).toBe("kaupandi@example.is");
    expect(params.metadata).toMatchObject({ user_id: BUYER, pack_id: "voxtur", customer_email: "kaupandi@example.is", customer_name: "Kaupandi" });
    expect(params.allow_promotion_codes).toBe(true);
    expect(params.success_url).toBe("https://amplify.is/inneign?kaup={CHECKOUT_SESSION_ID}");
    expect(params.cancel_url).toBe("https://amplify.is/inneign?stada=haett");
    expect(memory.state.purchases).toHaveLength(1);
    expect(memory.state.purchases[0]).toMatchObject({ status: "pending", credits: 500, amountIsk: 14900, checkoutSessionId: result.sessionId });
    expect(memory.balance(BUYER)).toBe(0);
  });

  it("rejects unknown packs and foreign origins before calling Stripe", async () => {
    await expect(createCreditCheckout({ user: { openId: BUYER }, packId: "gefins", returnOrigin: "https://amplify.is" })).rejects.toBeInstanceOf(UnknownPackError);
    await expect(createCreditCheckout({ user: { openId: BUYER }, packId: "grunnur", returnOrigin: "https://evil.example" })).rejects.toBeInstanceOf(InvalidReturnOriginError);
    expect(stripeDouble.create).not.toHaveBeenCalled();
    expect(memory.state.purchases).toHaveLength(0);
  });
});

describe("Stripe webhook", () => {
  it("rejects missing or forged signatures without touching state", async () => {
    const { session } = { session: stripeDouble.pay((await checkout()).sessionId) };
    const { body } = signedWebhook(sessionEvent("evt_forged", session));
    await expect(handleStripeWebhook(body, undefined)).rejects.toBeInstanceOf(WebhookSignatureError);
    await expect(handleStripeWebhook(body, "t=1,v1=deadbeef")).rejects.toBeInstanceOf(WebhookSignatureError);
    const tampered = signedWebhook(sessionEvent("evt_tampered", session));
    const altered = Buffer.from(tampered.body.toString().replace("evt_tampered", "evt_tampere2"));
    await expect(handleStripeWebhook(altered, tampered.header)).rejects.toBeInstanceOf(WebhookSignatureError);
    expect(memory.state.events.size).toBe(0);
    expect(memory.balance(BUYER)).toBe(0);
  });

  it("refuses to process when the webhook secret is not configured", async () => {
    delete process.env.STRIPE_WEBHOOK_SECRET;
    delete process.env.STRIPE_WEBHOOK;
    await expect(handleStripeWebhook(Buffer.from("{}"), "t=1,v1=x")).rejects.toBeInstanceOf(BillingUnavailableError);
  });

  it("grants the pack's credits exactly once across redelivery and sibling events", async () => {
    const { sessionId } = await checkout("voxtur");
    const session = stripeDouble.pay(sessionId);
    const first = signedWebhook(sessionEvent("evt_completed_1", session));
    await expect(handleStripeWebhook(first.body, first.header)).resolves.toMatchObject({ duplicate: false, outcome: "fulfilled" });
    expect(memory.balance(BUYER)).toBe(500);
    expect(memory.state.purchases[0]).toMatchObject({ status: "paid", paymentIntentId: session.payment_intent });

    // Stripe redelivers the identical event.
    const again = signedWebhook(sessionEvent("evt_completed_1", session));
    await expect(handleStripeWebhook(again.body, again.header)).resolves.toMatchObject({ duplicate: true });
    // payment_intent.succeeded for the same payment arrives as a separate event.
    const intent = signedWebhook({ id: "evt_pi_1", object: "event", type: "payment_intent.succeeded", data: { object: { id: session.payment_intent, metadata: { pack_id: "voxtur", user_id: BUYER } } } });
    await expect(handleStripeWebhook(intent.body, intent.header)).resolves.toMatchObject({ duplicate: false, outcome: "already_paid" });
    expect(memory.balance(BUYER)).toBe(500);
    expect(memory.state.ledger).toHaveLength(1);
    expect(memory.state.ledger[0].idempotencyKey).toBe(`stripe:${sessionId}`);
  });

  it("fulfils from payment_intent.succeeded when the session event is missing", async () => {
    const { sessionId } = await checkout("grunnur");
    const session = stripeDouble.pay(sessionId, "pi_only_intent");
    await expect(processStripeEvent({ id: "evt_pi_only", type: "payment_intent.succeeded", data: { object: { id: "pi_only_intent", metadata: { pack_id: "grunnur" } } } } as never)).resolves.toMatchObject({ outcome: "fulfilled" });
    expect(stripeDouble.list).toHaveBeenCalledWith({ payment_intent: session.payment_intent, limit: 1 });
    expect(memory.balance(BUYER)).toBe(100);
  });

  it("ignores payment intents that are not Amplify credit purchases", async () => {
    await expect(processStripeEvent({ id: "evt_foreign_pi", type: "payment_intent.succeeded", data: { object: { id: "pi_x", metadata: {} } } } as never)).resolves.toMatchObject({ duplicate: false, outcome: null });
    expect(stripeDouble.list).not.toHaveBeenCalled();
    expect(memory.state.events.has("evt_foreign_pi")).toBe(true);
  });

  it("acknowledges unhandled subscribed events as recorded no-ops", async () => {
    await expect(processStripeEvent({ id: "evt_sub", type: "customer.subscription.created", data: { object: {} } } as never)).resolves.toMatchObject({ duplicate: false, outcome: null });
    expect(memory.balance(BUYER)).toBe(0);
  });

  it("never grants credits for unpaid, mismatched or unknown sessions", async () => {
    const unpaid = await checkout("grunnur");
    await expect(processStripeEvent(sessionEvent("evt_unpaid", stripeDouble.sessions.get(unpaid.sessionId)!) as never)).resolves.toMatchObject({ outcome: "pending" });

    const tampered = await checkout("stofa");
    const paidLow = { ...stripeDouble.pay(tampered.sessionId), amount_subtotal: 100 };
    await expect(processStripeEvent(sessionEvent("evt_low", paidLow) as never)).resolves.toMatchObject({ outcome: "rejected" });
    expect(memory.state.purchases.find(p => p.checkoutSessionId === tampered.sessionId)?.status).toBe("failed");

    const otherBuyer = await checkout("grunnur");
    const wrongUser = { ...stripeDouble.pay(otherBuyer.sessionId), client_reference_id: "user_intruder" };
    await expect(processStripeEvent(sessionEvent("evt_wrong_user", wrongUser) as never)).resolves.toMatchObject({ outcome: "rejected" });

    const ghost = { id: "cs_test_ghost00001", mode: "payment", status: "complete", payment_status: "paid", amount_subtotal: 490000, currency: "isk", client_reference_id: BUYER, payment_intent: "pi_ghost" };
    await expect(processStripeEvent(sessionEvent("evt_ghost", ghost) as never)).resolves.toMatchObject({ outcome: "unknown_session" });
    expect(memory.balance(BUYER)).toBe(0);
  });

  it("marks expired sessions without granting credits", async () => {
    const { sessionId } = await checkout("grunnur");
    await expect(processStripeEvent(sessionEvent("evt_expired", stripeDouble.expire(sessionId), "checkout.session.expired") as never)).resolves.toMatchObject({ outcome: "expired" });
    expect(memory.state.purchases[0].status).toBe("expired");
    expect(memory.balance(BUYER)).toBe(0);
  });

  it("rolls back the event record if fulfilment fails so Stripe's retry is processed", async () => {
    const { sessionId } = await checkout("grunnur");
    const session = stripeDouble.pay(sessionId);
    const original = memory.store.transaction;
    memory.store.transaction = async work => original(async tx => work({ ...tx, grantCredits: async () => { throw new Error("db down"); } }));
    await expect(processStripeEvent(sessionEvent("evt_retry", session) as never)).rejects.toThrow("db down");
    expect(memory.state.events.has("evt_retry")).toBe(false);
    expect(memory.state.purchases[0].status).toBe("pending");
    memory.store.transaction = original;
    await expect(processStripeEvent(sessionEvent("evt_retry", session) as never)).resolves.toMatchObject({ outcome: "fulfilled" });
    expect(memory.balance(BUYER)).toBe(100);
  });
});

describe("buyer confirmation and history", () => {
  it("reconciles a paid session server-side, scoped to the buyer", async () => {
    const { sessionId } = await checkout("grunnur");
    await expect(confirmCheckoutForUser("user_intruder", sessionId)).rejects.toBeInstanceOf(PurchaseNotFoundError);
    await expect(confirmCheckoutForUser(BUYER, sessionId)).resolves.toMatchObject({ status: "pending" });
    stripeDouble.pay(sessionId);
    await expect(confirmCheckoutForUser(BUYER, sessionId)).resolves.toMatchObject({ status: "paid", credits: 100 });
    expect(memory.balance(BUYER)).toBe(100);
    stripeDouble.retrieve.mockClear();
    await expect(confirmCheckoutForUser(BUYER, sessionId)).resolves.toMatchObject({ status: "paid" });
    expect(stripeDouble.retrieve).not.toHaveBeenCalled();
    expect(memory.balance(BUYER)).toBe(100);
  });

  it("resolves stale pending purchases in the history view", async () => {
    const { sessionId } = await checkout("grunnur");
    stripeDouble.expire(sessionId);
    const fresh = await listCreditPurchases(BUYER);
    expect(fresh[0].status).toBe("pending");
    const later = await listCreditPurchases(BUYER, Date.now() + 40 * 60_000);
    expect(later[0]).toMatchObject({ status: "expired", packName: "Grunnur", amountIsk: 4900 });
    expect(memory.balance(BUYER)).toBe(0);
  });
});

describe("applyChargeRefund", () => {
  async function paidState(spent: number) {
    const { applyChargeRefund } = await import("./billing");
    const mem = createMemoryStore();
    const now = new Date();
    mem.state.purchases.push({ id: 1, userOpenId: BUYER, packId: "grunnur", credits: 100, amountIsk: 4900, checkoutSessionId: "cs_1", status: "paid", paymentIntentId: "pi_1", paidAt: now, createdAt: now, updatedAt: now, tenantId: null, currency: "isk", amountMinor: null } as CreditPurchase);
    mem.state.ledger.push({ ownerOpenId: BUYER, amount: 100, idempotencyKey: "stripe:cs_1", reason: "buy" });
    if (spent) mem.state.ledger.push({ ownerOpenId: BUYER, amount: -spent, idempotencyKey: "spend", reason: "build" });
    return { mem, refund: (amount_refunded: number) => applyChargeRefund(mem.tx, { payment_intent: "pi_1", amount: 4900, amount_refunded } as never) };
  }
  const bal = (m: { state: { ledger: { amount: number }[] } }) => m.state.ledger.reduce((a, l) => a + l.amount, 0);
  it("takes back all credits on a full refund, once", async () => {
    const { mem, refund } = await paidState(0);
    expect(await refund(4900)).toBe("revoked");
    expect(await refund(4900)).toBe("nothing");
    expect(bal(mem)).toBe(0);
  });
  it("never goes negative when credits were already spent", async () => {
    const { mem, refund } = await paidState(70);
    await refund(4900);
    expect(bal(mem)).toBe(0);
  });
  it("revokes proportionally for partial refunds and ignores unknown payments", async () => {
    const { mem, refund } = await paidState(0);
    await refund(2450);
    expect(bal(mem)).toBe(50);
    await refund(4900);
    expect(bal(mem)).toBe(0);
    const { applyChargeRefund } = await import("./billing");
    expect(await applyChargeRefund(mem.tx, { payment_intent: "pi_other", amount: 100, amount_refunded: 100 } as never)).toBe("unknown");
  });
});
