import { afterEach, describe, expect, it, vi } from "vitest";
import { TRPCError } from "@trpc/server";
import {
  MODEL_CHOICES,
  MODEL_CHOICE_IDS,
  PREMIUM_SURCHARGE_CREDITS,
  creditsForChoice,
  getModelChoice,
  isModelChoiceId,
  isPremiumModelRef,
  premiumSurchargeRefund,
} from "../shared/aiModels";
import { BUILD_COST_CREDITS } from "../shared/const";
import { isModelChoiceAvailable, listModelChoices, resolveModelsForChoice } from "./codegen/modelChoice";
import { resolveCodegenModels } from "./codegen/llm";
import { appRouter } from "./routers";
import type { TrpcContext } from "./_core/context";

const WITH_KEY = { OPENROUTER_API_KEY: "sk-or-test" } as NodeJS.ProcessEnv;
const WITHOUT_KEY = {} as NodeJS.ProcessEnv;

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("model catalog and pricing", () => {
  it("prices standard models at the build cost and premium models with the surcharge", () => {
    expect(PREMIUM_SURCHARGE_CREDITS).toBeGreaterThan(0);
    for (const choice of MODEL_CHOICES) {
      const expected = choice.tier === "premium" ? BUILD_COST_CREDITS + PREMIUM_SURCHARGE_CREDITS : BUILD_COST_CREDITS;
      expect(creditsForChoice(choice.id)).toBe(expected);
    }
    expect(creditsForChoice("auto")).toBe(BUILD_COST_CREDITS);
    expect(creditsForChoice("claude-sonnet")).toBe(BUILD_COST_CREDITS + PREMIUM_SURCHARGE_CREDITS);
  });

  it("keeps ids, catalog order and lookups consistent", () => {
    expect(MODEL_CHOICES.map(choice => choice.id)).toEqual([...MODEL_CHOICE_IDS]);
    expect(MODEL_CHOICES.filter(choice => choice.recommended).map(choice => choice.id)).toEqual(["auto"]);
    expect(new Set(MODEL_CHOICES.map(choice => choice.modelRef)).size).toBe(MODEL_CHOICES.length);
    expect(isModelChoiceId("gemini-flash")).toBe(true);
    expect(isModelChoiceId("gpt-4")).toBe(false);
    expect(isModelChoiceId(null)).toBe(false);
    // Unknown or legacy values fall back to the automatic choice (standard price).
    expect(getModelChoice("ekki-til").id).toBe("auto");
    expect(getModelChoice(null).id).toBe("auto");
  });

  it("recognises premium models by their provider reference", () => {
    expect(isPremiumModelRef("openrouter:anthropic/claude-sonnet-5.5")).toBe(true);
    expect(isPremiumModelRef("openrouter:google/gemini-3.8-flash")).toBe(false);
    expect(isPremiumModelRef("claude-sonnet-4-6")).toBe(false);
    expect(isPremiumModelRef(null)).toBe(false);
  });
});

describe("premium surcharge refund", () => {
  const premium = "openrouter:anthropic/claude-sonnet-5.5";
  const fallback = "openrouter:google/gemini-3.8-flash";

  it("returns the surcharge when a fallback model finished a premium build", () => {
    expect(premiumSurchargeRefund("claude-sonnet", 12, fallback)).toBe(PREMIUM_SURCHARGE_CREDITS);
    expect(premiumSurchargeRefund("claude-sonnet", 12, "claude-sonnet-4-6")).toBe(PREMIUM_SURCHARGE_CREDITS);
    // First build after a draft: only the surcharge was charged on the build row.
    expect(premiumSurchargeRefund("claude-sonnet", PREMIUM_SURCHARGE_CREDITS, fallback)).toBe(PREMIUM_SURCHARGE_CREDITS);
  });

  it("refunds nothing when the premium model did the work or nothing premium was paid", () => {
    expect(premiumSurchargeRefund("claude-sonnet", 12, premium)).toBe(0);
    expect(premiumSurchargeRefund("gemini-flash", 6, "openrouter:deepseek/deepseek-v4.1-flash")).toBe(0);
    expect(premiumSurchargeRefund(null, 6, fallback)).toBe(0);
    // Never refund more than was charged (e.g. a free fix that somehow carries a premium choice).
    expect(premiumSurchargeRefund("claude-sonnet", 0, fallback)).toBe(0);
    expect(premiumSurchargeRefund("claude-sonnet", PREMIUM_SURCHARGE_CREDITS - 1, fallback)).toBe(0);
  });
});

