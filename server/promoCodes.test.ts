import { describe, expect, it } from "vitest";
import { normalizePromoInput } from "./promoCodes";
describe("promo codes", () => {
  it("normalizes and validates", () => {
    expect(normalizePromoInput({ code: " launch20 ", percentOff: 20 }).code).toBe("LAUNCH20");
    expect(() => normalizePromoInput({ code: "A_B", percentOff: 20 })).toThrow();
    expect(() => normalizePromoInput({ code: "a b", percentOff: 20 })).toThrow();
    expect(() => normalizePromoInput({ code: "OK1", percentOff: 0 })).toThrow();
    expect(() => normalizePromoInput({ code: "OK1", percentOff: 101 })).toThrow();
    expect(() => normalizePromoInput({ code: "OK1", percentOff: 10, expiresAt: 1000 })).toThrow();
    expect(() => normalizePromoInput({ code: "OK1", percentOff: 10, maxRedemptions: 0 })).toThrow();
  });
});
