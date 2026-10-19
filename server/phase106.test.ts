import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { findShopFile, parseShop, telegramGameLink } from "../shared/telegram";
import { TELEGRAM_GAME_RULES } from "../shared/games";
import { CODE_PATH } from "./codegen/files";
import { compileProject } from "./codegen/compile";
import { isKnownSpaRoute } from "./_core/static";
import {
  createTelegramInvoice,
  handleTelegramWebhook,
  setTelegramDepsForTests,
  telegramPurchases,
  telegramPurchaseStatus,
  verifyInitData,
  webhookSecretFor,
  type PurchaseRow,
  type TelegramStore,
} from "./telegram";

const TOKEN = "123456789:AAFakeTokenForTestsOnly_abcdefghijklmnop";
const NOW = 1_800_000_000_000;
const SHOP = JSON.stringify({ items: [
  { id: "extra-life", title: "Extra Life", description: "Continue.", stars: 15, consumable: true },
  { id: "golden-skin", title: "Golden Skin", description: "Shiny.", stars: 50, consumable: false },
] });

function initData(userId = 42, authDate = Math.floor(NOW / 1000) - 60, token = TOKEN) {
  const fields: Record<string, string> = {
    auth_date: String(authDate),
    query_id: "AAE1",
    user: JSON.stringify({ id: userId, first_name: "Ada", username: "ada" }),
  };
  const check = Object.keys(fields).sort().map(key => `${key}=${fields[key]}`).join("\n");
  const secret = createHmac("sha256", "WebAppData").update(token).digest();
  const hash = createHmac("sha256", secret).update(check).digest("hex");
  return new URLSearchParams({ ...fields, hash }).toString();
}

function memoryStore(): TelegramStore & { rows: PurchaseRow[] } {
  const rows: PurchaseRow[] = [];
  return {
    rows,
    async findPublishedGame(slug) {
      return slug === "rune-cascade" ? { projectId: 57, slug, title: "Rune Cascade", files: [{ path: "src/App.tsx", content: "" }, { path: "src/shop.json", content: SHOP }] } : null;
    },
    async listGames() { return [{ slug: "rune-cascade", title: "Rune Cascade" }]; },
    async insertPurchase(row) { const id = rows.length + 1; rows.push({ ...row, id, status: "pending", chargeId: null }); return { id }; },
    async getPurchase(id) { return rows.find(row => row.id === id) ?? null; },
    async markPaid(id, chargeId) { const row = rows.find(r => r.id === id); if (!row || row.status !== "pending") return false; row.status = "paid"; row.chargeId = chargeId; return true; },
    async markRefunded(chargeId) { const row = rows.find(r => r.chargeId === chargeId); if (!row) return false; row.status = "refunded"; return true; },
    async listPaid(projectId, userId) { return rows.filter(r => r.projectId === projectId && r.telegramUserId === userId && r.status === "paid"); },
    async consumeOne() { return false; },
  };
}

let store: ReturnType<typeof memoryStore>;
let calls: Array<{ method: string; body: Record<string, unknown> }>;
beforeEach(() => {
  store = memoryStore();
  calls = [];
  setTelegramDepsForTests({
    store,
    token: () => TOKEN,
    now: () => NOW,
    api: async (method, body) => {
      calls.push({ method, body });
      if (method === "createInvoiceLink") return { ok: true, result: "https://t.me/$invoice123" };
      if (method === "getMe") return { ok: true, result: { username: "Amplifygamebot" } };
      return { ok: true, result: true };
    },
  });
});
afterEach(() => setTelegramDepsForTests(null));

