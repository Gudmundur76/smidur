import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { visualAssetSchema } from "../shared/visualKit";
import { parseGlbClips } from "../shared/glbClips";
import { buildCodeFrameDocument, RUNTIME_VERSION } from "../shared/codeFrame";
import { GAME_RUNTIME_ADDENDUM } from "../shared/games";
import { compileProject } from "./codegen/compile";
import { buildCreatePrompt } from "./codegen/prompt";

const THEME = { name: "x", background: "#000000", surface: "#000000", text: "#ffffff", muted: "#cccccc", accent: "#ffffff", displayFont: "serif" } as const;

const MODEL_ASSET = {
  id: "geimskip",
  role: "product" as const,
  templateId: "game-3d-model" as const,
  label: "Geimskip",
  prompt: "Lápólý geimskip",
  alt: "Lápólý geimskip í grænu",
  crop: { desktop: "center", mobile: "center", textSafe: "center" },
  variationBudget: "eitt líkan",
  status: "generated" as const,
  src: "/manus-storage/visual-kit/geimskip.glb",
  kind: "model" as const,
};

describe("GLB-módel í Visual Kit", () => {
  it("visualAssetSchema tekur kind=model með game-3d-model templateId", () => {
    const parsed = visualAssetSchema.parse(MODEL_ASSET);
    expect(parsed.kind).toBe("model");
    expect(parsed.templateId).toBe("game-3d-model");
    expect(parsed.src).toBe("/manus-storage/visual-kit/geimskip.glb");
  });

  it("kind sjálfgefið image — gömul gögn þurfa enga breytingu", () => {
    const { kind, ...withoutKind } = MODEL_ASSET as Record<string, unknown>;
    expect(visualAssetSchema.parse(withoutKind).kind).toBe("image");
  });

  it("ramma-CSP leyfir same-origin fetch (GLB í gegnum /api/media) en ekki út á við", () => {
    const html = buildCodeFrameDocument({ bundle: "", css: "", origin: "https://example.com" });
    expect(html).toContain("connect-src 'self' https://example.com");
    expect(html).not.toMatch(/connect-src[^;]*\*/);
  });

  it("leikja-prompt fær 3D-MÓDEL blokk með URL og fallback-reglu þegar líkan er til", () => {
    const prompt = buildCreatePrompt({
      prompt: "3D leikur með geimskipi",
      suggestion: "Geimskotaleikur",
      name: "Geimurinn",
      theme: THEME,
      entities: [],
      assets: [{ url: "/manus-storage/visual-kit/geimskip.glb", label: "Geimskip", kind: "model" }],
      game: true,
    });
    expect(prompt).toContain("3D-MÓDEL TIL ÞÁTTA");
    expect(prompt).toContain("/manus-storage/visual-kit/geimskip.glb");
    expect(prompt).toContain("GLTFLoader");
    expect(prompt).toContain("procedural-fallback");
  });

  it("engin 3D-MÓDEL blokk án líkana eða utan leikjahams", () => {
    const noModels = buildCreatePrompt({ prompt: "3D leikur", suggestion: "x", name: "x", theme: THEME, entities: [], assets: [], game: true });
    expect(noModels).not.toContain("3D-MÓDEL TIL ÞÁTTA");
    const site = buildCreatePrompt({ prompt: "Vefur", suggestion: "x", name: "x", theme: THEME, entities: [], assets: [{ url: "/manus-storage/visual-kit/geimskip.glb", label: "Geimskip", kind: "model" }] });
    expect(site).not.toContain("3D-MÓDEL TIL ÞÁTTA");
  });

  it("GLTFLoader-import þýðist og deilir three-afriti", async () => {
    const result = await compileProject([
      {
        path: "src/App.tsx",
        content: [
          'import { useEffect, useRef } from "react";',
          'import { Group } from "three";',
          'import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";',
          "export default function App() {",
          "  const model = useRef<Group | null>(null);",
          "  useEffect(() => {",
          "    let live = true;",
          '    new GLTFLoader().loadAsync("/manus-storage/visual-kit/geimskip.glb").then(g => { if (live) model.current = g.scene; }).catch(() => { model.current = new Group(); });',
          "    return () => { live = false; };",
          "  }, []);",
          "  return <main>Leikur</main>;",
          "}",
          "",
        ].join("\n"),
      },
    ]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.bundle).not.toMatch(/from\s*["']three\/examples/);
    // one bundled three instance only
    expect(result.bundle.match(/three\.module/g)?.length ?? 0).toBeLessThanOrEqual(1);
  });
});

describe("Phase 48 — hreyfð (rigged) GLB-líkön", () => {
  it("visualAssetSchema tekur clips á model-asset", () => {
    const asset = visualAssetSchema.parse({
      id: "soldur", role: "product", templateId: "game-3d-model", label: "Hermann",
      prompt: "riggaður hermaður", alt: "hermaður", crop: { desktop: "center", mobile: "center", textSafe: "center" },
      variationBudget: "eitt líkan", status: "generated", src: "/manus-storage/visual-kit/soldur.glb",
      kind: "model", clips: ["Idle", "Walk", "Run"],
    });
    expect(asset.clips).toEqual(["Idle", "Walk", "Run"]);
  });

  it("leikja-prompt fær hreyfireglur (createAnimator + SkeletonUtils) þegar líkan hefur klippur", () => {
    const prompt = buildCreatePrompt({
      prompt: "3D leikur með hermanni",
      suggestion: "Skotleikur",
      name: "Hermenn",
      theme: THEME,
      entities: [],
      assets: [{ url: "/manus-storage/visual-kit/soldur.glb", label: "Hermann", kind: "model", clips: ["Idle", "Run"] }],
      game: true,
    });
    expect(prompt).toContain("HREYFT");
    expect(prompt).toContain("Idle, Run");
    expect(prompt).toContain("createAnimator");
    expect(prompt).toContain("SkeletonUtils.clone()");
    expect(prompt).toContain("anim.update(dt)");
  });

  it("engar hreyfireglur fyrir kyrrstæð líkan (án clips)", () => {
    const prompt = buildCreatePrompt({
      prompt: "3D leikur með geimskipi",
      suggestion: "Geimskotaleikur",
      name: "Geimurinn",
      theme: THEME,
      entities: [],
      assets: [{ url: "/manus-storage/visual-kit/geimskip.glb", label: "Geimskip", kind: "model" }],
      game: true,
    });
    expect(prompt).not.toContain("HREYFT");
    expect(prompt).not.toContain("SkeletonUtils");
  });

  it("SkeletonUtils-import þýðist og deilir three-afriti", async () => {
    const result = await compileProject([
      {
        path: "src/App.tsx",
        content: [
          'import { useEffect } from "react";',
          'import { Scene } from "three";',
          'import { clone } from "three/examples/jsm/utils/SkeletonUtils.js";',
          "export default function App() {",
          "  useEffect(() => { const scene = new Scene(); void clone(scene); }, []);",
          '  return <div>ok</div>;',
          "}",
        ].join("\n"),
      },
    ]);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.bundle.length).toBeGreaterThan(100_000);
  });

  it("GLB-klippu-lesari: les animations úr JSON-chunk, þolir ógilda gögn", () => {
    const json = JSON.stringify({ animations: [{ name: "Idle" }, { name: "Run" }, {}] });
    const jsonBuf = Buffer.from(json, "utf8");
    const glb = Buffer.alloc(20 + jsonBuf.length);
    glb.writeUInt32LE(0x46546c67, 0); // "glTF"
    glb.writeUInt32LE(jsonBuf.length, 12);
    glb.writeUInt32LE(0x4e4f534a, 16); // "JSON"
    jsonBuf.copy(glb, 20);
    expect(parseGlbClips(glb)).toEqual(["Idle", "Run"]);
    expect(parseGlbClips(Buffer.from("not a glb"))).toEqual([]);
    expect(parseGlbClips(Buffer.alloc(4))).toEqual([]);
  });
});

describe("music — generative bakgrunnstónlist", () => {
  it("er partur af @amplify/game API og skjalfest í promptinum", () => {
    const runtime = readFileSync(join(process.cwd(), "client/src/runtime/game.tsx"), "utf8");
    expect(runtime).toContain("export const music");
    expect(runtime).toContain("setMood");
    expect(GAME_RUNTIME_ADDENDUM).toContain("music.start");
    const { game } = { game: null as never };
    void game; // runtime import er prófaður í games.test.ts
  });

  it("game-einingin flytur út music ásamt öðrum API-ýtum", async () => {
    const { game } = await import("../client/src/runtime/game");
    expect(Object.keys(game).sort()).toEqual(["createAnimator", "createAugmentDeck", "createBossPhases", "createDamageNumbers", "createFX", "createOverdrive", "createPlayerStats", "createPool", "createStyleMeter", "createTouchControls", "createWaveManager", "createWeaponRig", "getGamepad", "music", "sfx", "submitScore", "useBestScore", "useGameLoop", "useKeys", "usePointer"]);
    expect(typeof game.music.start).toBe("function");
    expect(typeof game.music.stop).toBe("function");
    expect(game.music.playing).toBe(false);
  });

  it("RUNTIME_VERSION var hækkuð fyrir nýja vendor-útgáfu", () => {
    expect(Number(RUNTIME_VERSION)).toBeGreaterThanOrEqual(37);
  });
});

describe("Phase 62 — AI texture-pakki leikja", () => {
  it("schema samþykkir kind=texture / role=texture / game-texture template", () => {
    const asset = visualAssetSchema.parse({
      id: "tex1", role: "texture", templateId: "game-texture", label: "Blettar", prompt: "p",
      alt: "a", crop: { desktop: "center", mobile: "center", textSafe: "center" },
      variationBudget: "eitt líkan", status: "generated", archived: false, kind: "texture", src: "/manus-storage/visual-kit/tex1.png", aspect: "1:1",
    });
    expect(asset.kind).toBe("texture");
    expect(asset.role).toBe("texture");
  });

  it("gameTextureBlock listar vefjur með loadSurface-reglum (model-hunsaðar)", async () => {
    const { gameTextureBlock } = await import("./codegen/prompt");
    const block = gameTextureBlock([
      { url: "/manus-storage/visual-kit/tex-concrete.png", label: "gróft steypu" },
      { url: "/manus-storage/visual-kit/gamur.glb", label: "gámur", kind: "model" },
      { url: "/manus-storage/visual-kit/tex-metal.png", label: "ryðgaður málmur", kind: "texture" },
    ]);
    expect(block).toBeTruthy();
    expect(block).toContain("loadSurface(");
    expect(block).toContain("tex-metal.png");
    expect(block).not.toContain("gámur.glb");
  });

  it("leikja-prompturinn fær VEFJUR-blokkina þegar texture-asset eru til (game=", async () => {
    const { buildCreatePrompt } = await import("./codegen/prompt");
    const prompt = buildCreatePrompt({ prompt: "3D FPS í gámahöfn", suggestion: "s", name: "L", theme: THEME, entities: [], assets: [{ url: "/manus-storage/visual-kit/tex-concrete.png", label: "steypa", kind: "texture" }], game: true });
    expect(prompt).toContain("VEFJUR");
  });
});
