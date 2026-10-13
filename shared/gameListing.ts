/**
 * Phase 80 — public "game listing" for published games: the English, crawler-visible facts that
 * search engines and AI answer engines read (title, description, about, features, controls, FAQ).
 * Generated once at publish time (server/gameListing.ts) and stored on projects.listing.
 * Game content is always English, even for Icelandic users.
 */
import { z } from "zod";

export const GAME_LISTING_LIMITS = {
  title: 60,
  description: 158,
  tagline: 110,
  about: 900,
  genres: 4,
  keywords: 8,
  features: 6,
  controls: 10,
  faq: 5,
} as const;

const controlSchema = z.object({ input: z.string().min(1).max(40), action: z.string().min(1).max(80) });
const faqSchema = z.object({ q: z.string().min(3).max(140), a: z.string().min(3).max(420) });

export const gameListingSchema = z.object({
  title: z.string().min(3).max(GAME_LISTING_LIMITS.title),
  description: z.string().min(20).max(GAME_LISTING_LIMITS.description + 2),
  tagline: z.string().max(GAME_LISTING_LIMITS.tagline + 2),
  about: z.string().max(GAME_LISTING_LIMITS.about + 2),
  genres: z.array(z.string().min(2).max(32)).max(GAME_LISTING_LIMITS.genres),
  keywords: z.array(z.string().min(2).max(40)).max(GAME_LISTING_LIMITS.keywords),
  features: z.array(z.string().min(3).max(140)).max(GAME_LISTING_LIMITS.features),
  controls: z.array(controlSchema).max(GAME_LISTING_LIMITS.controls),
  faq: z.array(faqSchema).max(GAME_LISTING_LIMITS.faq),
  dimension: z.enum(["2d", "3d"]),
  source: z.enum(["llm", "fallback"]),
  generatedAt: z.string().max(40),
});
export type GameListing = z.infer<typeof gameListingSchema>;

