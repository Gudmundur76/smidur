/**
 * Phase 106 — Telegram Mini Apps + Telegram Stars.
 *
 * Security model:
 * - Every player request carries Telegram `initData`; it is verified with HMAC-SHA256
 *   (key = HMAC("WebAppData", botToken)) and a timing-safe compare, and must be < 24 h old.
 * - Prices come only from the PUBLISHED version's shop.json, never from the game at runtime.
 * - pre_checkout_query is approved only when the pending row, the Telegram user, the amount
 *   and the currency (XTR) all match; successful_payment marks the row paid exactly once
 *   (unique Telegram charge id).
 * - The webhook is authenticated by Telegram's `X-Telegram-Bot-Api-Secret-Token`, derived
 *   from the bot token so no extra secret has to be stored.
 */
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { and, desc, eq, isNotNull, sql } from "drizzle-orm";
import { projects, projectVersions, telegramPurchases as tgPurchases } from "../drizzle/schema";
import { onSqlite } from "../drizzle/table";
import { getDb } from "./db";
import {
  decodeStartParam,
  findShopFile,
  ITEM_ID_PATTERN,
  parseShop,
  SLUG_PATTERN,
  TELEGRAM_CURRENCY,
  TELEGRAM_ID_PATTERN,
  telegramGameLink,
  telegramPlayUrl,
  type ShopItem,
} from "../shared/telegram";
import { studioUrl } from "../shared/telegramStudio";
import { recordReferral } from "./telegramViral";

// --- types ---------------------------------------------------------------------------------------
export type TelegramUser = { id: string; firstName: string; lastName?: string; username?: string; languageCode?: string; isPremium?: boolean };
export type VerifiedInitData = { user: TelegramUser; authDate: number; startParam?: string; queryId?: string; chatType?: string; chatInstance?: string };
export type PublishedGame = { projectId: number; slug: string; title: string; files: Array<{ path: string; content: string }> | null };
export type PurchaseRow = {
  id: number; projectId: number; itemId: string; title: string; stars: number; consumable: boolean;
  telegramUserId: string; status: "pending" | "paid" | "failed" | "refunded"; chargeId: string | null;
  consumedAt?: Date | null;
};
export interface TelegramStore {
  findPublishedGame(slug: string): Promise<PublishedGame | null>;
  listGames(limit: number): Promise<Array<{ slug: string; title: string; tagline?: string; genres?: string[] }>>;
  insertPurchase(row: Omit<PurchaseRow, "id" | "status" | "chargeId">): Promise<{ id: number }>;
  getPurchase(id: number): Promise<PurchaseRow | null>;
  /** Marks a pending purchase paid; returns false if it was not pending (already paid/failed). */
  markPaid(id: number, chargeId: string): Promise<boolean>;
  markRefunded(chargeId: string): Promise<boolean>;
  listPaid(projectId: number, telegramUserId: string): Promise<PurchaseRow[]>;
  /** Atomically marks the oldest unused paid row of a consumable item as used. Returns false when none is left. */
  consumeOne(projectId: number, telegramUserId: string, itemId: string): Promise<boolean>;
}
export type TelegramApi = (method: string, body: Record<string, unknown>) => Promise<{ ok: boolean; result?: unknown; description?: string }>;
export type TelegramDeps = { store: TelegramStore; token: () => string | null; api: TelegramApi; origin: string; now: () => number };
export type TelegramReply = { status: number; body: Record<string, unknown> };

// --- config --------------------------------------------------------------------------------------
const INIT_DATA_MAX_AGE_S = 24 * 60 * 60;
const TOKEN_PATTERN = /^\d{5,20}:[A-Za-z0-9_-]{30,80}$/;

function envToken(): string | null {
  const token = (process.env.TELEGRAM_BOT_TOKEN ?? "").trim();
  return TOKEN_PATTERN.test(token) ? token : null;
}

export function webhookSecretFor(token: string) {
  // Telegram allows 1–256 chars of A-Z a-z 0-9 _ -; hex is a safe subset.
  return createHash("sha256").update(`amplify-telegram-webhook:${token}`).digest("hex").slice(0, 64);
}

const defaultApi: TelegramApi = async (method, body) => {
  const token = envToken();
  if (!token) return { ok: false, description: "Telegram bot is not configured." };
  try {
    const response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
    return (await response.json()) as { ok: boolean; result?: unknown; description?: string };
  } catch (error) {
    return { ok: false, description: error instanceof Error ? error.message : "Telegram request failed." };
  }
};