describe("availability and public list", () => {
  it("only offers the automatic choice when OpenRouter is not configured", () => {
    const list = listModelChoices(WITHOUT_KEY);
    expect(list.filter(item => item.available).map(item => item.id)).toEqual(["auto"]);
    expect(isModelChoiceAvailable("claude-sonnet", { OPENROUTER_API_KEY: "   " } as NodeJS.ProcessEnv)).toBe(false);
  });

  it("offers every model with an OpenRouter key and never exposes provider references", () => {
    const list = listModelChoices(WITH_KEY);
    expect(list.every(item => item.available)).toBe(true);
    for (const item of list) {
      expect(item).not.toHaveProperty("modelRef");
      expect(JSON.stringify(item)).not.toContain("openrouter:");
      expect(item.credits).toBe(creditsForChoice(item.id));
    }
  });
});

describe("model chain per choice", () => {
  it("uses the default chain for auto, a missing choice and free fixes", () => {
    const chain = resolveCodegenModels(WITH_KEY);
    expect(resolveModelsForChoice("auto", WITH_KEY)).toEqual(chain);
    expect(resolveModelsForChoice(null, WITH_KEY)).toEqual(chain);
    expect(resolveModelsForChoice("legacy-value", WITH_KEY)).toEqual(chain);
  });

  it("puts the chosen model first and keeps the default chain as fallback without duplicates", () => {
    for (const choice of MODEL_CHOICES.filter(item => item.modelRef)) {
      const models = resolveModelsForChoice(choice.id, WITH_KEY);
      expect(models[0]).toBe(choice.modelRef);
      expect(new Set(models).size).toBe(models.length);
      expect(models.length).toBeLessThanOrEqual(4);
      // A Manus model stays in the chain so an OpenRouter outage can still finish the build.
      expect(models.some(model => !model.startsWith("openrouter:"))).toBe(true);
    }
  });

  it("ignores OpenRouter choices when the key is missing", () => {
    expect(resolveModelsForChoice("claude-sonnet", WITHOUT_KEY)).toEqual(resolveCodegenModels(WITHOUT_KEY));
    expect(resolveModelsForChoice("claude-sonnet", WITHOUT_KEY).every(model => !model.startsWith("openrouter:"))).toBe(true);
  });
});

describe("router validation", () => {
  function context(): TrpcContext {
    return {
      user: { id: 41, openId: "model-choice-user", email: "notandi@example.is", name: "Notandi", loginMethod: "manus", role: "user", createdAt: new Date(), updatedAt: new Date(), lastSignedIn: new Date(), tenantId: null },
      identity: { userId: 41, subject: "model-choice-user", provider: "manus", email: "notandi@example.is", name: "Notandi" },
      req: { protocol: "https", headers: {} } as TrpcContext["req"],
      res: { clearCookie: () => undefined } as unknown as TrpcContext["res"],
    };
  }

  it("lists model choices publicly", async () => {
    vi.stubEnv("OPENROUTER_API_KEY", "sk-or-test");
    const caller = appRouter.createCaller({ ...context(), user: null, identity: null });
    const list = await caller.ai.modelChoices();
    expect(list.map(item => item.id)).toEqual([...MODEL_CHOICE_IDS]);
  });

  it("rejects an OpenRouter model with an Icelandic message when it is unavailable", async () => {
    vi.stubEnv("OPENROUTER_API_KEY", "");
    const result = appRouter.createCaller(context()).projects.codeBuild({ projectId: 1, modelChoice: "claude-sonnet" });
    await expect(result).rejects.toBeInstanceOf(TRPCError);
    await expect(result).rejects.toMatchObject({ code: "BAD_REQUEST", message: expect.stringContaining("ekki í boði") });
  });

  it("rejects unknown model ids before any work starts", async () => {
    const caller = appRouter.createCaller(context());
    // @ts-expect-error — invalid id on purpose
    await expect(caller.projects.codeBuild({ projectId: 1, modelChoice: "gpt-4" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    // @ts-expect-error — invalid id on purpose
    await expect(caller.projects.codeEdit({ projectId: 1, mode: "edit", request: "Bættu við verðskrá", modelChoice: "opus" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
});
