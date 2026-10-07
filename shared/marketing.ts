import { z } from "zod";

/**
 * Marketing kit (Phase 27): channel-exact creatives built from one campaign.
 *
 * AI only produces text-free base photographs ("masters"), one per aspect family.
 * Icelandic copy, logo, CTA, colours and type are composited deterministically on
 * the server so letters are always correct and every export matches the channel spec.
 */

export type MasterFamily = "portrait" | "tall" | "wide";
export const MASTER_FAMILIES: MasterFamily[] = ["portrait", "tall", "wide"];
export const MASTER_FAMILY_LABELS: Record<MasterFamily, { label: string; ratio: string; hint: string }> = {
  portrait: { label: "Lóðrétt", ratio: "4:5", hint: "Færslur, ferningar og display-kassar" },
  tall: { label: "Há", ratio: "9:16", hint: "Stories, Reels og skýjakljúfar" },
  wide: { label: "Breið", ratio: "16:9", hint: "Hlekkir, vefur, póstur og borðar" },
};

export type ChannelGroup = "social" | "display" | "web";
export const CHANNEL_GROUP_LABELS: Record<ChannelGroup, string> = {
  social: "Samfélagsmiðlar",
  display: "Google Display",
  web: "Vefur og fréttabréf",
};

export type SafeInsets = { top: number; right: number; bottom: number; left: number };
export type MarketingFormat = {
  id: string;
  group: ChannelGroup;
  label: string;
  channel: string;
  width: number;
  height: number;
  family: MasterFamily;
  /** Fractions of height/width where text and logo must not be placed. */
  safe: SafeInsets;
  /** Upload limit enforced by the channel (Google uploaded display ads: 150 KB). */
  maxBytes?: number;
};

const EDGE: SafeInsets = { top: 0.05, right: 0.05, bottom: 0.05, left: 0.05 };
const STORY: SafeInsets = { top: 0.14, right: 0.06, bottom: 0.35, left: 0.06 };
const BANNER: SafeInsets = { top: 0.04, right: 0.03, bottom: 0.04, left: 0.03 };
const GOOGLE_MAX_BYTES = 150 * 1024;

export const MARKETING_FORMATS: MarketingFormat[] = [
  { id: "meta-feed", group: "social", label: "Færsla 4:5", channel: "Instagram og Facebook", width: 1080, height: 1350, family: "portrait", safe: EDGE },
  { id: "meta-square", group: "social", label: "Ferningur 1:1", channel: "Instagram, Facebook og LinkedIn", width: 1080, height: 1080, family: "portrait", safe: EDGE },
  { id: "meta-story", group: "social", label: "Story og Reels 9:16", channel: "Instagram og Facebook", width: 1080, height: 1920, family: "tall", safe: STORY },
  { id: "link-share", group: "social", label: "Hlekkur 1,91:1", channel: "Facebook, LinkedIn og vefdeiling", width: 1200, height: 628, family: "wide", safe: EDGE },
  { id: "x-post", group: "social", label: "X færsla 16:9", channel: "X", width: 1600, height: 900, family: "wide", safe: EDGE },
  { id: "gdn-300x250", group: "display", label: "Kassi 300×250", channel: "Google Display", width: 300, height: 250, family: "portrait", safe: BANNER, maxBytes: GOOGLE_MAX_BYTES },
  { id: "gdn-336x280", group: "display", label: "Stór kassi 336×280", channel: "Google Display", width: 336, height: 280, family: "portrait", safe: BANNER, maxBytes: GOOGLE_MAX_BYTES },
  { id: "gdn-300x600", group: "display", label: "Hálf síða 300×600", channel: "Google Display", width: 300, height: 600, family: "tall", safe: BANNER, maxBytes: GOOGLE_MAX_BYTES },
  { id: "gdn-160x600", group: "display", label: "Skýjakljúfur 160×600", channel: "Google Display", width: 160, height: 600, family: "tall", safe: BANNER, maxBytes: GOOGLE_MAX_BYTES },
  { id: "gdn-728x90", group: "display", label: "Borði 728×90", channel: "Google Display", width: 728, height: 90, family: "wide", safe: BANNER, maxBytes: GOOGLE_MAX_BYTES },
  { id: "gdn-970x250", group: "display", label: "Auglýsingaskilti 970×250", channel: "Google Display", width: 970, height: 250, family: "wide", safe: BANNER, maxBytes: GOOGLE_MAX_BYTES },
  { id: "gdn-320x100", group: "display", label: "Farsímaborði 320×100", channel: "Google Display", width: 320, height: 100, family: "wide", safe: BANNER, maxBytes: GOOGLE_MAX_BYTES },
  { id: "gdn-320x50", group: "display", label: "Farsímaborði 320×50", channel: "Google Display", width: 320, height: 50, family: "wide", safe: BANNER, maxBytes: GOOGLE_MAX_BYTES },
  { id: "web-hero", group: "web", label: "Forsíðumynd 1920×1080", channel: "Vefsíða", width: 1920, height: 1080, family: "wide", safe: EDGE },
  { id: "email-header", group: "web", label: "Haus fréttabréfs 1200×400", channel: "Tölvupóstur", width: 1200, height: 400, family: "wide", safe: EDGE },
];
export const MARKETING_FORMAT_IDS = MARKETING_FORMATS.map(format => format.id) as [string, ...string[]];
export const marketingFormatIdSchema = z.enum(MARKETING_FORMAT_IDS);

