/**
 * Phase 88 — payments inside generated apps (shared rules for server, dashboard and tests).
 *
 * Money is stored the way Stripe expects it: integer minor units. Every supported currency is
 * sent with two decimals; ISK is a Stripe special case (zero-decimal, but represented as a
 * two-decimal value whose decimals are always 00), so ISK amounts must be divisible by 100.
 */
import { z } from "zod";

export const APP_CURRENCIES = ["isk", "eur", "usd", "gbp", "dkk", "nok", "sek"] as const;
export type AppCurrency = (typeof APP_CURRENCIES)[number];

/** Smallest chargeable amount per currency, in minor units (Stripe minimums, ISK ~ 100 kr). */
export const MIN_AMOUNT: Record<AppCurrency, number> = {
  isk: 10_000,
  eur: 50,
  usd: 50,
  gbp: 30,
  dkk: 250,
  nok: 300,
  sek: 300,
};
/** Largest single product price (minor units); keeps typos like an extra zero bounded. */
export const MAX_AMOUNT = 99_999_999;
export const MAX_QUANTITY = 20;

/** Amplify's platform fee on app sales, in basis points (300 = 3%). */
export const PLATFORM_FEE_BPS = 300;

export const PRODUCT_SLUG = /^[a-z0-9](?:[a-z0-9-]{0,46}[a-z0-9])?$/;

export function isAppCurrency(value: unknown): value is AppCurrency {
  return typeof value === "string" && (APP_CURRENCIES as readonly string[]).includes(value);
}

/** Major units (what a person types: 4900 kr, 12.50 €) → Stripe minor units. */
export function toMinorUnits(major: number, currency: AppCurrency): number {
  if (!Number.isFinite(major)) return NaN;
  if (currency === "isk") return Math.round(major) * 100;
  return Math.round(major * 100);
}

export function toMajorUnits(minor: number, currency: AppCurrency): number {
  return currency === "isk" ? Math.round(minor / 100) : minor / 100;
}

export function validateAmount(minor: number, currency: AppCurrency, lang: "is" | "en" = "is"): string | null {
  if (!Number.isInteger(minor)) return lang === "en" ? "The price must be a whole number." : "Verð verður að vera heil tala.";
  if (currency === "isk" && minor % 100 !== 0) return lang === "en" ? "Prices in krónur cannot include aurar." : "Verð í krónum má ekki hafa aura.";
  if (minor < MIN_AMOUNT[currency]) return lang === "en" ? `The minimum price is ${formatMoney(MIN_AMOUNT[currency], currency)}.` : `Lægsta verð er ${formatMoney(MIN_AMOUNT[currency], currency)}.`;
  if (minor > MAX_AMOUNT) return lang === "en" ? "The price is too high." : "Verðið er of hátt.";
  return null;
}

/** Platform fee for a total (minor units); ISK fees are rounded to whole krónur. */
export function platformFee(totalMinor: number, currency: AppCurrency, bps = PLATFORM_FEE_BPS): number {
  const raw = (totalMinor * bps) / 10_000;
  if (currency === "isk") return Math.round(raw / 100) * 100;
  return Math.round(raw);
}

const LOCALE_FOR: Record<AppCurrency, string> = {
  isk: "is-IS",
  eur: "de-DE",
  usd: "en-US",
  gbp: "en-GB",
  dkk: "da-DK",
  nok: "nb-NO",
  sek: "sv-SE",
};

export function formatMoney(minor: number, currency: AppCurrency, locale?: string): string {
  const major = toMajorUnits(minor, currency);
  try {
    return new Intl.NumberFormat(locale ?? LOCALE_FOR[currency], {
      style: "currency",
      currency: currency.toUpperCase(),
      minimumFractionDigits: currency === "isk" ? 0 : 2,
      maximumFractionDigits: currency === "isk" ? 0 : 2,
    }).format(major);
  } catch {
    return `${major} ${currency.toUpperCase()}`;
  }
}

/** Turns a product name into an ASCII slug (Icelandic letters transliterated). */
export function productSlugFrom(name: string): string {
  const map: Record<string, string> = { "á": "a", "é": "e", "í": "i", "ó": "o", "ú": "u", "ý": "y", "ð": "d", "þ": "th", "æ": "ae", "ö": "o", "ø": "o", "å": "a", "ä": "a", "ü": "u", "ß": "ss" };
  const ascii = name
    .toLowerCase()
    .split("")
    .map(char => map[char] ?? char)
    .join("")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48)
    .replace(/-+$/g, "");
  return ascii || "vara";
}

export const appProductInputSchema = z.object({
  slug: z.string().trim().regex(PRODUCT_SLUG, "Auðkenni má aðeins innihalda a–z, 0–9 og bandstrik."),
  name: z.string().trim().min(1, "Vantar heiti.").max(120),
  description: z.string().trim().max(500).default(""),
  /** Minor units (see toMinorUnits). */
  amount: z.number().int(),
  currency: z.enum(APP_CURRENCIES),
  active: z.boolean().default(true),
}).superRefine((value, ctx) => {
  const problem = validateAmount(value.amount, value.currency);
  if (problem) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["amount"], message: problem });
});
export type AppProductInput = z.infer<typeof appProductInputSchema>;

export const APP_ORDER_STATUSES = ["pending", "paid", "expired", "refunded"] as const;
export type AppOrderStatus = (typeof APP_ORDER_STATUSES)[number];

/** What a generated app may see about a product. */
export type PublicAppProduct = {
  id: string;
  name: string;
  description: string;
  amount: number;
  currency: AppCurrency;
  price: string;
};

/** What a generated app may see about an order (no fees or Stripe ids beyond the session ref). */
export type PublicAppOrder = {
  id: number;
  product: string;
  productName: string;
  quantity: number;
  amount: number;
  currency: AppCurrency;
  total: string;
  status: AppOrderStatus;
  createdAt: string;
  paidAt: string | null;
};

/** Stripe Checkout must be the only place the host navigates to on a payment request. */
export function isStripeCheckoutUrl(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname === "checkout.stripe.com";
  } catch {
    return false;
  }
}

/** Query parameter the host reads after Stripe redirects the buyer back. */
export const PAYMENT_RETURN_PARAM = "amplify_paid";
export const PAYMENT_CANCEL_PARAM = "amplify_cancelled";
export const CHECKOUT_SESSION_ID = /^cs_(test|live)_[A-Za-z0-9]{10,200}$/;
