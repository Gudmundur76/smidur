import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { tripoImageToModelCredits, tripoImageToModelUsd, TRIPO_USD_PER_CREDIT } from "./tripo";
import { UsageMeter } from "./codegen/llm";
import { animatedCharacterLimit, MESH_BUDGET_SHARE } from "./codegen/worker";
import { STUDIO_BUILD_BUDGET_USD, DEFAULT_BUILD_BUDGET_USD } from "@shared/telegramStudio";

describe("Phase 114: Tripo cost is metered", () => {
  it("prices image-to-model from the Tripo credit list", () => {
    expect(TRIPO_USD_PER_CREDIT).toBe(0.01);
    expect(tripoImageToModelCredits()).toBe(30);
    expect(tripoImageToModelCredits({ textureQuality: "detailed" })).toBe(40);
    expect(tripoImageToModelCredits({ textureQuality: "extreme", geometryQuality: "detailed" })).toBe(70);
    expect(tripoImageToModelUsd()).toBe(0.3);
  });
  it("external (mesh) spend counts toward the build cap", () => {
    const meter = new UsageMeter(1);
    meter.costUsd = 0.5;
    expect(meter.overBudget).toBe(false);
    meter.externalUsd = 0.6;
    expect(meter.overBudget).toBe(true);
    expect(meter.budgetUsed).toBeCloseTo(1.1);
  });
  it("limits animated characters to the mesh share of the cap", () => {
    expect(MESH_BUDGET_SHARE).toBe(0.4);
    expect(animatedCharacterLimit(null)).toBe(3);
    expect(animatedCharacterLimit(STUDIO_BUILD_BUDGET_USD.create * MESH_BUDGET_SHARE)).toBe(2);
    expect(animatedCharacterLimit(DEFAULT_BUILD_BUDGET_USD * MESH_BUDGET_SHARE)).toBe(3);
    expect(animatedCharacterLimit(0.2)).toBe(0);
  });
  it("the worker records Tripo usage and the bench can request animated characters", () => {
    const worker = readFileSync("server/codegen/worker.ts", "utf8");
    expect(worker).toContain('provider: event.provider');
    expect(worker).toContain("meter.externalUsd += event.costUsd");
    expect(worker).toContain("buildMeters.delete(buildId)");
    const sprites = readFileSync("server/animatedSprites.ts", "utf8");
    expect(sprites).toContain("input.onCost?.(");
    const bench = readFileSync("scripts/game-bench.mts", "utf8");
    expect(bench).toContain('BENCH_ANIMATED === "1"');
    expect(bench).toContain("tripoUsd");
  });
});
