import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./_core/sdk", () => ({ sdk: { createSessionToken: async (openId: string) => `session-for-${openId}` } }));

import { findStudioPack, STUDIO_PACKS, STAR_NET_USD, studioBrief, studioUrl, telegramOpenId } from "../shared/telegramStudio";
import { BUILD_COST_CREDITS } from "../shared/const";
import { handleTelegramWebhook, setTelegramDepsForTests, webhookSecretFor, type TelegramStore } from "./telegram";
import { setStudioStoreForTests, studioInvoice, studioPurchaseStatus, studioSession, type CreditPurchaseRow, type StudioStore } from "./telegramStudio";
import { isKnownSpaRoute } from "./_core/static";

const TOKEN = "123456789:AAFakeTokenForTestsOnly_abcdefghijklmnop";
const NOW = 1_800_000_000_000;
function initData(userId = 42, token = TOKEN) {
  const fields: Record<string, string> = {
    auth_date: String(Math.floor(NOW / 1000) - 60),
    query_id: "AAE1",
    user: JSON.stringify({ id: userId, first_name: "Ada", username: "ada" }),
  };
  const check = Object.keys(fields).sort().map(key => `${key}=${fields[key]}`).join("\n");
  const secret = createHmac("sha256", "WebAppData").update(token).digest();
  const hash = createHmac("sha256", secret).update(check).digest("hex");
  return new URLSearchParams({ ...fields, hash }).toString();
}

function memoryStudio(): StudioStore & { rows: CreditPurchaseRow[]; ledger: Map<string, number>; users: Set<string> } {
  const rows: CreditPurchaseRow[] = [];
  const ledger = new Map<string, number>();
  const users = new Set<string>();
  const add = (openId: string, amount: number) => ledger.set(openId, (ledger.get(openId) ?? 0) + amount);
  return {
    rows, ledger, users,
    async ensureUser(user) { const id = telegramOpenId(user.id); users.add(id); return id; },
    async insertPurchase(row) { const id = rows.length + 1; rows.push({ ...row, id, status: "pending", chargeId: null }); return { id }; },
    async getPurchase(id) { return rows.find(row => row.id === id) ?? null; },
    async markPaidAndGrant(id, chargeId) {
      const row = rows.find(r => r.id === id);
      if (!row || row.status !== "pending") return false;
      row.status = "paid"; row.chargeId = chargeId; add(row.ownerOpenId, row.credits); return true;
    },
    async markRefundedAndRevoke(chargeId) {
      const row = rows.find(r => r.chargeId === chargeId && r.status === "paid");
      if (!row) return false;
      row.status = "refunded"; add(row.ownerOpenId, -row.credits); return true;
    },
    async balance(openId) { return ledger.get(openId) ?? 0; },
  };
}
const gameStore: TelegramStore = {
  async findPublishedGame() { return null; },
  async listGames() { return [{ slug: "rune-cascade", title: "Rune Cascade" }]; },
  async insertPurchase() { throw new Error("game store must not be used for studio packs"); },
  async getPurchase() { return null; },
  async markPaid() { return false; },
  async markRefunded() { return false; },
  async listPaid() { return []; },
  async consumeOne() { return false; },
};

let studio: ReturnType<typeof memoryStudio>;
let calls: Array<{ method: string; body: Record<string, unknown> }>;
beforeEach(() => {
  studio = memoryStudio();
  calls = [];
  setStudioStoreForTests(studio);
  setTelegramDepsForTests({
    store: gameStore,
    token: () => TOKEN,
    now: () => NOW,
    api: async (method, body) => {
      calls.push({ method, body });
      if (method === "createInvoiceLink") return { ok: true, result: "https://t.me/$studio1" };
      if (method === "getMe") return { ok: true, result: { username: "Amplifygamebot" } };
      return { ok: true, result: true };
    },
  });
});
afterEach(() => {
  setStudioStoreForTests(null);
  setTelegramDepsForTests(null);
});

describe("Phase 108 — studio packs and brief", () => {
  it("prices every pack in whole builds and keeps a margin over the Star payout", () => {
    expect(STUDIO_PACKS.length).toBeGreaterThanOrEqual(3);
    for (const pack of STUDIO_PACKS) {
      expect(pack.credits % BUILD_COST_CREDITS).toBe(0);
      expect(pack.games).toBe(pack.credits / BUILD_COST_CREDITS);
      // Net revenue per game build must stay well above a typical ~$0.35 AI build cost.
      expect((pack.stars * STAR_NET_USD) / pack.games).toBeGreaterThan(1.5);
    }
    expect(findStudioPack("creator")?.credits).toBe(18);
    expect(findStudioPack("nope")).toBeNull();
  });
  it("builds an English 2D brief and a reserved studio path", () => {
    const brief = studioBrief("A fox collects runes", "platformer");
    expect(brief).toMatch(/^Genre: Platformer/);
    expect(brief).toMatch(/2D game/);
    expect(brief).toMatch(/English/);
    expect(studioUrl("https://amplify.is/")).toBe("https://amplify.is/tg/studio");
    expect(telegramOpenId(42)).toBe("tg_42");
    expect(() => telegramOpenId("42; drop")).toThrow();
    expect(isKnownSpaRoute("/tg/studio")).toBe(true);
  });
});

