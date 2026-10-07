import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { appSpecSchema, isPlaceholderSpec } from "../shared/appSpec";
import { architectAppSpec, buildFallbackSpec, normalizeArchitectOutput } from "./architect";
import { planDesign } from "./design";

const PROMPT = "Vefsíða fyrir arkitektastofu með verkefnasafni, þjónustu og fyrirspurnarformi.";
const SUGGESTION = [
  "Forsíða",
  "- Sérhönnuð rými fyrir íslenskt landslag",
  "Verkefni",
  "- Hús við Hvalfjörð",
  "- Skrifstofur í Reykjavík",
  "Þjónusta",
  "- Frumhönnun",
  "- Byggingarleyfi",
].join("\n");

const llmWebsite = {
  appType: "website",
  name: "Arkitektastofa",
  pages: [
    { id: "home", title: "Forsíða", layout: "landing", sections: [
      { type: "hero", heading: "Sérhönnuð rými", body: "Hönnun sem tengir stað og fólk.", ctaLabel: "Sjá verkefni", ctaPageId: "projects" },
      { type: "features", heading: "Þjónusta", items: [{ title: "Frumhönnun", body: "Hugmynd að fyrstu teikningu." }] },
    ] },
    { id: "projects", title: "Verkefni", layout: "landing", sections: [
      { type: "gallery", heading: "Valin verkefni", items: [{ title: "Hús við Hvalfjörð", caption: "Íbúðarhús, 2024" }] },
    ] },
    { id: "contact", title: "Hafa samband", layout: "landing", sections: [
      { type: "contact", heading: "Segðu okkur frá verkefninu", body: "Við svörum innan tveggja daga.", entityId: "inquiry" },
    ] },
    { id: "projects-admin", title: "Verkefnalisti", layout: "table", entityId: "projects" },
  ],
  entities: [
    { id: "inquiry", label: "Fyrirspurn", pluralLabel: "Fyrirspurnir", fields: [
      { id: "name", label: "Nafn", type: "text", required: true },
      { id: "email", label: "Netfang", type: "email", required: true },
      { id: "message", label: "Skilaboð", type: "textarea", required: true },
    ] },
    { id: "projects", label: "Verkefni", pluralLabel: "Verkefni", fields: [{ id: "title", label: "Titill", type: "text", required: true }] },
    { id: "team", label: "Starfsmaður", pluralLabel: "Teymi", fields: [{ id: "name", label: "Nafn", type: "text", required: true }] },
  ],
};

