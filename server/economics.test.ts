import { afterEach, describe, expect, it, vi } from "vitest";
import { TRPCError } from "@trpc/server";
import { appRouter } from "./routers";
import type { TrpcContext } from "./_core/context";
import { estimateStripeFeesIsk, getOpenRouterKeyStatus, resetOpenRouterKeyCache, resolveEstimatedImageCostUsd, resolveStripeFeeConfig, resolveUsdIskRate, clampBuildModelColumn } from "./economics";
import {
  OPENROUTER_CREDIT_FEE_RATE,
  buildCost,
  buildRevenueIsk,
  creditValueFromPurchases,
  formatIskAmount,
  formatPercent,
  formatSeconds,
  formatTokens,
  formatUsd,
  modelLabel,
  modelProvider,
  netCreditValueIsk,
  summarizeEconomics,
  summarizeMarketingImages,
  summarizeUsageEvents,
  type AiUsageEventRow,
  type BuildEconomicsRow,
} from "../shared/economics";

const RATES = { usdIsk: 122, creditValueIsk: 40, estimatedImageCostUsd: 0.13 };
const T0 = new Date("2026-10-07T09:00:00Z");

function row(overrides: Partial<BuildEconomicsRow> = {}): BuildEconomicsRow {
  return {
    id: 1,
    projectId: 7,
    projectName: "Arkitektastofan Íslands",
    kind: "create",
    status: "succeeded",
    model: "openrouter:google/gemini-3.8-flash",
    creditsCharged: 6,
    llmCalls: 1,
    unpricedCalls: 0,
    promptTokens: 2659,
    completionTokens: 26285,
    costMicroUsd: 100_600,
    createdAt: T0,
    finishedAt: new Date(T0.getTime() + 176_000),
    ...overrides,
  };
}

describe("buildCost", () => {
  it("adds the OpenRouter fee to the provider-reported cost", () => {
    const cost = buildCost(row(), RATES);
    expect(cost).toMatchObject({ measured: true, estimated: false });
    expect(cost.costUsd).toBeCloseTo(0.1006 * (1 + OPENROUTER_CREDIT_FEE_RATE), 6);
    expect(cost.costIsk).toBeCloseTo(0.1006 * 1.055 * 122, 4);
  });

  it("treats builds from before usage metering as unmeasured", () => {
    expect(buildCost(row({ llmCalls: 0, costMicroUsd: 0, promptTokens: 0, completionTokens: 0 }), RATES)).toMatchObject({ measured: false, estimated: false, costUsd: 0, costIsk: 0 });
  });

  it("estimates Manus calls from the model's list price", () => {
    const sonnet = buildCost(row({ model: "claude-sonnet-4-6", costMicroUsd: 0, unpricedCalls: 1, promptTokens: 2500, completionTokens: 14000 }), RATES);
    expect(sonnet.estimated).toBe(true);
    expect(sonnet.costUsd).toBeCloseTo((2500 * 3 + 14000 * 15) / 1e6, 6);
    const flash = buildCost(row({ model: "gemini-3-flash-preview", costMicroUsd: 0, unpricedCalls: 1, promptTokens: 1_000_000, completionTokens: 1_000_000 }), RATES);
    expect(flash.costUsd).toBeCloseTo(3.5, 6);
  });

  it("uses the most expensive Manus price when a failed build has no model", () => {
    const cost = buildCost(row({ status: "failed", model: null, costMicroUsd: 0, unpricedCalls: 2, llmCalls: 2, promptTokens: 1_000_000, completionTokens: 0 }), RATES);
    expect(cost.costUsd).toBeCloseTo(3, 6);
  });

  it("splits a mixed OpenRouter + Manus build by call share", () => {
    const cost = buildCost(row({ llmCalls: 2, unpricedCalls: 1, costMicroUsd: 30_000, promptTokens: 2_000_000, completionTokens: 0 }), RATES);
    expect(cost.estimated).toBe(true);
    expect(cost.costUsd).toBeCloseTo(0.03 * 1.055 + 1_000_000 * 3 / 1e6, 6);
  });
});

describe("revenue and credit value", () => {
  it("only succeeded, charged builds earn revenue (failed builds are refunded)", () => {
    expect(buildRevenueIsk(row(), RATES)).toBe(240);
    expect(buildRevenueIsk(row({ status: "failed" }), RATES)).toBe(0);
    expect(buildRevenueIsk(row({ kind: "fix", creditsCharged: 0 }), RATES)).toBe(0);
  });

  it("values a credit at the average paid price excluding VAT, falling back to the entry pack", () => {
    expect(creditValueFromPurchases([{ amountIsk: 4900, credits: 100 }])).toEqual({ valueIsk: 4900 / 1.24 / 100, source: "purchases" });
    expect(creditValueFromPurchases([{ amountIsk: 4900 + 34900, credits: 1600 }]).valueIsk).toBeCloseTo(39800 / 1.24 / 1600, 6);
    expect(creditValueFromPurchases([{ amountIsk: 0, credits: 0 }])).toEqual({ valueIsk: 4900 / 1.24 / 100, source: "list" });
  });
});

