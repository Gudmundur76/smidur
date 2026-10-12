/**
 * Phase 72 — Amplify's art director. Before any code is written, a planning model writes a
 * project-specific art direction (concept, palette, type system, layout paradigm, signature
 * elements, voice and home-page composition) the way a senior studio would. The codegen prompt
 * then builds from that direction instead of a generic template. Everything is normalised here:
 * fonts are mapped to the self-hosted runtime library and colours are corrected to WCAG AA,
 * so a model can never ship unreadable text or a font the sandbox cannot load.
 */
import { normalizeSectionPatternId, sectionPatternCatalog } from "../shared/sectionPatterns";
import { TRPCError } from "@trpc/server";
import {
  DESIGN_SKILLS,
  artDirectionSchema,
  designSkillIdSchema,
  getDesignSkill,
  type ArtDirection,
  type DesignSkillId,
  type DesignTokens,
  GENERIC_AI_TELLS,
} from "../shared/designSkills";

export { GENERIC_AI_TELLS };
import { RUNTIME_FONTS } from "../shared/runtimeFonts";
import { bestTextColor, contrastBetween, hexToRgb, luminance, mix, rgbToHex } from "../shared/marketing";
import { DEFAULT_LOCALE, DEFAULT_MARKET, marketLocaleGuidance, type SupportedLocale, type SupportedMarket } from "../shared/locales";
import { mapFontFamily, normalizeHex } from "./designMd";
import { PlanningLlmError, planningChat, type PlanningDeps } from "./planningLlm";
import { recordAiUsageEvents } from "./db";

const DIRECTION_ATTEMPT_TIMEOUT_MS = { 1: 45_000, 3: 75_000 } as const;
const DIRECTION_TOKENS = { 1: 3500, 3: 9000 } as const;

const FONT_LIBRARY = RUNTIME_FONTS.map(font => `${font.family} (${font.category}, ${font.weights})`).join("; ");
const SECTION_CATALOG = sectionPatternCatalog();
const SKILL_LIBRARY = DESIGN_SKILLS.map(skill => `${skill.id} — ${skill.name}: ${skill.tagline}`).join("\n");



const artDirectorPrompt = (count: 1 | 3) => `
Þú ert listrænn stjórnandi (art director) á fremstu hönnunarstofu Norðurlanda — á pari við stofur sem vinna Awwwards SOTD.
Þú færð lýsingu á vef eða appi. Skrifaðu ${count === 1 ? "EINA listræna stefnu" : "ÞRJÁR gjörólíkar listrænar stefnur"} sem gera þennan tiltekna vef ógleymanlegan.
${count === 3 ? "Stefnurnar þrjár verða að vera ólíkar í raun: ein ljós og ein dökk að minnsta kosti, ólíkar leturpörun og ólík útlitshugmynd (layout paradigm). Ekki þrjú litbrigði af sömu hugmynd." : ""}

Hugsaðu eins og stofa: hver er sagan, hver er tilfinningin, hvað á gesturinn að muna? Byggðu stefnuna á efninu sjálfu
(efniviður, staður, handverk, iðnaður) — ekki á almennri „nútímalegri“ fagurfræði.

REGLUR
- Letur: AÐEINS úr þessu safni (nákvæmt heiti): ${FONT_LIBRARY}.
  Display og body mega ekki vera sama letrið nema stefnan sé meðvitað einletra. Paraðu af ásetningi (t.d. skáletrað serif + grotesk, condensed display + mono).
- Litir: hex (#rrggbb). background, surface, text, muted, accent, accentText (texti á accent), border.
  Ein eigulega (ownable) áherslulit sem enginn ruglar saman við annað vörumerki. Textinn verður að vera vel læsilegur.
- baseSkillId: næsta grunnskill (fyrir myndefni og hreyfisafn), eitt af:
${SKILL_LIBRARY}
- layout: lýstu útlitshugmynd sem er EKKI hefðbundið miðjusett grid — t.d. ósamhverft 12-dálka ritstjórnarnet, stór númeruð kaflaskil, láréttar ræmur, yfirlögð lög, split-screen, „index“-listi.
- signature: 2–3 sjónræn einkenni sem birtast aftur og aftur (t.d. fínar línur með hnitum, risastór tala í kaflaskilum, kornuð áferð, ljósrák).
- sections: 4–8 kaflar forsíðunnar í röð; kind = stutt heiti kaflans á íslensku með venjulegum orðum (t.d. „Hetja“, „Valin verk“, „Stofan“, „Samband“ — ekki slugs eða ensku), composition = nákvæm uppbygging (hvar fyrirsögn, mynd, texti og CTA sitja, hlutföll, stærð), pattern = id úr KAFLASAFNI hér að neðan sem kaflinn byggir á (veldu fjölbreytt; ekki sama fyrirmynd tvisvar nema fótur).
- KAFLASAFN (stúdíó-fyrirmyndir; byrjaðu á hetju, endaðu á cta-band/contact-split og footer-mega):
${SECTION_CATALOG}
- typography: stærðarregla (t.d. display clamp 56–132px, þétt línubil 0.95, letter-spacing), skáletur, tölustafir, mono-merkingar.
- motion: hvernig hlutir koma inn og bregðast við (lengd, easing, hvað hreyfist ekki). Virðir „minni hreyfingu“.
- voice + voiceExamples: tónn og 2 dæmalínur á tungumáli vefsins (fyrirsögn og CTA) — engin klisja.
- imagery: Á ENSKU, fyrir myndgervil: myndefni, ljós, linsa, litaflokkun, áferð. Engin vörumerki eða texti í mynd.
- avoid: 1–4 atriði sem stefnan forðast sérstaklega. Forðastu alltaf almennt AI-útlit: ${GENERIC_AI_TELLS.join("; ")}.
- Allur annar texti (name, movement, essence, adjectives, principles, typography, layout, signature, motion, voice, sections, avoid) á íslensku.
- name: stutt, eftirminnilegt heiti stefnunnar (2–4 orð), t.d. „Basalt og birta“.

Svaraðu AÐEINS með JSON: {"directions":[{ "name", "movement", "essence", "adjectives":[2–3], "principles":[3–4], "mode":"light"|"dark",
"tokens":{"background","surface","text","muted","accent","accentText","border"}, "fonts":{"display","body","mono"},
"displayCase":"normal"|"uppercase", "radius":"sharp"|"soft"|"round", "typography", "layout", "signature":[2–3], "motion",
"voice", "voiceExamples":[1–2], "imagery", "sections":[{"kind","composition","pattern"}], "avoid":[1–4], "baseSkillId" }]}
`;

