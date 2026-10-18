import { describe, expect, it } from "vitest";
import { checkSessionMatchesPurchase } from "./billing";
import { CREDIT_PACKS, formatUsd, toStripeIskAmount } from "../shared/creditPacks";

const pack = CREDIT_PACKS[0];
const base = { packId: pack.id, userOpenId: "u1", amountIsk: pack.priceIsk };
const session = (over: Record<string, unknown>) =>
  ({ id: "cs_x", mode: "payment", status: "complete", payment_status: "paid", client_reference_id: "u1", payment_intent: null, ...over }) as never;

describe("USD checkout for international buyers", () => {
  it("every pack has a USD price", () => {
    for (const p of CREDIT_PACKS) expect(p.priceUsdCents).toBeGreaterThan(0);
    expect(formatUsd(3900)).toBe("$39");
    expect(formatUsd(4950)).toBe("$49.50");
  });
  it("accepts a USD session that matches the stored USD purchase", () => {
    const purchase = { ...base, currency: "usd", amountMinor: pack.priceUsdCents };
    expect(checkSessionMatchesPurchase(session({ currency: "usd", amount_subtotal: pack.priceUsdCents }), purchase)).toBe(true);
  });
  it("rejects wrong currency or amount for USD purchases", () => {
    const purchase = { ...base, currency: "usd", amountMinor: pack.priceUsdCents };
    expect(checkSessionMatchesPurchase(session({ currency: "isk", amount_subtotal: pack.priceUsdCents }), purchase)).toBe(false);
    expect(checkSessionMatchesPurchase(session({ currency: "usd", amount_subtotal: pack.priceUsdCents - 1 }), purchase)).toBe(false);
    expect(checkSessionMatchesPurchase(session({ currency: "usd", amount_subtotal: 1 }), { ...purchase, amountMinor: 1 })).toBe(false);
  });
  it("ISK purchases still verify as before", () => {
    expect(checkSessionMatchesPurchase(session({ currency: "isk", amount_subtotal: toStripeIskAmount(pack.priceIsk) }), { ...base, currency: "isk" })).toBe(true);
    expect(checkSessionMatchesPurchase(session({ currency: "usd", amount_subtotal: toStripeIskAmount(pack.priceIsk) }), { ...base, currency: "isk" })).toBe(false);
  });
});
