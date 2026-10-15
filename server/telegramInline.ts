/**
 * Phase 112 — inline mode: typing `@Amplifygamebot` (optionally followed by a search word) in ANY chat
 * lists our published games as photo cards. Picking one posts the card with a "Play" button that opens
 * the Direct Link Mini App inside that chat, carrying the sharer's referral (ref = Telegram user id).
 * Requires BotFather /setinline once and "inline_query" in the webhook's allowed_updates.
 */
import { telegramViralLink } from "../shared/telegram";
import { botLinkMode, botUsername, telegramDeps } from "./telegram";

export type InlineQuery = { id: string; from: { id: number; first_name?: string }; query?: string; chat_type?: string };

export const INLINE_MAX_RESULTS = 20;
const STUDIO_THUMB = "/telegram-amplify-games.jpg";

function clean(value: unknown, max: number) {
  return typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max) : "";
}

export function matchesQuery(game: { slug: string; title: string; tagline?: string; genres?: string[] }, query: string) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = [game.slug, game.title, game.tagline ?? "", ...(game.genres ?? [])].join(" ").toLowerCase();
  return words.every(word => hay.includes(word));
}

export async function buildInlineResults(query: InlineQuery) {
  const d = telegramDeps();
  const username = await botUsername();
  if (!username) return null;
  const mode = await botLinkMode();
  const origin = d.origin.replace(/\/$/, "");
  const ref = /^\d{1,20}$/.test(String(query.from?.id ?? "")) ? String(query.from.id) : null;
  const text = clean(query.query, 64);
  const games = (await d.store.listGames(50)).filter(game => matchesQuery(game, text)).slice(0, INLINE_MAX_RESULTS - 1);
  const results: Record<string, unknown>[] = games.map(game => {
    const image = `${origin}/share/${encodeURIComponent(game.slug)}/og.jpg`;
    const title = clean(game.title, 60) || game.slug;
    const tagline = clean(game.tagline, 110);
    return {
      type: "photo",
      id: `g:${game.slug}`.slice(0, 64),
      photo_url: image,
      thumbnail_url: image,
      photo_width: 1200,
      photo_height: 630,
      title,
      description: tagline || "Free to play right here in Telegram.",
      caption: `🎮 ${title}${tagline ? ` — ${tagline}` : ""}\n\nFree to play right here in Telegram. Can you top this chat's leaderboard?`,
      reply_markup: { inline_keyboard: [[{ text: `▶ Play ${title}`.slice(0, 60), url: telegramViralLink(username, { slug: game.slug, ref }, mode) }]] },
    };
  });
  if (!text || "studio build make create".includes(text.toLowerCase())) {
    results.push({
      type: "article",
      id: "studio",
      title: "🛠 Build your own game",
      description: "Describe a 2D game in plain English — Amplify's AI engine builds it.",
      thumbnail_url: `${origin}${STUDIO_THUMB}`,
      input_message_content: { message_text: "🛠 Build your own 2D game with AI — describe it in plain English and play it right here in Telegram." },
      reply_markup: { inline_keyboard: [[{ text: "Open Amplify Studio", url: telegramViralLink(username, { studio: true, ref }, mode) }]] },
    });
  }
  return results;
}

/** Answers one inline query. Personal (is_personal) because every link carries the sharer's referral. */
export async function answerInlineQuery(query: InlineQuery) {
  if (!query?.id) return false;
  const results = await buildInlineResults(query);
  if (!results) return false;
  const reply = await telegramDeps().api("answerInlineQuery", {
    inline_query_id: String(query.id).slice(0, 64),
    results,
    cache_time: 120,
    is_personal: true,
  });
  if (!reply.ok) console.warn("[telegram] answerInlineQuery failed:", reply.description ?? "unknown");
  return reply.ok;
}