function clampText(value: unknown, max: number): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "";
}
function clampList(value: unknown, max: number, itemMax: number): string[] {
  return Array.isArray(value) ? value.map(item => clampText(item, itemMax)).filter(item => item.length >= 2).slice(0, max) : [];
}
function blend(a: string, b: string, t: number) {
  return rgbToHex(mix(hexToRgb(a), hexToRgb(b), t));
}

/** Corrects a palette to WCAG AA: text and muted ≥ 4.5:1 on background and surface, accentText ≥ 4.5:1 on accent, accent ≥ 3:1 as UI colour. */
export function enforceContrast(tokens: DesignTokens, mode: "light" | "dark"): DesignTokens {
  const out = { ...tokens };
  const fallbackText = mode === "dark" ? "#f4f1ea" : "#16181a";
  const worstBackground = (color: string) => Math.min(contrastBetween(color, out.background), contrastBetween(color, out.surface));
  if (worstBackground(out.text) < 4.5) out.text = bestTextColor(out.background, [fallbackText, "#111111", "#f5f5f5"]);
  for (let step = 0; step < 10 && worstBackground(out.muted) < 4.5; step += 1) out.muted = blend(out.muted, out.text, 0.25);
  if (worstBackground(out.muted) < 4.5) out.muted = blend(out.text, out.background, 0.2);
  for (let step = 0; step < 10 && contrastBetween(out.accent, out.background) < 3; step += 1) out.accent = blend(out.accent, out.text, 0.18);
  if (contrastBetween(out.accentText, out.accent) < 4.5) out.accentText = bestTextColor(out.accent, ["#ffffff", "#111111"]);
  if (contrastBetween(out.border, out.background) < 1.15) out.border = blend(out.text, out.background, 0.82);
  return out;
}

function closestSkillId(raw: unknown, mode: "light" | "dark"): DesignSkillId {
  const parsed = designSkillIdSchema.safeParse(raw);
  if (parsed.success) return parsed.data;
  return (DESIGN_SKILLS.find(skill => skill.mode === mode) ?? DESIGN_SKILLS[0]).id;
}

type Dict = Record<string, unknown>;
const isDict = (value: unknown): value is Dict => Boolean(value) && typeof value === "object" && !Array.isArray(value);