export const drizzleTelegramStore: TelegramStore = {
  async findPublishedGame(slug) {
    const db = await getDb();
    if (!db) throw new Error("Database is not available");
    const [project] = await db.select().from(projects)
      .where(and(eq(projects.publicSlug, slug), isNotNull(projects.publishedVersion))).limit(1);
    if (!project?.publishedVersion || !project.publicSlug) return null;
    const [version] = await db.select({ files: projectVersions.files }).from(projectVersions)
      .where(and(eq(projectVersions.projectId, project.id), eq(projectVersions.version, project.publishedVersion))).limit(1);
    const listing = project.listing as { title?: unknown } | null;
    const title = typeof listing?.title === "string" ? listing.title : project.name;
    return { projectId: project.id, slug: project.publicSlug, title, files: version?.files ?? null };
  },
  async listGames(limit) {
    const db = await getDb();
    if (!db) return [];
    const rows = await db.select({ slug: projects.publicSlug, name: projects.name, listing: projects.listing }).from(projects)
      .where(and(isNotNull(projects.publicSlug), isNotNull(projects.publishedVersion), isNotNull(projects.listing)))
      .orderBy(desc(projects.publishedAt)).limit(limit);
    return rows.filter(row => row.slug).map(row => {
      const listing = row.listing as { title?: unknown; tagline?: unknown; genres?: unknown } | null;
      return {
        slug: row.slug as string,
        title: typeof listing?.title === "string" ? listing.title : row.name,
        tagline: typeof listing?.tagline === "string" ? listing.tagline : undefined,
        genres: Array.isArray(listing?.genres) ? listing.genres.filter((g): g is string => typeof g === "string") : undefined,
      };
    });
  },
  async insertPurchase(row) {
    const db = await getDb();
    if (!db) throw new Error("Database is not available");
    const [inserted] = await db.insert(tgPurchases).values(row).returning({ id: tgPurchases.id });
    return inserted;
  },
  async getPurchase(id) {
    const db = await getDb();
    if (!db) return null;
    const [row] = await db.select().from(tgPurchases).where(eq(tgPurchases.id, id)).limit(1);
    return row ?? null;
  },
  async markPaid(id, chargeId) {
    const db = await getDb();
    if (!db) return false;
    const rows = await db.update(tgPurchases).set({ status: "paid", chargeId, paidAt: new Date() })
      .where(and(eq(tgPurchases.id, id), eq(tgPurchases.status, "pending"))).returning({ id: tgPurchases.id });
    return rows.length > 0;
  },
  async markRefunded(chargeId) {
    const db = await getDb();
    if (!db) return false;
    const rows = await db.update(tgPurchases).set({ status: "refunded" })
      .where(eq(tgPurchases.chargeId, chargeId)).returning({ id: tgPurchases.id });
    return rows.length > 0;
  },
  async listPaid(projectId, telegramUserId) {
    const db = await getDb();
    if (!db) return [];
    return db.select().from(tgPurchases).where(and(
      eq(tgPurchases.projectId, projectId),
      eq(tgPurchases.telegramUserId, telegramUserId),
      eq(tgPurchases.status, "paid"),
    )).orderBy(desc(tgPurchases.paidAt)).limit(500);
  },
  async consumeOne(projectId, telegramUserId, itemId) {
    const db = await getDb();
    if (!db) return false;
    const rows = await db.execute(sql`
      update telegram_purchases set "consumedAt" = ${sql.param(new Date(), tgPurchases.consumedAt)}
      where id = (
        select id from telegram_purchases
        where "projectId" = ${projectId} and "telegramUserId" = ${telegramUserId} and "itemId" = ${itemId}
          and status = 'paid' and consumable = true and "consumedAt" is null
        order by "paidAt" asc nulls last, id asc limit 1${sql.raw(onSqlite ? "" : " for update skip locked")}
      ) returning id`);
    const list = (rows as unknown as { rows?: unknown[] }).rows ?? (rows as unknown as unknown[]);
    return Array.isArray(list) && list.length > 0;
  },
};

