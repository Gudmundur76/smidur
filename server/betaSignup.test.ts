import { describe, expect, it } from "vitest";
import { betaRateLimitHit, signupSchema } from "./betaSignup";

describe("Phase 64 — beta (signup, gallery, inngangskóðar)", () => {
  it("signup-samningur fellur á tómt nafn og ógilt netfang", () => {
    expect(signupSchema.safeParse({ name: "Jón", email: "jon@example.is" }).success).toBe(true);
    expect(signupSchema.safeParse({ name: "J", email: "jon@example.is" }).success).toBe(false);
    expect(signupSchema.safeParse({ name: "Jón Jónsson", email: "ekki-netfang" }).success).toBe(false);
    expect(signupSchema.safeParse({ name: "Jón", email: "jon@example.is", note: "Vil byggja vefsíðu" }).success).toBe(true);
  });

  it("signup-samningur styttir of langa nótu", () => {
    expect(signupSchema.safeParse({ name: "Jón Jónsson", email: "jon@example.is", note: "x".repeat(501) }).success).toBe(false);
  });

  it("rate-limit leyfir max og lokar glugganum", () => {
    const now = Date.now();
    const key = `test:${Math.random()}`;
    for (let i = 0; i < 5; i++) expect(betaRateLimitHit(key, 5, now)).toBe(true);
    expect(betaRateLimitHit(key, 5, now)).toBe(false);
    // nýr gluggi leyfir aftur
    expect(betaRateLimitHit(key, 5, now + 11 * 60_000)).toBe(true);
  });
});