describe("Phase 108 — sign in with Telegram", () => {
  it("rejects forged initData and creates a tg_ account with no free credits", async () => {
    expect((await studioSession({ initData: initData(42, "999999999:AAOtherTokenOtherTokenOtherTokenOther") })).status).toBe(401);
    const reply = await studioSession({ initData: initData(42) });
    expect(reply.status).toBe(200);
    expect(reply.token).toBe("session-for-tg_42");
    expect(reply.body.balance).toBe(0);
    expect(studio.users.has("tg_42")).toBe(true);
    expect((reply.body.packs as unknown[]).length).toBe(STUDIO_PACKS.length);
  });
});

describe("Phase 108 — Stars credit purchase", () => {
  it("creates a tc: invoice in XTR for the pack price", async () => {
    const reply = await studioInvoice({ initData: initData(42), pack: "creator" });
    expect(reply.status).toBe(200);
    const invoice = calls.find(call => call.method === "createInvoiceLink")!.body;
    expect(invoice.payload).toBe("tc:1");
    expect(invoice.currency).toBe("XTR");
    expect(invoice.prices).toEqual([{ label: "18 credits", amount: 600 }]);
    expect(studio.rows[0]).toMatchObject({ ownerOpenId: "tg_42", telegramUserId: "42", credits: 18, stars: 600, status: "pending" });
    expect((await studioInvoice({ initData: initData(42), pack: "free-money" })).status).toBe(400);
  });

  it("pre-checkout only approves the buyer, the currency and the exact amount", async () => {
    await studioInvoice({ initData: initData(42), pack: "single" });
    const secret = webhookSecretFor(TOKEN);
    const answers = () => calls.filter(call => call.method === "answerPreCheckoutQuery").map(call => call.body.ok);
    await handleTelegramWebhook({ pre_checkout_query: { id: "a", from: { id: 42 }, currency: "XTR", total_amount: 1, invoice_payload: "tc:1" } }, secret);
    await handleTelegramWebhook({ pre_checkout_query: { id: "b", from: { id: 7 }, currency: "XTR", total_amount: 250, invoice_payload: "tc:1" } }, secret);
    await handleTelegramWebhook({ pre_checkout_query: { id: "c", from: { id: 42 }, currency: "XTR", total_amount: 250, invoice_payload: "tc:1" } }, secret);
    expect(answers()).toEqual([false, false, true]);
  });

  it("grants credits exactly once on successful_payment and removes them on refund", async () => {
    await studioInvoice({ initData: initData(42), pack: "single" });
    const secret = webhookSecretFor(TOKEN);
    const paid = { message: { chat: { id: 42 }, successful_payment: { currency: "XTR", total_amount: 250, invoice_payload: "tc:1", telegram_payment_charge_id: "stars_1" } } };
    await handleTelegramWebhook(paid, secret);
    await handleTelegramWebhook(paid, secret);
    expect(studio.ledger.get("tg_42")).toBe(6);
    const status = await studioPurchaseStatus({ initData: initData(42), purchaseId: 1 });
    expect(status.body).toMatchObject({ status: "paid", credits: 6, balance: 6 });
    expect((await studioPurchaseStatus({ initData: initData(7), purchaseId: 1 })).status).toBe(404);
    await handleTelegramWebhook({ message: { chat: { id: 42 }, refunded_payment: { currency: "XTR", total_amount: 250, invoice_payload: "tc:1", telegram_payment_charge_id: "stars_1" } } }, secret);
    expect(studio.ledger.get("tg_42")).toBe(0);
    expect(studio.rows[0].status).toBe("refunded");
  });

  it("ignores a payment whose amount does not match the pending row", async () => {
    await studioInvoice({ initData: initData(42), pack: "studio" });
    await handleTelegramWebhook({ message: { chat: { id: 42 }, successful_payment: { currency: "XTR", total_amount: 1, invoice_payload: "tc:1", telegram_payment_charge_id: "x" } } }, webhookSecretFor(TOKEN));
    expect(studio.ledger.get("tg_42") ?? 0).toBe(0);
    expect(studio.rows[0].status).toBe("pending");
  });
});

describe("Phase 108 — bot and studio page", () => {
  it("/studio and /start studio open the studio Mini App", async () => {
    for (const text of ["/studio", "/start studio"]) {
      calls = [];
      await handleTelegramWebhook({ message: { chat: { id: 5 }, text } }, webhookSecretFor(TOKEN));
      const sent = calls.find(call => call.method === "sendMessage")!.body;
      expect(JSON.stringify(sent.reply_markup)).toContain("https://amplify.is/tg/studio");
    }
    calls = [];
    await handleTelegramWebhook({ message: { chat: { id: 5 }, text: "/start" } }, webhookSecretFor(TOKEN));
    expect(JSON.stringify(calls.find(call => call.method === "sendMessage")!.body.reply_markup)).toContain("Build your own game");
  });
  it("the studio UI is English, routes before /tg/:slug and never sends players to the Icelandic web login", () => {
    const page = readFileSync("client/src/pages/TelegramStudio.tsx", "utf8");
    expect(page).toContain("Build game ·");
    expect(page).toContain("Get credits");
    expect(page).not.toMatch(/[ðþæÐÞÆ]/);
    const app = readFileSync("client/src/App.tsx", "utf8");
    expect(app.indexOf('"/tg/studio"')).toBeGreaterThan(0);
    expect(app.indexOf('"/tg/studio"')).toBeLessThan(app.indexOf('"/tg/:slug"'));
    const main = readFileSync("client/src/main.tsx", "utf8");
    expect(main).toContain('window.location.pathname.startsWith("/tg/")');
  });
});
