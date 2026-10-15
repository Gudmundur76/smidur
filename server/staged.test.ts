import { describe, expect, it, vi } from "vitest";
import { createGeneratedAppSpec } from "../shared/appSpec";
import { generateNewApp } from "./codegen/generate";
import { compileProject } from "./codegen/compile";
import { buildPolishPrompt, buildStagePrompt, isComplexGameBuild, mergePolishFiles, mergeStageFiles, planGameStages, requiredGameSystems, systemsCompliance } from "./codegen/staged";
import { codegenContextFromSpec } from "./codegen/generate";
import type { CodeFile } from "./codegen/files";

const gameSpec = () => {
  const spec = createGeneratedAppSpec("website", "Stórleikur");
  spec.designSystem.game = true;
  return spec;
};

const reply = (files: Record<string, string>, plan = "áfangi") =>
  `<plan>${plan}</plan>\n` + Object.entries(files).map(([path, content]) => `<file path="${path}">\n${content}\n</file>`).join("\n");

const TYPES = `export type GamePhase = "menu" | "playing" | "over";
export interface HudState { score: number; lives: number }
export interface WorldHandles { ready: boolean }
export interface CombatOpts { difficulty: number }
export interface CombatSystem { spawnWave: (n: number) => void; update: (dt: number) => void; score: () => number }
export interface AudioDirector { playTitleTheme: () => void; stopAll: () => void }
`;

const APP = `import { useCallback, useState } from "react";
import GameView from "./game/GameView";
import type { GamePhase, HudState } from "./game/types";

export default function App() {
  const [phase, setPhase] = useState<GamePhase>("menu");
  const [hud, setHud] = useState<HudState>({ score: 0, lives: 3 });
  const onHud = useCallback((next: HudState) => setHud(next), []);
  return (
    <div className="app">
      <header><h1>Stórleikur</h1><p>Stig: {hud.score} · Líf: {hud.lives}</p></header>
      {phase === "menu" ? <button onClick={() => setPhase("playing")}>Byrja</button> : null}
      <GameView phase={phase} onHud={onHud} />
    </div>
  );
}
`;

const CSS = `.app { min-height: 100vh; background: #0b0f14; color: #e8e8e6; font-family: sans-serif; }
`;

const SCENE = `import { AmbientLight, Color, Scene } from "three";
import type { WorldHandles } from "./types";

export function buildWorld(scene: Scene): WorldHandles {
  scene.background = new Color(0x102030);
  scene.add(new AmbientLight(0xffffff, 0.6));
  return { ready: true };
}
`;

const VIEW = `import { useEffect, useRef } from "react";
import { PerspectiveCamera, Scene, WebGLRenderer } from "three";
import { useGameLoop } from "@amplify/game";
import { buildWorld } from "./scene";
import type { GamePhase, HudState } from "./types";

export default function GameView({ phase, onHud }: { phase: GamePhase; onHud: (hud: HudState) => void }) {
  const mount = useRef<HTMLDivElement | null>(null);
  const onHudRef = useRef(onHud);
  onHudRef.current = onHud;
  const score = useRef(0);
  useEffect(() => {
    const el = mount.current;
    if (!el) return;
    const renderer = new WebGLRenderer({ antialias: true });
    renderer.setSize(640, 360);
    el.appendChild(renderer.domElement);
    const scene = new Scene();
    buildWorld(scene);
    const camera = new PerspectiveCamera(60, 16 / 9, 0.1, 100);
    camera.position.set(0, 0, 5);
    let raf = 0;
    const render = () => { renderer.render(scene, camera); raf = requestAnimationFrame(render); };
    raf = requestAnimationFrame(render);
    return () => { cancelAnimationFrame(raf); renderer.dispose(); el.innerHTML = ""; };
  }, []);
  useGameLoop((dt) => {
    if (phase !== "playing") return;
    score.current += dt;
    onHudRef.current({ score: Math.floor(score.current), lives: 3 });
  }, true);
  return <div ref={mount} data-phase={phase} />;
}
`;

