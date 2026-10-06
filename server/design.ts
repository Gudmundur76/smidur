import { z } from "zod";
import { appSpecSchema, createGeneratedAppSpec, type AppSpec } from "../shared/appSpec";
import { componentIdSchema, designThemeIdSchema, getDesignTheme, type ComponentId, type DesignThemeId } from "../shared/designEngine";
import { visualKitPalette, type VisualKit } from "../shared/visualKit";

type GeneratedAppType = "booking" | "generic";

function inferGeneratedAppType(prompt: string, suggestion: string | null = null): GeneratedAppType {
  return /bókun|boka|jóg|yoga|tíma|stúdíó|studio|booking/i.test(`${prompt} ${suggestion ?? ""}`) ? "booking" : "generic";
}

export const designPlanSchema = z.object({
  appType: z.enum(["booking", "generic"]),
  themeId: designThemeIdSchema,
  locale: z.enum(["is-IS", "en-US"]),
  components: z.array(componentIdSchema).min(3).max(12),
  rationale: z.string().min(1).max(400),
});

export type DesignPlan = z.infer<typeof designPlanSchema>;

function buildVisualKit(plan: DesignPlan): VisualKit {
  const palette = visualKitPalette(plan.themeId);
  return {
    locale: plan.locale,
    themeId: plan.themeId,
    direction: `${getDesignTheme(plan.themeId).label}: ein skýr focal point, mælanlegt crop og text-safe svæði fyrir íslenskt HTML-copy.`,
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

export function planDesign(prompt: string, suggestion: string | null = null): DesignPlan {
  const text = `${prompt} ${suggestion ?? ""}`.toLowerCase();
  const appType = inferGeneratedAppType(prompt, suggestion);
  const themeId = chooseTheme(text, appType);
  const components = chooseComponents(text, appType);
  const theme = getDesignTheme(themeId);
  return designPlanSchema.parse({
    appType,
    themeId,
    locale: "is-IS",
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
      components: parsedPlan.components,
    },
    visualKit: buildVisualKit(parsedPlan),
  });
}

export function buildInjectedDesignSpec(prompt: string, suggestion: string | null, name: string): AppSpec {
  return injectDesignPlan(planDesign(prompt, suggestion), name);
}