let overrides: Partial<TelegramDeps> | null = null;
export function setTelegramDepsForTests(next: Partial<TelegramDeps> | null) {
  overrides = next;
  botUsernameCache = null;
}
function deps(): TelegramDeps {
  return {
    store: overrides?.store ?? drizzleTelegramStore,
    token: overrides?.token ?? envToken,
    api: overrides?.api ?? defaultApi,
    origin: overrides?.origin ?? "https://amplify.is",
    now: overrides?.now ?? Date.now,
  };
}

// --- initData ------------------------------------------------------------------------------------
/** Verifies Telegram Mini App initData. Returns null for anything forged, stale or malformed. */
export function verifyInitData(initData: string, token: string, nowMs: number, maxAgeS = INIT_DATA_MAX_AGE_S): VerifiedInitData | null {
  if (typeof initData !== "string" || initData.length < 20 || initData.length > 4096) return null;
  const params = new URLSearchParams(initData);
  const hash = params.get("hash");
  if (!hash || !/^[a-f0-9]{64}$/.test(hash)) return null;
  const pairs: string[] = [];
  params.forEach((value, key) => {
    if (key !== "hash") pairs.push(`${key}=${value}`);
  });
  pairs.sort();
  const secret = createHmac("sha256", "WebAppData").update(token).digest();
  const expected = createHmac("sha256", secret).update(pairs.join("\n")).digest();
  const given = Buffer.from(hash, "hex");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  const authDate = Number(params.get("auth_date"));
  if (!Number.isFinite(authDate) || authDate <= 0) return null;
  const age = nowMs / 1000 - authDate;
  if (age > maxAgeS || age < -300) return null;
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(params.get("user") ?? "null") as Record<string, unknown>;
  } catch {
    return null;
  }
  if (!raw || (typeof raw.id !== "number" && typeof raw.id !== "string")) return null;
  const id = String(raw.id);
  if (!/^\d{1,20}$/.test(id)) return null;
  const text = (value: unknown, max: number) => (typeof value === "string" && value ? value.slice(0, max) : undefined);
  const user: TelegramUser = {
    id,
    firstName: text(raw.first_name, 64) ?? "Player",
    lastName: text(raw.last_name, 64),
    username: text(raw.username, 64),
    languageCode: text(raw.language_code, 12),
    isPremium: raw.is_premium === true ? true : undefined,
  };
  const chatInstance = text(params.get("chat_instance"), 64);
  const chatType = text(params.get("chat_type"), 16);
  return {
    user, authDate, startParam: text(params.get("start_param"), 64), queryId: text(params.get("query_id"), 128),
    chatType: chatType && /^(sender|private|group|supergroup|channel)$/.test(chatType) ? chatType : undefined,
    chatInstance: chatInstance && /^-?\d{1,24}$/.test(chatInstance) ? chatInstance : undefined,
  };
}

// --- per-user rate limit (invoices are rare; in-memory is enough per instance) -------------------
const invoiceWindows = new Map<string, number[]>();
function allowInvoice(userId: string, now: number) {
  const recent = (invoiceWindows.get(userId) ?? []).filter(at => now - at < 10 * 60_000);
  if (recent.length >= 20) {
    invoiceWindows.set(userId, recent);
    return false;
  }
  recent.push(now);
  invoiceWindows.set(userId, recent);
  if (invoiceWindows.size > 5000) invoiceWindows.clear();
  return true;
}

// --- helpers -------------------------------------------------------------------------------------
let botUsernameCache: { username: string; mainApp: boolean; at: number } | null = null;
export async function botUsername(): Promise<string | null> {
  const d = deps();
  if (!d.token()) return null;
  if (botUsernameCache && d.now() - botUsernameCache.at < 6 * 60 * 60_000) return botUsernameCache.username;
  const me = await d.api("getMe", {});
  const username = me.ok && me.result && typeof (me.result as { username?: unknown }).username === "string" ? (me.result as { username: string }).username : null;
  const mainApp = !!(me.ok && me.result && (me.result as { has_main_web_app?: unknown }).has_main_web_app === true);
  if (username) botUsernameCache = { username, mainApp, at: d.now() };
  return username;
}