const COMBAT = `import type { CombatOpts, CombatSystem } from "./types";

export function createCombatSystem(opts: CombatOpts): CombatSystem {
  let score = 0;
  return {
    spawnWave: (n: number) => { score += n * 10 * opts.difficulty; },
    update: (dt: number) => { score += dt; },
    score: () => Math.floor(score),
  };
}
`;

const AUDIO = `import type { AudioDirector } from "./types";
import { music, sfx } from "@amplify/game";

export function createAudioDirector(): AudioDirector {
  return {
    playTitleTheme: () => { void music.play({ tempo: 90 }); },
    stopAll: () => { music.stop(); void sfx; },
  };
}
`;

describe("Phase 47 — staged game builds (Áfangi E)", () => {
  it("greinir flókna leikjahugmynd, en ekki einfaldan arkadíu eða vef", () => {
    expect(isComplexGameBuild("3D FPS skotleikur með bylgjum, vopnum og stjóra", true)).toBe(true);
    expect(isComplexGameBuild("x".repeat(300), true)).toBe(true);
    expect(isComplexGameBuild("snake leikur", true)).toBe(false);
    expect(isComplexGameBuild("FPS skotleikur með bylgjum", false)).toBe(false);
  });

  it("áfangaáætlunin er ákveðin: kjarni → heimur → hermún, án skarana", () => {
    const stages = planGameStages();
    expect(stages.map(stage => stage.id)).toEqual(["core", "world", "combat", "audio", "gameplay"]);
    const all = stages.flatMap(stage => stage.files);
    expect(new Set(all).size).toBe(all.length);
    expect(all).toContain("src/App.tsx");
    expect(all).toContain("src/game/types.ts");
    expect(all).toContain("src/game/GameView.tsx");
  });

  it("áfangi 2+ fær fyrri skrár sem bindandi samning í promptinn", () => {
    const spec = gameSpec();
    const context = codegenContextFromSpec(spec);
    const stages = planGameStages();
    const prior: CodeFile[] = [{ path: "src/game/types.ts", content: TYPES }];
    const prompt = buildStagePrompt({ prompt: "FPS í höfn með bylgjum og stjóra, " + "stórt og flókint ".repeat(10), suggestion: "s", name: "Stórleikur", context, stage: stages[1], index: 1, total: 5, prior });
    expect(prompt).toContain("ÁFANGASMIÐI");
    expect(prompt).toContain("ÁFANGA 2/5");
    expect(prompt).toContain("src/game/scene.ts");
    expect(prompt).toContain('<contract-file path="src/game/types.ts">');
    expect(prompt).toContain("export interface WorldHandles");
  });

  it("sameining: síðari áfangi getur ALDREI yfirskrifað samningsskrá; vantar skrá → villa", () => {
    const stages = planGameStages();
    const acc: CodeFile[] = [
      { path: "src/App.tsx", content: APP },
      { path: "src/game/types.ts", content: TYPES },
      { path: "src/index.css", content: CSS },
    ];
    // Stage 2 re-emits types.ts (forbidden) plus its own scene.ts
    const out = reply({ "src/game/types.ts": "export type Broken = true;\n", "src/game/scene.ts": SCENE });
    const merged = mergeStageFiles(acc, stages[1], out);
    expect(merged.files.find(file => file.path === "src/game/types.ts")?.content).toBe(TYPES);
    expect(merged.files.some(file => file.path === "src/game/scene.ts")).toBe(true);
    expect(merged.warnings.length).toBeGreaterThan(0);
    // Missing required file throws
    expect(() => mergeStageFiles([], stages[0], reply({ "src/App.tsx": APP }))).toThrow("skilaði ekki");
  });

  it("fullur áfangsflæði: 5 líkanköll sameinast í þýðanlegan leik (mock líkan, raun esbuild)", async () => {
    const callModel = vi.fn(async ({ user }: { model: string; user: string }) => {
      if (user.includes("ÁFANGA 1/5")) return { text: reply({ "src/game/types.ts": TYPES, "src/App.tsx": APP, "src/index.css": CSS }, "kjarni"), model: "m", finishReason: "stop", outputTokens: 10 };
      if (user.includes("ÁFANGA 2/5")) {
        expect(user).toContain("<contract-file path=\"src/game/types.ts\">");
        return { text: reply({ "src/game/scene.ts": SCENE }, "heimur"), model: "m", finishReason: "stop", outputTokens: 10 };
      }
      if (user.includes("ÁFANGA 3/5")) {
        expect(user).toContain("<contract-file path=\"src/game/types.ts\">");
        return { text: reply({ "src/game/combat.ts": COMBAT }, "bardagi"), model: "m", finishReason: "stop", outputTokens: 10 };
      }
      if (user.includes("ÁFANGA 4/5")) return { text: reply({ "src/game/audio.ts": AUDIO }, "hljóð"), model: "m", finishReason: "stop", outputTokens: 10 };
      return { text: reply({ "src/game/GameView.tsx": VIEW }, "hermún"), model: "m", finishReason: "stop", outputTokens: 10 };
    });
    const result = await generateNewApp(
      { prompt: "3D FPS skotleikur í gámahöfn með bylgjum, vopnum, skjöldum og stjóra í lokin.", suggestion: "s", name: "Stórleikur", spec: gameSpec() },
      () => undefined,
      { callModel: callModel as never, compile: compileProject },
    );
    // 5 stages + 1 Phase 59 compliance + 1 Phase 61 polish call (mock returns no system imports)
    expect(callModel).toHaveBeenCalledTimes(7);
    expect(result.files.map(file => file.path).sort()).toEqual(["src/App.tsx", "src/game/GameView.tsx", "src/game/audio.ts", "src/game/combat.ts", "src/game/scene.ts", "src/game/types.ts", "src/index.css"]);
    // Minification renames identifiers — assert on the merged source and bundle size instead.
    expect(result.files.find(file => file.path === "src/game/scene.ts")?.content).toContain("buildWorld");
    expect(result.bundle.length).toBeGreaterThan(100_000); // three.js bundle
    expect(result.plan).toContain("kjarni");
    expect(result.plan).toContain("hermún");
  });

  it("óflókinn leikur fer EKKI í áfanga (eitt kall eins og áður)", async () => {
    const callModel = vi.fn(async ({ model }: { model: string }) => ({ text: reply({ "src/App.tsx": APP_SIMPLE }), model, finishReason: "stop", outputTokens: 10 }));
    const result = await generateNewApp(
      { prompt: "snake leikur", suggestion: "s", name: "Snake", spec: gameSpec() },
      () => undefined,
      { callModel: callModel as never, compile: compileProject },
    );
    expect(callModel).toHaveBeenCalledTimes(1);
    expect(result.files.map(file => file.path)).toContain("src/App.tsx");
  });
});

