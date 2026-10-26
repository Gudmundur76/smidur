import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { GAME_CREATE_DIRECTIVE, GAME_RULES, GAME_RUNTIME_ADDENDUM, wantsGame } from "../shared/games";
import { RUNTIME_VERSION } from "../shared/codeFrame";
import { planDesign, injectDesignPlan, designPlanSchema } from "./design";
import { compileProject } from "./codegen/compile";
import { CODEGEN_SYSTEM_PROMPT, buildCreatePrompt, buildEditPrompt, codegenSystemPrompt } from "./codegen/prompt";

const THEME = { name: "x", background: "#000000", surface: "#000000", text: "#ffffff", muted: "#cccccc", accent: "#ffffff", displayFont: "serif" } as const;

describe("wantsGame — leikjagreining", () => {
  it("greinir leikja- og 3D-hugmyndir", () => {
    expect(wantsGame("Búðu til 3D leik þar sem þú stjórnar geimskipi")).toBe(true);
    expect(wantsGame("Smíðaðu arkadíuleik með stigum")).toBe(true);
    expect(wantsGame("platform game with coins")).toBe(true);
    expect(wantsGame("Tölvuleikur um eldfjöll")).toBe(true);
    expect(wantsGame("Flappy klón með snertingu")).toBe(true);
  });

  it("greinir EKKI óskyld orð eða venjulega vefi", () => {
    expect(wantsGame("Vefsíða fyrir leikskóla með bókunarformi")).toBe(false);
    expect(wantsGame("Heimasíða fyrir leikstjóra og kvikmyndir")).toBe(false);
    expect(wantsGame("Bókunarkerfi fyrir leikfimisfélag")).toBe(false);
    expect(wantsGame("Vefsíða fyrir arkitektastofu")).toBe(false);
    expect(wantsGame("")).toBe(false);
    expect(wantsGame(null)).toBe(false);
  });
});

describe("designPlan.game flagg", () => {
  it("planDesign setur game=true fyrir leikjahugmyndir og injectDesignPlan stemplir það á spec", () => {
    const plan = planDesign("Búðu til 3D leik um glerperlu-söfnun", null);
    expect(plan.game).toBe(true);
    const spec = injectDesignPlan(plan, "Glerperlur");
    expect(spec.designSystem.game).toBe(true);
  });

  it("planDesign setur game=false fyrir vefi og spec fær ekkert game-flagg", () => {
    const plan = planDesign("Vefsíða fyrir arkitektastofu", null);
    expect(plan.game).toBe(false);
    const spec = injectDesignPlan(plan, "Arkitektar");
    expect(spec.designSystem.game).toBeUndefined();
  });

  it("gamalt plan án game-sviðs parsast sem false (backwards compatible)", () => {
    const parsed = designPlanSchema.parse({
      appType: "website",
      themeId: "amplify-nordic",
      locale: "is-IS",
      market: "iceland",
      components: ["navbar", "hero", "footer"],
      rationale: "x",
    });
    expect(parsed.game).toBe(false);
  });
});

describe("leikja-promptar", () => {
  const base = { suggestion: "Leikur með stigum", name: "Glerperlur", theme: THEME, entities: [], assets: [] };

  it("create-prompt í leikjaham inniheldur leikjareglur, beiningu og stærðarmörk — en engar síðukröfur", () => {
    const prompt = buildCreatePrompt({ ...base, prompt: "3D leikur með glerperlum", game: true });
    expect(prompt).toContain("LEIKJAREGLUR");
    expect(prompt).toContain(GAME_CREATE_DIRECTIVE);
    expect(prompt).toContain("120 KB");
    expect(prompt).toContain("notar ekki submit()");
    expect(prompt).not.toContain("forsíðu og þær undirsíður");
    expect(prompt).toContain("spilæanlegan leik");
  });

  it("create-prompt fyrir vefi er óbreyttur (engin leikjareglur)", () => {
    const prompt = buildCreatePrompt({ ...base, prompt: "Vefsíða fyrir bókhaldsstofu" });
    expect(prompt).not.toContain("LEIKJAREGLUR");
    expect(prompt).toContain("forsíðu og þær undirsíður");
  });

  it("endurgerð (source) fer aldrei í leikjaham", () => {
    const prompt = buildCreatePrompt({ ...base, prompt: "3D leikur", game: true, source: "INNHALD VEFS" });
    expect(prompt).not.toContain("LEIKJAREGLUR");
    expect(prompt).toContain("Endurgerðu núverandi vef");
  });

  it("edit-prompt heldur leikjareglum áfram í leikjaverkefni", () => {
    const files = [{ path: "src/App.tsx", content: "export default function App() { return <main />; }\n" }];
    const edit = buildEditPrompt({ request: "Bættu við stigatöflu", originalPrompt: "3D leikur", files, theme: THEME, entities: [], game: true });
    expect(edit).toContain("LEIKJAREGLUR");
    expect(edit).toContain("notar ekki submit()");
    const site = buildEditPrompt({ request: "Breyttu fyrirsögn", originalPrompt: "Vefur", files, theme: THEME, entities: [] });
    expect(site).not.toContain("LEIKJAREGLUR");
  });

  it("system prompt fær leikja-viðbótina aðeins í leikjaham", () => {
    expect(codegenSystemPrompt(true)).toContain("@amplify/game");
    expect(codegenSystemPrompt(true)).toContain(GAME_RUNTIME_ADDENDUM.trim().slice(0, 40));
    expect(codegenSystemPrompt(false)).toContain(CODEGEN_SYSTEM_PROMPT);
    expect(codegenSystemPrompt(false)).not.toContain("@amplify/game");
    expect(CODEGEN_SYSTEM_PROMPT).not.toContain("@amplify/game");
  });
});