/** Phase 111: getMe.has_main_web_app → share links open the game directly (`startapp`). Re-checked every 10 min. */
export async function botLinkMode(): Promise<"start" | "startapp" | "app"> {
  const d = deps();
  if (botUsernameCache && d.now() - botUsernameCache.at > 10 * 60_000) botUsernameCache = null;
  await botUsername().catch(() => null);
  // Phase 111: the Direct Link Mini App (TELEGRAM_DIRECT_APP) exists for @Amplifygamebot, so links open
  // inside the chat they were tapped in (chat_instance → per-chat leaderboards). Main Mini App is equivalent.
  return botUsernameCache?.mainApp ? "startapp" : "app";
}

function fail(status: number, error: string): TelegramReply {
  return { status, body: { ok: false, error } };
}

/** Phase 108: shared by the studio endpoints (same initData rules as the game player API). */
export function authenticateTelegram(body: Record<string, unknown>): VerifiedInitData | TelegramReply {
  return authenticate(body);
}
export function telegramDeps(): TelegramDeps {
  return deps();
}
export function telegramFail(status: number, error: string): TelegramReply {
  return fail(status, error);
}
/**
 * Phase 108: other Stars products (studio credit packs, payload "tc:<id>") register a handler
 * for their payload prefix; game items keep the built-in "tp:" flow.
 */
export type TelegramPaymentHandler = {
  preCheckout(id: number, fromUserId: string, currency: string, totalAmount: number): Promise<boolean>;
  paid(id: number, payment: { currency: string; total_amount: number; telegram_payment_charge_id: string }): Promise<boolean>;
  refunded(chargeId: string): Promise<boolean>;
};
const paymentHandlers = new Map<string, TelegramPaymentHandler>();
export function registerTelegramPaymentHandler(prefix: string, handler: TelegramPaymentHandler) {
  if (!/^[a-z]{2}$/.test(prefix) || prefix === "tp") throw new Error("Invalid payment prefix");
  paymentHandlers.set(prefix, handler);
}
function handlerPayload(payload: unknown): { handler: TelegramPaymentHandler; id: number } | null {
  const match = typeof payload === "string" ? /^([a-z]{2}):(\d{1,12})$/.exec(payload) : null;
  const handler = match ? paymentHandlers.get(match[1]) : undefined;
  return match && handler ? { handler, id: Number(match[2]) } : null;
}
function authenticate(body: Record<string, unknown>): VerifiedInitData | TelegramReply {
  const d = deps();
  const token = d.token();
  if (!token) return fail(503, "Telegram is not enabled on this server.");
  const verified = verifyInitData(typeof body.initData === "string" ? body.initData : "", token, d.now());
  return verified ?? fail(401, "Telegram session is invalid or expired. Reopen the game from Telegram.");
}

async function loadShop(slug: string): Promise<{ game: PublishedGame; items: ShopItem[] } | TelegramReply> {
  if (!SLUG_PATTERN.test(slug)) return fail(400, "Invalid game.");
  const game = await deps().store.findPublishedGame(slug);
  if (!game) return fail(404, "Game not found.");
  const shop = parseShop(findShopFile(game.files));
  if (!shop.ok) return fail(409, shop.error);
  return { game, items: shop.shop.items };
}

function publicItem(item: ShopItem) {
  return { id: item.id, title: item.title, description: item.description, stars: item.stars, consumable: item.consumable };
}

// --- player API ----------------------------------------------------------------------------------
export async function telegramConfig(slug?: string): Promise<TelegramReply> {
  const username = await botUsername();
  const body: Record<string, unknown> = { ok: true, enabled: Boolean(username), botUsername: username };
  if (username && slug && SLUG_PATTERN.test(slug)) body.gameLink = telegramGameLink(username, slug);
  return { status: 200, body };
}

export async function telegramShop(body: Record<string, unknown>): Promise<TelegramReply> {
  const shop = await loadShop(String(body.slug ?? ""));
  if ("status" in shop) return shop;
  return { status: 200, body: { ok: true, items: shop.items.map(publicItem) } };
}