const APP_SIMPLE = `export default function App() { return <div className="app">Snake</div>; }
`;
describe("Phase 59 — kerfis-framþvingun (compliance)", () => {
  it("requiredGameSystems les tíkinn í drauma-promptinum", () => {
    const required = requiredGameSystems(
      "8 survival waves ending in a three-phase boss, assault rifle, style rank, augments, eight-second overdrive, damage numbers, touch controls",
    );
    expect(required).toContain("createWaveManager");
    expect(required).toContain("createPlayerStats");
    expect(required).toContain("createWeaponRig");
    expect(required).toContain("createStyleMeter");
    expect(required).toContain("createAugmentDeck");
    expect(required).toContain("createOverdrive");
    expect(required).toContain("createBossPhases");
    expect(required).toContain("createTouchControls");
    expect(required).toContain("createDamageNumbers");
    expect(requiredGameSystems("einfaldur vefsíða")).toEqual([]);
  });

  it("systemsCompliance greinir kerfin sem vantar í innflutningum", () => {
    const files: CodeFile[] = [{ path: "src/game/combat.ts", content: "let waves = 3; function spawnWave() {}\n" }];
    expect(systemsCompliance(files, ["createWaveManager", "createPlayerStats"])).toEqual(["createWaveManager", "createPlayerStats"]);
    const compliant: CodeFile[] = [
      { path: "src/game/combat.ts", content: "import { createWaveManager, createPlayerStats } from \"@amplify/game\";\n" },
    ];
    expect(systemsCompliance(compliant, ["createWaveManager", "createPlayerStats"])).toEqual([]);
  });

  it("combat-áfanginn krefst kerfis-imports í focus-promptnum", () => {
    const stage = planGameStages().find(s => s.id === "combat")!;
    expect(stage.focus).toContain("@amplify/game");
    expect(stage.focus).toContain("createWaveManager");
    expect(stage.focus).toContain("EKKI eigin bylgjastjórnun");
  });

  it("fullur flæði: kveðjandi innleiðing leiðir til eins samræmis-kalls sem tengir kerfin (mock líkan, raun esbuild)", async () => {
    // All stages return the same non-compliant output (no @amplify/game systems in combat).
    const nonCompliant: Record<string, string> = {
      "src/game/types.ts": TYPES,
      "src/App.tsx": APP,
      "src/index.css": CSS,
      "src/game/scene.ts": SCENE,
      "src/game/combat.ts": COMBAT,
      "src/game/audio.ts": AUDIO,
      "src/game/GameView.tsx": VIEW,
    };
    const combatWithSystems = COMBAT.replace(
      'import type { CombatOpts, CombatSystem } from "./types";',
      'import type { CombatOpts, CombatSystem } from "./types";\nimport { createWaveManager, createPlayerStats } from "@amplify/game";\nvoid createWaveManager; void createPlayerStats;',
    );
    const callModel = vi.fn(async ({ user }: { model: string; user: string }) => {
      if (user.includes("KERFIS-SAMRÆMI") || user.includes("GÆÐAPÚSSUN")) {
        return { text: reply({ "src/game/combat.ts": combatWithSystems }), model: "m", finishReason: "stop", outputTokens: 10 };
      }
      return { text: reply(nonCompliant), model: "m", finishReason: "stop", outputTokens: 10 };
    });
    const spec = gameSpec();
    spec.entities = [{ id: "leikstig", label: "Stigatöfla", fields: [{ id: "name", type: "text" }, { id: "score", type: "number" }] } as never];
    const result = await generateNewApp(
      { prompt: "3D FPS lífsleikur með 8 survival waves, boss, vopnum og touch controls", suggestion: "FPS", name: "Stórleikur", spec },
      () => undefined,
      { callModel: callModel as never, compile: compileProject },
    );
    // 5 stages + 1 compliance corrective call + 1 Phase 61 polish call
    expect(callModel).toHaveBeenCalledTimes(7);
    expect(result.files.find(f => f.path === "src/game/combat.ts")?.content).toContain("@amplify/game");
  });
});