describe("summarizeEconomics", () => {
  const rows = [
    row({ id: 1 }),
    row({ id: 2, model: "openrouter:deepseek/deepseek-v4.1-flash", costMicroUsd: 35_400, finishedAt: new Date(T0.getTime() + 109_000), createdAt: new Date(T0.getTime() + 1000) }),
    row({ id: 3, status: "failed", model: null, costMicroUsd: 39_000, finishedAt: null, createdAt: new Date(T0.getTime() + 2000) }),
    row({ id: 4, llmCalls: 0, costMicroUsd: 0, createdAt: new Date(T0.getTime() - 86_400_000) }),
    row({ id: 5, kind: "fix", creditsCharged: 0, model: "claude-sonnet-4-6", costMicroUsd: 0, unpricedCalls: 1, promptTokens: 3000, completionTokens: 2000, createdAt: new Date(T0.getTime() + 3000), finishedAt: new Date(T0.getTime() + 63_000) }),
  ];
  const report = summarizeEconomics(rows, RATES, 3);

  it("counts every build but keeps unmeasured builds out of cost and revenue", () => {
    expect(report.totals).toMatchObject({ builds: 5, succeeded: 4, failed: 1, running: 0, measured: 4, unmeasured: 1, estimated: 1, creditsEarned: 12 });
    expect(report.totals.revenueIsk).toBe(480);
    const expectedCostUsd = (0.1006 + 0.0354 + 0.039) * 1.055 + (3000 * 3 + 2000 * 15) / 1e6;
    expect(report.totals.costUsd).toBeCloseTo(expectedCostUsd, 6);
    expect(report.totals.costIsk).toBeCloseTo(expectedCostUsd * 122, 4);
    expect(report.totals.margin).toBeCloseTo(1 - (expectedCostUsd * 122) / 480, 6);
    expect(report.totals.avgSeconds).toBeCloseTo((176 + 108 + 60) / 3, 6);
  });

  it("groups measured builds by model, most used first", () => {
    // One build each, so ties are broken by total cost (Gemini 0.106 > failed 0.041 > Sonnet 0.039 > DeepSeek 0.037 USD).
    expect(report.byModel.map(entry => entry.model)).toEqual(["openrouter:google/gemini-3.8-flash", null, "claude-sonnet-4-6", "openrouter:deepseek/deepseek-v4.1-flash"]);
    const sonnet = report.byModel.find(entry => entry.model === "claude-sonnet-4-6");
    expect(sonnet).toMatchObject({ builds: 1, succeeded: 1, estimated: true });
    const failed = report.byModel.find(entry => entry.model === null);
    expect(failed).toMatchObject({ builds: 1, succeeded: 0, avgSeconds: null });
  });

  it("returns the newest builds first, limited, with a loss margin for unpaid work", () => {
    expect(report.recent.map(build => build.id)).toEqual([5, 3, 2]);
    expect(report.recent[0]).toMatchObject({ revenueIsk: 0, margin: null, estimated: true });
    expect(report.recent[1]).toMatchObject({ status: "failed", creditsCharged: 0, revenueIsk: 0 });
  });

  it("handles an empty period", () => {
    const empty = summarizeEconomics([], RATES);
    expect(empty.totals).toMatchObject({ builds: 0, revenueIsk: 0, costIsk: 0, margin: null, avgCostIsk: null, avgSeconds: null });
    expect(empty.byModel).toEqual([]);
    expect(empty.recent).toEqual([]);
  });
});

describe("Icelandic formatting", () => {
  it("formats amounts deterministically with a decimal comma and dot grouping", () => {
    expect(formatIskAmount(13.42)).toBe("13,4 kr.");
    expect(formatIskAmount(1234.6)).toBe("1.235 kr.");
    expect(formatIskAmount(-50)).toBe("−50,0 kr.");
    expect(formatUsd(0.1006)).toBe("$0,101");
    expect(formatUsd(17.17)).toBe("$17,17");
    expect(formatPercent(0.934)).toBe("93%");
    expect(formatPercent(null)).toBe("—");
    expect(formatSeconds(81)).toBe("81 s");
    expect(formatSeconds(176)).toBe("2 mín 56 s");
    expect(formatSeconds(null)).toBe("—");
    expect(formatTokens(26285)).toBe("26,3 þ.");
    expect(formatTokens(512)).toBe("512");
  });

  it("labels models and providers", () => {
    expect(modelLabel("openrouter:google/gemini-3.8-flash")).toBe("google/gemini-3.8-flash");
    expect(modelLabel(null)).toBe("Óþekkt líkan");
    expect(modelProvider("openrouter:deepseek/deepseek-v4.1-flash")).toBe("OpenRouter");
    expect(modelProvider("claude-sonnet-4-6")).toBe("Manus");
  });
});

