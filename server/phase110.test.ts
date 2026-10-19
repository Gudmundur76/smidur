import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("./_core/sdk", () => ({ sdk: { createSessionToken: async (openId: string) => `session-for-${openId}` } }));
import { decodeStartParam, encodeStartParam, telegramPlayUrl, telegramViralLink, TELEGRAM_OPS } from "../shared/telegram";
import { STUDIO_PACKS, STAR_NET_USD, telegramOpenId } from "../shared/telegramStudio";
import { TELEGRAM_GAME_RULES } from "../shared/games";
import { handleTelegramWebhook, setTelegramDepsForTests, webhookSecretFor, type TelegramStore } from "./telegram";
import { setStudioStoreForTests, studioInvoice, studioSession, type CreditPurchaseRow, type StudioStore } from "./telegramStudio";
import {
  recordReferral,
  setReferralStoreForTests,
  TELEGRAM_REFERRAL_BONUS,
  telegramPrepareShare,
  telegramReferral,
  type ReferralStore,
} from "./telegramViral";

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

type Ref = { invitee: string; inviter: string; slug: string | null; source: string; qualified: boolean; rewarded: boolean };
function memoryReferrals(users: Set<string>, ledger: Map<string, number>): ReferralStore & { rows: Ref[] } {
  const rows: Ref[] = [];
  return {
    rows,
    async insert(row) {
      if (rows.some(r => r.invitee === row.invitee)) return false;
      rows.push({ ...row, qualified: false, rewarded: false });
      return true;
    },
    async isExistingUser(invitee) { return users.has(telegramOpenId(invitee)); },
    async qualify(invitee) {
      const row = rows.find(r => r.invitee === invitee && !r.qualified);
      if (!row) return null;
      row.qualified = true;
      return row.inviter;
    },
    async grantPending(inviter, bonus) {
      const openId = telegramOpenId(inviter);
      if (!users.has(openId)) return 0;
      const due = rows.filter(r => r.inviter === inviter && r.qualified && !r.rewarded);
      for (const row of due) row.rewarded = true;
      ledger.set(openId, (ledger.get(openId) ?? 0) + due.length * bonus);
      return due.length * bonus;
    },
    async stats(inviter) {
      const mine = rows.filter(r => r.inviter === inviter);
      return { invited: mine.length, qualified: mine.filter(r => r.qualified).length, creditsEarned: mine.filter(r => r.rewarded).length * TELEGRAM_REFERRAL_BONUS };
    },
  };
}
function memoryStudio(users: Set<string>, ledger: Map<string, number>): StudioStore & { rows: CreditPurchaseRow[] } {
  const rows: CreditPurchaseRow[] = [];
  const add = (openId: string, amount: number) => ledger.set(openId, (ledger.get(openId) ?? 0) + amount);
  return {
    rows,
    async ensureUser(user) { const id = telegramOpenId(user.id); users.add(id); return id; },
    async insertPurchase(row) { const id = rows.length + 1; rows.push({ ...row, id, status: "pending", chargeId: null }); return { id }; },
    async getPurchase(id) { return rows.find(row => row.id === id) ?? null; },
    async markPaidAndGrant(id, chargeId) {
      const row = rows.find(r => r.id === id);
      if (!row || row.status !== "pending") return false;
      row.status = "paid"; row.chargeId = chargeId; add(row.ownerOpenId, row.credits); return true;
    },
    async markRefundedAndRevoke() { return false; },
    async balance(openId) { return ledger.get(openId) ?? 0; },
  };
}
const published = { projectId: 57, slug: "rune-cascade", title: "Rune Cascade", files: null };
const gameStore: TelegramStore = {
  async findPublishedGame(slug) { return slug === "rune-cascade" ? published : null; },
  async listGames() { return [{ slug: "rune-cascade", title: "Rune Cascade" }]; },
  async insertPurchase() { throw new Error("unused"); },
  async getPurchase() { return null; },
  async markPaid() { return false; },
  async markRefunded() { return false; },
  async listPaid() { return []; },
  async consumeOne() { return false; },
};

let users: Set<string>;
let ledger: Map<string, number>;
let referrals: ReturnType<typeof memoryReferrals>;
let studio: ReturnType<typeof memoryStudio>;
let calls: Array<{ method: string; body: Record<string, unknown> }>;
let prepared: { ok: boolean; result?: unknown; description?: string };
beforeEach(() => {
  users = new Set();
  ledger = new Map();
  referrals = memoryReferrals(users, ledger);
  studio = memoryStudio(users, ledger);
  calls = [];
  prepared = { ok: true, result: { id: "prep-1", expiration_date: 0 } };
  setReferralStoreForTests(referrals);
  setStudioStoreForTests(studio);
  setTelegramDepsForTests({
    store: gameStore,
    token: () => TOKEN,
    now: () => NOW,
    origin: "https://amplify.is",
    api: async (method, body) => {
      calls.push({ method, body });
      if (method === "getMe") return { ok: true, result: { username: "Amplifygamebot" } };
      if (method === "createInvoiceLink") return { ok: true, result: "https://t.me/$inv" };
      if (method === "savePreparedInlineMessage") return prepared;
      return { ok: true, result: true };
    },
  });
});
afterEach(() => {
  setReferralStoreForTests(null);
  setStudioStoreForTests(null);
  setTelegramDepsForTests(null);
});

