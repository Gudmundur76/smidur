import { describe, expect, it } from "vitest";
import { applyWhopEvent, startWhopCheckout, type WhopPayStore, type WhopPurchaseRow } from "./whopPay";

function memoryStore() {
  const rows = new Map<number, WhopPurchaseRow>();
  const ledger: { key: string; amount: number }[] = [];
  let next = 1;
  const store: WhopPayStore = {
    async insertPending({ ownerOpenId, pack }) {
      const id = next++;
      rows.set(id, { id, ownerOpenId, packId: pack.id, credits: pack.credits, priceCents: pack.priceCents, status: "pending", checkoutConfigId: null, paymentId: null, createdAt: new Date(), paidAt: null });
      return { id };
    },
    async setCheckoutConfig(id, c) { rows.get(id)!.checkoutConfigId = c; },
    async markFailed(id) { const r = rows.get(id)!; if (r.status === "pending") r.status = "failed"; },
    async getPurchase(id) { return rows.get(id) ?? null; },
    async markPaidAndGrant(id, paymentId) {
      const r = rows.get(id); if (!r || r.status !== "pending") return false;
      r.status = "paid"; r.paymentId = paymentId; ledger.push({ key: `whop:${id}`, amount: r.credits }); return true;
    },
    async markRefundedAndRevoke(paymentId) {
      const r = [...rows.values()].find(x => x.paymentId === paymentId && x.status === "paid"); if (!r) return false;
      r.status = "refunded"; ledger.push({ key: `whop-refund:${r.id}`, amount: -r.credits }); return true;
    },
    async balance() { return ledger.reduce((a, l) => a + l.amount, 0); },
  };
  return { store, rows, ledger };
}
const ok = { id: "cfg_1", url: "https://whop.com/checkout/x" };

describe("startWhopCheckout", () => {
  it("prices from our own table and returns the hosted url", async () => {
    const { store, rows } = memoryStore(); let seen: { pack: { priceCents: number } } | null = null;
    const r = await startWhopCheckout({ ownerOpenId: "wh_user_AAAAAA", packId: "creator", redirectUrl: "https://amplify.is/whop/thanks" }, { store, create: async i => { seen = i; return ok; } });
    expect(r).toMatchObject({ ok: true, url: ok.url });
    expect(seen!.pack.priceCents).toBe(999);
    expect(rows.get(1)!.checkoutConfigId).toBe("cfg_1");
  });
  it("rejects unknown packs and marks failed when Whop errors", async () => {
    const { store, rows } = memoryStore();
    expect(await startWhopCheckout({ ownerOpenId: "wh_user_BBBBBB", packId: "free", redirectUrl: "x" }, { store, create: async () => ok })).toMatchObject({ ok: false, status: 400 });
    const r = await startWhopCheckout({ ownerOpenId: "wh_user_BBBBBB", packId: "single", redirectUrl: "x" }, { store, create: async () => { throw new Error("boom"); } });
    expect(r).toMatchObject({ ok: false, status: 502 });
    expect(rows.get(1)!.status).toBe("failed");
  });
  it("rate limits repeated attempts", async () => {
    const { store } = memoryStore(); const now = Date.now(); let last: unknown;
    for (let i = 0; i < 11; i++) last = await startWhopCheckout({ ownerOpenId: "wh_user_CCCCCC", packId: "single", redirectUrl: "x", now }, { store, create: async () => ok });
    expect(last).toMatchObject({ ok: false, status: 429 });
  });
});

