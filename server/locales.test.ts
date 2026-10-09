import { describe, expect, it } from "vitest";
import { createGeneratedAppSpec } from "../shared/appSpec";
import { designSystemSchema } from "../shared/designEngine";
import {
  DEFAULT_LOCALE,
  DEFAULT_MARKET,
  SUPPORTED_LOCALES,
  SUPPORTED_MARKETS,
  inferMarketFromLocale,
  localeSchema,
  marketLocaleGuidance,
  marketSchema,
} from "../shared/locales";
import { visualKitSchema } from "../shared/visualKit";
import { injectDesignPlan, planDesign } from "./design";
import { buildCreatePrompt } from "./codegen/prompt";

const THEME = {
  name: "Amplify Nordic",
  background: "#0b0d0a",
  surface: "#141812",
  text: "#f4f6ef",
  muted: "#9aa394",
  accent: "#c9f66b",
  displayFont: "sans" as const,
};

describe("target locales and markets", () => {
  it("accepts the supported set and rejects unsupported values", () => {
    expect(localeSchema.options).toEqual(SUPPORTED_LOCALES);
    expect(marketSchema.options).toEqual(SUPPORTED_MARKETS);
    for (const locale of SUPPORTED_LOCALES) expect(localeSchema.parse(locale)).toBe(locale);
    for (const market of SUPPORTED_MARKETS) expect(marketSchema.parse(market)).toBe(market);
    expect(() => localeSchema.parse("fr-FR")).toThrow();
    expect(() => marketSchema.parse("asia")).toThrow();
  });

  it("keeps Icelandic as the default and infers likely markets from languages", () => {
    expect(DEFAULT_LOCALE).toBe("is-IS");
    expect(DEFAULT_MARKET).toBe("iceland");
    expect(inferMarketFromLocale("is-IS")).toBe("iceland");
    expect(inferMarketFromLocale("en-US")).toBe("north-america");
    expect(inferMarketFromLocale("da-DK")).toBe("nordics");
    expect(inferMarketFromLocale("nb-NO")).toBe("nordics");
    expect(inferMarketFromLocale("sv-SE")).toBe("nordics");
    expect(inferMarketFromLocale("de-DE")).toBe("europe");
  });

  it("backs old records with default design-system and Visual Kit locale/market values", () => {
    const designSystem = designSystemSchema.parse({});
    expect(designSystem.locale).toBe("is-IS");
    expect(designSystem.market).toBe("iceland");
    const visualKit = visualKitSchema.parse({ direction: "Skýr focal point", palette: ["#0b0d0a"], assets: [] });
    expect(visualKit.locale).toBe("is-IS");
  });

  it("writes prompt guidance for the requested output language and market", () => {
    const guidance = marketLocaleGuidance("sv-SE", "nordics");
    expect(guidance).toContain("Target language: Swedish (sv-SE)");
    expect(guidance).toContain("Target market: Norðurlönd");
    expect(guidance).toContain("visitor-facing copy");
    expect(guidance).toContain("currency, phone/contact conventions");
  });

  it("lets planDesign and injectDesignPlan carry the target into the spec", () => {
    const plan = planDesign("Build a booking site for a Copenhagen yoga studio", null, { locale: "da-DK", market: "nordics" });
    expect(plan.locale).toBe("da-DK");
    expect(plan.market).toBe("nordics");
    const spec = injectDesignPlan(plan, "Nordlys Yoga");
    expect(spec.designSystem.locale).toBe("da-DK");
    expect(spec.designSystem.market).toBe("nordics");
    expect(spec.visualKit.locale).toBe("da-DK");
    expect(spec.visualKit.direction).toContain("Danish");
  });

  it("passes target language guidance through create prompts, including asset alt-text rules", () => {
    const prompt = buildCreatePrompt({
      prompt: "Build a landing page for a Berlin architecture studio",
      suggestion: "A concise multilingual build plan",
      name: "Atelier Nord",
      theme: THEME,
      entities: [],
      assets: [{ url: "/manus-storage/visual-kit/hero.png", label: "Hero image" }],
      locale: "de-DE",
      market: "europe",
    });
    expect(prompt).toContain("Target language: German (de-DE)");
    expect(prompt).toContain("Target market: Evrópa");
    expect(prompt).toContain("alt-texta á marktungumálinu");
  });

  it("round-trips locale and market in generated specs for codegen context", () => {
    const spec = createGeneratedAppSpec("website", "Studio");
    spec.designSystem.locale = "en-US";
    spec.designSystem.market = "north-america";
    spec.visualKit.locale = "en-US";
    expect(spec.designSystem.locale).toBe("en-US");
    expect(spec.designSystem.market).toBe("north-america");
  });
});
