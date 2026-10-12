import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { compileProject } from "./codegen/compile";
import { requiredGameSystems, systemsCompliance } from "./codegen/staged";
import { buildCodeFrameDocument } from "../shared/codeFrame";
import { GAME_QUALITY_CHECKLIST, GAME_RUNTIME_ADDENDUM } from "../shared/games";
import {
  LIGHTING_PRESETS,
  QUALITY_SETTINGS,
  createAdaptiveQuality,
  detectInitialTier,
  resolveLightingPreset,
  settingsFor,
  type QualityTier,
} from "../shared/renderQuality";

const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8");
const feed = (quality: ReturnType<typeof createAdaptiveQuality>, ms: number, frames: number) => {
  for (let i = 0; i < frames; i += 1) quality.sample(ms);
};

describe("Phase 67 — sjálfvirk gæðastig", () => {
  it("lækkar strax eftir einn hægan glugga og tilkynnir breytinguna", () => {
    const changes: Array<[QualityTier, QualityTier]> = [];
    const quality = createAdaptiveQuality({ initial: "high", onChange: (tier, previous) => changes.push([tier, previous]) });
    feed(quality, 30, 90);
    expect(quality.tier).toBe("medium");
    expect(changes).toEqual([["medium", "high"]]);
    expect(quality.fps).toBe(33);
    feed(quality, 30, 90);
    expect(quality.tier).toBe("low");
    feed(quality, 40, 90);
    expect(quality.tier).toBe("low");
  });

  it("hækkar aðeins eftir þrjá hraða glugga og ekki innan 10 s frá lækkun (engin sveifla)", () => {
    const quality = createAdaptiveQuality({ initial: "medium" });
    feed(quality, 30, 90); // drop → low at ~2.7 s
    expect(quality.tier).toBe("low");
    feed(quality, 8, 270); // three fast windows but only ~2.2 s later
    expect(quality.tier).toBe("low");
    feed(quality, 8, 90 * 12); // well past the 10 s cool-down
    expect(quality.tier).not.toBe("low");
  });

  it("hunsar hikst (> 250 ms, tab-skipti) og ógild gildi", () => {
    const quality = createAdaptiveQuality({ initial: "high", windowFrames: 3 });
    for (const ms of [400, 1000, Number.NaN, -1, 0]) quality.sample(ms);
    expect(quality.tier).toBe("high");
    expect(quality.averageMs).toBe(0);
  });

  it("handvirkt val festir stigið; auto heldur áfram aðlögun", () => {
    const quality = createAdaptiveQuality({ initial: "high", windowFrames: 2 });
    quality.setTier("low");
    expect(quality.tier).toBe("low");
    expect(quality.enabled).toBe(false);
    feed(quality, 5, 40);
    expect(quality.tier).toBe("low");
    quality.setTier("auto");
    expect(quality.enabled).toBe(true);
  });

  it("virðir min/max mörk", () => {
    const quality = createAdaptiveQuality({ initial: "high", min: "medium", windowFrames: 2 });
    feed(quality, 50, 20);
    expect(quality.tier).toBe("medium");
  });

  it("upphafsstig eftir tæki: símar fá medium/low, borðtölvur high, aldrei AO á snertitækjum", () => {
    expect(detectInitialTier({ touch: true, width: 400, cores: 8, memoryGb: 6 })).toBe("medium");
    expect(detectInitialTier({ touch: true, width: 400, cores: 4 })).toBe("low");
    expect(detectInitialTier({ touch: false, width: 1600, cores: 8 })).toBe("high");
    expect(detectInitialTier({ touch: false, width: 1600, cores: 2 })).toBe("medium");
    expect(settingsFor("high", { touch: true }).ao).toBe(false);
    expect(settingsFor("high", { touch: false }).ao).toBe(true);
    expect(QUALITY_SETTINGS.low.post).toBe(false);
  });

  it("ljósasnið: yfirskrif ofan á grunn, óþekkt nafn → sunset, bloom hamið", () => {
    expect(resolveLightingPreset({ base: "night", fogDensity: 0.04 })).toMatchObject({ sky: false, fogDensity: 0.04, background: LIGHTING_PRESETS.night.background });
    expect(resolveLightingPreset("nope" as never)).toBe(LIGHTING_PRESETS.sunset);
    for (const preset of Object.values(LIGHTING_PRESETS)) {
      expect(preset.bloomThreshold).toBeGreaterThanOrEqual(0.7);
      expect(preset.bloomStrength).toBeLessThanOrEqual(0.6);
    }
  });
});

