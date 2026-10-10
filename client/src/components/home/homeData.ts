import { formatIsDateLong, formatIsDateShort } from "@shared/icelandicDate";

export type Template = {
  name: string;
  type: string;
  tag: string;
  description: string;
  accent: string;
  icon: string;
};

export const TEMPLATE_FILTERS = ["Allt", "Vefsíður", "Innri kerfi", "Bókun"] as const;
export type TemplateFilter = (typeof TEMPLATE_FILTERS)[number];

export const TEMPLATES: Template[] = [
  { name: "Náttúra", type: "Vefsíður", tag: "Ritstjórn", description: "Vefur sem gefur vörumerkinu andrými.", accent: "moss", icon: "✦" },
  { name: "Flæði", type: "Innri kerfi", tag: "Vinnusvæði", description: "Skýr yfirsýn yfir verkefni og teymi.", accent: "blue", icon: "↗" },
  { name: "Hringurinn", type: "Bókun", tag: "Þjónusta", description: "Bókaðu tíma án þess að elta fólk.", accent: "sand", icon: "○" },
  { name: "Lína", type: "Vefsíður", tag: "Áskrift", description: "Hrein lendingarsíða fyrir næsta skref.", accent: "plum", icon: "⌁" },
  { name: "Kjarni", type: "Innri kerfi", tag: "Gögn", description: "Gögnin þín, á einum stað.", accent: "copper", icon: "▦" },
];

export const PROMPT_IDEAS = [
  "Bókunarkerfi fyrir jógastúdíó",
  "Vefsíða fyrir íslenska arkitektastofu",
  "Einfalt CRM fyrir þjónustufyrirtæki",
  "Verkefna­yfirlit með stöðuborði fyrir byggingarfyrirtæki",
];

/** Phase 51 — game-engine composer ideas (the game frame is separate from website/app prompts). */
export const GAME_PROMPT_IDEAS = [
  "3D leikur — stjórna geimskipi um asteróidasvæði og safna stjörnusteini",
  "FPS í gámahöfn í sólsetri — 8 bylgjur, boss á enda, stigatafla",
  "Endless runner — stökkvaðu yfir hindranir, hækkandi hraði, besta stig",
  "Tårnvarnarleikur — byggðu turna, stöðvaðu bylgjur af óvinum",
];

export const DRAFT_PROMPT_STORAGE_KEY = "amplify:draft-prompt";

export function formatProjectDate(value: Date | string | null) {
  if (!value) return "Nýtt";
  return formatIsDateShort(value);
}

export function formatToday() {
  return formatIsDateLong(new Date());
}

export function themeLabel(themeId: string) {
  if (themeId === "amplify-ember") return "Hlýr glóð";
  if (themeId === "amplify-editorial") return "Ritstjórnarblek";
  return "Amplify Norðurljós";
}

export function initials(name: string | null | undefined) {
  const parts = (name ?? "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "A";
  return parts.slice(0, 2).map(part => part[0]).join("").toUpperCase();
}
