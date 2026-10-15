import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CreditPurchase } from "../drizzle/schema";
import { CREDIT_PACKS, formatEur, toPaypalValue } from "../shared/creditPacks";
import { PurchaseNotFoundError, WebhookSignatureError, listCreditPurchases, setBillingStoreForTests, type BillingStore, type BillingTx, type NewCreditPurchase } from "./billing";
import { captureMatchesPurchase, isPaypalUsable, confirmPaypalForUser, createPaypalCreditOrder, handlePaypalWebhook, reconcilePaypalOrder, setPaypalFetchForTests } from "./paypal";

vi.mock("./_core/notification", () => ({ notifyOwner: vi.fn(async () => true) }));

const BUYER = "user_buyer";

function memoryStore() {
  const state = { purchases: [] as CreditPurchase[], events: new Set<string>(), ledger: [] as { ownerOpenId: string; amount: number; idempotencyKey: string }[] };
  let nextId = 1;
  const tx: BillingTx = {
    async recordEvent(id) {
      if (state.events.has(id)) return false;
      state.events.add(id);
      return true;
    },
    async findPurchaseBySession(sid) {
      return state.purchases.find(p => p.checkoutSessionId === sid);
    },
    async markExpired(id) {
      const r = state.purchases.find(p => p.id === id);
      if (r && r.status === "pending") r.status = "expired";
    },
    async markFailed(id) {
      const r = state.purchases.find(p => p.id === id);
      if (r && r.status !== "paid") r.status = "failed";
    },
    async markPaid(id, paymentIntentId, paidAt) {
      const r = state.purchases.find(p => p.id === id);
      if (!r || r.status === "paid") return undefined;
      Object.assign(r, { status: "paid", paymentIntentId, paidAt });
      return { ...r };
    },
    async grantCredits(e) {
      if (state.ledger.some(l => l.ownerOpenId === e.ownerOpenId && l.idempotencyKey === e.idempotencyKey)) return;
      state.ledger.push(e);
    },
  };
  const store: BillingStore = {
    async insertPurchase(row: NewCreditPurchase) {
      const now = new Date();
      state.purchases.push({ id: nextId++, status: "pending", paymentIntentId: null, paidAt: null, createdAt: now, updatedAt: now, tenantId: null, currency: "isk", amountMinor: null, ...row } as CreditPurchase);
    },
    async hasEvent(id) {
      return state.events.has(id);
    },
    async findPurchaseForUser(sid, uid) {
      const r = state.purchases.find(p => p.checkoutSessionId === sid && p.userOpenId === uid);
      return r ? { ...r } : undefined;
    },
    async listPurchases(uid, limit) {
      return state.purchases.filter(p => p.userOpenId === uid).slice(0, limit).map(p => ({ ...p }));
    },
    async transaction(work) {
      return work(tx);
    },
  };
  const balance = (id: string) => state.ledger.filter(l => l.ownerOpenId === id).reduce((s, l) => s + l.amount, 0);
  return { state, store, balance };
}

/** Minimal PayPal REST double: one order book keyed by id. */
function paypalDouble() {
  const orders = new Map<string, any>();
  const calls: Array<{ method: string; path: string; body: any; requestId?: string }> = [];
  let verify = "SUCCESS";
  let counter = 0;
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const fn = (async (url: string | URL, init?: RequestInit) => {
    const path = new URL(String(url)).pathname;
    const method = init?.method ?? "GET";
    const body = init?.body && typeof init.body === "string" && init.body.startsWith("{") ? JSON.parse(init.body) : init?.body;
    const requestId = (init?.headers as Record<string, string> | undefined)?.["PayPal-Request-Id"];
    calls.push({ method, path, body, requestId });
    if (path === "/v1/oauth2/token") return json(200, { access_token: "tok", expires_in: 3600 });
    if (path === "/v1/notifications/webhooks") return json(200, { webhooks: [{ id: "WH-1", url: "https://amplify.is/api/paypal/webhook" }] });
    if (path === "/v1/notifications/verify-webhook-signature") return json(200, { verification_status: verify });
    if (path === "/v2/checkout/orders" && method === "POST") {
      const id = `ORDER${String(++counter).padStart(6, "0")}`;
      const unit = body.purchase_units[0];
      const links = body.payment_source ? [{ rel: "payer-action", href: `https://www.paypal.com/checkoutnow?token=${id}` }] : [{ rel: "approve", href: `https://www.paypal.com/checkoutnow?token=${id}` }];
      orders.set(id, { id, status: body.payment_source ? "PAYER_ACTION_REQUIRED" : "CREATED", purchase_units: [{ ...unit }], links });
      return json(201, orders.get(id));
    }
    const m = path.match(/^\/v2\/checkout\/orders\/([A-Z0-9]+)(\/capture)?$/);
    if (m) {
      const order = orders.get(m[1]);
      if (!order) return json(404, { name: "RESOURCE_NOT_FOUND" });
      if (m[2]) {
        if (order.status === "COMPLETED") return json(422, { name: "UNPROCESSABLE_ENTITY", details: [{ issue: "ORDER_ALREADY_CAPTURED" }] });
        if (order.status !== "APPROVED") return json(422, { name: "UNPROCESSABLE_ENTITY", details: [{ issue: "ORDER_NOT_APPROVED" }] });
        if (order.declineNext) {
          order.declineNext = false;
          return json(422, { name: "UNPROCESSABLE_ENTITY", details: [{ issue: "INSTRUMENT_DECLINED" }] });
        }
        order.status = "COMPLETED";
        const unit = order.purchase_units[0];
        unit.payments = { captures: [{ id: `CAP${m[1]}`, status: "COMPLETED", amount: { ...unit.amount }, custom_id: unit.custom_id }] };
      }
      return json(200, order);
    }
    return json(500, { name: "UNEXPECTED" });
  }) as unknown as typeof fetch;
  return { fn, orders, calls, setVerify: (v: string) => (verify = v) };
}