describe("resolveUsdIskRate", () => {
  it("accepts a sane override and otherwise uses the default", () => {
    expect(resolveUsdIskRate({ USD_ISK_RATE: "121.78" })).toEqual({ rate: 121.78, source: "env" });
    expect(resolveUsdIskRate({ USD_ISK_RATE: "abc" })).toEqual({ rate: 122, source: "default" });
    expect(resolveUsdIskRate({ USD_ISK_RATE: "5" })).toEqual({ rate: 122, source: "default" });
    expect(resolveUsdIskRate({})).toEqual({ rate: 122, source: "default" });
  });
});

describe("getOpenRouterKeyStatus", () => {
  afterEach(() => resetOpenRouterKeyCache());
  const env = { OPENROUTER_API_KEY: "sk-or-v1-secret-test-key" };

  it("returns null without calling OpenRouter when no key is configured", async () => {
    const fetchImpl = vi.fn();
    expect(await getOpenRouterKeyStatus(fetchImpl as unknown as typeof fetch, {}, 0)).toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("reads limit/remaining/usage, never echoes the key and caches for a minute", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ data: { limit: 20, limit_remaining: 17.17, usage: 13.03, label: "sk-or-v1-sec...key" } }), { status: 200 }));
    const first = await getOpenRouterKeyStatus(fetchImpl as unknown as typeof fetch, env, 1_000);
    expect(first).toEqual({ limitUsd: 20, remainingUsd: 17.17, usageUsd: 13.03 });
    expect(JSON.stringify(first)).not.toContain("sk-or");
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://openrouter.ai/api/v1/key");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer sk-or-v1-secret-test-key");
    await getOpenRouterKeyStatus(fetchImpl as unknown as typeof fetch, env, 30_000);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    await getOpenRouterKeyStatus(fetchImpl as unknown as typeof fetch, env, 62_000);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("returns null when OpenRouter fails or is unreachable", async () => {
    const failing = vi.fn(async () => new Response("nope", { status: 401 }));
    expect(await getOpenRouterKeyStatus(failing as unknown as typeof fetch, env, 0)).toBeNull();
    resetOpenRouterKeyCache();
    const throwing = vi.fn(async () => { throw new Error("ECONNRESET"); });
    expect(await getOpenRouterKeyStatus(throwing as unknown as typeof fetch, env, 0)).toBeNull();
  });
});

describe("AI usage event accounting", () => {
  function event(overrides: Partial<AiUsageEventRow> = {}): AiUsageEventRow {
    return {
      id: 1,
      projectBuildId: 1,
      category: "codegen",
      provider: "openrouter",
      model: "openrouter:google/gemini-3.8-flash",
      promptTokens: 1_000,
      completionTokens: 2_000,
      costMicroUsd: 50_000,
      estimated: false,
      createdAt: T0,
      ...overrides,
    };
  }

  it("costs a mixed-provider build from exact per-call events instead of call-share guesses", () => {
    const events = [
      event(),
      event({ id: 2, provider: "manus", model: "gpt-5-mini", costMicroUsd: null, estimated: true }),
    ];
    const cost = buildCost(row({ llmCalls: 2, unpricedCalls: 1, costMicroUsd: 0 }), RATES, events);
    // $0.0500 OpenRouter + 5.5% purchase-fee allocation + gpt-5-mini list-price estimate ($0.00425).
    expect(cost.costUsd).toBeCloseTo(0.05 * 1.055 + 0.00425, 8);
    expect(cost).toMatchObject({ measured: true, estimated: true, unmeasuredCalls: 0 });
    const report = summarizeEconomics([row()], RATES, 5, events);
    expect(report.recent[0].models).toEqual(["openrouter:google/gemini-3.8-flash", "gpt-5-mini"]);
    expect(report.recent[0].llmCalls).toBe(2);
  });

  it("keeps provider fee, list-price estimate and unmeasured calls separated in usage summaries", () => {
    const summary = summarizeUsageEvents([
      event(),
      event({ id: 2, category: "visual", provider: "manus", model: "manus:openai/gpt-image-2", promptTokens: 0, completionTokens: 0, costMicroUsd: null, estimated: true }),
      event({ id: 3, provider: "openrouter", model: "openrouter:custom/model", costMicroUsd: null }),
    ], RATES);
    expect(summary.events).toBe(3);
    expect(summary.providerCostUsd).toBeCloseTo(0.05, 8);
    expect(summary.providerFeeUsd).toBeCloseTo(0.00275, 8);
    expect(summary.estimatedCostUsd).toBeCloseTo(0.13, 8);
    expect(summary.unmeasuredEvents).toBe(1);
    expect(summary.byCategory.find(row => row.key === "visual")).toMatchObject({ events: 1, estimated: true, unmeasured: 0 });
  });

  it("costs marketing image jobs from reported OpenRouter cost or the explicit Manus image estimate", () => {
    const summary = summarizeMarketingImages([
      { id: 1, status: "succeeded", quality: "standard", model: "openrouter:openai/gpt-image-2", creditsCharged: 8, costMicroUsd: 100_000, createdAt: T0, finishedAt: T0 },
      { id: 2, status: "failed", quality: "standard", model: "manus:openai/gpt-image-2", creditsCharged: 8, costMicroUsd: 0, createdAt: T0, finishedAt: T0 },
      { id: 3, status: "succeeded", quality: "standard", model: null, creditsCharged: 8, costMicroUsd: 0, createdAt: T0, finishedAt: T0 },
    ], RATES);
    expect(summary.costUsd).toBeCloseTo(0.1 * 1.055 + 0.13, 8);
    expect(summary).toMatchObject({ jobs: 3, estimated: 1, unmeasured: 1, succeeded: 2, failed: 1 });
  });
});