describe("Phase 60 — lagfæringar-endurtekning", () => {
  it("raw netvilla í fix-kalli endurtekin einu sinni í stað almennrar villu", async () => {
    let calls = 0;
    const BAD = reply({ "src/App.tsx": "export default function App() { return <div className=\"app\">snake</div>;\n" });
    const GOOD = reply({ "src/App.tsx": "export default function App() { return <div className=\"app\">snake</div>; }\n" });
    const callModel = vi.fn(async () => {
      calls += 1;
      if (calls === 1) return { text: BAD, model: "m", finishReason: "stop", outputTokens: 10 };
      if (calls === 2) throw new TypeError("terminated"); // raw transport error in the fix call
      return { text: GOOD, model: "m", finishReason: "stop", outputTokens: 10 };
    });
    const spec = gameSpec();
    const result = await generateNewApp({ prompt: "snake leikur", suggestion: "s", name: "Snake", spec }, () => undefined, { callModel: callModel as never, compile: compileProject });
    expect(calls).toBe(3); // create + failed fix retry + fix
    expect(result.files).toHaveLength(1);
    expect(result.files[0].content).not.toContain("node:fs");
  });

  it("óþekkt villa fær greinilega ástæðu í villu-stringinum (worker userFacingFailure)", async () => {
    const { userFacingFailure } = await import("./codegen/worker");
    expect(userFacingFailure(new TypeError("terminated"))).toContain("TypeError: terminated");
    expect(userFacingFailure(new TypeError("terminated"))).toContain("Ekki tókst að byggja kóðann");
  });
});

