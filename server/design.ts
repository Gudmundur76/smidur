import { z } from "zod";
import { appSpecSchema, createGeneratedAppSpec, type AppSpec } from "../shared/appSpec";
import { componentIdSchema, designThemeIdSchema, getDesignTheme, type ComponentId, type DesignThemeId } from "../shared/designEngine";
import { visualKitPalette, type VisualKit } from "../shared/visualKit";
import { DEFAULT_LOCALE, DEFAULT_MARKET, localeLanguageName, localeSchema, marketSchema, type SupportedLocale, type SupportedMarket } from "../shared/locales";
import { GAME_LEADERBOARD_ENTITY, wantsGame } from "../shared/games";

type GeneratedAppType = "booking" | "generic" | "website";

const WEBSITE_PATTERN = /vefsíð|vefur\b|heimasíð|kynningarsíð|landing|portfolio|ferilmöpp|website|arkitekt|ljósmyndar|hönnunarstof|lögmannsstof|veitingastað/i;
const BOOKING_PATTERN = /bókun|bóka|booking|tímapönt|jóga|yoga|stúdíó|studio/i;
const DATA_APP_PATTERN = /crm|kerfi\b|stjórnborð|mælaborð|dashboard|birgða|verkbókhald|innra kerfi|innri kerfi/i;

/** The user's own prompt decides first; the AI suggestion is only a tie-breaker. */
export function inferGeneratedAppType(prompt: string, suggestion: string | null = null): GeneratedAppType {
  if (BOOKING_PATTERN.test(prompt)) return "booking";
  if (WEBSITE_PATTERN.test(prompt)) return "website";
  if (DATA_APP_PATTERN.test(prompt)) return "generic";
  const text = suggestion ?? "";
  if (WEBSITE_PATTERN.test(text) && !DATA_APP_PATTERN.test(text)) return "website";
  if (BOOKING_PATTERN.test(text)) return "booking";
  return "generic";
}

export const designPlanSchema = z.object({
  appType: z.enum(["booking", "generic", "website"]),
  themeId: designThemeIdSchema,
  locale: localeSchema,
  market: marketSchema.default(DEFAULT_MARKET),
  /** Phase 42: the idea asks for a playable game/3D experience (keyword detection in planDesign). */
  game: z.boolean().default(false),
  components: z.array(componentIdSchema).min(3).max(12),
  rationale: z.string().min(1).max(400),
});

export type DesignPlan = z.infer<typeof designPlanSchema>;

function buildVisualKit(plan: DesignPlan): VisualKit {
  const palette = visualKitPalette(plan.themeId);
  return {
    locale: plan.locale,
    themeId: plan.themeId,
    direction: `${getDesignTheme(plan.themeId).label}: ein skýr focal point, mælanlegt crop og text-safe svæði fyrir ${localeLanguageName(plan.locale)} HTML-copy.`,
    palette,
    assets: [],
  };
}

function containsAny(text: string, words: string[]) {
  return words.some(word => text.includes(word));
}

function chooseTheme(text: string, appType: GeneratedAppType): DesignThemeId {
  if (containsAny(text, ["dökkt", "dökku", "editorial", "skapandi", "nætur", "premium"])) return "amplify-editorial";
  if (containsAny(text, ["hlýtt", "notalegt", "vellíðan", "snyrti", "kaffi", "veiting", "matur"])) return "amplify-ember";
  return appType === "booking" ? "amplify-nordic" : "amplify-nordic";
}

function chooseComponents(text: string, appType: GeneratedAppType): ComponentId[] {
  const components: ComponentId[] = ["navbar", "hero", "card", "button", "form", "empty-state", "footer"];
  if (appType === "booking" || containsAny(text, ["gögn", "yfirlit", "stjórnborð", "crm", "skrá", "listi"])) components.splice(5, 0, "table");
  if (containsAny(text, ["prófíll", "upplýsingar", "smáatriði", "detail"])) components.splice(6, 0, "detail");
  return [...new Set(components)];
}

export function planDesign(prompt: string, suggestion: string | null = null, target: { locale?: SupportedLocale; market?: SupportedMarket } = {}): DesignPlan {
  const text = `${prompt} ${suggestion ?? ""}`.toLowerCase();
  const appType = inferGeneratedAppType(prompt, suggestion);
  const game = wantsGame(text);
  const themeId = chooseTheme(text, appType);
  const components = chooseComponents(text, appType);
  const theme = getDesignTheme(themeId);
  return designPlanSchema.parse({
    appType,
    themeId,
    locale: target.locale ?? DEFAULT_LOCALE,
    market: target.market ?? DEFAULT_MARKET,
    game,
    components,
    rationale: `${theme.label} valið út frá notkunartilviki og orðalagi promptsins; rendererinn notar aðeins ${components.length} sannreynda íhluti.`,
  });
}

export function injectDesignPlan(plan: DesignPlan, name: string): AppSpec {
  const parsedPlan = designPlanSchema.parse(plan);
  const base = createGeneratedAppSpec(parsedPlan.appType, name);
  const theme = getDesignTheme(parsedPlan.themeId);
  return appSpecSchema.parse({
    ...base,
    theme: {
      themeId: parsedPlan.themeId,
      accent: theme.accent,
      surface: parsedPlan.themeId === "amplify-editorial" ? "dark" : "light",
      radius: parsedPlan.themeId === "amplify-editorial" ? "sharp" : parsedPlan.themeId === "amplify-ember" ? "round" : "soft",
    },
    designSystem: {
      locale: parsedPlan.locale,
      market: parsedPlan.market,
      ...(parsedPlan.game ? { game: true } : {}),
      components: parsedPlan.components,
    },
    visualKit: buildVisualKit(parsedPlan),
    // Games always get a persistent leaderboard when no other data model was planned.
    ...(parsedPlan.game && base.entities.length === 0
      ? { entities: [{ ...GAME_LEADERBOARD_ENTITY, fields: GAME_LEADERBOARD_ENTITY.fields.map(field => ({ ...field })) }] }
      : {}),
  });
}

export function buildInjectedDesignSpec(prompt: string, suggestion: string | null, name: string): AppSpec {
  return injectDesignPlan(planDesign(prompt, suggestion), name);
}