describe("Phase 106 — shop.json", () => {
  it("parses a valid shop and fails closed on bad input", () => {
    const ok = parseShop(SHOP);
    expect(ok.ok && ok.shop.items.map(item => item.stars)).toEqual([15, 50]);
    expect(parseShop("{").ok).toBe(false);
    expect(parseShop(JSON.stringify({ items: [{ id: "A B", title: "x", description: "y", stars: 1 }] })).ok).toBe(false);
    expect(parseShop(JSON.stringify({ items: [{ id: "a", title: "x", description: "y", stars: 0 }] })).ok).toBe(false);
    const dup = JSON.stringify({ items: [{ id: "a", title: "x", description: "y", stars: 1 }, { id: "a", title: "x", description: "y", stars: 2 }] });
    expect(parseShop(dup).ok).toBe(false);
    expect(findShopFile([{ path: "src/shop.json", content: SHOP }])).toBe(SHOP);
  });
  it("allows exactly src/shop.json as a project file", () => {
    expect(CODE_PATH.test("src/shop.json")).toBe(true);
    expect(CODE_PATH.test("src/data.json")).toBe(false);
    expect(CODE_PATH.test("shop.json")).toBe(false);
    expect(CODE_PATH.test("src/game/App.tsx")).toBe(true);
  });
  it("serves /tg/:slug as a known SPA route", () => {
    expect(isKnownSpaRoute("/tg/rune-cascade", "amplify.is")).toBe(true);
    for (const p of ["/experiences/exp_abc123", "/dashboard/biz_B43HTucvPjePZC", "/discover", "/whop/thanks"]) expect(isKnownSpaRoute(p, "amplify.is")).toBe(true);
    expect(isKnownSpaRoute("/tg/../x", "amplify.is")).toBe(false);
  });
  it("builds deep links", () => {
    expect(telegramGameLink("Amplifygamebot", "rune-cascade")).toBe("https://t.me/Amplifygamebot?start=rune-cascade");
  });
});

describe("Phase 106 — initData verification", () => {
  it("accepts genuine data and rejects forged, foreign or stale data", () => {
    expect(verifyInitData(initData(), TOKEN, NOW)?.user).toMatchObject({ id: "42", firstName: "Ada", username: "ada" });
    expect(verifyInitData(initData().replace("Ada", "Eve"), TOKEN, NOW)).toBeNull();
    expect(verifyInitData(initData(42, undefined, "999:otherTokenotherTokenotherTokenotherToken"), TOKEN, NOW)).toBeNull();
    expect(verifyInitData(initData(42, Math.floor(NOW / 1000) - 2 * 86400), TOKEN, NOW)).toBeNull();
    expect(verifyInitData("hash=zz", TOKEN, NOW)).toBeNull();
  });
});

