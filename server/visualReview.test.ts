import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { RUNTIME_VERSION } from "../shared/codeFrame";

const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8");

describe("Phase 52 — sjónræn endurgjöf (visual feedback loop)", () => {
  it("game.tsx hefur in-loop skjámynd (WebGL-örugga) sem svarar host", () => {
    const game = read("client/src/runtime/game.tsx");
    expect(game).toContain("captureGameFrame");
    expect(game).toContain("__AMPLIFY_SCREENSHOT_REQUEST__");
    expect(game).toContain("amplify:screenshot-result");
    expect(game).toContain("image/jpeg");
  });

  it("vendor hlustar á amplify:screenshot með fallback án leikjalykkju", () => {
    const vendor = read("client/src/runtime/vendor.tsx");
    expect(vendor).toContain('"amplify:screenshot"');
    expect(vendor).toContain("requestScreenshot");
    expect(vendor).toContain("__AMPLIFY_SCREENSHOT_REQUEST__");
  });

  it("planningLlm styður myndir (image_url content parts)", () => {
    const llm = read("server/planningLlm.ts");
    expect(llm).toContain('"image_url"');
    expect(llm).toContain("PlanningContentPart");
  });

  it("ai.ts hefur reviewGameVisual sem ber mynd saman við bréf (JSON ok/issues)", () => {
    const ai = read("server/ai.ts");
    expect(ai).toContain("reviewGameVisual");
    expect(ai).toContain("image_url");
    expect(ai).toContain("game UI must be English");
    expect(ai).toContain("issues");
  });

  it("routers hefur projects.visualReview (protected, rate-limited, data-url validation)", () => {
    const routers = read("server/routers.ts");
    expect(routers).toContain("visualReview: protectedProcedure");
    expect(routers).toContain("reviewGameVisual(project.prompt");
    expect(routers).toContain("data:image");
  });

  it("CodeFrame biður um skjámynd eftir hreina leikprófun þegar autoReview er kveikt", () => {
    const frame = read("client/src/components/code/CodeFrame.tsx");
    expect(frame).toContain("amplify:screenshot-result");
    expect(frame).toContain("autoReview");
    expect(frame).toContain('reply({ type: "amplify:screenshot" })');
  });

  it("Builder tengir sjónræna endurskoðun með bundinni keðju (Phase 54)", () => {
    const builder = read("client/src/pages/Builder.tsx");
    expect(builder).toContain("handleScreenshot");
    expect(builder).toContain("visualChain");
    expect(builder).toContain("MAX_VISUAL_CHAIN_FIXES");
    expect(builder).toContain("autoReview={isGameProject}");
    expect(builder).toContain("Sjónræn endurskoðun");
    expect(builder).toContain("visualReview.mutateAsync");
    expect(builder).toContain('fixKind: "visual"');
  });

  it("Phase 54: sjónræn úrbæta er ÓKEYPIS (mode fix, fixKind visual) og bundin á þjóni", () => {
    const routers = read("server/routers.ts");
    expect(routers).toContain('z.enum(["runtime", "visual"])');
    expect(routers).toContain("buildVisualFixRequest");
    const generate = read("server/codegen/generate.ts");
    expect(generate).toContain("buildVisualFixRequest");
    expect(generate).toContain("ósamsvörun");
  });

  it("RUNTIME_VERSION hækkaði fyrir skjámyndarrásina", () => {
    expect(Number(RUNTIME_VERSION)).toBeGreaterThanOrEqual(42);
  });
});
