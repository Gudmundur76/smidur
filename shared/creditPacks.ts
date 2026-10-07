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
    credits: 100,
    priceIsk: 4900,
    description: "Fyrir fyrstu vefsíðuna og nokkrar breytingar.",
    highlight: false,
  },
  {
    id: "voxtur",
    name: "Vöxtur",
    credits: 500,
    priceIsk: 14900,
    description: "Fyrir lítil fyrirtæki sem byggja og bæta reglulega.",
    highlight: true,
  },
  {
    id: "stofa",
    name: "Stofa",
    credits: 1500,
    priceIsk: 34900,
    description: "Fyrir stofur og teymi með mörg verkefni í gangi.",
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

/** Groups an integer with Icelandic thousand separators ("1.500") without relying on browser locale data. */
export function formatCount(value: number): string {
  const sign = value < 0 ? "-" : "";
  const digits = String(Math.abs(Math.round(value)));
  return `${sign}${digits.replace(/\B(?=(\d{3})+(?!\d))/g, ".")}`;
}

/** Formats whole krónur as "14.900 kr." without relying on browser is-IS locale data. */
export function formatIsk(amount: number): string {
  return `${formatCount(amount)} kr.`;
}
