import { parse } from "yaml";
import {
  DESIGN_SKILLS,
  customDesignSchema,
  type CustomDesign,
  type DesignRadius,
  type DesignSkillId,
} from "../shared/designSkills";
import { runtimeFont } from "../shared/runtimeFonts";
import { bestTextColor, contrastBetween, hexToRgb, luminance, mix, rgbToHex } from "../shared/marketing";

/**
 * Imports a DESIGN.md (Google Labs format: YAML front matter tokens + markdown prose) as an
 * Amplify custom design. Untrusted input: size-capped, alias-capped YAML, only hex colours and
 * allow-listed fonts survive, and prose is stripped of builder output tags before it reaches a prompt.
 */
export const DESIGN_MD_MAX_CHARS = 60_000;
const FRONT_MATTER_MAX_CHARS = 20_000;
const PROSE_MAX_CHARS = 6_000;

export class DesignMdError extends Error {}

const importLimit = new Map<string, { windowStart: number; count: number }>();
const IMPORT_WINDOW_MS = 60_000;
const IMPORT_MAX = 10;
export function enforceDesignImportRateLimit(identity: string, now = Date.now()) {
  const current = importLimit.get(identity);
  if (!current || now - current.windowStart >= IMPORT_WINDOW_MS) {
    importLimit.set(identity, { windowStart: now, count: 1 });
    return;
  }
  if (current.count >= IMPORT_MAX) throw new DesignMdError("Þú hefur náð hámarki á innflutningi í bili. Prófaðu aftur eftir smástund.");
  current.count += 1;
}

type Dict = Record<string, unknown>;
const isDict = (value: unknown): value is Dict => Boolean(value) && typeof value === "object" && !Array.isArray(value);

export function normalizeHex(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const match = value.trim().match(/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/);
  if (!match) return null;
  let hex = match[1];
  if (hex.length === 3) hex = hex.split("").map(c => c + c).join("");
  return `#${hex.slice(0, 6).toLowerCase()}`;
}

