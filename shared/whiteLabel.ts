import { z } from "zod";
import { SUPPORTED_LOCALES, type SupportedLocale } from "./locales";

/**
 * Phase 84 — white-label partners ("tenants").
 *
 * A partner runs its own branded builder on its own domain (or amplify.is/w/<slug>),
 * chooses which engines it offers (web / app / game), sells its own credit packs in its
 * own currency, and shows the interface in any language (English by default).
 *
 * Amplify is merchant of record in v1: it collects the partner's sales through Stripe and
 * settles monthly: gross sales − VAT − payment fees − wholesale credits consumed − plan fee.
 */

export const WL_ENGINES = ["web", "app", "game"] as const;
export type WlEngine = (typeof WL_ENGINES)[number];

export const WL_CURRENCIES = ["isk", "eur", "usd", "gbp", "dkk", "nok", "sek", "pln", "chf", "cad"] as const;
export type WlCurrency = (typeof WL_CURRENCIES)[number];

/** Approximate ISK value of one unit, used only for statements and economics (Stripe charges the real amount). */
export const WL_FX_TO_ISK: Record<WlCurrency, number> = {
  isk: 1, eur: 143, usd: 122, gbp: 165, dkk: 19, nok: 11.5, sek: 11.5, pln: 33, chf: 150, cad: 88,
};

export const WL_PLAN_IDS = ["game", "studio", "agency"] as const;
export type WlPlanId = (typeof WL_PLAN_IDS)[number];

export type WlPlan = {
  id: WlPlanId;
  name: string;
  /** Monthly platform fee in ISK, excluding VAT. */
  monthlyIsk: number;
  /** Price Amplify charges per credit the partner's customers consume (ISK). */
  wholesaleIsk: number;
  /** Engines the plan may enable. */
  engines: readonly WlEngine[];
  maxDomains: number;
  /** "Powered by Amplify" footer may be hidden. */
  removableBadge: boolean;
  summary: string;
};

/**
 * Pricing rationale (Phase 84, measured 30 d): AI cost ≈ 3.4 kr per credit spent
 * ($19.39 / 696 credits) before images/3D. Wholesale 9–14 kr keeps ≥2.6× gross margin on
 * consumption, while partners can resell at 25–60 kr per credit (Amplify retail: 23–49 kr).
 */
export const WL_PLANS: readonly WlPlan[] = [
  {
    id: "game",
    name: "Game Engine",
    monthlyIsk: 19_900,
    wholesaleIsk: 14,
    engines: ["game"],
    maxDomains: 1,
    removableBadge: false,
    summary: "A branded game builder: 2D/3D browser games, English game UI, one domain.",
  },
  {
    id: "studio",
    name: "Studio",
    monthlyIsk: 49_900,
    wholesaleIsk: 12,
    engines: ["web", "app", "game"],
    maxDomains: 3,
    removableBadge: true,
    summary: "Websites, apps and games under your brand, any interface language, three domains.",
  },
  {
    id: "agency",
    name: "Agency",
    monthlyIsk: 149_000,
    wholesaleIsk: 9,
    engines: ["web", "app", "game"],
    maxDomains: 10,
    removableBadge: true,
    summary: "High volume: lowest wholesale rate, ten domains, priority build capacity.",
  },
] as const;

export function getWlPlan(id: string | null | undefined): WlPlan {
  return WL_PLANS.find(plan => plan.id === id) ?? WL_PLANS[1];
}

export const WL_SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/;
export const WL_RESERVED_SLUGS = new Set(["amplify", "admin", "api", "www", "app", "w", "share", "static", "assets"]);
export const WL_LOCALE_PATTERN = /^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,2}$/;
export const WL_HOST_PATTERN = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