/**
 * Turns a model's (or a client's) direction into a valid, accessible ArtDirection, or null when
 * essential parts are missing. When `lockSkill` is set, the user's chosen skill keeps its palette,
 * fonts and shapes; the direction only adds concept, layout, signature, voice and composition.
 */
export function normalizeArtDirection(raw: unknown, options: { lockSkill?: DesignSkillId | null } = {}): ArtDirection | null {
  if (!isDict(raw)) return null;
  const tokensRaw = isDict(raw.tokens) ? raw.tokens : {};
  const background = normalizeHex(tokensRaw.background);
  const accent = normalizeHex(tokensRaw.accent);
  if (!background || !accent) return null;
  const mode: "light" | "dark" = raw.mode === "dark" || raw.mode === "light" ? raw.mode : luminance(hexToRgb(background)) < 0.35 ? "dark" : "light";
  const text = normalizeHex(tokensRaw.text) ?? (mode === "dark" ? "#f4f1ea" : "#16181a");
  const tokens = enforceContrast({
    background,
    surface: normalizeHex(tokensRaw.surface) ?? blend(background, mode === "dark" ? "#ffffff" : "#000000", 0.05),
    text,
    muted: normalizeHex(tokensRaw.muted) ?? blend(text, background, 0.35),
    accent,
    accentText: normalizeHex(tokensRaw.accentText) ?? bestTextColor(accent, ["#ffffff", "#111111"]),
    border: normalizeHex(tokensRaw.border) ?? blend(text, background, 0.82),
  }, mode);
  const fontsRaw = isDict(raw.fonts) ? raw.fonts : {};
  const fonts = {
    display: mapFontFamily(fontsRaw.display, "display").family,
    body: mapFontFamily(fontsRaw.body, "body").family,
    mono: mapFontFamily(fontsRaw.mono ?? "JetBrains Mono", "mono").family,
  };
  const sections = Array.isArray(raw.sections)
    ? raw.sections.filter(isDict).map(section => {
        const pattern = normalizeSectionPatternId(section.pattern);
        return { kind: clampText(section.kind, 40), composition: clampText(section.composition, 220), ...(pattern ? { pattern } : {}) };
      })
      .filter(section => section.kind.length >= 2 && section.composition.length >= 4).slice(0, 9)
    : [];
  const candidate = {
    name: clampText(raw.name, 48),
    movement: clampText(raw.movement, 140),
    essence: clampText(raw.essence, 240),
    adjectives: clampList(raw.adjectives, 3, 24),
    principles: clampList(raw.principles, 4, 160),
    mode,
    tokens,
    fonts,
    displayCase: raw.displayCase === "uppercase" ? "uppercase" : "normal",
    radius: raw.radius === "sharp" || raw.radius === "round" ? raw.radius : "soft",
    typography: clampText(raw.typography, 420),
    layout: clampText(raw.layout, 520),
    signature: clampList(raw.signature, 3, 180),
    motion: clampText(raw.motion, 320),
    voice: clampText(raw.voice, 260),
    voiceExamples: clampList(raw.voiceExamples, 2, 120),
    imagery: clampText(raw.imagery, 300),
    sections,
    avoid: clampList(raw.avoid, 4, 140),
    baseSkillId: closestSkillId(raw.baseSkillId, mode),
  };
  if (candidate.avoid.length === 0) candidate.avoid = [GENERIC_AI_TELLS[1]];
  if (options.lockSkill) {
    const skill = getDesignSkill(options.lockSkill);
    Object.assign(candidate, {
      baseSkillId: skill.id,
      mode: skill.mode,
      tokens: { ...skill.tokens },
      fonts: { ...skill.fonts },
      displayCase: skill.displayCase,
      radius: skill.radius,
    });
  }
  const parsed = artDirectionSchema.safeParse(candidate);
  return parsed.success ? parsed.data : null;
}

export type ArtDirectionRequest = {
  prompt: string;
  suggestion?: string;
  /** Short context such as an imported site's summary. */
  context?: string;
  count: 1 | 3;
  locale?: SupportedLocale;
  market?: SupportedMarket;
  /** A skill the user chose explicitly: its palette and fonts are kept. */
  lockSkill?: DesignSkillId | null;
  /** Automatic skill pick, offered to the model as a starting point only. */
  hintSkill?: DesignSkillId | null;
  ownerOpenId: string;
  projectId?: number | null;
  projectBuildId?: number | null;
  signal?: AbortSignal;
};

export class ArtDirectionError extends Error {}