export function marketingFormat(id: string): MarketingFormat {
  const format = MARKETING_FORMATS.find(item => item.id === id);
  if (!format) throw new Error(`Unknown marketing format: ${id}`);
  return format;
}

/** Small or strip-shaped placements use the compact banner layouts regardless of the campaign layout. */
export function isBannerFormat(format: Pick<MarketingFormat, "width" | "height">) {
  return format.height <= 120 || format.width <= 400;
}

export type MarketingLayoutId = "overlay" | "panel" | "editorial" | "statement";
export const MARKETING_LAYOUTS: Array<{ id: MarketingLayoutId; label: string; description: string }> = [
  { id: "overlay", label: "Yfirlag", description: "Mynd yfir allan flötinn og texti neðst á mjúkum litatóni." },
  { id: "panel", label: "Litaspjald", description: "Mynd og vörumerkjalitur hlið við hlið; textinn er alltaf skýr." },
  { id: "editorial", label: "Ritstjórn", description: "Ljós pappírsgrunnur, innrömmuð mynd og serif-fyrirsögn." },
  { id: "statement", label: "Yfirlýsing", description: "Dökkt yfirlag og stór miðjuð fyrirsögn." },
];
export const marketingLayoutIdSchema = z.enum(["overlay", "panel", "editorial", "statement"]);

export type FontPairingId = "editorial" | "modern" | "bold";
export type FontPairing = { id: FontPairingId; label: string; display: string; body: string; strong: string; displayUppercase: boolean; displayTracking: number };
export const FONT_PAIRINGS: FontPairing[] = [
  { id: "editorial", label: "Ritstjórn — Fraunces og Manrope", display: "Amplify Fraunces 600", body: "Amplify Manrope 500", strong: "Amplify Manrope 700", displayUppercase: false, displayTracking: -0.01 },
  { id: "modern", label: "Nútími — Manrope", display: "Amplify Manrope 800", body: "Amplify Manrope 500", strong: "Amplify Manrope 700", displayUppercase: false, displayTracking: -0.02 },
  { id: "bold", label: "Kraftur — Archivo Condensed", display: "Amplify Archivo Condensed 800", body: "Amplify Archivo 500", strong: "Amplify Manrope 800", displayUppercase: true, displayTracking: 0 },
];
export const fontPairingIdSchema = z.enum(["editorial", "modern", "bold"]);
export function fontPairing(id: FontPairingId) {
  return FONT_PAIRINGS.find(pairing => pairing.id === id) ?? FONT_PAIRINGS[0];
}

/** Character limits follow what each channel shows without truncation. */
export const COPY_LIMITS = {
  headline: 40,
  subline: 90,
  cta: 20,
  primaryText: 125,
  shortHeadline: 30,
  description: 90,
  emailSubject: 50,
  preheader: 90,
} as const;
export type CopyField = keyof typeof COPY_LIMITS;
export const COPY_FIELD_LABELS: Record<CopyField, { label: string; where: string }> = {
  headline: { label: "Fyrirsögn á mynd", where: "Allar myndir" },
  subline: { label: "Undirtexti á mynd", where: "Stærri snið" },
  cta: { label: "Hnappur (CTA)", where: "Allar myndir" },
  primaryText: { label: "Meginmál færslu", where: "Meta-auglýsing, sýnilegt án „Sjá meira“" },
  shortHeadline: { label: "Stutt fyrirsögn", where: "Google Ads (≤30 stafir)" },
  description: { label: "Lýsing", where: "Google Ads og Meta" },
  emailSubject: { label: "Efnislína", where: "Fréttabréf" },
  preheader: { label: "Forskoðunartexti", where: "Fréttabréf" },
};

