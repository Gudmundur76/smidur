import { afterEach, describe, expect, it } from "vitest";
import { platformFee, toMinorUnits, toMajorUnits, validateAmount, productSlugFrom, formatMoney, isStripeCheckoutUrl, appProductInputSchema } from "../shared/appPayments";
import {
  applyAppOrderSession,
  checkoutReturnBase,
  handlePaymentsApi,
  setPaymentsDepsForTests,
  type AppOrder,
  type AppProduct,
  type PaymentsStore,
  type PayoutAccount,
} from "./appPayments";
import { parsePrice } from "../client/src/pages/Payments";

function memoryStore() {
  const accounts = new Map<string, PayoutAccount>();
  const products: AppProduct[] = [];
  const orders: AppOrder[] = [];
  const store: PaymentsStore = {
    async getAccount(id) { return accounts.get(id); },
    async saveAccount(a) { accounts.set(a.ownerOpenId, a); },
    async findAccountByStripeId(id) { return [...accounts.values()].find(a => a.stripeAccountId === id); },
    async listProducts(projectId, activeOnly) { return products.filter(p => p.projectId === projectId && (!activeOnly || p.active)); },
    async getProduct(projectId, slug) { return products.find(p => p.projectId === projectId && p.slug === slug); },
    async upsertProduct(projectId, input) {
      const existing = products.find(p => p.projectId === projectId && p.slug === input.slug);
      if (existing) { Object.assign(existing, input); return existing; }
      const row = { id: products.length + 1, projectId, ...input } as AppProduct; products.push(row); return row;
    },
    async deleteProduct(projectId, slug) { const i = products.findIndex(p => p.projectId === projectId && p.slug === slug); if (i < 0) return false; products.splice(i, 1); return true; },
    async insertOrder(o) { const row: AppOrder = { ...o, id: orders.length + 1, status: "pending", stripeSessionId: null, createdAt: new Date(), paidAt: null }; orders.push(row); return row; },
    async attachSession(id, sid) { orders.find(o => o.id === id)!.stripeSessionId = sid; },
    async deleteOrder(id) { const i = orders.findIndex(o => o.id === id); if (i >= 0) orders.splice(i, 1); },
    async findOrderBySession(sid) { return orders.find(o => o.stripeSessionId === sid); },
    async markOrder(id, status, facts) {
      const o = orders.find(x => x.id === id); if (!o || o.status !== "pending") return false;
      o.status = status; if (facts.email) o.customerEmail = facts.email; if (facts.paidAt) o.paidAt = facts.paidAt; return true;
    },
    async listOrders(projectId, f) { return orders.filter(o => o.projectId === projectId && (f.appUserId === undefined || o.appUserId === f.appUserId)).slice(0, f.limit); },
    async orderTotals() { return []; },
  };
  return { store, accounts, products, orders };
}

const app = { projectId: 7, ownerOpenId: "owner-1", spec: {} as never, appKey: "my-shop" };
const buyer = { id: 3, projectId: 7, email: "kaupandi@example.is", name: null, passwordHash: "x", role: "member" as never, disabled: false } as import("./appBackend").AppUser;

afterEach(() => setPaymentsDepsForTests(null));

describe("Phase 88 — money helpers", () => {
  it("handles ISK as two-decimal for Stripe but whole krónur for people", () => {
    expect(toMinorUnits(4900, "isk")).toBe(490000);
    expect(toMajorUnits(490000, "isk")).toBe(4900);
    expect(toMinorUnits(12.5, "eur")).toBe(1250);
    expect(validateAmount(490050, "isk")).toMatch(/aura/);
    expect(validateAmount(5000, "isk")).toMatch(/Lægsta/);
    expect(validateAmount(1250, "eur")).toBeNull();
  });
  it("takes a 3% platform fee, rounded to whole krónur for ISK", () => {
    expect(platformFee(490000, "isk")).toBe(14700);
    expect(platformFee(1250, "eur")).toBe(38);
    expect(platformFee(490000, "isk") % 100).toBe(0);
  });
  it("builds ASCII product slugs and validates input", () => {
    expect(productSlugFrom("Árskort — Þjálfun")).toMatch(/^[a-z0-9-]+$/);
    expect(appProductInputSchema.safeParse({ slug: "kort", name: "Kort", amount: 490000, currency: "isk" }).success).toBe(true);
    expect(appProductInputSchema.safeParse({ slug: "kort", name: "Kort", amount: 4900, currency: "isk" }).success).toBe(false);
    expect(formatMoney(490000, "isk")).toMatch(/4[.\s\u00a0]?900/);
  });
  it("parses prices typed in the dashboard per currency", () => {
    expect(parsePrice("4.900", "isk")).toBe(4900);
    expect(parsePrice("12,50", "eur")).toBe(12.5);
    expect(parsePrice("12.50", "usd")).toBe(12.5);
    expect(Number.isNaN(parsePrice("", "isk"))).toBe(true);
  });
  it("only accepts real Stripe Checkout URLs", () => {
    expect(isStripeCheckoutUrl("https://checkout.stripe.com/c/pay/cs_test_abc")).toBe(true);
    expect(isStripeCheckoutUrl("https://evil.example/checkout.stripe.com")).toBe(false);
    expect(isStripeCheckoutUrl("javascript:alert(1)")).toBe(false);
  });
  it("returns buyers to the published app, preview or exported origin", () => {
    expect(checkoutReturnBase("my-shop", 7, "https://amplify.is")).toBe("https://amplify.is/share/my-shop");
    expect(checkoutReturnBase("p7", 7, "https://amplify.is")).toBe("https://amplify.is/projects/7");
    expect(checkoutReturnBase("my-shop", 7, "https://amplify.is", "https://futhark.online")).toBe("https://futhark.online/");
  });
});

