/**
 * Phase 106 — Telegram Mini Apps + Telegram Stars for Amplify games.
 *
 * One Amplify bot (@Amplifygamebot) opens every published game as a Mini App:
 *   https://t.me/<bot>?start=<slug>  →  bot replies with a web_app button  →  https://amplify.is/tg/<slug>
 * Digital goods inside Mini Apps must be sold for Telegram Stars (currency "XTR"); Telegram
 * handles the payment, so Amplify needs no payment gateway for games.
 *
 * Prices are never taken from the game at runtime: a game declares its items in `shop.json`
 * (project root or src/) and the server reads that file from the PUBLISHED version.
 */
import { z } from "zod";

export const TELEGRAM_CURRENCY = "XTR";
export const TELEGRAM_PLAY_PREFIX = "/tg/";
/** Telegram Bot API limits for invoices: title 1–32, description 1–255 characters. */
export const SHOP_LIMITS = { items: 30, title: 32, description: 255, minStars: 1, maxStars: 10000 } as const;
export const SHOP_FILE_PATHS = ["shop.json", "src/shop.json", "public/shop.json"] as const;
export const SLUG_PATTERN = /^[a-z0-9-]{3,80}$/;
export const ITEM_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,47}$/;

export const shopItemSchema = z.object({
  id: z.string().regex(ITEM_ID_PATTERN, "Item id: lowercase letters, digits and dashes (max 48)."),
  title: z.string().trim().min(1).max(SHOP_LIMITS.title),
  description: z.string().trim().min(1).max(SHOP_LIMITS.description),
  stars: z.number().int().min(SHOP_LIMITS.minStars).max(SHOP_LIMITS.maxStars),
  /** false = buy once and keep (skins, level packs); true = can be bought again (lives, coins). */
  consumable: z.boolean().default(true),
});
export const shopSchema = z.object({ items: z.array(shopItemSchema).max(SHOP_LIMITS.items) });
export type ShopItem = z.infer<typeof shopItemSchema>;
export type Shop = z.infer<typeof shopSchema>;

/** Parses shop.json text; invalid or duplicate entries make the whole shop unavailable (fail closed). */
export function parseShop(text: string | null | undefined): { ok: true; shop: Shop } | { ok: false; error: string } {
  if (!text) return { ok: false, error: "This game has no shop.json." };
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { ok: false, error: "shop.json is not valid JSON." };
  }
  const parsed = shopSchema.safeParse(json);
  if (!parsed.success) return { ok: false, error: `shop.json is invalid: ${parsed.error.issues[0]?.message ?? "unknown error"}` };
  const ids = new Set<string>();
  for (const item of parsed.data.items) {
    if (ids.has(item.id)) return { ok: false, error: `shop.json has a duplicate item id: ${item.id}` };
    ids.add(item.id);
  }
  return { ok: true, shop: parsed.data };
}