const text = (max: number) => z.string().trim().max(max);
export const marketingCopySchema = z.object({
  headline: text(COPY_LIMITS.headline).min(1),
  headlineOptions: z.array(text(COPY_LIMITS.headline).min(1)).max(3).default([]),
  subline: text(COPY_LIMITS.subline).default(""),
  cta: text(COPY_LIMITS.cta).min(1),
  primaryText: text(COPY_LIMITS.primaryText).default(""),
  shortHeadline: text(COPY_LIMITS.shortHeadline).default(""),
  description: text(COPY_LIMITS.description).default(""),
  emailSubject: text(COPY_LIMITS.emailSubject).default(""),
  preheader: text(COPY_LIMITS.preheader).default(""),
});
export type MarketingCopy = z.infer<typeof marketingCopySchema>;

export const MARKETING_GOALS = [
  { id: "awareness", label: "Vekja athygli á vörumerkinu" },
  { id: "traffic", label: "Fá heimsóknir á vefinn" },
  { id: "sales", label: "Selja vöru eða þjónustu" },
  { id: "leads", label: "Fá fyrirspurnir eða skráningar" },
  { id: "event", label: "Kynna viðburð" },
] as const;
export const MARKETING_TONES = [
  { id: "warm", label: "Hlýlegur" },
  { id: "professional", label: "Fagmannlegur" },
  { id: "playful", label: "Léttur og leikandi" },
  { id: "bold", label: "Djarfur" },
] as const;
export const marketingBriefSchema = z.object({
  goal: z.enum(["awareness", "traffic", "sales", "leads", "event"]).default("traffic"),
  offer: text(240).default(""),
  audience: text(160).default(""),
  tone: z.enum(["warm", "professional", "playful", "bold"]).default("warm"),
  mustInclude: text(160).default(""),
  website: text(80).default(""),
  /** What the photo should show; filled by the copy step when empty, editable by the user. */
  imageDirection: text(400).default(""),
});
export type MarketingBrief = z.infer<typeof marketingBriefSchema>;

const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Litur verður að vera á forminu #RRGGBB");
export const marketingBrandSchema = z.object({
  background: hexColor,
  ink: hexColor,
  accent: hexColor,
  fontPairing: fontPairingIdSchema.default("editorial"),
  wordmark: text(40).default(""),
  logo: z.object({ key: z.string().min(1).max(300), width: z.number().int().positive(), height: z.number().int().positive() }).nullable().default(null),
});
export type MarketingBrand = z.infer<typeof marketingBrandSchema>;

export const imageSourceSchema = z.enum(["ai", "upload", "kit"]);
export const marketingImageSchema = z.object({
  key: z.string().min(1).max(300),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  source: imageSourceSchema,
  model: z.string().max(120).optional(),
  costUsd: z.number().nonnegative().optional(),
  /** Vertical focus for cover crops: 0 = keep the top, 1 = keep the bottom. */
  focusY: z.number().min(0).max(1).default(0.5),
  prompt: z.string().max(2000).optional(),
});
export type MarketingImage = z.infer<typeof marketingImageSchema>;
export const marketingVisualsSchema = z.object({
  portrait: marketingImageSchema.nullable().default(null),
  tall: marketingImageSchema.nullable().default(null),
  wide: marketingImageSchema.nullable().default(null),
});
export type MarketingVisuals = z.infer<typeof marketingVisualsSchema>;

export const MARKETING_COPY_COST_CREDITS = 2;
export const MARKETING_IMAGE_COST_CREDITS = 8;
export type ImageQuality = "standard" | "fast";
export const IMAGE_QUALITY_LABELS: Record<ImageQuality, { label: string; hint: string }> = {
  standard: { label: "Vönduð", hint: "Besta myndbygging og rými fyrir texta · um 40 sek." },
  fast: { label: "Hraðvirk", hint: "Mikil upplausn · um 20 sek." },
};

/** Which master a format should use, in order of preference. */
export function masterPreference(family: MasterFamily): MasterFamily[] {
  if (family === "tall") return ["tall", "portrait", "wide"];
  if (family === "wide") return ["wide", "portrait", "tall"];
  return ["portrait", "tall", "wide"];
}

export function pickMaster(visuals: MarketingVisuals, family: MasterFamily): { family: MasterFamily; image: MarketingImage } | null {
  for (const candidate of masterPreference(family)) {
    const image = visuals[candidate];
    if (image) return { family: candidate, image };
  }
  return null;
}