describe("Phase 61 — gæðastökk", () => {
  it("leikjasmíðir á 'auto' fara á premium líkan fyrst (claude-sonnet 5.5)", async () => {
    const { resolveModelsForChoice } = await import("./codegen/modelChoice");
    const env = { OPENROUTER_API_KEY: "test" } as NodeJS.ProcessEnv;
    const gameChain = resolveModelsForChoice(null, env, true);
    expect(gameChain[0]).toBe("openrouter:anthropic/claude-sonnet-5.5");
    const webChain = resolveModelsForChoice(null, env, false);
    expect(webChain[0]).toBe("openrouter:google/gemini-3.8-flash");
  });

  it("polish-prompturinn fær gæðalistann og samningsskrárnar", () => {
        const context = codegenContextFromSpec(gameSpec());
    const prompt = buildPolishPrompt({ prompt: "FPS með bylgjum", suggestion: "s", name: "Leikur", context, files: [{ path: "src/game/combat.ts", content: "export const x = 1;\n" }] });
    expect(prompt).toContain("GÆÐAYFIRLIT");
    expect(prompt).toContain("<contract-file path=\"src/game/combat.ts\">");
    expect(prompt).toContain("BYGGÐUR OG ÞÝÐIST");
  });

  it("polish-sameining tekur við hlutmengi skrána (restin óbreytt)", () => {
        const acc: CodeFile[] = [
      { path: "src/game/combat.ts", content: "gamalt" },
      { path: "src/game/types.ts", content: "samningur" },
      { path: "src/index.css", content: "stílar" },
    ];
    const { files, warnings } = mergePolishFiles(acc, reply({ "src/game/combat.ts": "nýtt" }));
    expect(files.find(f => f.path === "src/game/combat.ts")?.content?.trim()).toBe("nýtt");
    expect(files.find(f => f.path === "src/game/types.ts")?.content).toBe("samningur");
    expect(files.find(f => f.path === "src/index.css")?.content).toBe("stílar");
    expect(warnings).toHaveLength(0);
  });

  it("fullur flæði: pússun skiptir skjótskrá út og tekur saman (mock líkan, raun esbuild)", async () => {
    const compliantCombat = COMBAT.replace(
      'import type { CombatOpts, CombatSystem } from "./types";',
      'import type { CombatOpts, CombatSystem } from "./types";\nimport { createWaveManager, createPlayerStats } from "@amplify/game";\nvoid createWaveManager; void createPlayerStats;',
    );
    const polishedCombat = compliantCombat.replace(
      'import type { CombatOpts, CombatSystem } from "./types";',
      'import type { CombatOpts, CombatSystem } from "./types";\n// polish: meiri bardaga-dýpt (3 vopn, óvina-AI)',
    );
    const stageReplies = [reply({ "src/game/types.ts": TYPES, "src/App.tsx": APP, "src/index.css": CSS }, "kjarni"), reply({ "src/game/scene.ts": SCENE }, "heimur"), reply({ "src/game/combat.ts": compliantCombat }, "bardagi"), reply({ "src/game/audio.ts": AUDIO }, "hljóð"), reply({ "src/game/GameView.tsx": VIEW }, "hermún")];
    const callModel = vi.fn(async ({ user }: { model: string; user: string }) => {
      if (user.includes("GÆÐAPÚSSUN")) return { text: reply({ "src/game/combat.ts": polishedCombat }), model: "m", finishReason: "stop", outputTokens: 10 };
      const text = stageReplies.shift() ?? reply({ "src/game/GameView.tsx": VIEW }, "hermún");
      return { text, model: "m", finishReason: "stop", outputTokens: 10 };
    });
    const spec = gameSpec();
    const result = await generateNewApp({ prompt: "3D FPS skotleikur í gámahöfn með bylgjum, vopnum, skjöldum og stjóra í lokin.", suggestion: "s", name: "Stórleikur", spec }, () => undefined, { callModel: callModel as never, compile: compileProject });
    expect(result.files.find(f => f.path === "src/game/combat.ts")?.content).toContain("polish: meiri bardaga-dýpt");
    expect(result.plan).toContain("Gæðapússun");
  });
});

