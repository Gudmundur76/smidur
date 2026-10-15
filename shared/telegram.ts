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

export function telegramPlayUrl(origin: string, slug: string) {
  return `${origin.replace(/\/$/, "")}${TELEGRAM_PLAY_PREFIX}${encodeURIComponent(slug)}`;
}

/** Ops a game can send to its Telegram host page (runtime ↔ /tg/:slug bridge). */
export const TELEGRAM_OPS = ["context", "haptic", "buy", "purchases", "share", "close"] as const;
export type TelegramOp = (typeof TELEGRAM_OPS)[number];
export type TelegramBuyStatus = "paid" | "cancelled" | "failed" | "pending" | "unavailable";