describe("Phase 106 — Stars purchase flow", () => {
  it("creates an XTR invoice priced from shop.json only", async () => {
    const reply = await createTelegramInvoice({ slug: "rune-cascade", item: "extra-life", initData: initData(), stars: 1 });
    expect(reply.status).toBe(200);
    expect(reply.body).toMatchObject({ ok: true, status: "invoice", link: "https://t.me/$invoice123", stars: 15 });
    const invoice = calls.find(call => call.method === "createInvoiceLink")!.body;
    expect(invoice).toMatchObject({ currency: "XTR", payload: "tp:1", prices: [{ label: "Extra Life", amount: 15 }] });
    expect(invoice.provider_token).toBeUndefined();
  });

  it("rejects bad sessions, unknown items and unknown games", async () => {
    expect((await createTelegramInvoice({ slug: "rune-cascade", item: "extra-life", initData: "x" })).status).toBe(401);
    expect((await createTelegramInvoice({ slug: "rune-cascade", item: "free-gold", initData: initData() })).status).toBe(404);
    expect((await createTelegramInvoice({ slug: "nope-game", item: "extra-life", initData: initData() })).status).toBe(404);
  });

  it("approves only matching pre-checkout queries and records payment once", async () => {
    await createTelegramInvoice({ slug: "rune-cascade", item: "extra-life", initData: initData() });
    const secret = webhookSecretFor(TOKEN);
    expect((await handleTelegramWebhook({ pre_checkout_query: { id: "q1", from: { id: 42 }, currency: "XTR", total_amount: 15, invoice_payload: "tp:1" } }, "wrong")).status).toBe(401);
    await handleTelegramWebhook({ pre_checkout_query: { id: "q1", from: { id: 42 }, currency: "XTR", total_amount: 1, invoice_payload: "tp:1" } }, secret);
    await handleTelegramWebhook({ pre_checkout_query: { id: "q2", from: { id: 7 }, currency: "XTR", total_amount: 15, invoice_payload: "tp:1" } }, secret);
    await handleTelegramWebhook({ pre_checkout_query: { id: "q3", from: { id: 42 }, currency: "XTR", total_amount: 15, invoice_payload: "tp:1" } }, secret);
    const answers = calls.filter(call => call.method === "answerPreCheckoutQuery").map(call => call.body.ok);
    expect(answers).toEqual([false, false, true]);

    const payment = { message: { chat: { id: 42 }, successful_payment: { currency: "XTR", total_amount: 15, invoice_payload: "tp:1", telegram_payment_charge_id: "ch_1" } } };
    await handleTelegramWebhook(payment, secret);
    await handleTelegramWebhook(payment, secret);
    expect(store.rows[0]).toMatchObject({ status: "paid", chargeId: "ch_1" });
    expect((await telegramPurchaseStatus({ purchaseId: 1, initData: initData() })).body).toMatchObject({ status: "paid" });
    expect((await telegramPurchaseStatus({ purchaseId: 1, initData: initData(7) })).status).toBe(404);
    expect((await telegramPurchases({ slug: "rune-cascade", initData: initData() })).body).toMatchObject({ counts: { "extra-life": 1 } });
  });

  it("does not re-sell a non-consumable the player owns", async () => {
    await createTelegramInvoice({ slug: "rune-cascade", item: "golden-skin", initData: initData() });
    await store.markPaid(1, "ch_skin");
    const again = await createTelegramInvoice({ slug: "rune-cascade", item: "golden-skin", initData: initData() });
    expect(again.body).toMatchObject({ ok: true, status: "owned" });
    expect(calls.filter(call => call.method === "createInvoiceLink")).toHaveLength(1);
  });

  it("answers /start <slug> with a web_app play button", async () => {
    await handleTelegramWebhook({ message: { chat: { id: 5 }, text: "/start rune-cascade" } }, webhookSecretFor(TOKEN));
    const sent = calls.find(call => call.method === "sendMessage")!.body as { reply_markup: { inline_keyboard: Array<Array<{ web_app: { url: string } }>> } };
    expect(sent.reply_markup.inline_keyboard[0][0].web_app.url).toBe("https://amplify.is/tg/rune-cascade");
  });
});

describe("Phase 106 — runtime + prompt", () => {
  it("documents telegram usage for generated games", () => {
    expect(TELEGRAM_GAME_RULES).toContain("telegram.buy(");
    expect(TELEGRAM_GAME_RULES).toContain("src/shop.json");
    expect(TELEGRAM_GAME_RULES).toContain('r.status === "paid"');
  });
  it("compiles a game that uses telegram and ships a shop.json", async () => {
    const result = await compileProject([
      { path: "src/App.tsx", content: 'import { telegram } from "@amplify/sdk";\nexport default function App() { void telegram.ready(); return <button onClick={() => telegram.buy("extra-life")}>Buy</button>; }\n' },
      { path: "src/shop.json", content: SHOP },
    ]);
    expect(result.ok).toBe(true);
  });
});

describe("decodeStartParam legacy form", () => {
  it("accepts game__<slug> like <slug>", async () => {
    const { decodeStartParam } = await import("../shared/telegram");
    expect(decodeStartParam("game__rune-cascade")).toMatchObject({ target: "game", slug: "rune-cascade" });
    expect(decodeStartParam("game__rune-cascade__r123456")).toMatchObject({ slug: "rune-cascade", ref: "123456" });
    expect(decodeStartParam("rune-cascade")).toMatchObject({ slug: "rune-cascade" });
  });
});

describe("Whop iframe host", () => {
  it("treats *.apps.whop.com as an Amplify main host, not a white-label domain", async () => {
    const { isMainHost } = await import("./whiteLabel/store");
    const { isMainClientHost } = await import("../client/src/whiteLabel/tenantEnv");
    expect(isMainHost("twsgyyx3xastl633q4ur.apps.whop.com")).toBe(true);
    expect(isMainClientHost("twsgyyx3xastl633q4ur.apps.whop.com")).toBe(true);
    expect(isMainHost("evil-apps.whop.com.example.com")).toBe(false);
  });
});