describe("Phase 98 — parallel middle stages", () => {
  it("world, combat and audio run concurrently after core; gameplay waits for all three", async () => {
    let inFlight = 0;
    let peak = 0;
    const order: string[] = [];
    const slow = async <T,>(tag: string, value: T) => {
      inFlight += 1; peak = Math.max(peak, inFlight); order.push(`start:${tag}`);
      await new Promise(resolve => setTimeout(resolve, 30));
      inFlight -= 1; order.push(`end:${tag}`);
      return value;
    };
    const callModel = vi.fn(async ({ user }: { model: string; user: string }) => {
      const out = (files: Record<string, string>, plan: string) => ({ text: reply(files, plan), model: "m", finishReason: "stop", outputTokens: 10 });
      if (user.includes("ÁFANGA 1/5")) return out({ "src/game/types.ts": TYPES, "src/App.tsx": APP, "src/index.css": CSS }, "kjarni");
      if (user.includes("ÁFANGA 2/5")) return slow("world", out({ "src/game/scene.ts": SCENE }, "heimur"));
      if (user.includes("ÁFANGA 3/5")) return slow("combat", out({ "src/game/combat.ts": COMBAT }, "bardagi"));
      if (user.includes("ÁFANGA 4/5")) return slow("audio", out({ "src/game/audio.ts": AUDIO }, "hljóð"));
      if (user.includes("ÁFANGA 5/5")) {
        order.push("gameplay");
        expect(user).toContain("<contract-file path=\"src/game/scene.ts\">");
        expect(user).toContain("<contract-file path=\"src/game/combat.ts\">");
        expect(user).toContain("<contract-file path=\"src/game/audio.ts\">");
      }
      return out({ "src/game/GameView.tsx": VIEW }, "hermún");
    });
    const result = await generateNewApp(
      { prompt: "3D FPS skotleikur í gámahöfn með bylgjum, vopnum, skjöldum og stjóra í lokin.", suggestion: "s", name: "Stórleikur", spec: gameSpec() },
      () => undefined,
      { callModel: callModel as never, compile: compileProject },
    );
    expect(peak).toBe(3);
    expect(order.indexOf("gameplay")).toBeGreaterThan(order.lastIndexOf("end:audio"));
    expect(order.indexOf("gameplay")).toBeGreaterThan(order.lastIndexOf("end:world"));
    expect(result.files.map(file => file.path).sort()).toEqual(["src/App.tsx", "src/game/GameView.tsx", "src/game/audio.ts", "src/game/combat.ts", "src/game/scene.ts", "src/game/types.ts", "src/index.css"]);
    expect(result.plan).toContain("bardagi");
  });
});