describe("Phase 110 — viral start parameters", () => {
  it("round-trips slug, referral and score within Telegram's 64-char limit", () => {
    const param = encodeStartParam({ slug: "rune-cascade", ref: "123456789", beat: 4200 })!;
    expect(param).toBe("rune-cascade__r123456789__s4200");
    expect(param).toMatch(/^[A-Za-z0-9_-]{1,64}$/);
    expect(decodeStartParam(param)).toEqual({ target: "game", slug: "rune-cascade", ref: "123456789", beat: 4200 });
    expect(decodeStartParam("studio__r77")).toEqual({ target: "studio", slug: null, ref: "77", beat: null });
    expect(decodeStartParam("rune-cascade")).toEqual({ target: "game", slug: "rune-cascade", ref: null, beat: null });
    // Long slugs drop the score first, then the referral, but never exceed 64 characters.
    const long = "a".repeat(60);
    expect(encodeStartParam({ slug: long, ref: "123456789", beat: 5 })).toBe(long);
    for (const bad of ["", "x", "../etc", "rune cascade", "a".repeat(65), "rune-cascade__r0", "rune-cascade__s-5"]) {
      const decoded = decodeStartParam(bad);
      if (decoded) expect(decoded.ref ?? null).toBeNull();
    }
    expect(decodeStartParam("Bad!")).toBeNull();
  });
  it("builds share links and Mini App urls that carry the challenge", () => {
    expect(telegramViralLink("Amplifygamebot", { slug: "rune-cascade", ref: "42", beat: 900 })).toBe("https://t.me/Amplifygamebot?start=rune-cascade__r42__s900");
    expect(telegramViralLink("Amplifygamebot", { studio: true, ref: "42" })).toBe("https://t.me/Amplifygamebot?start=studio__r42");
    expect(telegramPlayUrl("https://amplify.is", "rune-cascade", { ref: "42", beat: 900 })).toBe("https://amplify.is/tg/rune-cascade?ref=42&beat=900");
    expect(telegramPlayUrl("https://amplify.is", "rune-cascade", { ref: "evil<script>" })).toBe("https://amplify.is/tg/rune-cascade");
    expect(TELEGRAM_OPS).toEqual(expect.arrayContaining(["share", "story", "home", "ad"]));
  });
});

describe("Phase 110 — referrals", () => {
  it("ignores self-invites, malformed ids and people who already use Amplify; first touch wins", async () => {
    expect(await recordReferral({ inviter: "42", invitee: "42", source: "game" })).toBe(false);
    expect(await recordReferral({ inviter: "4x", invitee: "7", source: "game" })).toBe(false);
    users.add(telegramOpenId("8"));
    expect(await recordReferral({ inviter: "42", invitee: "8", source: "game" })).toBe(false);
    expect(await recordReferral({ inviter: "42", invitee: "7", slug: "rune-cascade", source: "game" })).toBe(true);
    expect(await recordReferral({ inviter: "99", invitee: "7", source: "bot" })).toBe(false);
    expect(referrals.rows).toEqual([expect.objectContaining({ invitee: "7", inviter: "42", slug: "rune-cascade" })]);
  });
  it("the game referral endpoint requires verified initData", async () => {
    expect((await telegramReferral({ initData: "forged", ref: "42" })).status).toBe(401);
    const reply = await telegramReferral({ initData: initData(7), ref: "42", slug: "rune-cascade" });
    expect(reply).toMatchObject({ status: 200, body: { ok: true, recorded: true } });
  });
  it("/start with a challenge records the referral and opens the game with ref+beat", async () => {
    const secret = webhookSecretFor(TOKEN);
    await handleTelegramWebhook({ message: { chat: { id: 7, type: "private" }, from: { id: 7 }, text: "/start rune-cascade__r42__s900" } }, secret);
    expect(referrals.rows[0]).toMatchObject({ invitee: "7", inviter: "42", source: "bot" });
    const sent = calls.find(call => call.method === "sendMessage")!.body;
    expect(String(sent.text)).toMatch(/900/);
    expect(JSON.stringify(sent.reply_markup)).toContain("https://amplify.is/tg/rune-cascade?ref=42&beat=900");
    expect(JSON.stringify(sent.reply_markup)).toContain("/tg/studio?ref=42");
  });
  it("rewards the inviter once, only after the friend's first paid Studio pack", async () => {
    await studioSession({ initData: initData(42) }); // inviter has an account
    const joined = await studioSession({ initData: initData(7), ref: "42" });
    expect(joined.status).toBe(200);
    expect(referrals.rows[0]).toMatchObject({ invitee: "7", inviter: "42", source: "studio", qualified: false });
    expect(ledger.get("tg_42") ?? 0).toBe(0);

    await studioInvoice({ initData: initData(7), pack: "single" });
    const pack = STUDIO_PACKS.find(p => p.id === "single")!;
    const secret = webhookSecretFor(TOKEN);
    const pay = (charge: string) => handleTelegramWebhook({
      message: { chat: { id: 7 }, from: { id: 7 }, successful_payment: { currency: "XTR", total_amount: pack.stars, invoice_payload: "tc:1", telegram_payment_charge_id: charge } },
    }, secret);
    await pay("ch-1");
    await pay("ch-1");
    expect(ledger.get("tg_7")).toBe(pack.credits);
    expect(ledger.get("tg_42")).toBe(TELEGRAM_REFERRAL_BONUS);

    const again = await studioSession({ initData: initData(42) });
    expect(again.body.referrals).toMatchObject({ bonus: TELEGRAM_REFERRAL_BONUS, invited: 1, qualified: 1, creditsEarned: TELEGRAM_REFERRAL_BONUS, link: "https://t.me/Amplifygamebot/Play?startapp=studio__r42" });
    expect(ledger.get("tg_42")).toBe(TELEGRAM_REFERRAL_BONUS);
  });
  it("keeps every pack profitable even when it pays a referral bonus", () => {
    for (const pack of STUDIO_PACKS) {
      const netUsd = pack.stars * STAR_NET_USD;
      const builds = (pack.credits + TELEGRAM_REFERRAL_BONUS) / (pack.credits / pack.games);
      expect(netUsd / builds).toBeGreaterThan(1);
    }
  });
});