describe("applyWhopEvent", () => {
  const paid = (purchase: string, extra: Record<string, unknown> = {}) => ({ type: "payment.succeeded", data: { id: "pay_1", currency: "usd", total: 9.99, metadata: { purchase_id: purchase }, ...extra } });
  async function seeded() {
    const m = memoryStore();
    await startWhopCheckout({ ownerOpenId: "wh_user_DDDDDD", packId: "creator", redirectUrl: "x" }, { store: m.store, create: async () => ok });
    return m;
  }
  it("grants credits exactly once on redelivery", async () => {
    const { store, ledger } = await seeded();
    expect(await applyWhopEvent(paid("1"), store)).toBe("granted");
    expect(await applyWhopEvent(paid("1"), store)).toBe("duplicate");
    expect(ledger).toEqual([{ key: "whop:1", amount: 18 }]);
  });
  it("ignores unknown purchases, junk metadata and other event types", async () => {
    const { store, ledger } = await seeded();
    expect(await applyWhopEvent(paid("99"), store)).toBe("ignored");
    expect(await applyWhopEvent(paid("abc"), store)).toBe("ignored");
    expect(await applyWhopEvent({ type: "membership.activated", data: {} }, store)).toBe("ignored");
    expect(ledger).toHaveLength(0);
  });
  it("rejects a foreign currency or an amount above list price", async () => {
    const { store, ledger } = await seeded();
    expect(await applyWhopEvent(paid("1", { currency: "eur" }), store)).toBe("mismatch");
    expect(await applyWhopEvent(paid("1", { total: 50 }), store)).toBe("mismatch");
    expect(ledger).toHaveLength(0);
    expect(await applyWhopEvent(paid("1", { total: 7.5 }), store)).toBe("granted");
  });
  it("revokes only on a completed refund, once", async () => {
    const { store, ledger } = await seeded();
    await applyWhopEvent(paid("1"), store);
    expect(await applyWhopEvent({ type: "refund.updated", data: { payment_id: "pay_1", status: "pending" } }, store)).toBe("ignored");
    expect(await applyWhopEvent({ type: "refund.updated", data: { payment_id: "pay_1", status: "failed" } }, store)).toBe("ignored");
    expect(ledger.reduce((x: number, l: { amount: number }) => x + l.amount, 0)).toBeGreaterThan(0);
    expect(await applyWhopEvent({ type: "refund.updated", data: { payment_id: "pay_1", status: "succeeded" } }, store)).toBe("refunded");
    expect(await applyWhopEvent({ type: "refund.created", data: { payment_id: "pay_1" } }, store)).toBe("ignored");
    expect(ledger.reduce((x: number, l: { amount: number }) => x + l.amount, 0)).toBe(0);
  });
  it("revokes credits on a refund once", async () => {
    const { store, ledger } = await seeded();
    await applyWhopEvent(paid("1"), store);
    expect(await applyWhopEvent({ type: "payment.refunded", data: { id: "pay_1" } }, store)).toBe("refunded");
    expect(await applyWhopEvent({ type: "payment.refunded", data: { id: "pay_1" } }, store)).toBe("ignored");
    expect(ledger.reduce((a, l) => a + l.amount, 0)).toBe(0);
  });
});

describe("webhook signature (real Standard Webhooks helper)", () => {
  it("accepts a correctly signed body and rejects a tampered one", async () => {
    const { createHmac } = await import("node:crypto");
    const { unwrapWebhook } = await import("@whop/sdk/helpers");
    const key = "ws_testsecret123", id = "msg_1", ts = String(Math.floor(Date.now() / 1000));
    const body = JSON.stringify({ type: "payment.succeeded", data: { id: "pay_9" } });
    const sig = "v1," + createHmac("sha256", Buffer.from(key, "utf8")).update(`${id}.${ts}.${body}`).digest("base64");
    const headers = { "webhook-id": id, "webhook-timestamp": ts, "webhook-signature": sig };
    expect((unwrapWebhook(body, { headers, key }) as { type: string }).type).toBe("payment.succeeded");
    expect(() => unwrapWebhook(body.replace("pay_9", "pay_8"), { headers, key })).toThrow();
  });
});

describe("Whop plan mapping", () => {
  it("maps packs to sandbox plans only in sandbox, live plans via env", async () => {
    const { whopPlanIdFor, packForWhopPlan } = await import("../shared/whop");
    expect(whopPlanIdFor("single", { WHOP_ENV: "sandbox" })).toBe("plan_E8S67odXkbNfI");
    expect(whopPlanIdFor("studio", { WHOP_ENV: "sandbox" })).toBe("plan_yXGOlK50JcVKs");
    expect(whopPlanIdFor("single", {})).toBeNull();
    expect(whopPlanIdFor("creator", { WHOP_PLAN_CREATOR: "plan_live" })).toBe("plan_live");
    expect(packForWhopPlan("plan_XiOGpCg0PDw99", { WHOP_ENV: "sandbox" })?.credits).toBe(18);
    expect(packForWhopPlan("plan_unknown", { WHOP_ENV: "sandbox" })).toBeNull();
  });
});