describe("Phase 88 — app payments API", () => {
  function setup(options: { charges?: boolean } = {}) {
    const mem = memoryStore();
    const created: any[] = [];
    const fakeStripe = {
      checkout: { sessions: {
        create: async (params: any, opts: any) => { created.push({ params, opts }); return { id: "cs_test_aaaaaaaaaaaa", url: "https://checkout.stripe.com/c/pay/cs_test_aaaaaaaaaaaa" }; },
        retrieve: async () => ({ id: "cs_test_aaaaaaaaaaaa", status: "complete", payment_status: "paid", payment_intent: "pi_1", customer_details: { email: "kaupandi@example.is" }, metadata: { kind: "app_order" } }),
      } },
    };
    setPaymentsDepsForTests({ store: mem.store, stripe: () => fakeStripe as never, configured: () => true, origin: "https://amplify.is" });
    mem.accounts.set("owner-1", { ownerOpenId: "owner-1", stripeAccountId: "acct_seller", country: "IS", chargesEnabled: options.charges ?? true, payoutsEnabled: true, detailsSubmitted: true });
    mem.products.push({ id: 1, projectId: 7, slug: "arskort", name: "Árskort", description: "", amount: 490000, currency: "isk", active: true });
    mem.products.push({ id: 2, projectId: 7, slug: "gamalt", name: "Gamalt", description: "", amount: 490000, currency: "isk", active: false });
    return { ...mem, created };
  }
  it("lists only active products with display prices", async () => {
    setup();
    const res = await handlePaymentsApi({ method: "GET", segments: ["payments", "products"], body: {} }, app, null);
    expect(res.body.enabled).toBe(true);
    expect((res.body.items as any[]).map(i => i.id)).toEqual(["arskort"]);
  });
  it("creates a destination charge with the platform fee and server-side price", async () => {
    const t = setup();
    const res = await handlePaymentsApi({ method: "POST", segments: ["payments", "checkout"], body: { product: "arskort", quantity: 2, amount: 1 } }, app, buyer);
    expect(res.status).toBe(200);
    const { params, opts } = t.created[0];
    expect(params.line_items[0].price_data.unit_amount).toBe(490000);
    expect(params.payment_intent_data.application_fee_amount).toBe(platformFee(980000, "isk"));
    expect(params.payment_intent_data.transfer_data.destination).toBe("acct_seller");
    expect(params.success_url).toContain("https://amplify.is/share/my-shop?amplify_paid={CHECKOUT_SESSION_ID}");
    expect(opts.idempotencyKey).toBe("app-order-1");
    expect(t.orders[0].stripeSessionId).toBe("cs_test_aaaaaaaaaaaa");
  });
  it("refuses inactive products, bad quantities and sellers without payments", async () => {
    setup();
    expect((await handlePaymentsApi({ method: "POST", segments: ["payments", "checkout"], body: { product: "gamalt" } }, app, buyer)).status).toBe(404);
    expect((await handlePaymentsApi({ method: "POST", segments: ["payments", "checkout"], body: { product: "arskort", quantity: 99 } }, app, buyer)).status).toBe(400);
    setup({ charges: false });
    expect((await handlePaymentsApi({ method: "POST", segments: ["payments", "checkout"], body: { product: "arskort" } }, app, buyer)).status).toBe(409);
  });
  it("reconciles a returning buyer and marks the order paid exactly once", async () => {
    const t = setup();
    await handlePaymentsApi({ method: "POST", segments: ["payments", "checkout"], body: { product: "arskort" } }, app, buyer);
    const res = await handlePaymentsApi({ method: "GET", segments: ["payments", "order", "cs_test_aaaaaaaaaaaa"], body: {} }, app, null);
    expect((res.body.order as any).status).toBe("paid");
    const again = await applyAppOrderSession({ id: "cs_test_aaaaaaaaaaaa", status: "complete", payment_status: "paid", payment_intent: "pi_1", customer_details: null, metadata: { kind: "app_order" } } as never);
    expect(again).toBe("paid");
    expect(t.orders.filter(o => o.status === "paid")).toHaveLength(1);
  });
  it("does not leak orders across projects and requires login for order history", async () => {
    setup();
    await handlePaymentsApi({ method: "POST", segments: ["payments", "checkout"], body: { product: "arskort" } }, app, buyer);
    expect((await handlePaymentsApi({ method: "GET", segments: ["payments", "order", "cs_test_aaaaaaaaaaaa"], body: {} }, { ...app, projectId: 8 }, null)).status).toBe(404);
    expect((await handlePaymentsApi({ method: "GET", segments: ["payments", "orders"], body: {} }, app, null)).status).toBe(401);
    expect((await handlePaymentsApi({ method: "GET", segments: ["payments", "order", "nope"], body: {} }, app, null)).status).toBe(400);
  });
});

describe("Phase 88 — route is crawlable, not a soft 404", () => {
  it("treats /greidslur as a known SPA route", async () => {
    const { isKnownSpaRoute } = await import("./_core/static");
    expect(isKnownSpaRoute("/greidslur")).toBe(true);
  });
});
