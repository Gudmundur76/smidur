import { BUILD_COST_CREDITS } from "./const";

/**
 * Single source of truth for purchasable Amplify credit packs.
 * Prices come from the margin analysis (100 / 500 / 1.500 credits) and are
 * stored in whole Icelandic krónur. The server derives the Stripe amount from
 * this table; the browser only ever sends a pack id.
 */
export const CREDIT_PACKS = [
  {
    id: "grunnur",
    name: "Grunnur",
    nameEn: "Starter",
    credits: 100,
    priceIsk: 4900,
    /** Phase 105: PayPal does not settle ISK, so PayPal charges this EUR price (in cents). */
    priceEurCents: 3490,
    /** International checkout (English UI) charges USD; Icelandic UI charges ISK. */
    priceUsdCents: 3900,
    description: "Fyrir fyrstu vefsíðuna og nokkrar breytingar.",
    descriptionEn: "For your first website and a handful of revisions.",
    highlight: false,
  },
  {
    id: "voxtur",
    name: "Vöxtur",
    nameEn: "Growth",
    credits: 500,
    priceIsk: 14900,
    /** Phase 105: PayPal does not settle ISK, so PayPal charges this EUR price (in cents). */
    priceEurCents: 9900,
    /** International checkout (English UI) charges USD; Icelandic UI charges ISK. */
    priceUsdCents: 10900,
    description: "Fyrir lítil fyrirtæki sem byggja og bæta reglulega.",
    descriptionEn: "For small businesses that build and improve regularly.",
    highlight: true,
  },
  {
    id: "stofa",
    name: "Stofa",
    nameEn: "Studio",
    credits: 1500,
    priceIsk: 34900,
    /** Phase 105: PayPal does not settle ISK, so PayPal charges this EUR price (in cents). */
    priceEurCents: 23900,
    /** International checkout (English UI) charges USD; Icelandic UI charges ISK. */
    priceUsdCents: 25900,
    description: "Fyrir stofur og teymi með mörg verkefni í gangi.",
    descriptionEn: "For studios and teams with several projects in flight.",
    highlight: false,
  },
] as const;

export type CreditPack = (typeof CREDIT_PACKS)[number];
export type CreditPackId = CreditPack["id"];
export const CREDIT_PACK_IDS = CREDIT_PACKS.map(pack => pack.id) as [CreditPackId, ...CreditPackId[]];

export function getCreditPack(id: string): CreditPack | undefined {
  return CREDIT_PACKS.find(pack => pack.id === id);
}

/**
 * Stripe still represents ISK as a two-decimal currency for backwards
 * compatibility: 4.900 kr. is sent as 490000 and the minor unit must be 00.
 */
export function toStripeIskAmount(priceIsk: number): number {
  if (!Number.isInteger(priceIsk) || priceIsk <= 0) throw new Error("Ógilt verð í krónum.");
  return priceIsk * 100;
}

export function fromStripeIskAmount(amount: number): number {
  return Math.round(amount / 100);
}

/** Approximate number of full builds a pack covers, for honest copy. */
export function buildsForCredits(credits: number): number {
  return Math.floor(credits / BUILD_COST_CREDITS);
}

/** Groups an integer with Icelandic thousand separators ("1.500" is / "1,500" en) without relying on browser locale data. */
export function formatCount(value: number, lang: "is" | "en" = "is"): string {
  const sign = value < 0 ? "-" : "";
  const digits = String(Math.abs(Math.round(value)));
  return `${sign}${digits.replace(/\B(?=(\d{3})+(?!\d))/g, lang === "en" ? "," : ".")}`;
}

/** Formats whole krónur as "14.900 kr." (is) / "ISK 14,900" (en) without relying on browser is-IS locale data. */
export function formatIsk(amount: number, lang: "is" | "en" = "is"): string {
  return lang === "en" ? `ISK ${formatCount(amount, "en")}` : `${formatCount(amount)} kr.`;
}
/** Phase 105: "34,90 €" (is) / "€34.90" (en) from euro cents, without relying on browser locale data. */
export function formatEur(cents: number, lang: "is" | "en" = "is"): string {
  const whole = Math.floor(Math.abs(cents) / 100);
  const frac = String(Math.abs(cents) % 100).padStart(2, "0");
  return lang === "en"
    ? `${cents < 0 ? "-" : ""}€${formatCount(whole, "en")}.${frac}`
    : `${cents < 0 ? "-" : ""}${formatCount(whole)},${frac} €`;
}
/** "$39" / "$39.50" from US-dollar cents (English storefront, Stripe USD checkout). */
export function formatUsd(cents: number): string {
  const whole = Math.floor(Math.abs(cents) / 100);
  const frac = Math.abs(cents) % 100;
  return `${cents < 0 ? "-" : ""}$${formatCount(whole, "en")}${frac ? `.${String(frac).padStart(2, "0")}` : ""}`;
}
/** PayPal amount string ("34.90") from euro cents. */
export function toPaypalValue(cents: number): string {
  if (!Number.isInteger(cents) || cents <= 0) throw new Error("Ógilt verð í evrum.");
  return `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, "0")}`;
}