describe("@amplify/game runtime og three-þýðing", () => {
  it("game-einingin er tengd við vendor og runtime-útgáfa var hækkuð", () => {
    const vendor = readFileSync(join(process.cwd(), "client/src/runtime/vendor.tsx"), "utf8");
    expect(vendor).toContain('from "./game"');
    expect(vendor).toMatch(/\bgame,/);
    expect(Number(RUNTIME_VERSION)).toBeGreaterThanOrEqual(35);
  });

  it("game-einingin býður upp á skjalfesta API-ýta", async () => {
    const { game } = await import("../client/src/runtime/game");
    expect(Object.keys(game).sort()).toEqual(["createAnimator", "createAugmentDeck", "createBossPhases", "createDamageNumbers", "createFX", "createOverdrive", "createPlayerStats", "createPool", "createStyleMeter", "createTouchControls", "createWaveManager", "createWeaponRig", "getGamepad", "music", "sfx", "submitScore", "useBestScore", "useGameLoop", "useKeys", "usePointer"]);
    expect(GAME_RULES).toContain("useGameLoop");
    expect(GAME_RUNTIME_ADDENDUM).toContain("useBestScore");
  });

  it("lítill three-leikur þýðist: @amplify/game verður global og three er boundlað", async () => {
    const result = await compileProject([
      {
        path: "src/App.tsx",
        content: [
          'import { useEffect, useRef, useState } from "react";',
          'import { AmbientLight, BoxGeometry, Color, DirectionalLight, Mesh, MeshStandardMaterial, PerspectiveCamera, Scene, WebGLRenderer } from "three";',
          'import { useGameLoop, useKeys, sfx, useBestScore } from "@amplify/game";',
          "export default function App() {",
          "  const ref = useRef<HTMLDivElement>(null);",
          "  const [best, saveBest] = useBestScore();",
          "  const keys = useKeys();",
          "  const state = useRef({ x: 0, score: 0, running: false });",
          "  const world = useRef<{ mesh: Mesh } | null>(null);",
          "  useEffect(() => {",
          "    const el = ref.current; if (!el) return;",
          "    const renderer = new WebGLRenderer({ antialias: true });",
          "    renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));",
          "    el.appendChild(renderer.domElement);",
          "    const scene = new Scene(); scene.background = new Color(0x0b0d0a);",
          "    const camera = new PerspectiveCamera(60, 1, 0.1, 100); camera.position.z = 6;",
          "    scene.add(new AmbientLight(0xffffff, 0.6));",
          "    const sun = new DirectionalLight(0xffffff, 1.2); scene.add(sun);",
          "    const mesh = new Mesh(new BoxGeometry(1, 1, 1), new MeshStandardMaterial({ color: 0xc9f66b }));",
          "    scene.add(mesh); world.current = { mesh };",
          "    const resize = () => { const w = el.clientWidth, h = el.clientHeight; renderer.setSize(w, h); camera.aspect = w / h; camera.updateProjectionMatrix(); };",
          "    resize(); addEventListener(\"resize\", resize);",
          "    return () => { removeEventListener(\"resize\", resize); renderer.dispose(); el.innerHTML = \"\"; };",
          "  }, []);",
          "  useGameLoop((dt) => {",
          "    if (keys.current.has(\"ArrowLeft\")) state.current.x -= 3 * dt;",
          "    if (keys.current.has(\"ArrowRight\")) state.current.x += 3 * dt;",
          "    const mesh = world.current?.mesh; if (mesh) mesh.position.x = state.current.x;",
          "  }, state.current.running);",
          "  return <main className=\"p-4 text-white\"><h1>Geimskip</h1><p>Best: {best}</p>",
          "    <button onClick={() => { sfx.unlock(); sfx.play(\"click\"); saveBest(state.current.score); state.current.running = true; }}>Byrja</button>",
          "    <div ref={ref} style={{ height: 320 }} /></main>;",
          "}",
          "",
        ].join("\n"),
      },
    ]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.bundle).toContain("__AMPLIFY_DEPS__");
    expect(result.bundle).not.toMatch(/from\s*["']three["']/);
    expect(result.bundle).not.toMatch(/from\s*["']@amplify\/game["']/);
    expect(result.bundle.length).toBeGreaterThan(100_000); // three.js er boundlað inn
  });

  it("óþekktir pakkar eru enn hafnaðir með skýrum lista", async () => {
    const result = await compileProject([
      { path: "src/App.tsx", content: 'import { clsx } from "clsx";\nexport default function App() { return <main>{String(clsx("a"))}</main>; }\n' },
    ]);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors[0]).toContain("ekki leyfður");
    expect(result.errors[0]).toContain("three");
  });
});