let mem: ReturnType<typeof memoryStore>;
let pp: ReturnType<typeof paypalDouble>;

beforeEach(() => {
  mem = memoryStore();
  pp = paypalDouble();
  setBillingStoreForTests(mem.store);
  setPaypalFetchForTests(pp.fn);
  process.env.PAYPAL_CLIENT_ID = "test-client";
  process.env.PAYPAL_CLIENT_SECRET = "test-secret";
  process.env.PAYPAL_ENV = "sandbox";
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  setBillingStoreForTests(null);
  setPaypalFetchForTests(null);
  delete process.env.PAYPAL_CLIENT_ID;
  delete process.env.PAYPAL_CLIENT_SECRET;
  delete process.env.PAYPAL_ENV;
  vi.restoreAllMocks();
});

const create = (packId = "voxtur") => createPaypalCreditOrder({ user: { openId: BUYER }, packId, returnOrigin: "https://amplify.is" });

describe("Phase 105 — PayPal credit checkout", () => {
  it("prices every pack in EUR cents and formats them", () => {
    for (const pack of CREDIT_PACKS) expect(Number.isInteger(pack.priceEurCents) && pack.priceEurCents > 0).toBe(true);
    expect(toPaypalValue(3490)).toBe("34.90");
    expect(toPaypalValue(9900)).toBe("99.00");
    expect(formatEur(23900)).toBe("239,00 €");
    expect(() => toPaypalValue(0)).toThrow();
  });

  it("reports PayPal usable only when PayPal accepts the keys", async () => {
    expect(await isPaypalUsable()).toBe(true);
    setPaypalFetchForTests((async () => new Response(JSON.stringify({ error: "invalid_client" }), { status: 401 })) as unknown as typeof fetch);
    expect(await isPaypalUsable()).toBe(false);
    delete process.env.PAYPAL_CLIENT_ID;
    expect(await isPaypalUsable()).toBe(false);
  });

  it("creates a server-priced EUR order and a pending purchase", async () => {
    const { url, orderId } = await create("voxtur");
    expect(url).toContain(orderId);
    const post = pp.calls.find(c => c.path === "/v2/checkout/orders")!;
    expect(post.body.purchase_units[0].amount).toEqual({ currency_code: "EUR", value: "99.00" });
    expect(post.body.payment_source.paypal.experience_context.return_url).toBe("https://amplify.is/inneign?pp=1");
    const row = mem.state.purchases[0];
    expect(row).toMatchObject({ checkoutSessionId: `paypal:${orderId}`, currency: "eur", amountMinor: 9900, amountIsk: 14900, credits: 500, status: "pending" });
  });

  it("rejects unknown packs and foreign return origins", async () => {
    await expect(create("nope")).rejects.toThrow();
    await expect(createPaypalCreditOrder({ user: { openId: BUYER }, packId: "grunnur", returnOrigin: "https://evil.example" })).rejects.toThrow();
  });

  it("stays pending until the buyer approves, then captures and grants credits once", async () => {
    const { orderId } = await create("grunnur");
    expect(await reconcilePaypalOrder(orderId)).toBe("pending");
    expect(mem.balance(BUYER)).toBe(0);
    pp.orders.get(orderId).status = "APPROVED";
    expect(await reconcilePaypalOrder(orderId)).toBe("fulfilled");
    expect(mem.balance(BUYER)).toBe(100);
    const capture = pp.calls.find(c => c.path.endsWith("/capture"))!;
    expect(capture.requestId).toBe(`amp-capture-${orderId}`);
    expect(await reconcilePaypalOrder(orderId)).toBe("already_paid");
    expect(mem.balance(BUYER)).toBe(100);
    expect(mem.state.purchases[0].paymentIntentId).toBe(`CAP${orderId}`);
  });

  it("handles a capture that already happened elsewhere (ORDER_ALREADY_CAPTURED)", async () => {
    const { orderId } = await create("grunnur");
    const order = pp.orders.get(orderId);
    order.status = "COMPLETED";
    order.purchase_units[0].payments = { captures: [{ id: "CAPX", status: "COMPLETED", amount: { currency_code: "EUR", value: "34.90" }, custom_id: BUYER }] };
    expect(await reconcilePaypalOrder(orderId)).toBe("fulfilled");
    expect(mem.balance(BUYER)).toBe(100);
  });

  it("refuses captures whose amount, currency or buyer do not match", async () => {
    const { orderId } = await create("stofa");
    const order = pp.orders.get(orderId);
    order.status = "COMPLETED";
    order.purchase_units[0].payments = { captures: [{ id: "CAPY", status: "COMPLETED", amount: { currency_code: "EUR", value: "1.00" }, custom_id: BUYER }] };
    expect(await reconcilePaypalOrder(orderId)).toBe("rejected");
    expect(mem.balance(BUYER)).toBe(0);
    expect(mem.state.purchases[0].status).toBe("failed");
    const row = { ...mem.state.purchases[0], currency: "eur", amountMinor: 23900 } as CreditPurchase;
    expect(captureMatchesPurchase({ id: "c", status: "COMPLETED", amount: { currency_code: "USD", value: "239.00" } }, BUYER, row)).toBe(false);
    expect(captureMatchesPurchase({ id: "c", status: "COMPLETED", amount: { currency_code: "EUR", value: "239.00" }, custom_id: "someone_else" }, undefined, row)).toBe(false);
    expect(captureMatchesPurchase({ id: "c", status: "COMPLETED", amount: { currency_code: "EUR", value: "239.00" } }, BUYER, row)).toBe(true);
  });

  it("only lets the buyer confirm their own order", async () => {
    const { orderId } = await create("grunnur");
    pp.orders.get(orderId).status = "APPROVED";
    await expect(confirmPaypalForUser("intruder", orderId)).rejects.toBeInstanceOf(PurchaseNotFoundError);
    const view = await confirmPaypalForUser(BUYER, orderId);
    expect(view).toMatchObject({ status: "paid", credits: 100, provider: "paypal", currency: "eur", amountMinor: 3490 });
  });

  it("expires orders PayPal no longer knows and voided orders", async () => {
    const { orderId } = await create("grunnur");
    pp.orders.delete(orderId);
    expect(await reconcilePaypalOrder(orderId)).toBe("expired");
    const second = await create("grunnur");
    pp.orders.get(second.orderId).status = "VOIDED";
    expect(await reconcilePaypalOrder(second.orderId)).toBe("expired");
  });

  it("reconciles stale PayPal rows from the purchase history", async () => {
    const { orderId } = await create("grunnur");
    mem.state.purchases[0].createdAt = new Date(Date.now() - 60 * 60_000);
    pp.orders.get(orderId).status = "APPROVED";
    const rows = await listCreditPurchases(BUYER);
    expect(rows[0]).toMatchObject({ status: "paid", provider: "paypal" });
    expect(mem.balance(BUYER)).toBe(100);
  });

  const headers = {
    "paypal-auth-algo": "SHA256withRSA",
    "paypal-cert-url": "https://api.paypal.com/cert.pem",
    "paypal-transmission-id": "t-1",
    "paypal-transmission-sig": "sig",
    "paypal-transmission-time": "2026-10-15T14:00:00Z",
  };

  it("webhook: verified CHECKOUT.ORDER.APPROVED captures and is idempotent", async () => {
    const { orderId } = await create("voxtur");
    pp.orders.get(orderId).status = "APPROVED";
    const raw = Buffer.from(JSON.stringify({ id: "WH-EVT-1", event_type: "CHECKOUT.ORDER.APPROVED", resource: { id: orderId } }));
    const first = await handlePaypalWebhook(raw, headers);
    expect(first).toMatchObject({ outcome: "fulfilled", duplicate: false });
    const verifyCall = pp.calls.find(c => c.path === "/v1/notifications/verify-webhook-signature")!;
    expect(verifyCall.body.webhook_id).toBe("WH-1");
    const again = await handlePaypalWebhook(raw, headers);
    expect(again.duplicate).toBe(true);
    expect(mem.balance(BUYER)).toBe(500);
  });

  it("webhook: PAYMENT.CAPTURE.COMPLETED resolves the related order", async () => {
    const { orderId } = await create("grunnur");
    pp.orders.get(orderId).status = "APPROVED";
    const raw = Buffer.from(JSON.stringify({ id: "WH-EVT-2", event_type: "PAYMENT.CAPTURE.COMPLETED", resource: { id: "CAP", supplementary_data: { related_ids: { order_id: orderId } } } }));
    expect((await handlePaypalWebhook(raw, headers)).outcome).toBe("fulfilled");
  });

  it("webhook: rejects failed verification, missing headers and bad JSON", async () => {
    const raw = Buffer.from(JSON.stringify({ id: "WH-EVT-3", event_type: "CHECKOUT.ORDER.APPROVED", resource: { id: "ORDER999999" } }));
    pp.setVerify("FAILURE");
    await expect(handlePaypalWebhook(raw, headers)).rejects.toBeInstanceOf(WebhookSignatureError);
    pp.setVerify("SUCCESS");
    await expect(handlePaypalWebhook(raw, { ...headers, "paypal-transmission-sig": undefined })).rejects.toBeInstanceOf(WebhookSignatureError);
    await expect(handlePaypalWebhook(Buffer.from("not json"), headers)).rejects.toBeInstanceOf(WebhookSignatureError);
  });
});