/** Writes 1 or 3 art directions. Throws ArtDirectionError when no valid direction came back. */
export async function generateArtDirections(input: ArtDirectionRequest, deps: PlanningDeps = {}): Promise<ArtDirection[]> {
  const locale = input.locale ?? DEFAULT_LOCALE;
  const market = input.market ?? DEFAULT_MARKET;
  const lock = input.lockSkill ? getDesignSkill(input.lockSkill) : null;
  const hint = !lock && input.hintSkill ? getDesignSkill(input.hintSkill) : null;
  const userParts = [
    `LÝSING NOTANDA:\n${input.prompt.slice(0, 4000)}`,
    input.suggestion ? `TILLAGA SMIÐSGREINDAR:\n${input.suggestion.slice(0, 2500)}` : "",
    input.context ? `SAMHENGI:\n${input.context.slice(0, 1500)}` : "",
    `MARKTUNGUMÁL OG MARKAÐUR: ${marketLocaleGuidance(locale, market)}`,
    lock ? `NOTANDINN VALDI SKILLIÐ ${lock.id} („${lock.name}“): litir, letur og form eru FÖST (${lock.fonts.display}/${lock.fonts.body}, áhersla ${lock.tokens.accent}). Skrifaðu stefnuna innan þeirra marka — hugmynd, útlit, einkenni, rödd og kaflar.` : "",
    hint ? `UPPHAFSPUNKTUR (má víkja frá): ${hint.id} — ${hint.tagline}` : "",
  ].filter(Boolean);
  try {
    const reply = await planningChat({
      purpose: "listræn stefna",
      messages: [
        { role: "system", content: artDirectorPrompt(input.count) },
        { role: "user", content: userParts.join("\n\n") },
      ],
      maxTokens: DIRECTION_TOKENS[input.count],
      json: true,
      parse: content => {
        const unfenced = content.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
        const start = unfenced.indexOf("{");
        const end = unfenced.lastIndexOf("}");
        if (start < 0 || end <= start) throw new Error("no json");
        const json = JSON.parse(unfenced.slice(start, end + 1)) as unknown;
        const list = isDict(json) && Array.isArray(json.directions) ? json.directions : isDict(json) ? [json] : [];
        const directions = list.map(item => normalizeArtDirection(item, { lockSkill: input.lockSkill })).filter((item): item is ArtDirection => item !== null);
        if (directions.length === 0) throw new Error("no valid direction");
        return directions.slice(0, input.count);
      },
      signal: input.signal,
      attemptTimeoutMs: DIRECTION_ATTEMPT_TIMEOUT_MS[input.count],
      usage: { ownerOpenId: input.ownerOpenId, projectId: input.projectId ?? null, projectBuildId: input.projectBuildId ?? null, category: "design_plan" },
    }, { recordUsage: event => recordAiUsageEvents([event]), ...deps });
    return reply.value;
  } catch (error) {
    if (error instanceof PlanningLlmError) {
      if (error.kind === "quota" || error.kind === "openrouter_key_limit") throw error;
      throw new ArtDirectionError(error.kind);
    }
    throw new ArtDirectionError(error instanceof Error ? error.message : "unknown");
  }
}

/** Maps generator failures to user-facing tRPC errors (composer and design panel). */
export function toArtDirectionError(error: unknown): TRPCError {
  if (error instanceof TRPCError) return error;
  if (error instanceof PlanningLlmError) {
    return new TRPCError({ code: "PRECONDITION_FAILED", message: "Gervigreindarþjónustan er ekki tiltæk í bili (notkunarmörk). Reyndu aftur síðar." });
  }
  return new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Ekki tókst að móta hönnunarstefnur. Reyndu aftur eða veldu hönnunarskill." });
}

const directionRateLimit = new Map<string, { windowStart: number; count: number }>();
/** At most 4 direction requests per user per 5 minutes. */
export function enforceArtDirectionRateLimit(identity: string, now = Date.now()) {
  const windowMs = 5 * 60 * 1000;
  const entry = directionRateLimit.get(identity);
  if (!entry || now - entry.windowStart >= windowMs) {
    directionRateLimit.set(identity, { windowStart: now, count: 1 });
    if (directionRateLimit.size > 5000) {
      for (const [key, value] of directionRateLimit) if (now - value.windowStart >= windowMs) directionRateLimit.delete(key);
    }
    return;
  }
  if (entry.count >= 4) throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Þú hefur beðið um margar hönnunarstefnur í röð. Prófaðu aftur eftir nokkrar mínútur." });
  entry.count += 1;
}