/** Masters the selected formats would benefit from (used to suggest what to generate). */
export function mastersNeeded(formatIds: string[]): MasterFamily[] {
  const needed = new Set(formatIds.map(id => marketingFormat(id).family));
  return MASTER_FAMILIES.filter(family => needed.has(family));
}

// ---- Colour and contrast (WCAG 2.x) ---------------------------------------------

export function hexToRgb(hex: string): [number, number, number] {
  const value = hex.replace("#", "");
  return [0, 2, 4].map(i => parseInt(value.slice(i, i + 2), 16)) as [number, number, number];
}
export function rgbToHex([r, g, b]: [number, number, number]) {
  return `#${[r, g, b].map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("")}`;
}
function channel(v: number) {
  const s = v / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}
export function luminance([r, g, b]: [number, number, number]) {
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}
export function contrastRatio(a: number, b: number) {
  const [hi, lo] = a > b ? [a, b] : [b, a];
  return (hi + 0.05) / (lo + 0.05);
}
export function contrastBetween(hexA: string, hexB: string) {
  return contrastRatio(luminance(hexToRgb(hexA)), luminance(hexToRgb(hexB)));
}
export function mix(a: [number, number, number], b: [number, number, number], t: number): [number, number, number] {
  return [0, 1, 2].map(i => a[i] * (1 - t) + b[i] * t) as [number, number, number];
}
/** Picks the most legible of the candidates against a solid background colour. */
export function bestTextColor(backgroundHex: string, candidates: string[]) {
  return candidates.reduce((best, candidate) => (contrastBetween(candidate, backgroundHex) > contrastBetween(best, backgroundHex) ? candidate : best), candidates[0]);
}
export const WHITE = "#ffffff";
export const NEAR_BLACK = "#14130f";
export const PAPER = "#f3efe6";
export const MIN_TEXT_CONTRAST = 4.5;

export function defaultBrandFromPalette(palette: string[], projectName: string): MarketingBrand {
  const valid = palette.filter(color => /^#[0-9a-fA-F]{6}$/.test(color));
  const sorted = [...valid].sort((a, b) => luminance(hexToRgb(a)) - luminance(hexToRgb(b)));
  const background = sorted[0] ?? "#1d2419";
  const accentCandidates = valid.filter(color => color !== background);
  const accent = accentCandidates.sort((a, b) => contrastBetween(b, background) - contrastBetween(a, background))[0] ?? "#d7e76f";
  return marketingBrandSchema.parse({
    background,
    ink: bestTextColor(background, [WHITE, NEAR_BLACK, PAPER]),
    accent,
    fontPairing: "editorial",
    wordmark: projectName.slice(0, 40),
    logo: null,
  });
}

/** Plain-text bundle of all channel copy, included in exports so ads can be pasted straight in. */
export function copySheet(copy: MarketingCopy, campaignName: string) {
  const line = (label: string, value: string, limit: number) => `${label} (${value.length}/${limit}):\n${value || "—"}\n`;
  return [
    `Herferð: ${campaignName}`,
    "",
    line("Fyrirsögn á mynd", copy.headline, COPY_LIMITS.headline),
    line("Undirtexti", copy.subline, COPY_LIMITS.subline),
    line("Hnappur", copy.cta, COPY_LIMITS.cta),
    "— Meta (Facebook og Instagram) —",
    line("Meginmál", copy.primaryText, COPY_LIMITS.primaryText),
    line("Fyrirsögn", copy.headline, COPY_LIMITS.headline),
    line("Lýsing", copy.description, COPY_LIMITS.description),
    "— Google Ads —",
    line("Stutt fyrirsögn", copy.shortHeadline, COPY_LIMITS.shortHeadline),
    ...copy.headlineOptions.map((option, index) => line(`Fyrirsögn ${index + 1}`, option, COPY_LIMITS.headline)),
    line("Lýsing", copy.description, COPY_LIMITS.description),
    "— Fréttabréf —",
    line("Efnislína", copy.emailSubject, COPY_LIMITS.emailSubject),
    line("Forskoðunartexti", copy.preheader, COPY_LIMITS.preheader),
  ].join("\n");
}

export function exportFileName(campaignName: string, format: MarketingFormat, extension = "jpg") {
  const slug = campaignName.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/þ/g, "th").replace(/ð/g, "d").replace(/æ/g, "ae").replace(/ö/g, "o").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "herferd";
  return `${slug}-${format.id}-${format.width}x${format.height}.${extension}`;
}
