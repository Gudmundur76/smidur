/**
 * Phase 76 — art direction for GAMES (pure, no network).
 *
 * Games used to inherit the website pipeline: a light SaaS design skill, Icelandic page navigation,
 * product hero photos and a hard-coded "concrete / rusted metal / asphalt" texture pack. This module
 * gives a game its own look instead: the palette the user wrote in the prompt, a dark HUD design,
 * themed tileable materials, zone lighting moods and a single full-screen game page.
 */
import { z } from "zod";
import { LIGHTING_PRESET_NAMES, type LightingPresetName } from "./renderQuality";
import { RUNTIME_FONTS } from "./runtimeFonts";
import type { CustomDesign } from "./designSkills";

const HEX = /#([0-9a-f]{6}|[0-9a-f]{3})\b/gi;

export type PaletteColor = { hex: string; label: string };

function expandHex(raw: string) {
  const value = raw.replace("#", "").toLowerCase();
  return `#${value.length === 3 ? value.split("").map(ch => ch + ch).join("") : value}`;
}
function rgb(hex: string) {
  const v = parseInt(hex.slice(1), 16);
  return { r: (v >> 16) & 255, g: (v >> 8) & 255, b: v & 255 };
}
function toHex({ r, g, b }: { r: number; g: number; b: number }) {
  const c = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0");
  return `#${c(r)}${c(g)}${c(b)}`;
}
export function mixHex(a: string, b: string, t: number) {
  const x = rgb(a);
  const y = rgb(b);
  return toHex({ r: x.r + (y.r - x.r) * t, g: x.g + (y.g - x.g) * t, b: x.b + (y.b - x.b) * t });
}
export function relativeLuminance(hex: string) {
  const { r, g, b } = rgb(hex);
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}
export function contrastRatio(a: string, b: string) {
  const [hi, lo] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
function saturation(hex: string) {
  const { r, g, b } = rgb(hex);
  const max = Math.max(r, g, b) / 255;
  const min = Math.min(r, g, b) / 255;
  return max === 0 ? 0 : (max - min) / max;
}

/** Hex colours written in the prompt, with the words right before each one as its label. */
export function extractPromptPalette(prompt: string): PaletteColor[] {
  const out: PaletteColor[] = [];
  const seen = new Set<string>();
  for (const match of Array.from(prompt.matchAll(HEX))) {
    const hex = expandHex(match[0]);
    if (seen.has(hex)) continue;
    seen.add(hex);
    const before = prompt.slice(Math.max(0, (match.index ?? 0) - 40), match.index ?? 0);
    const label = (before.split(/[,:;(\n]/).pop() ?? "").trim().replace(/^(and|og)\s+/i, "").slice(0, 32) || hex;
    out.push({ hex, label });
    if (out.length >= 8) break;
  }
  return out;
}

/** Default when the prompt names no colours: dark Nordic night with a warm ember accent. */
export const DEFAULT_GAME_PALETTE: PaletteColor[] = [
  { hex: "#0e1214", label: "night" },
  { hex: "#e8e1d1", label: "bone" },
  { hex: "#e0622a", label: "ember" },
  { hex: "#7fb7c9", label: "glacier" },
];

const DISPLAY_FONTS = RUNTIME_FONTS.filter(font => font.category === "serif" || font.category === "display").map(font => font.family);
const BODY_FONTS = RUNTIME_FONTS.filter(font => font.category === "sans").map(font => font.family);

/**
 * A dark, high-contrast HUD design from the prompt palette (always dark: game UI sits on a 3D scene).
 * The background is the darkest colour pushed toward black, text the lightest, the accent the most
 * saturated colour that still reads on the background.
 */
export function gameDesignFromPalette(input: { name: string; palette: PaletteColor[]; displayFont?: string; bodyFont?: string; mood?: string }): CustomDesign {
  const palette = input.palette.length >= 2 ? input.palette : DEFAULT_GAME_PALETTE;
  const byLum = [...palette].sort((a, b) => relativeLuminance(a.hex) - relativeLuminance(b.hex));
  const darkest = byLum[0].hex;
  const lightest = byLum[byLum.length - 1].hex;
  const background = mixHex(darkest, "#000000", relativeLuminance(darkest) > 0.04 ? 0.55 : 0.25);
  const surface = mixHex(background, darkest === background ? "#1a1f22" : darkest, 0.6);
  const text = contrastRatio(lightest, background) >= 7 ? lightest : "#eeeae2";
  const candidates = palette
    .map(color => color.hex)
    .filter(hex => hex !== darkest && hex !== lightest && contrastRatio(hex, background) >= 3)
    .sort((a, b) => saturation(b) - saturation(a));
  const accent = candidates[0] ?? "#e0622a";
  const accentText = contrastRatio("#0b0b0b", accent) >= contrastRatio("#ffffff", accent) ? "#0b0b0b" : "#ffffff";
  const muted = mixHex(text, background, 0.42);
  const border = mixHex(text, background, 0.82);
  const display = input.displayFont && DISPLAY_FONTS.includes(input.displayFont) ? input.displayFont : "Cormorant";
  const body = input.bodyFont && BODY_FONTS.includes(input.bodyFont) ? input.bodyFont : "Hanken Grotesk";
  const swatches = palette.map(color => `${color.label} ${color.hex}`).join(", ");
  return {
    name: `${input.name.slice(0, 40)} — game art`.slice(0, 60),
    mode: "dark",
    tokens: { background, surface, text, muted, accent, accentText, border },
    fonts: { display, body, mono: "JetBrains Mono" },
    radius: "sharp",
    baseSkillId: "lava-cinematic",
    overview: `Game HUD and menus over a full-screen 3D scene. Palette from the brief: ${swatches}.`.slice(0, 600),
    prose: [
      `Dark, diegetic game UI. ${input.mood ? `${input.mood}. ` : ""}Palette: ${swatches}.`,
      "Menus sit over the live 3D scene or the key art with a dark scrim; never a white web page.",
      "No website chrome: no top navigation bar, no footer, no sign-in links. Title, Play, secondary actions and the HUD only.",
      `Display type ${display} (large, letter-spaced, engraved feel) for titles and numbers; ${body} for small labels.`,
      "HUD panels: translucent background, 1px hairline borders in the accent at low opacity, no drop-shadowed cards, no rounded SaaS widgets.",
    ].join("\n"),
    visualDirection: `Cinematic game key art: ${input.mood ?? "dark atmospheric world"}, palette ${swatches}.`.slice(0, 400),
  };
}

export const gameZoneSchema = z.object({
  name: z.string().trim().min(1).max(60),
  preset: z.enum(LIGHTING_PRESET_NAMES),
  /** Short English mood line used in the code prompt (fog colour, light sources). */
  mood: z.string().trim().max(200).default(""),
});
/**
 * Phase 79: the "Look" of a game. 2D games run on `@amplify/game/2d` (Canvas 2D, AI sprites +
 * parallax backgrounds); 3D games on three.js + `@amplify/game/render`.
 */
export const GAME_LOOKS = ["auto", "2d-pixel", "2d-painted", "2d-vector", "3d"] as const;
export type GameLook = (typeof GAME_LOOKS)[number];
export const gameStyle2dSchema = z.enum(["pixel", "painted", "vector"]);
export type GameStyle2d = z.infer<typeof gameStyle2dSchema>;
export const GAME_LOOK_LABELS: Record<GameLook, string> = {
  auto: "Auto",
  "2d-pixel": "2D Pixel",
  "2d-painted": "2D Painted",
  "2d-vector": "2D Vector",
  "3d": "3D",
};
/** The line appended to the brief when the user picks a look (the planners and codegen read it). */
export function gameLookLine(look: GameLook | undefined): string | null {
  switch (look) {
    case "2d-pixel": return "Visual look: 2D pixel art (Amplify 2D engine). This overrides any 3D / third-person wording above: build it as a 2D side-view game with the same story, enemies, bosses, abilities and UI.";
    case "2d-painted": return "Visual look: 2D hand-painted (Amplify 2D engine). This overrides any 3D / third-person wording above: build it as a 2D side-view game with the same story, enemies, bosses, abilities and UI.";
    case "2d-vector": return "Visual look: 2D clean vector (Amplify 2D engine). This overrides any 3D / third-person wording above: build it as a 2D side-view game with the same story, enemies, bosses, abilities and UI.";
    case "3d": return "Visual look: 3D (Amplify 3D engine).";
    default: return null;
  }
}
/** Appends the look line once (no-op for auto / web builds). */
export function withGameLook(prompt: string, look: GameLook | undefined): string {
  const line = gameLookLine(look);
  if (!line || prompt.includes("Visual look:")) return prompt;
  return `${prompt.trimEnd()}\n\n${line}`;
}
const TWO_D_HINTS = /\b(2d|2\.5d|side[- ]?scroll\w*|platformer|metroidvania|pixel[- ]?art|pixel|sprite\w*|top[- ]?down|twin[- ]?stick|bullet[- ]?hell|shmup|match[- ]?3|puzzle|tetris|breakout|pong|snake|flappy|endless runner|roguelite? 2d|card game|tower defen[cs]e)\b/i;
const THREE_D_HINTS = /\b(3d|third[- ]?person|first[- ]?person|fps|open[- ]?world|voxel|three\.js)\b/i;
/** Which engine a brief needs: an explicit look line wins, then 3D keywords, then 2D keywords. */
export function detectGameLook(prompt: string): { dimension: "2d" | "3d"; style2d?: GameStyle2d } {
  const line = /Visual look:\s*(2D|3D)\s*(pixel|hand-painted|painted|clean vector|vector)?/i.exec(prompt);
  if (line) {
    if (line[1].toUpperCase() === "3D") return { dimension: "3d" };
    const word = (line[2] ?? "").toLowerCase();
    return { dimension: "2d", style2d: word.startsWith("pixel") ? "pixel" : word.includes("vector") ? "vector" : "painted" };
  }
  if (THREE_D_HINTS.test(prompt)) return { dimension: "3d" };
  if (TWO_D_HINTS.test(prompt)) {
    const style2d: GameStyle2d = /pixel|8-bit|16-bit|retro/i.test(prompt) ? "pixel" : /vector|flat|minimal|neon|geometric/i.test(prompt) ? "vector" : "painted";
    return { dimension: "2d", style2d };
  }
  return { dimension: "3d" };
}
/** Sprite art for 2D games: characters on a transparent background and parallax layers. */
export const gameSpriteSchema = z.object({
  id: z.string().regex(/^[a-z][a-z0-9-]{1,30}$/),
  /** English visual description of exactly one subject. */
  subject: z.string().trim().min(3).max(240),
  /** hero/enemy/boss/prop = cut-out sprite; far = opaque sky/landscape layer; mid = keyed mid-ground layer. */
  kind: z.enum(["hero", "enemy", "boss", "prop", "far", "mid"]),
  /**
   * Phase 82: humanoid archetype for the animated (3D-rendered) pipeline. "none" = not a humanoid
   * (beasts, serpents, props) → stays a cut-out puppet. Omitted = inferred from the subject.
   */
  rig: z.enum(["armed", "unarmed", "undead", "none"]).optional(),
});
export type GameSprite = z.infer<typeof gameSpriteSchema>;
export const MAX_GAME_SPRITES = 6;
/** Style words shared by every 2D image so the sprites and backgrounds match. */
export function style2dPrompt(style: GameStyle2d): string {
  switch (style) {
    case "pixel": return "detailed 16-bit pixel art, crisp hard-edged pixels, limited cohesive palette, no anti-aliasing, no blur, retro console sprite quality";
    case "vector": return "clean flat vector game art, bold simple shapes, crisp outlines, smooth subtle gradients, modern premium mobile game style";
    default: return "hand-painted 2D game art, painterly digital illustration, rich brush texture, dramatic rim light, premium indie metroidvania quality";
  }
}
/**
 * Phase 99: one genre-aware tileable surface for 2D games so the playfield is never a flat fill
 * (QA reviews kept flagging "flat road plane" / "empty flat areas"). Space shooters use the starfield.
 */
export type Surface2dUse = "track" | "ground" | "floor" | "board";
export function surface2dFor(prompt: string, textures: string[] = []): { subject: string; use: Surface2dUse } | null {
  const text = prompt.toLowerCase();
  const world = (textures[0] ?? "").trim();
  if (/\b(shmup|shoot.?em.?up|bullet hell|space shooter|starship|spaceship|asteroid)/i.test(text)) return null;
  if (/\b(kart|racer|racing|race track|circuit|drift|mode.?7|f-zero)/i.test(text)) {
    return { use: "track", subject: `top-down race track asphalt with fine grain, subtle tyre marks and small cracks${world ? `, set in a world of ${world}` : ""}` };
  }
  if (/\b(match.?3|match three|puzzle|jewel|gem|tile.?match|sliding|tetris|block puzzle)/i.test(text)) {
    return { use: "board", subject: `ornate game board backdrop surface, softly lit carved panel${world ? ` of ${world}` : ""}, low contrast so pieces read on top` };
  }
  if (/\b(top.?down|twin.?stick|dungeon|roguelike|arena|tower defen[cs]e|zelda|bird.?s.?eye)/i.test(text)) {
    return { use: "floor", subject: `top-down floor of ${world || "weathered stone tiles with moss in the cracks"}` };
  }
  return { use: "ground", subject: `side-view platform ground material: ${world || "weathered rough stone with moss"}` };
}
export const gameArtPlanSchema = z.object({
  /** English subjects for 4 tileable materials (ground, walls/rock, wood/organic, accent). */
  textures: z.array(z.string().trim().min(3).max(120)).min(1).max(6),
  /** English prompt for one title-screen key art image (no text in the image). */
  keyArt: z.string().trim().min(10).max(600),
  zones: z.array(gameZoneSchema).max(6).default([]),
  /** One-line English descriptions of the hero and enemy silhouettes. */
  characters: z.array(z.string().trim().min(3).max(160)).max(8).default([]),
  mood: z.string().trim().max(200).default(""),
  displayFont: z.string().optional(),
  bodyFont: z.string().optional(),
  /** Phase 79: which engine (2D games skip PBR textures and get sprites + parallax instead). */
  dimension: z.enum(["2d", "3d"]).default("3d"),
  style2d: gameStyle2dSchema.optional(),
  sprites: z.array(gameSpriteSchema).max(10).default([]),
});
export type GameArtPlan = z.infer<typeof gameArtPlanSchema>;
export type GameZone = z.infer<typeof gameZoneSchema>;

/** Themed material sets, picked by keywords when the planner model is unavailable. */
const THEMES: Array<{ re: RegExp; textures: string[]; preset: LightingPresetName; mood: string }> = [
  { re: /norse|viking|edda|yggdrasil|rune|rún|odin|óðin|jötun|draugr|valh/i, textures: ["wet dark stone slabs with moss in the cracks", "ancient gnarled tree bark with deep grooves", "weathered carved oak planks with knotwork", "packed snow with blue ice cracks"], preset: "mist", mood: "dark Nordic folklore, mist, ember light, moss and wet stone" },
  { re: /höfn|harbor|harbour|container|port|dock|ship|tanker/i, textures: ["wet cracked harbor concrete with painted markings", "rusted corrugated container steel", "oil-stained dark asphalt with puddles", "weathered painted steel plates"], preset: "sunset", mood: "industrial harbor at dusk, sodium lights, wet surfaces" },
  { re: /forest|skóg|jungle|wood|druid|elf/i, textures: ["mossy forest floor with roots and fallen leaves", "rough pine bark", "lichen-covered granite", "weathered wooden planks"], preset: "overcast", mood: "deep forest, god rays, damp air" },
  { re: /desert|sand|eyðimörk|dune|egypt/i, textures: ["wind-rippled desert sand", "sun-bleached sandstone blocks", "cracked dry clay", "weathered cedar wood"], preset: "noon", mood: "harsh sun, heat haze" },
  { re: /snow|ice|frost|arctic|glacier|snjó|jökul/i, textures: ["packed snow with footprints", "blue glacier ice with cracks", "frost-covered dark basalt", "weathered grey driftwood"], preset: "aurora", mood: "polar night, aurora, cold rim light" },
  { re: /lava|volcan|fire|hell|inferno|eld|surt/i, textures: ["cooled black lava rock with glowing cracks", "charred volcanic basalt", "ash-covered ground", "scorched iron plates"], preset: "ember", mood: "volcanic glow, smoke, embers" },
  { re: /space|sci-?fi|cyber|neon|robot|mars|station|geim/i, textures: ["worn sci-fi metal floor panels with grime", "brushed steel wall plates with rivets", "rusty red regolith", "dark rubberized deck plating"], preset: "night", mood: "hard sci-fi, neon accents, volumetric haze" },
  { re: /city|street|urban|borg|götu/i, textures: ["wet city asphalt with painted markings", "weathered red brick wall", "cracked concrete sidewalk", "rusted metal grating"], preset: "night", mood: "rain-soaked city night, neon reflections" },
];
const GENERIC = { textures: ["weathered rough stone ground", "dark eroded rock face", "worn wooden planks", "aged iron plates"], preset: "overcast" as LightingPresetName, mood: "atmospheric, moody, cinematic" };

/** Zone hints from the prompt (e.g. "Night 1–3: roots above misty black water"). */
function zonesFromPrompt(prompt: string): GameZone[] {
  const zones: GameZone[] = [];
  const pick = (text: string): LightingPresetName =>
    /aurora|snow|frost|ice|polar/i.test(text) ? "aurora"
      : /burn|fire|lava|ember|flame|crown/i.test(text) ? "ember"
        : /mist|fog|swamp|niflheim|black water|bioluminescen|cave|underworld/i.test(text) ? "mist"
          : /sunset|dusk/i.test(text) ? "sunset"
            : /night|moon/i.test(text) ? "night" : "overcast";
  for (const line of prompt.split(/(?<=\.)\s+|\n/)) {
    const match = line.match(/^(?:\s*)((?:night|level|stage|wave|act|zone|chapter|world)s?\s*\d+\s*[–-]\s*\d+|(?:night|level|stage|act|zone|chapter|world)\s*\d+)\s*[:–-]\s*(.+)$/i);
    if (!match) continue;
    zones.push({ name: match[1].trim().slice(0, 60), preset: pick(match[2]), mood: match[2].trim().slice(0, 200) });
    if (zones.length >= 6) break;
  }
  return zones;
}

export function fallbackGameArtPlan(prompt: string): GameArtPlan {
  const theme = THEMES.find(entry => entry.re.test(prompt)) ?? GENERIC;
  const zones = zonesFromPrompt(prompt);
  const look = detectGameLook(prompt);
  return gameArtPlanSchema.parse({
    dimension: look.dimension,
    ...(look.dimension === "2d" ? { style2d: look.style2d ?? "painted", sprites: fallbackSprites(prompt) } : {}),
    textures: theme.textures,
    keyArt: `Cinematic video game key art, ${theme.mood}. ${prompt.replace(/\s+/g, " ").slice(0, 380)}`.slice(0, 600),
    zones: zones.length ? zones : [{ name: "World", preset: theme.preset, mood: theme.mood }],
    characters: [],
    mood: theme.mood,
  });
}

/** The playable hero: the planner's first character, the brief's "the player is …", else the brief. */
function heroSubject(prompt: string, characters: string[] = []): string {
  const named = characters.find(character => character.trim().length >= 8);
  if (named) return `${named.trim().slice(0, 220)}, full body side view`;
  const clean = prompt.replace(/Visual look:[^\n]*/i, "").replace(/\s+/g, " ");
  const player = /(?:the player is|you play as|play as|player character is|the hero is)\s+([^.]{6,180})/i.exec(clean);
  if (player) return `${player[1].replace(/["“”]/g, "").trim()}, the playable hero, full body side view`;
  return `the main playable hero character of this game: ${clean.trim().slice(0, 170)}`;
}
function fallbackSprites(prompt: string, characters: string[] = []): GameSprite[] {
  const brief = prompt.replace(/Visual look:[^\n]*/i, "").replace(/\s+/g, " ").trim().slice(0, 170);
  return [
    { id: "hero", kind: "hero", subject: heroSubject(prompt, characters) },
    { id: "enemy", kind: "enemy", subject: `the most common enemy creature of this game: ${brief}` },
    { id: "far", kind: "far", subject: `distant sky and landscape of the game world: ${brief}` },
    { id: "mid", kind: "mid", subject: `mid-ground silhouettes (trees, rocks, ruins) of the game world: ${brief}` },
  ];
}
/** 2D plans keep at most one far + one mid layer and MAX_GAME_SPRITES images in total (hero first). */
function clampSprites(sprites: GameSprite[]): GameSprite[] {
  const seen = new Set<string>();
  const unique = sprites.filter(sprite => !seen.has(sprite.id) && seen.add(sprite.id));
  const far = unique.find(sprite => sprite.kind === "far");
  const mid = unique.find(sprite => sprite.kind === "mid");
  const order = { hero: 0, boss: 1, enemy: 2, prop: 3, far: 9, mid: 9 } as const;
  const cutouts = unique.filter(sprite => sprite.kind !== "far" && sprite.kind !== "mid").sort((a, b) => order[a.kind] - order[b.kind]);
  const layers = [far, mid].filter((sprite): sprite is GameSprite => Boolean(sprite));
  return [...cutouts.slice(0, MAX_GAME_SPRITES - layers.length), ...layers];
}
/** The dimension always follows the brief (look line / keywords); the planner fills in the art. */
function finalizeDimension(plan: GameArtPlan, prompt: string, fallback: GameArtPlan): GameArtPlan {
  const look = detectGameLook(prompt);
  if (look.dimension === "3d") return { ...plan, dimension: "3d", sprites: [] };
  const sprites = clampSprites(plan.sprites.length ? plan.sprites : fallback.sprites);
  const withLayers = sprites.some(sprite => sprite.kind === "hero") ? sprites : clampSprites([{ id: "hero", kind: "hero", subject: heroSubject(prompt, plan.characters) }, ...sprites]);
  return { ...plan, dimension: "2d", style2d: look.style2d && /Visual look:/i.test(prompt) ? look.style2d : plan.style2d ?? look.style2d ?? "painted", sprites: withLayers };
}
/** Keeps a planner reply within the schema; falls back per field. */
export function normalizeGameArtPlan(value: unknown, prompt: string): GameArtPlan {
  const fallback = fallbackGameArtPlan(prompt);
  const parsed = gameArtPlanSchema.safeParse(value);
  if (parsed.success) {
    return finalizeDimension({
      ...parsed.data,
      textures: parsed.data.textures.slice(0, 4),
      zones: parsed.data.zones.length ? parsed.data.zones : fallback.zones,
    }, prompt, fallback);
  }
  const dict = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const textures = Array.isArray(dict.textures) ? dict.textures.filter((t): t is string => typeof t === "string" && t.trim().length >= 3).map(t => t.slice(0, 120)).slice(0, 4) : [];
  const zones = Array.isArray(dict.zones) ? dict.zones.map(zone => gameZoneSchema.safeParse(zone)).filter(r => r.success).map(r => r.data) : [];
  const sprites = Array.isArray(dict.sprites) ? dict.sprites.map(sprite => gameSpriteSchema.safeParse(sprite)).filter(r => r.success).map(r => r.data) : [];
  const style = gameStyle2dSchema.safeParse(dict.style2d);
  return finalizeDimension({
    ...fallback,
    ...(style.success ? { style2d: style.data } : {}),
    sprites,
    textures: textures.length ? textures : fallback.textures,
    keyArt: typeof dict.keyArt === "string" && dict.keyArt.trim().length >= 10 ? dict.keyArt.trim().slice(0, 600) : fallback.keyArt,
    zones: zones.length ? zones.slice(0, 6) : fallback.zones,
    mood: typeof dict.mood === "string" ? dict.mood.slice(0, 200) : fallback.mood,
  }, prompt, fallback);
}

type SpecShape = {
  name: string;
  pages: Array<{ id: string; title: string; path: string; layout: "dashboard" | "table" | "form" | "detail" | "empty" | "landing"; entityId?: string; sections?: unknown[] }>;
  navigation: unknown[];
  entities: Array<{ fields: Array<{ type: string }> }>;
  designSystem: { locale: string; market: string; game?: boolean; components: string[] };
};

/**
 * A game is ONE full-screen page: no navigation, no sign-in/"my runs"/"lore" pages, English UI, and
 * at most one leaderboard entity (the first with a number field). Website components are dropped so
 * the code model does not build a navbar/footer shell around the canvas.
 */
export function normalizeGameSpec<T extends SpecShape>(spec: T): T {
  const leaderboard = spec.entities.find(entity => entity.fields.some(field => field.type === "number"));
  return {
    ...spec,
    pages: [{ id: "game", title: spec.name.slice(0, 80) || "Game", path: "/", layout: "landing" }],
    navigation: [],
    entities: leaderboard ? [leaderboard] : [],
    designSystem: { ...spec.designSystem, game: true, locale: "en-US", components: ["hero", "button", "modal"] },
  } as T;
}
