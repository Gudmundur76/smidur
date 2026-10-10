import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8");

describe("Phase 56 — GLB-upload í Visual Kit (in-app 3D-líkön)", () => {
  it("route er skráður með raw-body FYRIR JSON-parser (annars borðar parserinn GLB-ið)", () => {
    const index = read("server/_core/index.ts");
    const rawPos = index.indexOf("/api/visual-model-upload");
    const jsonPos = index.indexOf('express.json({ limit: "100kb" })');
    expect(rawPos).toBeGreaterThan(-1);
    expect(jsonPos).toBeGreaterThan(-1);
    expect(rawPos).toBeLessThan(jsonPos);
    expect(index).toContain('express.raw({ type: () => true, limit: "12mb" })');
    expect(index).toContain("registerModelUpload(app)");
  });

  it("handler sannreynir auth, projectId, label, stærð (10 MB) og glTF-magic", () => {
    const route = read("server/modelUpload.ts");
    expect(route).toContain("authenticateNeonRequest");
    expect(route).toContain("sdk.authenticateRequest");
    expect(route).toContain("GLB_MAGIC");
    expect(route).toContain("0x46546c67");
    expect(route).toContain("MAX_GLB_BYTES");
    expect(route).toContain("parseGlbClips");
    expect(route).toContain('kind: "model"');
    expect(route).toContain("persistVisualAssets");
    expect(route).toContain("enforceVisualAssetRateLimit");
  });

  it("upload er ÓKEYPIS — engin inneignarráðstöfun (engin generate-kostnaður)", () => {
    const route = read("server/modelUpload.ts");
    expect(route).not.toContain("reserveVisualAssetGeneration");
    expect(route).not.toContain("VISUAL_ASSET_COST");
    expect(route).not.toContain("creditsLedger");
  });

  it("Workspace UI: líkön eru ekki renderuð sem <img>, upload-hnappur, klippulisti", () => {
    const ws = read("client/src/pages/Workspace.tsx");
    expect(ws).toContain("uploadModel");
    expect(ws).toContain("/api/visual-model-upload");
    expect(ws).toContain('asset.kind !== "model"');
    expect(ws).toContain("visual-model-list");
    expect(ws).toContain("Hlaða upp GLB-líkani");
    expect(ws).toContain("accept=\".glb,model/gltf-binary\"");
  });

  it("visibleAssets síar líkön úr myndastrimlinum (kind model er sérstakt)", () => {
    const ws = read("client/src/pages/Workspace.tsx");
    expect(ws).toContain('filter(asset => asset.kind === "model"');
    const css = read("client/src/index.css");
    expect(css).toContain(".visual-models");
    expect(css).toContain(".visual-model-upload");
  });
});