export async function createTelegramInvoice(body: Record<string, unknown>): Promise<TelegramReply> {
  const auth = authenticate(body);
  if ("status" in auth) return auth;
  const itemId = String(body.item ?? "");
  if (!ITEM_ID_PATTERN.test(itemId)) return fail(400, "Unknown item.");
  const shop = await loadShop(String(body.slug ?? ""));
  if ("status" in shop) return shop;
  const item = shop.items.find(entry => entry.id === itemId);
  if (!item) return fail(404, "Unknown item.");
  const d = deps();
  if (!item.consumable) {
    const owned = await d.store.listPaid(shop.game.projectId, auth.user.id);
    if (owned.some(row => row.itemId === item.id)) return { status: 200, body: { ok: true, status: "owned", item: item.id } };
  }
  if (!allowInvoice(auth.user.id, d.now())) return fail(429, "Too many purchase attempts. Try again in a few minutes.");
  const row = await d.store.insertPurchase({
    projectId: shop.game.projectId, itemId: item.id, title: item.title, stars: item.stars,
    consumable: item.consumable, telegramUserId: auth.user.id,
  });
  const link = await d.api("createInvoiceLink", {
    title: item.title,
    description: `${item.description} Terms: amplify.is/terms`.slice(0, 255),
    payload: `tp:${row.id}`,
    currency: TELEGRAM_CURRENCY,
    prices: [{ label: item.title, amount: item.stars }],
  });
  if (!link.ok || typeof link.result !== "string") {
    console.warn("[telegram] createInvoiceLink failed", link.description ?? "unknown");
    return fail(502, "Telegram could not create the invoice. Try again.");
  }
  return { status: 200, body: { ok: true, status: "invoice", purchaseId: row.id, link: link.result, stars: item.stars } };
}

export async function telegramPurchaseStatus(body: Record<string, unknown>): Promise<TelegramReply> {
  const auth = authenticate(body);
  if ("status" in auth) return auth;
  const id = Number(body.purchaseId);
  if (!Number.isInteger(id) || id <= 0) return fail(400, "Invalid purchase.");
  const row = await deps().store.getPurchase(id);
  if (!row || row.telegramUserId !== auth.user.id) return fail(404, "Purchase not found.");
  return { status: 200, body: { ok: true, status: row.status, item: row.itemId } };
}

/** A consumable item was used in the game: takes one unused paid purchase out of the player's stock. */
export async function telegramConsume(body: Record<string, unknown>): Promise<TelegramReply> {
  const auth = authenticate(body);
  if ("status" in auth) return auth;
  const itemId = String(body.item ?? "");
  if (!ITEM_ID_PATTERN.test(itemId)) return fail(400, "Unknown item.");
  const shop = await loadShop(String(body.slug ?? ""));
  if ("status" in shop) return shop;
  const item = shop.items.find(entry => entry.id === itemId);
  if (!item || !item.consumable) return fail(404, "Unknown item.");
  const used = await deps().store.consumeOne(shop.game.projectId, auth.user.id, itemId);
  if (!used) return fail(409, "You do not have this item.");
  return { status: 200, body: { ok: true, item: itemId } };
}
export async function telegramPurchases(body: Record<string, unknown>): Promise<TelegramReply> {
  const auth = authenticate(body);
  if ("status" in auth) return auth;
  const slug = String(body.slug ?? "");
  if (!SLUG_PATTERN.test(slug)) return fail(400, "Invalid game.");
  const game = await deps().store.findPublishedGame(slug);
  if (!game) return fail(404, "Game not found.");
  const rows = await deps().store.listPaid(game.projectId, auth.user.id);
  const counts: Record<string, number> = {};
  for (const row of rows) { if (row.consumable && row.consumedAt) continue; counts[row.itemId] = (counts[row.itemId] ?? 0) + 1; }
  return { status: 200, body: { ok: true, items: Object.keys(counts), counts } };
}

// --- webhook -------------------------------------------------------------------------------------
type Update = {
  inline_query?: import("./telegramInline").InlineQuery;
  pre_checkout_query?: { id: string; from: { id: number }; currency: string; total_amount: number; invoice_payload: string };
  message?: {
    chat: { id: number; type?: string };
    from?: { id: number; language_code?: string };
    text?: string;
    successful_payment?: { currency: string; total_amount: number; invoice_payload: string; telegram_payment_charge_id: string };
    refunded_payment?: { telegram_payment_charge_id: string };
  };
};

function purchaseIdFromPayload(payload: unknown): number | null {
  const match = typeof payload === "string" ? /^tp:(\d{1,12})$/.exec(payload) : null;
  return match ? Number(match[1]) : null;
}

