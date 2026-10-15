// Phase 104: real three.js backdrops behind 2D gameplay + legibility rules.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BACKDROP_HINTS_2D, genreGuidance } from "../shared/gameGenres";
import { GAME_RULES_2D, gameRuntimeAddendum } from "../shared/games";
import { RUNTIME_VERSION } from "../shared/codeFrame";
import { compileProject } from "./codegen/compile";

describe("Phase 104 — 3D backdrops + legibility", () => {
  it("runtime exports createThreeBackdrop with all presets, views, dim and a WebGL fallback", () => {
    const src = readFileSync("client/src/runtime/twod.ts", "utf8");
    expect(src).toContain("export function createThreeBackdrop(THREE: any, stage: Stage2D");
    for (const p of ["mountains", "forest", "ocean", "cave", "space", "aurora"]) expect(src).toContain(`"${p}"`);
    expect(src).toContain('view === "up"');
    expect(src).toContain("WebGL unavailable");
    expect(src).toContain("stage.lowPower && frame % 2 === 0");
    // NaN-safe ridge profile (pow of a negative number broke cave/aurora).
    expect(src).toContain("Math.pow(clamp((raw(x) - lo) / (hi - lo || 1), 0, 1), sharp)");
  });
  it("bumps the runtime version so published games pick up the new runtime", () => {
    expect(Number(RUNTIME_VERSION)).toBeGreaterThanOrEqual(65);
  });
  it("documents the backdrop and legibility rules for 2D games", () => {
    const docs = gameRuntimeAddendum("2d") ?? "";
    const all = `${docs}\n${GAME_RULES_2D}`;
    expect(all).toContain("createThreeBackdrop(THREE, stage");
    expect(all).toContain("backdrop.draw(dt) FYRST");
    expect(GAME_RULES_2D).toContain("LÆSILEIKI (Phase 104");
    expect(all).toContain("HVENÆR: málaður AI-bakgrunnur");
    expect(readFileSync("client/src/runtime/twod.ts", "utf8")).toContain("follow?: () => { x: number; y: number }");
    expect(GAME_RULES_2D).toContain("veggi/kanta með árekstri");
    expect(GAME_RULES_2D).toMatch(/Leikmaðurinn er ALLTAF skýrasti/);
  });
  it("adds per-genre backdrop hints to 2D guidance only", () => {
    expect(Object.keys(BACKDROP_HINTS_2D)).toEqual(expect.arrayContaining(["platformer", "space", "racing", "puzzle", "runner"]));
    const plat2d = genreGuidance("a platformer with jumping", "2d") ?? "";
    expect(plat2d).toContain('preset: "mountains" | "forest" | "cave"');
    const race2d = genreGuidance("a kart racing game", "2d") ?? "";
    expect(race2d).toContain("VEGGIR/kantar með árekstri");
    expect(genreGuidance("a kart racing game", "3d") ?? "").not.toContain("createThreeBackdrop");
  });
  it("compiles a 2D game that uses a 3D backdrop", async () => {
    const app = `import { useEffect, useRef } from "react";
import * as THREE from "three";
import { createStage2D, createThreeBackdrop } from "@amplify/game/2d";
import { useGameLoop } from "@amplify/game";
export default function App() {
  const ref = useRef<HTMLCanvasElement>(null);
  const g = useRef<any>(null);
  useEffect(() => {
    const stage = createStage2D({ canvas: ref.current!, height: 360 });
    const backdrop = createThreeBackdrop(THREE, stage, { preset: "aurora", speed: 2, palette: { accent: "#52f2a6" } });
    g.current = { stage, backdrop };
    return () => { backdrop.dispose(); stage.dispose(); };
  }, []);
  useGameLoop(dt => { const s = g.current; if (!s) return; s.stage.begin(); s.backdrop.draw(dt); s.stage.end(); }, true);
  return <canvas ref={ref} data-label="AURORA BACKDROP" style={{ position: "fixed", inset: 0, width: "100%", height: "100%" }} />;
}
`;
    const result = await compileProject([{ path: "src/App.tsx", content: app }]);
    if (!result.ok) throw new Error(JSON.stringify(result).slice(0, 1500));
    expect(result.bundle).toContain("AURORA BACKDROP");
  }, 90_000);
});
