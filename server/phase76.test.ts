import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { extractPromptPalette, fallbackGameArtPlan, gameDesignFromPalette, normalizeGameArtPlan, normalizeGameSpec } from "../shared/gameArt";
import { LIGHTING_PRESET_NAMES, LIGHTING_PRESETS } from "../shared/renderQuality";
import { gameArtBlock, gameTextureBlock } from "./codegen/prompt";
import { requiredGameSystems } from "./codegen/staged";

const FUTHARK = `Build a third-person 3D action arena game called "FÚÞARK", inspired by Norse mythology. All in-game text in English.
Setting: Arenas are huge branches and roots of Yggdrasil. Night 1–3: the roots above misty black water (Niflheim), green bioluminescent glow. Night 4–6: the snowy trunk with aurora in the sky and broken longships stuck in the bark. Night 7–9: the burning crown of the tree with the rainbow bridge Bifröst in the distance.
Combat: WASD move, left click 3-hit axe combo.
Art direction: dark Nordic folklore. Palette: moss green #1E2B1F, bone white #E8E1D1, ember orange #E0622A, glacier blue #7FB7C9, rune gold #C9A24B.`;

describe("Phase 76 — game art from the brief", () => {
  it("reads the brief's named palette", () => {
    const palette = extractPromptPalette(FUTHARK);
    expect(palette.map(c => c.hex.toLowerCase())).toEqual(["#1e2b1f", "#e8e1d1", "#e0622a", "#7fb7c9", "#c9a24b"]);
    expect(palette[0].label.toLowerCase()).toContain("moss");
  });

  it("derives one zone per act with matching lighting presets", () => {
    const plan = fallbackGameArtPlan(FUTHARK);
    expect(plan.zones.map(zone => zone.preset)).toEqual(["mist", "aurora", "ember"]);
    expect(plan.textures.length).toBeGreaterThanOrEqual(3);
    expect(plan.keyArt).toMatch(/key art/i);
  });

  it("new presets exist and differ (fog, sun, sky)", () => {
    for (const name of ["mist", "aurora", "ember"] as const) {
      expect(LIGHTING_PRESET_NAMES).toContain(name);
      expect(LIGHTING_PRESETS[name]).toBeTruthy();
    }
    expect(LIGHTING_PRESETS.mist.fogDensity).not.toBe(LIGHTING_PRESETS.ember.fogDensity);
  });

  it("a broken planner reply falls back field by field", () => {
    const plan = normalizeGameArtPlan({ textures: ["mossy wet root bark"], keyArt: 3, zones: [{ name: "x", preset: "nope" }] }, FUTHARK);
    expect(plan.textures).toEqual(["mossy wet root bark"]);
    expect(plan.zones.map(zone => zone.preset)).toEqual(["mist", "aurora", "ember"]);
  });

  it("the game design uses the brief palette with readable text", () => {
    const design = gameDesignFromPalette({ name: "FÚÞARK", palette: extractPromptPalette(FUTHARK) });
    const json = JSON.stringify(design).toLowerCase();
    expect(json).toContain("#c9a24b");
    expect(json).toContain("#1e2b1f");
  });

  it("a game spec is one full-screen English page without a website shell", () => {
    const spec = normalizeGameSpec({
      name: "FÚÞARK",
      pages: [
        { id: "home", title: "Home", path: "/", layout: "landing" as const },
        { id: "lore", title: "Lore", path: "/lore", layout: "landing" as const },
      ],
      navigation: [{ label: "Lore", path: "/lore" }],
      entities: [{ fields: [{ type: "text" }] }, { fields: [{ type: "text" }, { type: "number" }] }],
      designSystem: { locale: "is-IS", market: "iceland", components: ["navbar", "footer", "hero"] },
    });
    expect(spec.pages).toHaveLength(1);
    expect(spec.navigation).toEqual([]);
    expect(spec.entities).toHaveLength(1);
    expect(spec.designSystem.locale).toBe("en-US");
    expect(spec.designSystem.components).not.toContain("navbar");
  });
});

describe("Phase 76 — prompt and compliance", () => {
  it("texture block requires loadSurface, art block lists zones, characters and key art", () => {
    const assets = [
      { url: "/manus-storage/visual-kit/tex-bark.png", label: "mossy bark", kind: "texture" as const },
      { url: "/manus-storage/visual-kit/key.png", label: "Key art", usage: "hero" as const },
    ];
    expect(gameTextureBlock(assets)).toContain("loadSurface(");
    const block = gameArtBlock({ zones: [{ name: "Night 1–3", preset: "mist", mood: "roots" }], characters: ["The Seeker: hooded wanderer"], mood: "dark Nordic" }, assets)!;
    expect(block).toContain('preset "mist"');
    expect(block).toContain("createHumanoid");
    expect(block).toContain("/manus-storage/visual-kit/key.png");
    expect(block).toMatch(/ekki vefsíða/);
    expect(gameArtBlock(undefined, assets)).toBeNull();
  });

  it("third-person melee games must use the character builder; FPS games do not", () => {
    expect(requiredGameSystems(FUTHARK)).toContain("createHumanoid");
    expect(requiredGameSystems("Build a 3D FPS with an assault rifle in a container terminal")).not.toContain("createHumanoid");
  });

  it("game rules document surfaces and characters", () => {
    const rules = readFileSync(new URL("../shared/games.ts", import.meta.url), "utf8");
    for (const name of ["loadSurface", "proceduralSurface", "createHumanoid", "createQuadruped", "createSerpent", '"aurora"']) expect(rules).toContain(name);
  });

  it("the render module re-exports the Phase 76 runtime", () => {
    const render = readFileSync(new URL("../client/src/runtime/render.ts", import.meta.url), "utf8");
    expect(render).toMatch(/export \{ loadSurface, proceduralSurface/);
    expect(render).toMatch(/export \{ createHumanoid, createQuadruped, createSerpent/);
  });
});
