import { describe, expect, it } from "vitest";
import { currentProvenance, recordProvenance, styleBrief, styleMemorySchema, withProvenance } from "./assetPipeline";

const style = styleMemorySchema.parse({ artStyle: "dark Nordic painted", palette: ["#1E2B1F", "#E0622A"], fonts: ["Cinzel"], tone: "grim, mythic", banned: ["neon", "text"] });

describe("style memory", () => {
  it("sends only what each job needs", () => {
    const image = styleBrief(style, "image");
    expect(image).toContain("dark Nordic painted");
    expect(image).toContain("#E0622A");
    expect(image).toContain("Never include: neon, text.");
    expect(image).not.toContain("Cinzel");
    const audio = styleBrief(style, "audio");
    expect(audio).toContain("grim, mythic");
    expect(audio).not.toContain("#1E2B1F");
  });
  it("returns nothing without a style and rejects bad palettes", () => {
    expect(styleBrief(null, "image")).toBe("");
    expect(styleMemorySchema.safeParse({ palette: ["red"] }).success).toBe(false);
  });
});

describe("provenance context", () => {
  it("is scoped to the async call and can be filled in later", async () => {
    expect(currentProvenance()).toBeUndefined();
    const ctx = { projectId: null as number | null, kind: "build" };
    await withProvenance(ctx, async () => {
      ctx.projectId = 7;
      await Promise.resolve();
      expect(currentProvenance()?.projectId).toBe(7);
    });
    expect(currentProvenance()).toBeUndefined();
  });
  it("never throws when nothing is in scope", async () => {
    await expect(recordProvenance({ prompt: "x", model: "m", costUsd: null, durationMs: 1 })).resolves.toBeUndefined();
  });
});

import { CostCapError, addSpend, assertWithinCostCap } from "./assetPipeline";
import { resolveImageChain } from "./imageProvider";
describe("cost cap and chains", () => {
  it("stops billable calls once the job cap is spent", async () => {
    const ctx = { projectId: 1, kind: "build", maxCostUsd: 0.02 };
    await withProvenance(ctx, async () => {
      assertWithinCostCap();
      addSpend(0.012); assertWithinCostCap();
      addSpend(0.012);
      expect(() => assertWithinCostCap()).toThrow(CostCapError);
    });
    expect(() => assertWithinCostCap()).not.toThrow();
  });
  it("scene chain starts with FLUX 3 Klein; default chain is unchanged", () => {
    const env = { OPENROUTER_API_KEY: "x" } as NodeJS.ProcessEnv;
    expect(resolveImageChain("standard", env, "scene")[0]).toBe("openrouter:black-forest-labs/flux-3-image-klein");
    expect(resolveImageChain("standard", env)[0]).toBe("openrouter:openai/gpt-image-2");
  });
});
