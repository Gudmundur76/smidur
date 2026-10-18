import { formatIsDateLong, formatIsDateShort } from "@shared/icelandicDate";
import type { Lang } from "@/lib/i18n";

/**
 * Bilingual copy pair — the Icelandic half is always byte-identical to the original product copy.
 * Data arrays store {is, en} pairs; components pick the right half with pick(text, lang).
 */
export type Bi = { is: string; en: string };

export function pick(text: Bi, lang: Lang): string {
  return lang === "en" ? text.en : text.is;
}

export type Template = {
  name: Bi;
  /** Which filter tab the template belongs to; shown on the card as that tab's label. */
  type: TemplateFilter;
  tag: Bi;
  description: Bi;
  accent: string;
  icon: string;
};

export type TemplateFilter = "all" | "websites" | "internal" | "booking";

export const TEMPLATE_FILTERS: ReadonlyArray<{ id: TemplateFilter; label: Bi }> = [
  { id: "all", label: { is: "Allt", en: "All" } },
  { id: "websites", label: { is: "Vefsíður", en: "Websites" } },
  { id: "internal", label: { is: "Innri kerfi", en: "Internal tools" } },
  { id: "booking", label: { is: "Bókun", en: "Booking" } },
];

/** The visible type label on a template card (same copy as its filter tab). */
export function templateTypeLabel(type: TemplateFilter): Bi {
  return TEMPLATE_FILTERS.find(item => item.id === type)?.label ?? { is: "Annað", en: "Other" };
}

export const TEMPLATES: Template[] = [
  { name: { is: "Náttúra", en: "Nature" }, type: "websites", tag: { is: "Ritstjórn", en: "Editorial" }, description: { is: "Vefur sem gefur vörumerkinu andrými.", en: "A website that gives your brand room to breathe." }, accent: "moss", icon: "✦" },
  { name: { is: "Flæði", en: "Flow" }, type: "internal", tag: { is: "Vinnusvæði", en: "Workspace" }, description: { is: "Skýr yfirsýn yfir verkefni og teymi.", en: "A clear overview of projects and teams." }, accent: "blue", icon: "↗" },
  { name: { is: "Hringurinn", en: "The Loop" }, type: "booking", tag: { is: "Þjónusta", en: "Service" }, description: { is: "Bókaðu tíma án þess að elta fólk.", en: "Book appointments without chasing people." }, accent: "sand", icon: "○" },
  { name: { is: "Lína", en: "Line" }, type: "websites", tag: { is: "Áskrift", en: "Subscription" }, description: { is: "Hrein lendingarsíða fyrir næsta skref.", en: "A clean landing page for the next step." }, accent: "plum", icon: "⌁" },
  { name: { is: "Kjarni", en: "Core" }, type: "internal", tag: { is: "Gögn", en: "Data" }, description: { is: "Gögnin þín, á einum stað.", en: "Your data, all in one place." }, accent: "copper", icon: "▦" },
];

/** Example prompts that fill the composer — the English half is used for English users because prompts sent to the builder are English. */
export const PROMPT_IDEAS: ReadonlyArray<Bi> = [
  { is: "Bókunarkerfi fyrir jógastúdíó", en: "Booking system for a yoga studio" },
  { is: "Vefsíða fyrir íslenska arkitektastofu", en: "Website for an Icelandic architecture studio" },
  { is: "Einfalt CRM fyrir þjónustufyrirtæki", en: "A simple CRM for a service company" },
  { is: "Verkefna­yfirlit með stöðuborði fyrir byggingarfyrirtæki", en: "Project overview with a status board for a construction company" },
];

/** Phase 51 — game-engine composer ideas (the game frame is separate from website/app prompts). */
export const GAME_PROMPT_IDEAS: ReadonlyArray<Bi> = [
  { is: "3D leikur — stjórna geimskipi um asteróidasvæði og safna stjörnusteini", en: "Space shooter — pilot a ship through an asteroid field and collect starstones" },
  { is: "FPS í gámahöfn í sólsetri — 8 bylgjur, boss á enda, stigatafla", en: "Wave shooter in a sunset container port — 8 waves, a boss at the end, a leaderboard" },
  { is: "Endless runner — stökkvaðu yfir hindranir, hækkandi hraði, besta stig", en: "Endless runner — jump over obstacles as the speed climbs, chase the high score" },
  { is: "Tårnvarnarleikur — byggðu turna, stöðvaðu bylgjur af óvinum", en: "Tower defense — build towers and stop the waves of enemies" },
];

export const DRAFT_PROMPT_STORAGE_KEY = "amplify:draft-prompt";

const EN_MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"] as const;
const EN_MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

function toValidDate(value: Date | string | number): Date | null {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Short project date ("7. okt." / "Oct 7") — or the localized "new" marker until the project has been saved. */
export function formatProjectDate(value: Date | string | null, lang: Lang = "is") {
  if (!value) return pick({ is: "Nýtt", en: "New" }, lang);
  if (lang !== "en") return formatIsDateShort(value);
  const date = toValidDate(value);
  return date ? `${EN_MONTHS_SHORT[date.getMonth()]} ${date.getDate()}` : "—";
}

/** Long localised date (e.g. "18 October 2026"). */
export function formatToday(lang: Lang = "is") {
  const now = new Date();
  if (lang !== "en") return formatIsDateLong(now);
  return `${now.getDate()} ${EN_MONTHS[now.getMonth()]} ${now.getFullYear()}`;
}

export function themeLabel(themeId: string, lang: Lang = "is") {
  const label: Bi = themeId === "amplify-ember"
    ? { is: "Hlýr glóð", en: "Warm Ember" }
    : themeId === "amplify-editorial"
      ? { is: "Ritstjórnarblek", en: "Editorial Ink" }
      : { is: "Amplify Norðurljós", en: "Amplify Northern Lights" };
  return pick(label, lang);
}

export function initials(name: string | null | undefined) {
  const parts = (name ?? "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "A";
  return parts.slice(0, 2).map(part => part[0]).join("").toUpperCase();
}