describe("Phase 67 — @amplify/game/render í leikja-bundlunni", () => {
  it("leikur sem notar grafíkkjarnann þýðist með einu three-tilviki", async () => {
    const app = `import { Scene, PerspectiveCamera, BoxGeometry, Mesh } from "three";
import { createRenderKit, scatterInstances, pbr, createModelLoader, makeLOD } from "@amplify/game/render";
import { useEffect, useRef } from "react";
export default function App() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const scene = new Scene();
    const camera = new PerspectiveCamera(70, 1, 0.1, 600);
    const kit = createRenderKit({ canvas: ref.current!, scene, camera, preset: "sunset" });
    scene.add(scatterInstances(new BoxGeometry(2, 2, 2), pbr("painted-metal"), [{ x: 0, y: 1, z: 0 }]));
    scene.add(makeLOD([[new Mesh(new BoxGeometry()), 0]]));
    void createModelLoader();
    kit.render();
    return () => kit.dispose();
  }, []);
  return <canvas ref={ref} />;
}
`;
    const result = await compileProject([{ path: "src/App.tsx", content: app }]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    // One three copy: its revision constant appears exactly once.
    expect(result.bundle.match(/__THREE__="\d+"/g)?.length).toBe(1);
    expect(result.bundle).toContain("draco_wasm_wrapper");
    expect(result.bundle.length).toBeLessThan(1_500_000);
  });

  it("aðrir three/examples-innflutningar úr leikjakóða eru enn ekki leyfðir beint", async () => {
    const app = `import { Sky } from "three/examples/jsm/objects/Sky.js";
export default function App() { return <div>{typeof Sky}</div>; }
`;
    const result = await compileProject([{ path: "src/App.tsx", content: app }]);
    expect(result.ok).toBe(false);
  });

  it("smíðaskriptan forpakkar eininguna í dist/ og afritar Draco-afkóðarann", () => {
    const script = read("scripts/build-runtime.mjs");
    expect(script).toContain("dist/runtime-libs/game-render.js");
    expect(script).toContain('external: ["three", "three/*"]');
    expect(script).toContain("draco_decoder.wasm");
    expect(read("server/codegen/compile.ts")).toContain('"runtime-libs", "game-render.js"');
  });

  it("CSP leyfir WebAssembly-afkóðun og blob-workers en ekki eval", () => {
    const html = buildCodeFrameDocument({ bundle: "", css: "", origin: "https://amplify.is" });
    expect(html).toContain("'wasm-unsafe-eval'");
    expect(html).toContain("worker-src blob:");
    expect(html).not.toContain("'unsafe-eval'");
    expect(read("server/_core/index.ts")).toContain('app.use("/runtime/draco"');
  });
});

describe("Phase 67 — leiðbeiningar og samræmi", () => {
  it("viðaukinn gerir grafíkkjarnann að skyldu og lýsir helstu föllum", () => {
    for (const token of ["@amplify/game/render", "createRenderKit", "kit.render()", "kit.followShadow", "scatterInstances", "pbr(", "createModelLoader", "kit.setQuality"]) {
      expect(GAME_RUNTIME_ADDENDUM).toContain(token);
    }
    expect(GAME_RUNTIME_ADDENDUM).not.toContain("WebGLRenderer, Mesh");
    expect(GAME_QUALITY_CHECKLIST).toContain("createRenderKit");
  });

  it("þrívíddarleikir krefjast createRenderKit; 2D/vefsíður ekki", () => {
    expect(requiredGameSystems("Build a browser-based 3D FPS with waves")).toContain("createRenderKit");
    expect(requiredGameSystems("einfaldur 2d snake leikur")).not.toContain("createRenderKit");
    expect(requiredGameSystems("vefsíða fyrir arkitektastofu")).toEqual([]);
    const files = [{ path: "src/game/scene.ts", content: 'import { createRenderKit } from "@amplify/game/render";' }];
    expect(systemsCompliance(files, ["createRenderKit"])).toEqual([]);
    expect(systemsCompliance([{ path: "src/App.tsx", content: "new WebGLRenderer()" }], ["createRenderKit"])).toEqual(["createRenderKit"]);
  });
});