describe("Phase 110 — rich share cards", () => {
  it("prepares a photo message with a Beat-this-score button and the sharer's referral", async () => {
    const reply = await telegramPrepareShare({ initData: initData(42), slug: "rune-cascade", score: 1234 });
    expect(reply.status).toBe(200);
    expect(reply.body).toMatchObject({ ok: true, id: "prep-1", link: "https://t.me/Amplifygamebot/Play?startapp=rune-cascade__r42__s1234" });
    const call = calls.find(c => c.method === "savePreparedInlineMessage")!.body;
    expect(call.user_id).toBe(42);
    const result = call.result as Record<string, unknown>;
    expect(result.type).toBe("photo");
    expect(result.photo_url).toBe("https://amplify.is/share/rune-cascade/og.jpg");
    expect(String(result.caption)).toMatch(/1,234 in Rune Cascade/);
    expect(JSON.stringify(result.reply_markup)).toContain("Beat this score");
  });
  it("falls back to a plain share link when Telegram refuses, and rejects bad input", async () => {
    prepared = { ok: false, description: "Bad Request" };
    const reply = await telegramPrepareShare({ initData: initData(42), slug: "rune-cascade", text: "Hi\u0000 there" });
    expect(reply.body).toMatchObject({ ok: false, link: "https://t.me/Amplifygamebot/Play?startapp=rune-cascade__r42" });
    expect(String(reply.body.text)).not.toContain("\u0000");
    expect((await telegramPrepareShare({ initData: initData(42), slug: "missing-game" })).status).toBe(404);
    expect((await telegramPrepareShare({ initData: initData(42), slug: "../x" })).status).toBe(400);
    expect((await telegramPrepareShare({ initData: "nope", slug: "rune-cascade" })).status).toBe(401);
  });
});

describe("Phase 110 — game runtime and codegen rules", () => {
  it("exposes share(score), story, challenge, rewardedAd and addToHomeScreen to games", () => {
    const runtime = readFileSync("client/src/runtime/telegram.ts", "utf8");
    for (const name of ["async share(", "async story(", "challenge()", "adsAvailable()", "async rewardedAd()", "addToHomeScreen()"]) expect(runtime).toContain(name);
    const host = readFileSync("client/src/pages/TelegramPlay.tsx", "utf8");
    for (const op of ['case "story"', 'case "home"', 'case "ad"', "/api/telegram/share", "/api/telegram/referral", "shareMessage"]) expect(host).toContain(op);
    expect(host).toContain('result.done ? "rewarded" : "skipped"');
  });
  it("tells generated games to add challenges, stories and opt-in rewarded ads", () => {
    expect(TELEGRAM_GAME_RULES).toContain("Challenge friends");
    expect(TELEGRAM_GAME_RULES).toContain("telegram.challenge()");
    expect(TELEGRAM_GAME_RULES).toContain("telegram.adsAvailable()");
    expect(TELEGRAM_GAME_RULES).toContain('r === "rewarded"');
    expect(TELEGRAM_GAME_RULES).toContain("telegram.story(");
    expect(TELEGRAM_GAME_RULES).toContain("addToHomeScreen");
  });
});
