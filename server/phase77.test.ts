import { afterEach, describe, expect, it } from "vitest";
import { compileProject } from "./codegen/compile";
import { buildExportDocument } from "./exportStatic";
import { createGameAssetHandler, resolveGameAssetPath, setGameAssetCatalogForTests } from "./gameAssetRoutes";
import { gameLibraryBlock } from "./codegen/prompt";
import { gameAssetPromptBlock, preferredGameStyle, selectGameAssets, type GameAsset, type GameAssetCatalog } from "../shared/gameAssets";

const asset = (partial: Partial<GameAsset> & Pick<GameAsset, "id" | "kind" | "name">): GameAsset => ({
  key: `game-assets/${partial.id.replace(/\//g, "_")}.glb`,
  bytes: 1000,
  source: "quaternius",
  license: "CC0",
  style: "stylized",
  pack: "pack",
  tags: [],
  ...partial,
});

const catalog: GameAssetCatalog = {
  version: 1,
  generatedAt: "2026-10-13",
  assets: [
    asset({ id: "q/fantasy/viking", kind: "character", name: "Viking", tags: ["viking", "warrior", "norse"], animations: [{ name: "CharacterArmature|Run", duration: 1 }, { name: "CharacterArmature|Idle", duration: 2 }], skinned: true, size: [1, 1.8, 0.5] }),
    asset({ id: "q/nature/pine_tree", kind: "model", name: "Pine Tree", tags: ["tree", "pine", "forest", "nature"], size: [3, 8, 3] }),
    asset({ id: "q/scifi/robot", kind: "character", name: "Robot", tags: ["robot", "scifi"] }),
    asset({ id: "hdri/snowy_forest", kind: "hdri", name: "Snowy Forest", source: "polyhaven", style: "realistic", tags: ["snow", "outdoor", "forest"] }),
    asset({ id: "tex/rock_moss", kind: "texture", name: "Mossy Rock", source: "polyhaven", style: "realistic", tags: ["rock", "moss", "stone"], maps: { map: "game-assets/tex_rock_moss_map.webp", normal: "game-assets/tex_rock_moss_normal.webp" } }),
  ],
};

afterEach(() => setGameAssetCatalogForTests(null));

