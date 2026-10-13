import { describe, expect, it } from "vitest";
import {
  WL_PLANS,
  computeWlStatement,
  defaultWlSettings,
  effectiveEngines,
  getWlPlan,
  isTenantOpenId,
  packAmountMinor,
  tenantOpenId,
  tenantOutputLocale,
  wlSettingsSchema,
} from "../shared/whiteLabel";
import { WL_MESSAGES_EN, WL_MESSAGE_KEYS, formatWlMessage, sanitizeWlMessages } from "../shared/whiteLabelMessages";
import { detectTenantMode, isMainClientHost, tenantSlugFromPath } from "../client/src/whiteLabel/tenantEnv";
import { isMainHost, normalizeHost, parseTenantSettings, toPublicTenant } from "./whiteLabel/store";

describe("Phase 84 — white-label plans and settlement", () => {
  it("keeps every plan's wholesale price above measured AI cost (≈3.4 kr/credit) with margin", () => {
    for (const plan of WL_PLANS) expect(plan.wholesaleIsk / 3.4).toBeGreaterThan(2.5);
    expect(getWlPlan("game").engines).toEqual(["game"]);
    expect(getWlPlan("nope").id).toBe("studio");
  });

  it("computes a monthly statement where Amplify earns wholesale + plan fee", () => {
    const plan = getWlPlan("studio");
    const s = computeWlStatement({ plan, vatRate: 0.24, grossIsk: 248_000, purchases: 20, creditsConsumed: 3_000 });
    expect(s.vatIsk).toBe(48_000);
    expect(s.wholesaleIsk).toBe(36_000);
    expect(s.planFeeIsk).toBe(49_900);
    expect(s.paymentFeesIsk).toBe(Math.round(248_000 * 0.015 + 200));
    expect(s.payoutIsk).toBe(248_000 - 48_000 - s.paymentFeesIsk - 36_000 - 49_900);
    expect(s.amplifyRevenueIsk).toBe(36_000 + 49_900);
  });

  it("limits engines to the plan", () => {
    expect(effectiveEngines({ engines: ["web", "game"] }, getWlPlan("game"))).toEqual(["game"]);
    expect(effectiveEngines({ engines: ["web"] }, getWlPlan("game"))).toEqual(["game"]);
    expect(effectiveEngines({ engines: ["app", "game"] }, getWlPlan("agency"))).toEqual(["app", "game"]);
  });

  it("validates settings and defaults to English", () => {
    const settings = defaultWlSettings("Pixel Forge");
    expect(settings.locale).toBe("en");
    expect(wlSettingsSchema.parse(settings).branding.primary).toMatch(/^#/);
    expect(() => wlSettingsSchema.parse({ ...settings, locale: "not a locale" })).toThrow();
    expect(() => wlSettingsSchema.parse({ ...settings, packs: [settings.packs[0], settings.packs[0]] })).toThrow();
    expect(packAmountMinor(9.99)).toBe(999);
  });

  it("maps interface locales to supported output locales", () => {
    expect(tenantOutputLocale("de")).toBe("de-DE");
    expect(tenantOutputLocale("is")).toBe("is-IS");
    expect(tenantOutputLocale("pl")).toBe("en-US");
  });
});

describe("Phase 84 — identity isolation", () => {
  it("namespaces partner users per tenant within 64 chars", () => {
    expect(tenantOpenId(7, "abc")).toBe("t7:abc");
    expect(tenantOpenId(7, "abc")).not.toBe(tenantOpenId(8, "abc"));
    const long = tenantOpenId(3, "x".repeat(80));
    expect(long.length).toBeLessThanOrEqual(64);
    expect(long).toBe(tenantOpenId(3, "x".repeat(80)));
    expect(isTenantOpenId(long)).toBe(true);
    expect(isTenantOpenId("manus-user-1")).toBe(false);
  });
});

describe("Phase 84 — interface language", () => {
  it("accepts only known keys with matching placeholders", () => {
    const clean = sanitizeWlMessages({
      "nav.signIn": "Anmelden",
      "credits.amount": "{count} Credits",
      "nav.balance": "Guthaben",
      "unknown.key": "x",
    });
    expect(clean["nav.signIn"]).toBe("Anmelden");
    expect(clean["credits.amount"]).toBe("{count} Credits");
    expect(clean["nav.balance" as keyof typeof clean]).toBeUndefined();
    expect(Object.keys(clean)).not.toContain("unknown.key");
    expect(formatWlMessage("{count} credits", { count: 5 })).toBe("5 credits");
    expect(WL_MESSAGE_KEYS.length).toBeGreaterThan(40);
    expect(WL_MESSAGES_EN["composer.build"]).toMatch(/[A-Za-z]/);
  });

  it("public tenant merges English defaults with the stored translation for the active locale", () => {
    const settings = { ...defaultWlSettings("Spielwerk"), locale: "de", languageName: "Deutsch" };
    const row = {
      id: 1, slug: "spielwerk", plan: "studio", status: "active", settings, ownerOpenId: "o",
      messages: { "nav.signIn": "Anmelden" }, messagesLocale: "de",
      createdAt: new Date(), updatedAt: new Date(),
    } as unknown as Parameters<typeof toPublicTenant>[0];
    const pub = toPublicTenant(row, "/w/spielwerk");
    expect(pub.messages["nav.signIn"]).toBe("Anmelden");
    expect(pub.messages["composer.build"]).toBe(WL_MESSAGES_EN["composer.build"]);
    expect(pub.basePath).toBe("/w/spielwerk");
    expect(JSON.stringify(pub)).not.toContain("ownerOpenId");
    const stale = toPublicTenant({ ...row, messagesLocale: "fr" } as typeof row, "");
    expect(stale.messages["nav.signIn"]).toBe(WL_MESSAGES_EN["nav.signIn"]);
    expect(parseTenantSettings(row).locale).toBe("de");
  });
});

describe("Phase 84 — host detection", () => {
  it("treats Amplify hosts as main and everything else as partner domains", () => {
    expect(isMainHost("amplify.is")).toBe(true);
    expect(isMainHost("www.amplify.is")).toBe(true);
    expect(isMainHost("futhark.online")).toBe(false);
    expect(normalizeHost("FUTHARK.online.:443")).toBe("futhark.online");
    expect(isMainClientHost("smidur-ontgpr4b.manus.space")).toBe(true);
    expect(isMainClientHost("futhark.online")).toBe(false);
  });

  it("detects /w/<slug> paths and partner domains on the client", () => {
    expect(tenantSlugFromPath("/w/pixel-forge/p/3")).toBe("pixel-forge");
    expect(tenantSlugFromPath("/stofa")).toBeNull();
    expect(detectTenantMode({ hostname: "amplify.is", pathname: "/w/pixel-forge" })).toEqual({ kind: "path", slug: "pixel-forge", basePath: "/w/pixel-forge" });
    expect(detectTenantMode({ hostname: "amplify.is", pathname: "/stofa" })).toBeNull();
    expect(detectTenantMode({ hostname: "futhark.online", pathname: "/" })).toEqual({ kind: "domain", basePath: "" });
  });
});
