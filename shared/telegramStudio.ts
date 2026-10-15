/**
 * Phase 108 — Amplify Game Studio inside Telegram (English UI, 2D games only).
 *
 * Players open the studio from the bot, sign in with their Telegram account (no password),
 * buy credits with Telegram Stars and build 2D games with the same engine as amplify.is.
 *
 * Prices are a first guess and MUST be validated against real costs: the admin economics
 * view compares Stars revenue (net ≈ STAR_NET_USD per Star after Telegram's cut) with the
 * AI cost of the builds Telegram users run. Change the packs here only.
 */

export type StudioPackId = "single" | "creator" | "studio";
export type StudioPack = { id: StudioPackId; title: string; description: string; stars: number; credits: number; games: number };

/** One game build (and one paid edit) costs BUILD_COST_CREDITS = 6 credits. */
export const STUDIO_PACKS: readonly StudioPack[] = [
  { id: "single", title: "Single Game", description: "6 credits — build one 2D game.", stars: 200, credits: 6, games: 1 },
  { id: "creator", title: "Creator Pack", description: "18 credits — build three 2D games or keep improving one.", stars: 500, credits: 18, games: 3 },
  { id: "studio", title: "Studio Pack", description: "60 credits — build ten 2D games.", stars: 1500, credits: 60, games: 10 },
] as const;

/** What one Star is worth to Amplify after Telegram's cut (≈ $0.013 on withdrawal). */
export const STAR_NET_USD = 0.013;

/** Telegram accounts are free to create, so the studio never grants free starting credits. */
export const TELEGRAM_STARTING_CREDITS = 0;

/** Amplify user ids for Telegram sign-ins: `tg_<telegram user id>` (fits users.openId, 64 chars). */
export function telegramOpenId(telegramUserId: string | number) {
  const id = String(telegramUserId);
  if (!/^\d{1,20}$/.test(id)) throw new Error("Invalid Telegram user id");
  return `tg_${id}`;
}
export function isTelegramOpenId(openId: string | null | undefined) {
  return typeof openId === "string" && /^tg_\d{1,20}$/.test(openId);
}

export function findStudioPack(id: unknown): StudioPack | null {
  return STUDIO_PACKS.find(pack => pack.id === id) ?? null;
}

/** Genres offered in the studio composer (all 2D; 3D only as backdrops/elements). */
export const STUDIO_GENRES = [
  { id: "platformer", label: "Platformer", hint: "Run and jump through side-scrolling levels" },
  { id: "racer", label: "Racer", hint: "Arcade racing on a track with a pseudo-3D road" },
  { id: "shmup", label: "Shooter", hint: "Vertical space or sky shooter with waves and bosses" },
  { id: "match3", label: "Match-3", hint: "Swap and match tiles with combos and goals" },
  { id: "topdown", label: "Top-down", hint: "Top-down adventure or arena action" },
  { id: "puzzle", label: "Puzzle", hint: "Short levels built around one clever mechanic" },
] as const;
export type StudioGenreId = (typeof STUDIO_GENRES)[number]["id"];

/** Builds the brief sent to the engine: genre + the player's idea, always English and 2D. */
export function studioBrief(idea: string, genre?: string | null) {
  const found = STUDIO_GENRES.find(entry => entry.id === genre);
  const lines = [idea.trim()];
  if (found) lines.unshift(`Genre: ${found.label} (${found.hint}).`);
  lines.push("A 2D game (3D only as a backdrop or effect). All in-game text in English. Must play well on a phone in portrait inside Telegram.");
  return lines.join("\n");
}

/** Path of the studio page (served as a Telegram Mini App). "studio" is reserved as a slug. */
export const STUDIO_PATH = "/tg/studio";
export const RESERVED_TG_SLUGS = ["studio"] as const;

export function studioUrl(origin: string) {
  return `${origin.replace(/\/$/, "")}${STUDIO_PATH}`;
}
/** Deep link that opens the studio from any chat: t.me/<bot>?start=studio. */
export function studioDeepLink(botUsername: string) {
  return `https://t.me/${botUsername}?start=studio`;
}

/**
 * Phase 109: per-build AI cost caps (USD reported by the provider). Telegram Studio builds are 2D and
 * paid in Stars (~$2–2.60 net per game), so a single build may never cost more than the pack earns.
 * Website/workspace builds keep a generous safety cap so a runaway loop cannot burn the OpenRouter key.
 */
export const STUDIO_BUILD_BUDGET_USD = { create: 1.5, edit: 0.6, fix: 0.4 } as const;
export const DEFAULT_BUILD_BUDGET_USD = 8;
export type BudgetedBuildKind = keyof typeof STUDIO_BUILD_BUDGET_USD;

export function buildBudgetUsd(requestedBy: string | null | undefined, kind: string): number {
  if (isTelegramOpenId(requestedBy)) {
    return STUDIO_BUILD_BUDGET_USD[(kind in STUDIO_BUILD_BUDGET_USD ? kind : "edit") as BudgetedBuildKind];
  }
  return DEFAULT_BUILD_BUDGET_USD;
}
