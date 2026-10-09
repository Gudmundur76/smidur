import { z } from "zod";

/** Public output languages a new Amplify project can target. */
export const SUPPORTED_LOCALES = ["is-IS", "en-US", "da-DK", "nb-NO", "sv-SE", "de-DE"] as const;
export const localeSchema = z.enum(SUPPORTED_LOCALES);
export type SupportedLocale = z.infer<typeof localeSchema>;

/** Market context used for tone, examples, currency and contact conventions. */
export const SUPPORTED_MARKETS = ["iceland", "nordics", "europe", "north-america", "global"] as const;
export const marketSchema = z.enum(SUPPORTED_MARKETS);
export type SupportedMarket = z.infer<typeof marketSchema>;

export const DEFAULT_LOCALE: SupportedLocale = "is-IS";
export const DEFAULT_MARKET: SupportedMarket = "iceland";

export function localeLanguageName(locale: SupportedLocale) {
  switch (locale) {
    case "en-US": return "English";
    case "da-DK": return "Danish";
    case "nb-NO": return "Norwegian Bokmål";
    case "sv-SE": return "Swedish";
    case "de-DE": return "German";
    default: return "Icelandic";
  }
}

export function localeLabel(locale: SupportedLocale) {
  switch (locale) {
    case "en-US": return "Enska (BNA)";
    case "da-DK": return "Danska";
    case "nb-NO": return "Norska";
    case "sv-SE": return "Sænska";
    case "de-DE": return "Þýska";
    default: return "Íslenska";
  }
}

export function marketLabel(market: SupportedMarket) {
  switch (market) {
    case "nordics": return "Norðurlönd";
    case "europe": return "Evrópa";
    case "north-america": return "Norður-Ameríka";
    case "global": return "Alþjóðlegur markaður";
    default: return "Ísland";
  }
}

export function inferMarketFromLocale(locale: SupportedLocale): SupportedMarket {
  if (locale === "is-IS") return "iceland";
  if (locale === "en-US") return "north-america";
  if (locale === "da-DK" || locale === "nb-NO" || locale === "sv-SE") return "nordics";
  return "europe";
}

export function marketLocaleGuidance(locale: SupportedLocale, market: SupportedMarket) {
  return `Target language: ${localeLanguageName(locale)} (${locale}). Target market: ${marketLabel(market)}. Write all visitor-facing copy in the target language, with terminology, examples, currency, phone/contact conventions and cultural references that fit the target market. Keep code identifiers, routes, entity ids and select values ASCII-safe.`;
}
