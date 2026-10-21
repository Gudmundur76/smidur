import type Stripe from "stripe";
import { platformStripe } from "./billing";

/** Owner-managed Stripe promotion codes (percent off, applied at Stripe Checkout, which already allows promotion codes). */
export const PROMO_CODE_RE = /^[A-Z0-9-]{3,30}$/;

export type PromoInput = { code: string; percentOff: number; maxRedemptions?: number | null; expiresAt?: number | null; firstTimeOnly?: boolean };
export type PromoView = { id: string; code: string; percentOff: number | null; active: boolean; timesRedeemed: number; maxRedemptions: number | null; expiresAt: number | null; firstTimeOnly: boolean };

export function normalizePromoInput(input: PromoInput): Required<PromoInput> {
  const code = input.code.trim().toUpperCase();
  if (!PROMO_CODE_RE.test(code)) throw new Error("Code must be 3-30 characters: A-Z, 0-9 or -.");
  if (!Number.isInteger(input.percentOff) || input.percentOff < 1 || input.percentOff > 100) throw new Error("Percent off must be a whole number from 1 to 100.");
  const max = input.maxRedemptions ?? null;
  if (max !== null && (!Number.isInteger(max) || max < 1 || max > 100000)) throw new Error("Max redemptions must be 1-100000.");
  const exp = input.expiresAt ?? null;
  if (exp !== null && exp * 1000 < Date.now() + 60_000) throw new Error("Expiry must be in the future.");
  return { code, percentOff: input.percentOff, maxRedemptions: max, expiresAt: exp, firstTimeOnly: input.firstTimeOnly === true };
}

function toView(p: Stripe.PromotionCode): PromoView {
  const coupon = typeof p.promotion.coupon === "object" && p.promotion.coupon ? p.promotion.coupon : null;
  return {
    id: p.id,
    code: p.code,
    percentOff: coupon?.percent_off ?? null,
    active: p.active && (coupon ? coupon.valid : true),
    timesRedeemed: p.times_redeemed,
    maxRedemptions: p.max_redemptions ?? null,
    expiresAt: p.expires_at ?? null,
    firstTimeOnly: p.restrictions?.first_time_transaction === true,
  };
}

export async function createPromoCode(raw: PromoInput): Promise<PromoView> {
  const input = normalizePromoInput(raw);
  const stripe = platformStripe();
  const coupon = await stripe.coupons.create({
    percent_off: input.percentOff,
    duration: "once",
    name: `Amplify ${input.code}`,
    ...(input.maxRedemptions ? { max_redemptions: input.maxRedemptions } : {}),
    ...(input.expiresAt ? { redeem_by: input.expiresAt } : {}),
  });
  try {
    const promo = await stripe.promotionCodes.create({
      promotion: { type: "coupon", coupon: coupon.id },
      code: input.code,
      ...(input.maxRedemptions ? { max_redemptions: input.maxRedemptions } : {}),
      ...(input.expiresAt ? { expires_at: input.expiresAt } : {}),
      ...(input.firstTimeOnly ? { restrictions: { first_time_transaction: true } } : {}),
      expand: ["promotion.coupon"],
    });
    return toView(promo);
  } catch (error) {
    await stripe.coupons.del(coupon.id).catch(() => undefined);
    throw error;
  }
}

export async function listPromoCodes(): Promise<PromoView[]> {
  const res = await platformStripe().promotionCodes.list({ limit: 50, expand: ["data.promotion.coupon"] });
  return res.data.map(toView);
}

export async function setPromoActive(id: string, active: boolean): Promise<PromoView> {
  return toView(await platformStripe().promotionCodes.update(id, { active, expand: ["promotion.coupon"] }));
}
