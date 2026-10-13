import { z } from "zod";
import { DEFAULT_LOCALE, DEFAULT_MARKET, localeSchema, marketSchema } from "./locales";
import { gameArtPlanSchema } from "./gameArt";

export const designThemeIdSchema = z.enum(["amplify-nordic", "amplify-ember", "amplify-editorial"]);
export type DesignThemeId = z.infer<typeof designThemeIdSchema>;

export const componentIdSchema = z.enum([
  "navbar",
  "hero",
  "card",
  "button",
  "form",
  "table",
  "detail",
  "tabs",
  "modal",
  "alert",
  "empty-state",
  "footer",
]);
export type ComponentId = z.infer<typeof componentIdSchema>;

export const designSystemSchema = z.object({
  locale: localeSchema.default(DEFAULT_LOCALE),
  market: marketSchema.default(DEFAULT_MARKET),
  /** Phase 42: the project is a playable game/3D experience — codegen uses the game contract. */
  game: z.boolean().optional(),
  /** Phase 76: the game art plan (materials, key art, zone lighting, character silhouettes). */
  gameArt: gameArtPlanSchema.optional(),
  components: z.array(componentIdSchema).min(1).max(30).default([
    "navbar",
    "hero",
    "card",
    "button",
    "form",
    "table",
    "detail",
    "empty-state",
    "footer",
  ]),
});

export type DesignSystem = z.infer<typeof designSystemSchema>;

export const defaultDesignSystem: DesignSystem = {
  locale: DEFAULT_LOCALE,
  market: DEFAULT_MARKET,
  components: ["navbar", "hero", "card", "button", "form", "table", "detail", "empty-state", "footer"],
};

export type DesignTheme = {
  id: DesignThemeId;
  label: string;
  description: string;
  background: string;
  surface: string;
  surfaceMuted: string;
  text: string;
  muted: string;
  border: string;
  accent: string;
  accentStrong: string;
  accentSoft: string;
  radius: string;
  shadow: string;
  serif: string;
};

export const DESIGN_THEMES: Record<DesignThemeId, DesignTheme> = {
  "amplify-nordic": {
    id: "amplify-nordic",
    label: "Amplify Nordic",
    description: "Rólegt, bjart og íslenskt grunnþema.",
    background: "#f4f6ef",
    surface: "#fffef9",
    surfaceMuted: "#edf2e4",
    text: "#273125",
    muted: "#7c8778",
    border: "#e0e2d9",
    accent: "#9fbe5c",
    accentStrong: "#294028",
    accentSoft: "#e9f4d4",
    radius: "10px",
    shadow: "0 14px 35px rgba(50,63,40,.06)",
    serif: "var(--serif)",
  },
  "amplify-ember": {
    id: "amplify-ember",
    label: "Warm Ember",
    description: "Hlýtt og manneskjulegt fyrir þjónustu og bókanir.",
    background: "#f8f1e9",
    surface: "#fffaf4",
    surfaceMuted: "#f3e4d6",
    text: "#3a2922",
    muted: "#987d6e",
    border: "#ead8c8",
    accent: "#d8784b",
    accentStrong: "#5a2f24",
    accentSoft: "#f7d8c5",
    radius: "14px",
    shadow: "0 16px 38px rgba(106,60,35,.09)",
    serif: "var(--serif)",
  },
  "amplify-editorial": {
    id: "amplify-editorial",
    label: "Editorial Ink",
    description: "Sterkt, dökkt og ritstjórnarlegt fyrir skapandi vörumerki.",
    background: "#181a1b",
    surface: "#222526",
    surfaceMuted: "#2b3030",
    text: "#f3f0e7",
    muted: "#a6ada4",
    border: "#3d4542",
    accent: "#d7e76f",
    accentStrong: "#d7e76f",
    accentSoft: "#39412c",
    radius: "4px",
    shadow: "0 18px 45px rgba(0,0,0,.24)",
    serif: "var(--serif)",
  },
};

export function getDesignTheme(id: DesignThemeId | undefined): DesignTheme {
  return DESIGN_THEMES[id ?? "amplify-nordic"];
}

export function themeCssVars(theme: DesignTheme): Record<string, string> {
  return {
    "--design-background": theme.background,
    "--design-surface": theme.surface,
    "--design-surface-muted": theme.surfaceMuted,
    "--design-text": theme.text,
    "--design-muted": theme.muted,
    "--design-border": theme.border,
    "--design-accent": theme.accent,
    "--design-accent-strong": theme.accentStrong,
    "--design-accent-soft": theme.accentSoft,
    "--design-radius": theme.radius,
    "--design-shadow": theme.shadow,
    "--design-serif": theme.serif,
  };
}

export function componentLabel(component: ComponentId): string {
  const labels: Record<ComponentId, string> = {
    navbar: "Navigation",
    hero: "Hero",
    card: "Card",
    button: "Button",
    form: "Form",
    table: "Table",
    detail: "Detail",
    tabs: "Tabs",
    modal: "Modal",
    alert: "Alert",
    "empty-state": "Empty state",
    footer: "Footer",
  };
  return labels[component];
}