function plain(value: unknown): string {
  return typeof value === "string" ? value.replace(/[*_#`<>]+/g, "").replace(/\s+/g, " ").trim() : "";
}

/** Clips at a word boundary and adds an ellipsis only when text was cut. */
export function clipText(value: string, max: number): string {
  const text = plain(value);
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[,;:.\-–—\s]+$/, "")}…`;
}

function list(value: unknown, max: number, len: number): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of value) {
    const text = clipText(plain(item), len);
    const key = text.toLowerCase();
    if (text.length < 2 || seen.has(key)) continue;
    seen.add(key);
    out.push(text);
    if (out.length >= max) break;
  }
  return out;
}

/** Tolerant normalisation of an LLM reply: clips instead of rejecting, then validates. */
export function normalizeGameListing(raw: unknown, ctx: { name: string; dimension: "2d" | "3d"; source: "llm" | "fallback"; now?: Date }): GameListing {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const fallback = fallbackGameListing({ name: ctx.name, prompt: "", dimension: ctx.dimension, now: ctx.now });
  let title = clipText(plain(r.title), GAME_LISTING_LIMITS.title);
  if (title.length < 3) title = fallback.title;
  // The game's own name must appear in the title (brand + query match).
  if (!title.toLowerCase().includes(ctx.name.toLowerCase().slice(0, 12))) title = clipText(`${ctx.name} — ${title}`, GAME_LISTING_LIMITS.title);
  const description = clipText(plain(r.description), GAME_LISTING_LIMITS.description);
  const controls = Array.isArray(r.controls)
    ? r.controls
      .map(item => (item && typeof item === "object" ? item as Record<string, unknown> : {}))
      .map(item => ({ input: clipText(plain(item.input), 40), action: clipText(plain(item.action), 80) }))
      .filter(item => item.input && item.action)
      .slice(0, GAME_LISTING_LIMITS.controls)
    : [];
  const faq = Array.isArray(r.faq)
    ? r.faq
      .map(item => (item && typeof item === "object" ? item as Record<string, unknown> : {}))
      .map(item => ({ q: clipText(plain(item.q ?? item.question), 140), a: clipText(plain(item.a ?? item.answer), 420) }))
      .filter(item => item.q.length >= 3 && item.a.length >= 3)
      .slice(0, GAME_LISTING_LIMITS.faq)
    : [];
  return gameListingSchema.parse({
    title,
    description: description.length >= 20 ? description : fallback.description,
    tagline: clipText(plain(r.tagline), GAME_LISTING_LIMITS.tagline),
    about: clipText(plain(r.about), GAME_LISTING_LIMITS.about),
    genres: list(r.genres, GAME_LISTING_LIMITS.genres, 32),
    keywords: list(r.keywords, GAME_LISTING_LIMITS.keywords, 40),
    features: list(r.features, GAME_LISTING_LIMITS.features, 140),
    controls,
    faq: faq.length ? faq : fallback.faq,
    dimension: ctx.dimension,
    source: ctx.source,
    generatedAt: (ctx.now ?? new Date()).toISOString(),
  });
}

/** Deterministic English listing used until (or when) the LLM listing is unavailable. */
export function fallbackGameListing(input: { name: string; prompt: string; dimension: "2d" | "3d"; now?: Date }): GameListing {
  const kind = input.dimension === "2d" ? "2D browser game" : "3D browser game";
  const name = clipText(input.name, 40) || "Untitled game";
  return {
    title: clipText(`${name} — Free ${kind}`, GAME_LISTING_LIMITS.title),
    description: clipText(`Play ${name}, a free ${kind} built with Amplify. No download or install: runs instantly in Chrome, Safari, Edge and Firefox on desktop and mobile.`, GAME_LISTING_LIMITS.description),
    tagline: clipText(`A free ${kind} you can play instantly.`, GAME_LISTING_LIMITS.tagline),
    about: "",
    genres: [],
    keywords: [name, kind, "free online game", "play in browser"].slice(0, GAME_LISTING_LIMITS.keywords),
    features: [],
    controls: [],
    faq: [
      { q: `Is ${name} free to play?`, a: `Yes. ${name} is free and runs in your web browser with no download or account required.` },
      { q: `Can I play ${name} on my phone?`, a: "Yes. The game supports desktop keyboard and mouse as well as on-screen touch controls on phones and tablets (landscape works best)." },
    ],
    dimension: input.dimension,
    source: "fallback",
    generatedAt: (input.now ?? new Date()).toISOString(),
  };
}

/** True when a published spec is a game (designSystem.game). */
export function isGameSpec(spec: unknown): boolean {
  const ds = (spec as { designSystem?: { game?: unknown } } | null)?.designSystem;
  return ds?.game === true;
}

type SpecAsset = { kind?: string; role?: string; usage?: string; src?: string; archived?: boolean; spriteKind?: string };
function specAssets(spec: unknown): SpecAsset[] {
  const assets = (spec as { visualKit?: { assets?: unknown } } | null)?.visualKit?.assets;
  return Array.isArray(assets) ? (assets as SpecAsset[]) : [];
}

/** 2D when the Visual Kit carries 2D sprites (Phase 79), else 3D. */
export function gameDimensionOfSpec(spec: unknown): "2d" | "3d" {
  return specAssets(spec).some(asset => asset.kind === "sprite" && !asset.archived) ? "2d" : "3d";
}

/** Storage key (visual-kit/…) of the game's key art / hero image, for og:image. */
export function gameKeyArtKey(spec: unknown): string | null {
  const assets = specAssets(spec).filter(asset => !asset.archived && asset.src?.startsWith("/manus-storage/visual-kit/"));
  const pick = assets.find(asset => (asset.kind ?? "image") === "image" && (asset.usage === "hero" || asset.role === "hero"))
    ?? assets.find(asset => (asset.kind ?? "image") === "image")
    ?? assets.find(asset => asset.kind === "sprite" && asset.spriteKind === "far");
  if (!pick?.src) return null;
  const key = pick.src.slice("/manus-storage/".length);
  return /^visual-kit\/[A-Za-z0-9._-]{1,200}$/.test(key) ? key : null;
}