describe("App Architect", () => {
  const plan = planDesign(PROMPT, SUGGESTION);

  it("turns LLM output into a valid website spec with real sections", () => {
    const spec = normalizeArchitectOutput(llmWebsite, { name: "Nýtt verkefni", plan, fallbackAppType: "website" });
    expect(appSpecSchema.safeParse(spec).success).toBe(true);
    expect(spec.appType).toBe("website");
    expect(spec.name).toBe("Arkitektastofa");
    expect(spec.pages[0].sections?.[0].type).toBe("hero");
    expect(isPlaceholderSpec(spec)).toBe(false);
  });

  it("keeps only data a website actually uses and keeps admin tables out of the public menu", () => {
    const spec = normalizeArchitectOutput(llmWebsite, { name: "Nýtt verkefni", plan, fallbackAppType: "website" });
    // "team" is used by no page or form, so it is dropped; "inquiry" backs the contact form.
    expect(spec.entities.map(entity => entity.id)).toContain("inquiry");
    expect(spec.entities.map(entity => entity.id)).not.toContain("team");
    const navTargets = spec.navigation.map(item => spec.pages.find(page => page.id === item.pageId)?.layout);
    expect(navTargets.every(layout => layout === "landing")).toBe(true);
  });

  it("never lets a hero CTA point at a page that does not exist", () => {
    const broken = structuredClone(llmWebsite);
    const firstSections = (broken.pages[0] as { sections: Array<{ ctaPageId?: string }> }).sections;
    firstSections[0].ctaPageId = "../../admin";
    const spec = normalizeArchitectOutput(broken, { name: "Nýtt verkefni", plan, fallbackAppType: "website" });
    const hero = spec.pages[0].sections?.[0];
    const target = hero && hero.type === "hero" ? hero.ctaPageId : undefined;
    expect(target === undefined || spec.pages.some(page => page.id === target)).toBe(true);
  });

  it("builds a complete deterministic website when the model is unavailable", () => {
    const spec = buildFallbackSpec(PROMPT, SUGGESTION, "Nýtt verkefni", plan);
    expect(appSpecSchema.safeParse(spec).success).toBe(true);
    expect(spec.appType).toBe("website");
    expect(spec.pages[0].sections?.some(section => section.type === "hero")).toBe(true);
    expect(spec.pages.some(page => page.sections?.some(section => section.type === "contact"))).toBe(true);
    expect(spec.entities.some(entity => entity.id === "inquiry")).toBe(true);
  });

  it("flags the old one-page build plan as a placeholder that needs rebuilding", () => {
    const legacy = appSpecSchema.parse({
      ...buildFallbackSpec(PROMPT, SUGGESTION, "Arkitektastofa", plan),
      appType: "generic",
      entities: [],
      pages: [{ id: "overview", title: "Yfirlit", path: "/", layout: "dashboard" }],
      navigation: [{ label: "Yfirlit", pageId: "overview", icon: "layout-dashboard" }],
      actions: [],
    });
    expect(isPlaceholderSpec(legacy)).toBe(true);
  });
});

describe("architectAppSpec provider handling", () => {
  const originalEnv = { url: process.env.MANUS_API_URL, key: process.env.MANUS_API_KEY, openRouter: process.env.OPENROUTER_API_KEY, chain: process.env.PLANNING_MODELS };
  beforeEach(() => {
    process.env.MANUS_API_URL = "https://llm.example.test";
    process.env.MANUS_API_KEY = "test-key";
    // Manus provider path only; the OpenRouter chain is covered in planningLlm.test.ts.
    delete process.env.OPENROUTER_API_KEY;
    delete process.env.PLANNING_MODELS;
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    process.env.MANUS_API_URL = originalEnv.url;
    process.env.MANUS_API_KEY = originalEnv.key;
    if (originalEnv.openRouter === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = originalEnv.openRouter;
    if (originalEnv.chain === undefined) delete process.env.PLANNING_MODELS;
    else process.env.PLANNING_MODELS = originalEnv.chain;
  });

  it("uses the model output and GPT-5 token parameters when the provider succeeds", async () => {
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(llmWebsite) } }] }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const result = await architectAppSpec({ prompt: PROMPT, suggestion: SUGGESTION, name: "Nýtt verkefni" });
    expect(result.source).toBe("llm");
    expect(result.spec.name).toBe("Arkitektastofa");
    const body = JSON.parse(String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body));
    expect(body.max_completion_tokens).toBeGreaterThan(0);
    expect(body.max_tokens).toBeUndefined();
  });

  it("falls back to a real website instead of failing when the model returns garbage", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: "ekki JSON" } }] }), { status: 200 })));
    const result = await architectAppSpec({ prompt: PROMPT, suggestion: SUGGESTION, name: "Nýtt verkefni" });
    expect(result.source).toBe("fallback");
    expect(result.spec.appType).toBe("website");
    expect(isPlaceholderSpec(result.spec)).toBe(false);
  });

  it("falls back when the provider errors", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.stubGlobal("fetch", vi.fn(async () => new Response("upstream down", { status: 503 })));
    const result = await architectAppSpec({ prompt: PROMPT, suggestion: SUGGESTION, name: "Nýtt verkefni" });
    expect(result.source).toBe("fallback");
    expect(appSpecSchema.safeParse(result.spec).success).toBe(true);
  });
});
