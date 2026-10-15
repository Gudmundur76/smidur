import { describe, expect, it, vi } from "vitest";
import { BuildBudgetError, CodegenModelError, UsageMeter } from "./codegen/llm";
import { userFacingFailure } from "./codegen/worker";
import { DEFAULT_BUILD_BUDGET_USD, STUDIO_BUILD_BUDGET_USD, buildBudgetUsd, telegramOpenId } from "@shared/telegramStudio";

type Call = Parameters<UsageMeter["wrap"]>[0];

function fakeCall(costUsd: number) {
  return vi.fn(async (request: { model: string }) => ({
    text: "ok",
    model: request.model,
    finishReason: "stop",
    outputTokens: 10,
    usage: { promptTokens: 100, completionTokens: 10, costUsd },
  })) as unknown as Call & ReturnType<typeof vi.fn>;
}

const request = { model: "test/model", system: "s", user: "u" } as unknown as Parameters<Call>[0];

describe("Phase 109: per-build cost cap", () => {
  it("Telegram Studio builds get tight caps, other builds a safety cap", () => {
    const tg = telegramOpenId(12345);
    expect(buildBudgetUsd(tg, "create")).toBe(STUDIO_BUILD_BUDGET_USD.create);
    expect(buildBudgetUsd(tg, "edit")).toBe(STUDIO_BUILD_BUDGET_USD.edit);
    expect(buildBudgetUsd(tg, "fix")).toBe(STUDIO_BUILD_BUDGET_USD.fix);
    expect(buildBudgetUsd(tg, "something-else")).toBe(STUDIO_BUILD_BUDGET_USD.edit);
    expect(buildBudgetUsd("owner-open-id", "create")).toBe(DEFAULT_BUILD_BUDGET_USD);
    expect(buildBudgetUsd(null, "create")).toBe(DEFAULT_BUILD_BUDGET_USD);
    // A Studio game must never be allowed to cost more than the cheapest pack earns per game (~$2).
    expect(STUDIO_BUILD_BUDGET_USD.create).toBeLessThan(2);
  });

  it("an uncapped meter never blocks", async () => {
    const meter = new UsageMeter();
    const call = meter.wrap(fakeCall(5));
    for (let i = 0; i < 4; i += 1) await call(request);
    expect(meter.costUsd).toBe(20);
    expect(meter.overBudget).toBe(false);
  });

  it("stops before the call that would exceed the cap and never reaches the provider again", async () => {
    const meter = new UsageMeter(1.5);
    const inner = fakeCall(0.5);
    const call = meter.wrap(inner);
    await call(request);
    await call(request);
    // 1.0 spent + 0.5 average = 1.5 ≤ 1.65 → the third call is still allowed.
    await call(request);
    expect(meter.costUsd).toBeCloseTo(1.5);
    await expect(call(request)).rejects.toBeInstanceOf(BuildBudgetError);
    await expect(call(request)).rejects.toBeInstanceOf(BuildBudgetError);
    expect(inner).toHaveBeenCalledTimes(3);
    expect(meter.budgetUsed).toBeCloseTo(1);
  });

  it("predicts an expensive next call", async () => {
    const meter = new UsageMeter(1.5);
    const call = meter.wrap(fakeCall(0.9));
    await call(request);
    // 0.9 + 0.9 > 1.65 → stop before spending 1.8.
    await expect(call(request)).rejects.toBeInstanceOf(BuildBudgetError);
    expect(meter.costUsd).toBeCloseTo(0.9);
  });

  it("is a non-retryable model error so fallback loops stop, with a clear refund message", () => {
    const error = new BuildBudgetError(1.5, 1.52);
    expect(error).toBeInstanceOf(CodegenModelError);
    expect(error.retryable).toBe(false);
    expect(error.providerDown).toBe(false);
    const text = userFacingFailure(error);
    expect(text).toContain("kostnaðarþak");
    expect(text).toContain("[budget-cap]");
    expect(text).toContain("endurgreidd");
  });
});