function saturation(hex: string) {
  const [r, g, b] = hexToRgb(hex).map(v => v / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const lightness = (max + min) / 2;
  if (max === min) return 0;
  return lightness > 0.5 ? (max - min) / (2 - max - min) : (max - min) / (max + min);
}

function hue(hex: string) {
  const [r, g, b] = hexToRgb(hex).map(v => v / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max === min) return 0;
  const d = max - min;
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (h * 60 + 360) % 360;
}

const blend = (a: string, b: string, t: number) => rgbToHex(mix(hexToRgb(a), hexToRgb(b), t));

function pickColor(colors: Record<string, string>, keys: string[]) {
  for (const key of keys) if (colors[key]) return colors[key];
  return null;
}

const SERIF_HINTS = ["serif", "georgia", "times", "garamond", "playfair", "lora", "merriweather", "baskerville", "caslon", "tiempos", "sectra", "canela", "newsreader", "fraunces", "cormorant", "young serif", "instrument serif", "dm serif", "libre", "spectral", "source serif", "bodoni", "didot"];
const MONO_HINTS = ["mono", "code", "courier", "menlo", "consolas", "monaco", "fira code", "jetbrains", "plex mono"];
const CONDENSED_HINTS = ["anton", "bebas", "oswald", "league gothic", "impact", "condensed", "compressed"];
const ROUNDED_HINTS = ["nunito", "quicksand", "varela", "rounded", "poppins", "comfortaa"];

/** Maps any font family to the closest allow-listed runtime font. */
export function mapFontFamily(family: unknown, role: "display" | "body" | "mono"): { family: string; substituted: string | null } {
  const raw = typeof family === "string" ? family.split(",")[0].replace(/["']/g, "").trim().slice(0, 80) : "";
  const direct = raw ? runtimeFont(raw) : undefined;
  if (direct) return { family: direct.family, substituted: null };
  const lower = raw.toLowerCase();
  let chosen: string;
  if (role === "mono" || MONO_HINTS.some(hint => lower.includes(hint))) chosen = "JetBrains Mono";
  else if (SERIF_HINTS.some(hint => lower.includes(hint)) && !lower.includes("sans")) chosen = "Fraunces";
  else if (CONDENSED_HINTS.some(hint => lower.includes(hint))) chosen = role === "display" ? "Anton" : "Archivo";
  else if (ROUNDED_HINTS.some(hint => lower.includes(hint))) chosen = "Nunito";
  else chosen = role === "display" ? "Hanken Grotesk" : "Manrope";
  return { family: chosen, substituted: raw || null };
}

function typographyFamily(typography: Dict, prefixes: string[]): unknown {
  for (const prefix of prefixes) {
    for (const [key, value] of Object.entries(typography)) {
      if (key.toLowerCase().startsWith(prefix) && isDict(value) && typeof value.fontFamily === "string") return value.fontFamily;
    }
  }
  return undefined;
}

function toPx(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value !== "string") return null;
  const match = value.trim().match(/^(\d+(?:\.\d+)?)(px|rem|em)?$/);
  if (!match) return null;
  const n = Number(match[1]);
  return match[2] === "rem" || match[2] === "em" ? n * 16 : n;
}

export function radiusFromTokens(rounded: unknown): DesignRadius {
  if (!isDict(rounded)) return "soft";
  const px = toPx(rounded.md ?? rounded.DEFAULT ?? rounded.base ?? rounded.sm ?? Object.values(rounded)[0]);
  if (px === null) return "soft";
  if (px <= 2) return "sharp";
  if (px <= 12) return "soft";
  return "round";
}

function sectionText(body: string, names: string[]): string {
  const lines = body.split("\n");
  for (let i = 0; i < lines.length; i += 1) {
    const heading = lines[i].match(/^#{1,3}\s+(.+?)\s*$/);
    if (!heading) continue;
    const title = heading[1].toLowerCase();
    if (!names.some(name => title.includes(name))) continue;
    const collected: string[] = [];
    for (let j = i + 1; j < lines.length && !/^#{1,3}\s+/.test(lines[j]); j += 1) collected.push(lines[j]);
    const text = collected.join("\n").trim();
    if (text) return text;
  }
  return "";
}

/** Prose can reach a model prompt: remove builder protocol tags, HTML and excess blank lines. */
export function sanitizeDesignProse(body: string): string {
  return body
    .replace(/<\/?(file|plan|design-md|script|style|iframe)[^>]*>/gi, "")
    .replace(/<[^>]{1,200}>/g, "")
    .replace(/\r\n?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, PROSE_MAX_CHARS);
}

function closestSkill(input: { mode: "light" | "dark"; radius: DesignRadius; accent: string; displayFont: string }): DesignSkillId {
  const accentHue = hue(input.accent);
  let best: { id: DesignSkillId; score: number } = { id: DESIGN_SKILLS[0].id, score: -Infinity };
  for (const skill of DESIGN_SKILLS) {
    const hueDistance = Math.min(Math.abs(hue(skill.tokens.accent) - accentHue), 360 - Math.abs(hue(skill.tokens.accent) - accentHue));
    const sameCategory = runtimeFont(skill.fonts.display)?.category === runtimeFont(input.displayFont)?.category;
    const score = (skill.mode === input.mode ? 3 : 0) + (skill.radius === input.radius ? 1.5 : 0) + (sameCategory ? 1.5 : 0) - hueDistance / 60;
    if (score > best.score) best = { id: skill.id, score };
  }
  return best.id;
}

export function parseDesignMd(markdown: string): { design: CustomDesign; notes: string[] } {
  if (markdown.length > DESIGN_MD_MAX_CHARS) throw new DesignMdError("DESIGN.md skráin er of stór (hámark 60.000 stafir).");
  const text = markdown.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const match = text.match(/^---\n([\s\S]*?)\n---(?:\n|$)([\s\S]*)$/);
  if (!match) throw new DesignMdError("DESIGN.md þarf að byrja á YAML front matter (--- … ---) með litum og letri.");
  if (match[1].length > FRONT_MATTER_MAX_CHARS) throw new DesignMdError("Front matter í DESIGN.md er of stórt.");
  let front: unknown;
  try {
    front = parse(match[1], { maxAliasCount: 20, prettyErrors: false });
  } catch {
    throw new DesignMdError("Ekki tókst að lesa YAML í DESIGN.md — athugaðu inndrátt og gæsalappir.");
  }
  if (!isDict(front)) throw new DesignMdError("Front matter í DESIGN.md verður að vera YAML-hlutur.");
  const notes: string[] = [];
  const body = match[2] ?? "";

  const colors: Record<string, string> = {};
  if (isDict(front.colors)) {
    for (const [key, value] of Object.entries(front.colors)) {
      const hex = normalizeHex(value);
      if (hex) colors[key.toLowerCase()] = hex;
    }
  }
  if (!Object.keys(colors).length) throw new DesignMdError("DESIGN.md inniheldur enga liti (colors: með hex-gildum).");

  const background = pickColor(colors, ["neutral", "background", "surface", "base", "canvas"]) ?? "#ffffff";
  const mode: "light" | "dark" = luminance(hexToRgb(background)) < 0.35 ? "dark" : "light";
  const accentCandidates = ["tertiary", "accent", "brand", "primary", "secondary", "primary-container"]
    .map(key => colors[key])
    .filter((value): value is string => Boolean(value));
  const accent = accentCandidates.find(color => saturation(color) >= 0.3 && contrastBetween(color, background) >= 1.6)
    ?? accentCandidates[0]
    ?? (mode === "dark" ? "#ff6a3d" : "#355e45");
  const textCandidate = pickColor(colors, ["on-background", "on-neutral", "on-surface", "text", "foreground", "ink"])
    ?? [colors.primary, colors.secondary].find(color => color && saturation(color) < 0.3 && contrastBetween(color, background) >= 4.5)
    ?? (mode === "dark" ? "#f2f0ea" : "#1b1d1f");
  let textColor = textCandidate;
  if (contrastBetween(textColor, background) < 4.5) {
    textColor = bestTextColor(background, ["#111111", "#f5f5f5"]);
    notes.push("Textalit var breytt til að uppfylla WCAG AA á bakgrunni.");
  }
  const surface = pickColor(colors, ["surface", "surface-container", "card", "surface-variant"]) ?? blend(background, "#ffffff", mode === "dark" ? 0.05 : 0.5);
  let muted = pickColor(colors, ["on-surface-variant", "muted", "secondary-text"])
    ?? [colors.secondary].find(color => color && saturation(color) < 0.3)
    ?? blend(textColor, background, 0.35);
  if (contrastBetween(muted, background) < 4.5) muted = blend(textColor, background, 0.25);
  const border = pickColor(colors, ["outline", "border", "outline-variant", "divider"]) ?? blend(textColor, background, 0.82);
  let accentText = pickColor(colors, ["on-tertiary", "on-accent", "on-primary", "on-brand"]) ?? bestTextColor(accent, ["#ffffff", "#111111"]);
  if (contrastBetween(accentText, accent) < 4.5) accentText = bestTextColor(accent, ["#ffffff", "#111111"]);

  const typography = isDict(front.typography) ? front.typography : {};
  const display = mapFontFamily(typographyFamily(typography, ["display", "h1", "headline", "title", "heading"]), "display");
  const bodyFont = mapFontFamily(typographyFamily(typography, ["body", "paragraph", "text", "base"]), "body");
  const monoRaw = typographyFamily(typography, ["label-mono", "mono", "code"]);
  const mono = monoRaw ? mapFontFamily(monoRaw, "mono") : { family: "JetBrains Mono", substituted: null };
  for (const mapped of [display, bodyFont, mono]) {
    if (mapped.substituted) notes.push(`${mapped.substituted} → ${mapped.family} (næsta letur í letursafni Amplify).`);
  }
  const radius = radiusFromTokens(front.rounded);

  const name = (typeof front.name === "string" && front.name.trim() ? front.name.trim() : "Innflutt hönnun").slice(0, 60);
  const prose = sanitizeDesignProse(body);
  const overview = sanitizeDesignProse(sectionText(body, ["overview", "brand", "visual theme", "atmosphere"])).slice(0, 600);
  const kit = isDict(front["x-amplify-visual-kit"]) ? front["x-amplify-visual-kit"] : null;
  const kitDirection = kit && typeof kit.direction === "string" ? sanitizeDesignProse(kit.direction).slice(0, 400) : "";
  const visualDirection = kitDirection || `Imagery that matches the "${name}" design system: ${mode} palette led by ${accent}, ${radius === "sharp" ? "precise and graphic" : radius === "round" ? "soft and friendly" : "calm and refined"} mood, premium editorial quality.`.slice(0, 400);
  const baseSkillId = closestSkill({ mode, radius, accent, displayFont: display.family });

  const design = customDesignSchema.parse({
    name,
    mode,
    tokens: { background, surface, text: textColor, muted, accent, accentText, border },
    fonts: { display: display.family, body: bodyFont.family, mono: mono.family },
    radius,
    baseSkillId,
    overview,
    prose,
    visualDirection,
  });
  return { design, notes: notes.slice(0, 8) };
}

