import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setTelegramDepsForTests, telegramConsume, telegramPurchases, type PurchaseRow, type TelegramStore } from "./telegram";

const TOKEN = "123456789:AAFakeTokenForTestsOnly_abcdefghijklmnop";
const NOW = 1_800_000_000_000;
const SHOP = JSON.stringify({ items: [
  { id: "second-wind", title: "Second Wind", description: "Continue.", stars: 50, consumable: true },
  { id: "golden-skin", title: "Golden Skin", description: "Shiny.", stars: 50, consumable: false },
] });
function initData(userId = 42) {
  const fields: Record<string, string> = { auth_date: String(Math.floor(NOW / 1000) - 60), query_id: "AAE1", user: JSON.stringify({ id: userId, first_name: "Ada" }) };
  const check = Object.keys(fields).sort().map(k => `${k}=${fields[k]}`).join("\n");
  const secret = createHmac("sha256", "WebAppData").update(TOKEN).digest();
  return new URLSearchParams({ ...fields, hash: createHmac("sha256", secret).update(check).digest("hex") }).toString();
}
function store(rows: PurchaseRow[]): TelegramStore {
  return {
    async findPublishedGame(slug) { return { projectId: 51, slug, title: "F", files: [{ path: "src/shop.json", content: SHOP }] }; },
    async listGames() { return []; },
    async insertPurchase() { return { id: 0 }; },
    async getPurchase() { return null; },
    async markPaid() { return false; },
    async markRefunded() { return false; },
    async listPaid(projectId, userId) { return rows.filter(r => r.projectId === projectId && r.telegramUserId === userId && r.status === "paid"); },
    async consumeOne(projectId, userId, itemId) {
      const r = rows.find(x => x.projectId === projectId && x.telegramUserId === userId && x.itemId === itemId && x.status === "paid" && x.consumable && !x.consumedAt);
      if (!r) return false;
      r.consumedAt = new Date(); return true;
    },
  };
}
const row = (id: number, itemId: string, consumable = true): PurchaseRow => ({ id, projectId: 51, itemId, title: itemId, stars: 50, consumable, telegramUserId: "42", status: "paid", chargeId: `c${id}`, consumedAt: null });
let rows: PurchaseRow[];
beforeEach(() => {
  rows = [row(1, "second-wind"), row(2, "second-wind"), row(3, "golden-skin", false)];
  setTelegramDepsForTests({ store: store(rows), token: () => TOKEN, now: () => NOW, api: async () => ({ ok: true, result: true }) });
});
afterEach(() => setTelegramDepsForTests(null));

describe("telegram consume (Second Wind / Surge stock)", () => {
  it("each use removes exactly one unused purchase from the stock", async () => {
    const q = { slug: "futhark-2d", initData: initData() };
    expect((await telegramPurchases(q)).body).toMatchObject({ counts: { "second-wind": 2, "golden-skin": 1 } });
    expect((await telegramConsume({ ...q, item: "second-wind" })).status).toBe(200);
    expect((await telegramPurchases(q)).body).toMatchObject({ counts: { "second-wind": 1 } });
    expect((await telegramConsume({ ...q, item: "second-wind" })).status).toBe(200);
    const empty = await telegramConsume({ ...q, item: "second-wind" });
    expect(empty.status).toBe(409);
    expect((await telegramPurchases(q)).body.counts).toEqual({ "golden-skin": 1 });
  });
  it("refuses non-consumables, unknown items, other players and bad sessions", async () => {
    const q = { slug: "futhark-2d", initData: initData() };
    expect((await telegramConsume({ ...q, item: "golden-skin" })).status).toBe(404);
    expect((await telegramConsume({ ...q, item: "nope" })).status).toBe(404);
    expect((await telegramConsume({ slug: "futhark-2d", initData: initData(7), item: "second-wind" })).status).toBe(409);
    expect((await telegramConsume({ slug: "futhark-2d", initData: "bad", item: "second-wind" })).status).toBe(401);
    expect(rows.filter(r => r.consumedAt).length).toBe(0);
  });
});