async function answerPreCheckout(query: NonNullable<Update["pre_checkout_query"]>) {
  const d = deps();
  const other = handlerPayload(query.invoice_payload);
  if (other) {
    const ok = await other.handler.preCheckout(other.id, String(query.from.id), query.currency, query.total_amount);
    await d.api("answerPreCheckoutQuery", ok
      ? { pre_checkout_query_id: query.id, ok: true }
      : { pre_checkout_query_id: query.id, ok: false, error_message: "This purchase is no longer available. Please reopen Amplify Game Studio and try again." });
    return ok;
  }
  const id = purchaseIdFromPayload(query.invoice_payload);
  const row = id ? await d.store.getPurchase(id) : null;
  const valid = Boolean(row && row.status === "pending" && row.telegramUserId === String(query.from.id)
    && query.currency === TELEGRAM_CURRENCY && query.total_amount === row.stars);
  await d.api("answerPreCheckoutQuery", valid
    ? { pre_checkout_query_id: query.id, ok: true }
    : { pre_checkout_query_id: query.id, ok: false, error_message: "This item is no longer available. Please reopen the game and try again." });
  return valid;
}

function studioKeyboard(origin: string, ref: string | null = null) {
  const url = ref && TELEGRAM_ID_PATTERN.test(ref) ? `${studioUrl(origin)}?ref=${ref}` : studioUrl(origin);
  return { inline_keyboard: [[{ text: "🛠 Build your own game", web_app: { url } }]] };
}
function playKeyboard(games: Array<{ slug: string; title: string }>, origin: string) {
  return { inline_keyboard: games.map(game => [{ text: `▶ ${game.title}`.slice(0, 60), web_app: { url: telegramPlayUrl(origin, game.slug) } }]) };
}

async function handleCommand(message: NonNullable<Update["message"]>) {
  const d = deps();
  const text = (message.text ?? "").trim();
  const [command, arg = ""] = text.split(/\s+/, 2);
  const name = command.replace(/@.*$/, "").toLowerCase();
  const chatId = message.chat.id;
  if (name === "/paysupport") {
    await d.api("sendMessage", { chat_id: chatId, text: "Payment help: describe the problem and the game name, and email hello@amplify.is. Purchases made with Telegram Stars can be refunded when an item was not delivered." });
    return;
  }
  if (name === "/terms") {
    await d.api("sendMessage", { chat_id: chatId, text: `Terms of Use and Refund Policy for Amplify games, in-game items and Studio credits: ${d.origin}/terms\nBy paying you agree to these terms. You must be 18 or older to buy.` });
    return;
  }
  if (name === "/help") {
    await d.api("sendMessage", { chat_id: chatId, text: "Amplify games run right here in Telegram.\n\n/studio — build your own 2D game with AI\n/games — browse games\n/paysupport — help with a purchase\n/terms — terms and refunds" });
    return;
  }
  // Phase 110: start payloads carry referrals and score challenges: <slug|studio>__r<id>__s<score>.
  const start = name === "/start" ? decodeStartParam(arg) : null;
  const fromId = message.from?.id != null ? String(message.from.id) : null;
  if (start?.ref && fromId) await recordReferral({ inviter: start.ref, invitee: fromId, slug: start.slug, source: "bot" });
  if (name === "/studio" || start?.target === "studio") {
    await d.api("sendMessage", {
      chat_id: chatId,
      text: "Amplify Game Studio\nDescribe a 2D game in plain English and the AI engine builds it — playable right here in Telegram, ready to share.\n\nCredits are paid with Telegram Stars. One game = 6 credits.",
      reply_markup: studioKeyboard(d.origin, start?.ref ?? null),
    });
    return;
  }
  if (start?.target === "game" && start.slug) {
    const game = await d.store.findPublishedGame(start.slug);
    if (game) {
      const text = start.beat
        ? `🏆 ${game.title}\nA friend scored ${start.beat.toLocaleString("en-US")}. Can you beat it?`
        : `${game.title}\nTap Play to start. Free, right here in Telegram.`;
      const keyboard = { inline_keyboard: [
        [{ text: start.beat ? "🏆 Accept the challenge" : `▶ Play ${game.title}`.slice(0, 60), web_app: { url: telegramPlayUrl(d.origin, game.slug, { ref: start.ref, beat: start.beat }) } }],
        studioKeyboard(d.origin, start.ref).inline_keyboard[0],
      ] };
      await d.api("sendMessage", { chat_id: chatId, text, reply_markup: keyboard });
      return;
    }
  }
  if (name === "/start" || name === "/games") {
    const games = await d.store.listGames(8);
    const keyboard = playKeyboard(games, d.origin);
    keyboard.inline_keyboard.push(studioKeyboard(d.origin).inline_keyboard[0]);
    await d.api("sendMessage", {
      chat_id: chatId,
      text: games.length ? "Free browser games built with Amplify. Pick one to play — or build your own:" : "No games are published yet. Build the first one:",
      reply_markup: keyboard,
    });
  }
}