describe("payment fee assumptions", () => {
  it("estimates PayPal fees on gross charged amount and nets them out of credit value", () => {
    const config = resolveStripeFeeConfig({});
    expect(config).toEqual({ rate: 0.034, fixedIsk: 50 });
    const fees = estimateStripeFeesIsk([{ amountIsk: 4900 }, { amountIsk: 14_900 }], config);
    expect(fees).toBeCloseTo(19_800 * 0.034 + 100, 6);
    const gross = 4_900 / 1.24 / 100;
    expect(netCreditValueIsk(gross, 83.5, 100)).toBeCloseTo(gross - 0.835, 6);
  });

  it("allows explicit fee and image-estimate overrides without accepting nonsense", () => {
    expect(resolveStripeFeeConfig({ STRIPE_FEE_RATE: "0.018", STRIPE_FIXED_FEE_ISK: "12" })).toEqual({ rate: 0.018, fixedIsk: 12 });
    expect(resolveStripeFeeConfig({ STRIPE_FEE_RATE: "2", STRIPE_FIXED_FEE_ISK: "-1" })).toEqual({ rate: 0.034, fixedIsk: 50 });
    expect(resolveEstimatedImageCostUsd({ MANUS_IMAGE_ESTIMATED_COST_USD: "0.08" })).toBe(0.08);
    expect(resolveEstimatedImageCostUsd({ MANUS_IMAGE_ESTIMATED_COST_USD: "null" })).toBeNull();
    expect(resolveEstimatedImageCostUsd({ MANUS_IMAGE_ESTIMATED_COST_USD: "banana" })).toBe(0.13);
  });
});

describe("admin.economics authorization", () => {
  function context(role: "user" | "admin" | null): TrpcContext {
    const base: TrpcContext = {
      user: null,
      identity: null,
      req: { protocol: "https", headers: {} } as TrpcContext["req"],
      res: { clearCookie: () => undefined } as unknown as TrpcContext["res"],
    };
    if (!role) return base;
    return {
      ...base,
      user: { id: 9, openId: `econ-${role}`, email: "notandi@example.is", name: "Notandi", loginMethod: "manus", role, createdAt: new Date(), updatedAt: new Date(), lastSignedIn: new Date(), tenantId: null },
    };
  }

  it("rejects anonymous visitors and regular users", async () => {
    for (const role of [null, "user"] as const) {
      const result = appRouter.createCaller(context(role)).admin.economics({ days: 30 });
      await expect(result).rejects.toBeInstanceOf(TRPCError);
      await expect(result).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
  });

});

describe("clampBuildModelColumn (Phase 60-fix)", () => {
  it("klampar sameinað líkana-rok eins og áfangasmiðir skila (varchar(128))", () => {
    const joined = Array.from({ length: 6 }, (_, i) => `openrouter:anthropic/claude-sonnet-${i}.0`).join(" + ");
    expect(joined.length).toBeGreaterThan(128);
    expect(clampBuildModelColumn(joined).length).toBeLessThanOrEqual(128);
    expect(clampBuildModelColumn("openrouter:google/gemini-3.8-flash")).toBe("openrouter:google/gemini-3.8-flash");
  });
});