describe("Phase 105b — on-page PayPal checkout (JS SDK)", () => {
  const embedded = (packId = "grunnur") =>
    createPaypalCreditOrder({ user: { openId: BUYER }, packId, returnOrigin: "https://amplify.is", embedded: true });

  it("creates an embedded order without payment_source so the SDK can offer wallet and card", async () => {
    const { orderId } = await embedded("stofa");
    const post = pp.calls.find(c => c.path === "/v2/checkout/orders")!;
    expect(post.body.payment_source).toBeUndefined();
    expect(post.body.application_context).toMatchObject({ shipping_preference: "NO_SHIPPING", user_action: "PAY_NOW" });
    expect(post.body.purchase_units[0].amount).toEqual({ currency_code: "EUR", value: "239.00" });
    expect(mem.state.purchases[0]).toMatchObject({ checkoutSessionId: `paypal:${orderId}`, status: "pending", amountMinor: 23900 });
  });

  it("captures after on-page approval and grants credits once", async () => {
    const { orderId } = await embedded();
    pp.orders.get(orderId).status = "APPROVED";
    const view = await confirmPaypalForUser(BUYER, orderId);
    expect(view.status).toBe("paid");
    expect(view.declined).toBe(false);
    expect(mem.balance(BUYER)).toBe(100);
  });

  it("reports a declined card so the buyer can retry, with a fresh capture request id", async () => {
    const { orderId } = await embedded();
    const order = pp.orders.get(orderId);
    order.status = "APPROVED";
    order.declineNext = true;
    const first = await confirmPaypalForUser(BUYER, orderId);
    expect(first).toMatchObject({ status: "pending", declined: true });
    expect(mem.balance(BUYER)).toBe(0);
    const second = await confirmPaypalForUser(BUYER, orderId);
    expect(second).toMatchObject({ status: "paid", declined: false });
    const ids = pp.calls.filter(c => c.path.endsWith("/capture")).map(c => c.requestId);
    expect(ids).toEqual([`amp-capture-${orderId}`, `amp-capture-${orderId}-r1`]);
    expect(mem.balance(BUYER)).toBe(100);
  });
});