export function findShopFile(files: Array<{ path: string; content: string }> | null | undefined): string | null {
  if (!files) return null;
  for (const candidate of SHOP_FILE_PATHS) {
    const file = files.find(entry => entry.path.replace(/^\.?\//, "") === candidate);
    if (file) return file.content;
  }
  return null;
}

/** Deep link that opens the bot chat and starts the game (start payload = slug, max 64 chars). */
export function telegramGameLink(botUsername: string, slug: string) {
  return `https://t.me/${botUsername}?start=${encodeURIComponent(slug.slice(0, 64))}`;
}

export function telegramPlayUrl(origin: string, slug: string, viral?: { ref?: string | null; beat?: number | null }) {
  const url = `${origin.replace(/\/$/, "")}${TELEGRAM_PLAY_PREFIX}${encodeURIComponent(slug)}`;
  const query = new URLSearchParams();
  if (viral?.ref && TELEGRAM_ID_PATTERN.test(viral.ref)) query.set("ref", viral.ref);
  if (viral?.beat != null && Number.isFinite(viral.beat) && viral.beat > 0) query.set("beat", String(Math.min(Math.floor(viral.beat), 999_999_999)));
  const text = query.toString();
  return text ? `${url}?${text}` : url;
}

/* ---------- Phase 110: viral start parameters ----------------------------------------------------
 * Telegram start payloads allow A–Z a–z 0–9 _ - and at most 64 characters. Slugs never contain "_",
 * so "__" safely separates the parts:  <slug | studio>[__r<telegramId>][__s<score>]
 */
export const TELEGRAM_ID_PATTERN = /^[1-9][0-9]{0,19}$/;
export const START_PARAM_MAX = 64;
export type StartParam = { target: "studio" | "game"; slug: string | null; ref: string | null; beat: number | null };

export function encodeStartParam(input: { slug?: string | null; studio?: boolean; ref?: string | null; beat?: number | null }): string | null {
  const head = input.studio ? "studio" : input.slug && SLUG_PATTERN.test(input.slug) ? input.slug : null;
  if (!head) return null;
  const ref = input.ref && TELEGRAM_ID_PATTERN.test(input.ref) ? `__r${input.ref}` : "";
  const beat = !input.studio && input.beat != null && Number.isFinite(input.beat) && input.beat > 0 ? `__s${Math.min(Math.floor(input.beat), 999_999_999)}` : "";
  for (const candidate of [head + ref + beat, head + ref, head]) {
    if (candidate.length <= START_PARAM_MAX) return candidate;
  }
  return null;
}

export function decodeStartParam(raw: string | null | undefined): StartParam | null {
  const value = String(raw ?? "").trim();
  if (!value || value.length > START_PARAM_MAX || !/^[A-Za-z0-9_-]+$/.test(value)) return null;
  let [head, ...rest] = value.split("__");
  // Tolerate the mistaken long form "game__<slug>" that has been pasted into posts.
  if (head === "game" && rest[0] && SLUG_PATTERN.test(rest[0])) [head, ...rest] = rest;
  const studio = head === "studio";
  if (!studio && !SLUG_PATTERN.test(head)) return null;
  let ref: string | null = null;
  let beat: number | null = null;
  for (const part of rest) {
    if (part.startsWith("r") && TELEGRAM_ID_PATTERN.test(part.slice(1))) ref = part.slice(1);
    else if (part.startsWith("s") && /^[0-9]{1,9}$/.test(part.slice(1)) && Number(part.slice(1)) > 0) beat = Number(part.slice(1));
  }
  return { target: studio ? "studio" : "game", slug: studio ? null : head, ref, beat: studio ? null : beat };
}

/** Deep link with a referral (and optional score to beat) — what players share. */
/**
 * Phase 111: when the bot has a Main Mini App (BotFather → Configure Mini App), links use `?startapp=`
 * so the game opens straight from the chat (one tap) and initData carries chat_instance for per-chat boards.
 * Otherwise `?start=` opens the bot chat, whose /start reply has the Play button.
 */
/** Phase 111: Direct Link Mini App registered with BotFather /newapp (URL https://amplify.is/tg/launch). */
export const TELEGRAM_DIRECT_APP = "Play";
export type TelegramLinkMode = "start" | "startapp" | "app";
/**
 * "app" → t.me/<bot>/Play?startapp=… (Direct Link Mini App: opens inside the chat it was tapped in, with chat_instance)
 * "startapp" → t.me/<bot>?startapp=… (Main Mini App), "start" → bot chat /start fallback.
 */
export function telegramViralLink(botUsername: string, input: { slug?: string | null; studio?: boolean; ref?: string | null; beat?: number | null }, mode: TelegramLinkMode = "start") {
  const param = encodeStartParam(input) ?? (input.studio ? "studio" : "");
  if (mode === "app") return param ? `https://t.me/${botUsername}/${TELEGRAM_DIRECT_APP}?startapp=${param}` : `https://t.me/${botUsername}/${TELEGRAM_DIRECT_APP}`;
  return param ? `https://t.me/${botUsername}?${mode}=${param}` : `https://t.me/${botUsername}`;
}

/** Ops a game can send to its Telegram host page (runtime ↔ /tg/:slug bridge). */
export const TELEGRAM_OPS = ["context", "haptic", "buy", "purchases", "share", "story", "home", "ad", "close", "chatBoard", "chatScore"] as const;
export type TelegramOp = (typeof TELEGRAM_OPS)[number];
export type TelegramBuyStatus = "paid" | "cancelled" | "failed" | "pending" | "unavailable";