/** Handles one Telegram update. `secretHeader` must equal webhookSecretFor(token). */
export async function handleTelegramWebhook(update: unknown, secretHeader: string | undefined): Promise<TelegramReply> {
  const d = deps();
  const token = d.token();
  if (!token) return fail(503, "Telegram is not enabled.");
  const expected = Buffer.from(webhookSecretFor(token));
  const given = Buffer.from(String(secretHeader ?? ""));
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return fail(401, "Unauthorized.");
  const body = (update && typeof update === "object" ? update : {}) as Update;
  try {
    if (body.inline_query) {
      const { answerInlineQuery } = await import("./telegramInline");
      await answerInlineQuery(body.inline_query);
    } else if (body.pre_checkout_query) {
      await answerPreCheckout(body.pre_checkout_query);
    } else if (body.message?.successful_payment) {
      const payment = body.message.successful_payment;
      const other = handlerPayload(payment.invoice_payload);
      if (other) {
        if (!(await other.handler.paid(other.id, payment))) console.warn("[telegram] successful_payment did not match a pending studio purchase", other.id);
        return { status: 200, body: { ok: true } };
      }
      const id = purchaseIdFromPayload(payment.invoice_payload);
      const row = id ? await d.store.getPurchase(id) : null;
      if (row && payment.currency === TELEGRAM_CURRENCY && payment.total_amount === row.stars) {
        await d.store.markPaid(row.id, payment.telegram_payment_charge_id.slice(0, 255));
      } else {
        console.warn("[telegram] successful_payment did not match a pending purchase", id ?? "no-id");
      }
    } else if (body.message?.refunded_payment) {
      const chargeId = body.message.refunded_payment.telegram_payment_charge_id.slice(0, 255);
      if (!(await d.store.markRefunded(chargeId))) {
        for (const handler of paymentHandlers.values()) if (await handler.refunded(chargeId)) break;
      }
    } else if (body.message?.text?.startsWith("/")) {
      await handleCommand(body.message);
    }
  } catch (error) {
    // Always 200 to Telegram for handled-but-failed updates so it does not retry forever.
    console.error("[telegram] webhook error", error instanceof Error ? error.message : "unknown");
  }
  return { status: 200, body: { ok: true } };
}

/** One-time bot setup: webhook (with secret), commands and descriptions. */
export async function configureTelegramBot(origin = "https://amplify.is") {
  const d = deps();
  const token = d.token();
  if (!token) throw new Error("TELEGRAM_BOT_TOKEN is not set");
  const results: Record<string, boolean> = {};
  const call = async (method: string, payload: Record<string, unknown>) => {
    const reply = await d.api(method, payload);
    results[method] = reply.ok;
    if (!reply.ok) console.warn(`[telegram] ${method} failed: ${reply.description ?? "unknown"}`);
  };
  await call("setWebhook", {
    url: `${origin}/api/telegram/webhook`,
    secret_token: webhookSecretFor(token),
    allowed_updates: ["message", "pre_checkout_query", "inline_query"],
    drop_pending_updates: true,
  });
  await call("setMyCommands", { commands: [
    { command: "studio", description: "Build your own 2D game with AI" },
    { command: "games", description: "Browse games" },
    { command: "help", description: "How it works" },
    { command: "paysupport", description: "Help with a purchase" },
    { command: "terms", description: "Terms and refunds" },
  ] });
  await call("setChatMenuButton", { menu_button: { type: "web_app", text: "Studio", web_app: { url: studioUrl(origin) } } });
  await call("setMyDescription", { description: "Play free browser games built with Amplify — and build your own. Describe a 2D game in plain English, the Amplify AI engine builds it and you can play and share it right here in Telegram." });
  await call("setMyShortDescription", { short_description: "Play games built with Amplify — or build your own 2D game with AI." });
  return results;
}