describe("Phase 105b — Stripe removed from the credit and app-payment UI", () => {
  it("credits page is PayPal-only with the on-page checkout", async () => {
    const { readFileSync } = await import("node:fs");
    const page = readFileSync("client/src/pages/Credits.tsx", "utf8");
    expect(page).not.toMatch(/stripe/i);
    expect(page).toContain("PaypalCheckout");
    const comp = readFileSync("client/src/components/billing/PaypalCheckout.tsx", "utf8");
    expect(comp).toContain("https://www.paypal.com/sdk/js?");
    expect(comp).toContain('"enable-funding": "card"');
    expect(comp).toContain("embedded: true");
    expect(comp).toContain("actions.restart");
  });
  it("sidebar, payments page and partner page no longer mention Stripe", async () => {
    const { readFileSync } = await import("node:fs");
    expect(readFileSync("client/src/components/home/HomeSidebar.tsx", "utf8")).not.toContain('href="/greidslur"');
    expect(readFileSync("client/public/landing/samstarf.html", "utf8")).not.toMatch(/stripe/i);
    const pay = readFileSync("client/src/pages/Payments.tsx", "utf8");
    const rendered = pay.slice(pay.indexOf('aria-labelledby="payments-title"'));
    expect(rendered).not.toMatch(/stripe/i);
    expect(rendered).toContain("PayPal");
  });
});