const hexColor = z.string().trim().regex(/^#[0-9a-fA-F]{6}$/, "Use a #RRGGBB colour.");

export const wlBrandingSchema = z.object({
  name: z.string().trim().min(2).max(60),
  tagline: z.string().trim().max(140).default("Describe it. We build it."),
  logoUrl: z.string().trim().max(600).regex(/^(https:\/\/|\/manus-storage\/)/, "Use an https:// or /manus-storage/ URL.").nullable().default(null),
  primary: hexColor.default("#7FB7C9"),
  background: hexColor.default("#0B0F12"),
  surface: hexColor.default("#141A1F"),
  text: hexColor.default("#E8E1D1"),
  /** Display font family name (system fallback when not loaded). */
  displayFont: z.string().trim().max(60).default("Georgia"),
  supportEmail: z.string().trim().email().max(200).nullable().default(null),
  hideBadge: z.boolean().default(false),
});
export type WlBranding = z.infer<typeof wlBrandingSchema>;

export const wlPackSchema = z.object({
  id: z.string().trim().regex(/^[a-z0-9-]{2,24}$/),
  name: z.string().trim().min(1).max(40),
  credits: z.number().int().min(10).max(100_000),
  /** Price in major units of the tenant currency, VAT inclusive (e.g. 9.99 EUR, 4900 ISK). */
  price: z.number().positive().max(10_000_000),
  highlight: z.boolean().default(false),
});
export type WlPack = z.infer<typeof wlPackSchema>;

export const wlPacksSchema = z.array(wlPackSchema).min(1).max(6).refine(
  packs => new Set(packs.map(pack => pack.id)).size === packs.length,
  "Pack ids must be unique.",
);

export const wlEnginesSchema = z.array(z.enum(WL_ENGINES)).min(1).max(3).transform(list => [...new Set(list)] as WlEngine[]);

export const wlSettingsSchema = z.object({
  branding: wlBrandingSchema,
  engines: wlEnginesSchema,
  locale: z.string().trim().regex(WL_LOCALE_PATTERN, "Use a BCP-47 tag such as en, pl or pt-BR."),
  languageName: z.string().trim().min(2).max(40),
  currency: z.enum(WL_CURRENCIES),
  packs: wlPacksSchema,
  /** VAT rate included in pack prices (statement only). */
  vatRate: z.number().min(0).max(0.3).default(0.24),
  /** Free credits a new customer receives (counted as consumption when spent). */
  signupCredits: z.number().int().min(0).max(200).default(0),
});
export type WlSettings = z.infer<typeof wlSettingsSchema>;

export function defaultWlSettings(name: string): WlSettings {
  return {
    branding: wlBrandingSchema.parse({ name }),
    engines: ["web", "app", "game"],
    locale: "en",
    languageName: "English",
    currency: "usd",
    packs: [
      { id: "starter", name: "Starter", credits: 100, price: 39, highlight: false },
      { id: "growth", name: "Growth", credits: 500, price: 149, highlight: true },
      { id: "pro", name: "Pro", credits: 1500, price: 349, highlight: false },
    ],
    vatRate: 0.24,
    signupCredits: 0,
  };
}

/** Engines a tenant may actually offer = chosen ∩ plan. */
export function effectiveEngines(settings: Pick<WlSettings, "engines">, plan: WlPlan): WlEngine[] {
  const allowed = settings.engines.filter(engine => plan.engines.includes(engine));
  return allowed.length ? allowed : [plan.engines[0]];
}

/** Stripe unit_amount for a pack price. ISK is zero-decimal on Stripe but still sent ×100. */
export function packAmountMinor(price: number): number {
  return Math.round(price * 100);
}

export function amountMinorToIsk(amountMinor: number, currency: WlCurrency): number {
  return Math.max(1, Math.round((amountMinor / 100) * WL_FX_TO_ISK[currency]));
}

/** Tenant users get their own identity namespace: projects, credits and API keys are isolated per partner. */
export function tenantOpenId(tenantId: number, baseOpenId: string): string {
  const raw = `t${tenantId}:${baseOpenId}`;
  if (raw.length <= 64) return raw;
  // Deterministic short form; FNV-1a over the base id keeps it stable without crypto imports.
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < baseOpenId.length; i++) {
    const c = baseOpenId.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c, 0x811c9dc5) >>> 0;
  }
  return `t${tenantId}:h${h1.toString(36)}${h2.toString(36)}`.slice(0, 64);
}

export function isTenantOpenId(openId: string): boolean {
  return /^t\d+:/.test(openId);
}

/** Generated web/app content language: the tenant locale when Amplify supports it, else English. */
export function tenantOutputLocale(locale: string): SupportedLocale {
  const lower = locale.toLowerCase();
  const exact = SUPPORTED_LOCALES.find(item => item.toLowerCase() === lower);
  if (exact) return exact;
  const base = lower.split("-")[0];
  const alias: Record<string, SupportedLocale> = { is: "is-IS", en: "en-US", da: "da-DK", nb: "nb-NO", no: "nb-NO", nn: "nb-NO", sv: "sv-SE", de: "de-DE" };
  return alias[base] ?? "en-US";
}

export type WlStatementInput = {
  plan: WlPlan;
  vatRate: number;
  /** Paid purchases in the period, in ISK equivalent (VAT inclusive). */
  grossIsk: number;
  purchases: number;
  /** Net credits consumed by the tenant's users (charges minus refunds). */
  creditsConsumed: number;
  /** Months covered (pro-rata plan fee). */
  months?: number;
};

export type WlStatement = {
  grossIsk: number;
  vatIsk: number;
  paymentFeesIsk: number;
  wholesaleIsk: number;
  planFeeIsk: number;
  payoutIsk: number;
  amplifyRevenueIsk: number;
};

/** Monthly settlement (Amplify = merchant of record in v1). Negative payout = partner owes Amplify. */
export function computeWlStatement(input: WlStatementInput): WlStatement {
  const gross = Math.max(0, Math.round(input.grossIsk));
  const vat = Math.round(gross - gross / (1 + input.vatRate));
  const paymentFees = Math.round(gross * 0.015 + input.purchases * 10);
  const wholesale = Math.max(0, Math.round(input.creditsConsumed)) * input.plan.wholesaleIsk;
  const planFee = Math.round(input.plan.monthlyIsk * (input.months ?? 1));
  const payout = gross - vat - paymentFees - wholesale - planFee;
  return {
    grossIsk: gross,
    vatIsk: vat,
    paymentFeesIsk: paymentFees,
    wholesaleIsk: wholesale,
    planFeeIsk: planFee,
    payoutIsk: payout,
    amplifyRevenueIsk: wholesale + planFee,
  };
}

/** Public shape returned to the tenant shell (no owner or financial data). */
export type PublicTenant = {
  id: number;
  slug: string;
  branding: WlBranding;
  engines: WlEngine[];
  locale: string;
  languageName: string;
  outputLocale: SupportedLocale;
  currency: WlCurrency;
  packs: WlPack[];
  messages: Record<string, string>;
  showBadge: boolean;
  /** "/w/<slug>" when served from amplify.is, "" on the partner's own domain. */
  basePath: string;
};