describe("Phase 77 — CC0 asset library", () => {
  it("velur eignir sem passa við promptið og sleppir óskyldum", () => {
    const selection = selectGameAssets(catalog, "Norse viking warrior in a snowy pine forest with mossy rock");
    expect(selection.characters.map(a => a.id)).toContain("q/fantasy/viking");
    expect(selection.characters.map(a => a.id)).not.toContain("q/scifi/robot");
    expect(selection.models.map(a => a.id)).toContain("q/nature/pine_tree");
    expect(selection.hdris.map(a => a.id)).toContain("hdri/snowy_forest");
    expect(selection.textures.map(a => a.id)).toContain("tex/rock_moss");
  });

  it("þekkir raunsæjan stíl og fjarlægir armature-forskeyti úr clip-nöfnum", () => {
    expect(preferredGameStyle("hyper-realistic weathered dark folklore")).toBe("realistic");
    expect(preferredGameStyle("cute low poly cartoon")).toBe("stylized");
    const block = gameAssetPromptBlock(selectGameAssets(catalog, "viking warrior"));
    expect(block).toContain("@amplify/game/assets");
    expect(block).toContain("clips: Run, Idle");
    expect(block).not.toContain("CharacterArmature|");
  });

  it("gameLibraryBlock er tómt án safns og fyllt með safni", () => {
    setGameAssetCatalogForTests({ version: 1, generatedAt: "", assets: [] });
    expect(gameLibraryBlock("viking")).toBeNull();
    setGameAssetCatalogForTests(catalog);
    expect(gameLibraryBlock("viking warrior")).toContain("q/fantasy/viking");
  });

  it("leysir aðeins id úr safninu og PBR-slot fyrir yfirborð", () => {
    setGameAssetCatalogForTests(catalog);
    expect(resolveGameAssetPath("/q/nature/pine_tree")?.key).toBe("game-assets/q_nature_pine_tree.glb");
    expect(resolveGameAssetPath("/tex/rock_moss/normal")?.key).toBe("game-assets/tex_rock_moss_normal.webp");
    expect(resolveGameAssetPath("/tex/rock_moss/secret")).toBeNull();
    expect(resolveGameAssetPath("/visual-kit/x.png")).toBeNull();
    expect(resolveGameAssetPath("/q/../../etc/passwd")).toBeNull();
    expect(resolveGameAssetPath("/%E0%A4%A")).toBeNull();
  });

  it("þjónninn streymir eign með CORS og immutable cache, 404 fyrir óþekkt", async () => {
    setGameAssetCatalogForTests(catalog);
    const handler = createGameAssetHandler({
      sign: async key => `https://cdn.example/${key}`,
      fetchImpl: (async () => new Response(new Uint8Array([1, 2, 3]), { headers: { "content-length": "3" } })) as typeof fetch,
    });
    const run = (path: string) =>
      new Promise<{ status: number; headers: Record<string, string>; body: Buffer }>(resolve => {
        const headers: Record<string, string> = {};
        const chunks: Buffer[] = [];
        let status = 200;
        const res = {
          headersSent: false,
          setHeader: (k: string, v: string) => (headers[k.toLowerCase()] = v),
          status(code: number) { status = code; return res; },
          json() { resolve({ status, headers, body: Buffer.alloc(0) }); return res; },
          end() { resolve({ status, headers, body: Buffer.concat(chunks) }); return res; },
          destroy() { resolve({ status: 500, headers, body: Buffer.alloc(0) }); },
          write(chunk: Buffer) { chunks.push(Buffer.from(chunk)); return true; },
          on() { return res; }, once() { return res; }, emit() { return true; }, removeListener() { return res; },
        };
        void handler({ method: "GET", path } as never, res as never);
      });
    const missing = await run("/q/nope");
    expect(missing.status).toBe(404);
    expect(missing.headers["access-control-allow-origin"]).toBe("*");
    const hit = await run("/q/nature/pine_tree");
    expect(hit.headers["content-type"]).toBe("model/gltf-binary");
    expect(hit.headers["cache-control"]).toContain("immutable");
  });

  it("compile leysir @amplify/game/assets í sama grafíkkjarna", async () => {
    const app = `import { loadAsset } from "@amplify/game/assets";
import { createRenderKit } from "@amplify/game/render";
export default function App() { void loadAsset; void createRenderKit; return null; }`;
    const result = await compileProject([{ path: "src/App.tsx", content: app }]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.bundle).toContain("/api/game-assets/");
  }, 60_000);

  it("statískur útflutningur vísar eignum á Amplify og leyfir þær í CSP", () => {
    const html = buildExportDocument({
      title: "Game",
      bundle: 'const ASSET_ROUTE = "/api/game-assets/";',
      css: "",
      submitBase: "https://amplify.is",
      images: new Map(),
    });
    expect(html).toContain("https://amplify.is/api/game-assets/");
    expect(html).toMatch(/img-src 'self' data: blob: https:\/\/amplify\.is/);
  });
});

describe("Phase 77 — leikjaeignir hlaðast í Chrome", () => {
  it("rammi leyfir blob:/data: í connect-src (GLTFLoader sækir innfelldar áferðir með fetch)", async () => {
    const { buildCodeFrameDocument } = await import("../shared/codeFrame");
    const html = buildCodeFrameDocument({ bundle: "", css: "", origin: "https://amplify.is" } as never);
    expect(html).toMatch(/connect-src 'self' https:\/\/amplify\.is wss:\/\/amplify\.is blob: data:/);
  });
  it("IIFE-bundle skilgreinir import.meta.url svo DRACOLoader hrynji ekki við hleðslu", async () => {
    const src = (await import("node:fs")).readFileSync(new URL("./codegen/compile.ts", import.meta.url), "utf8");
    expect(src).toContain('"import.meta.url": JSON.stringify(');
  });
});
