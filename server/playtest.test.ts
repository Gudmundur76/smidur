import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { GAME_RULES, leaderboardRules } from "../shared/games";
import { RUNTIME_VERSION } from "../shared/codeFrame";
import { wantsGame } from "../shared/games";

const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8");

describe("Phase 50 — enskur leikjatexti (gamers búast við ensku)", () => {
  it("GAME_RULES krefst ensks leikjatexta og yfirskrifar marktungumál", () => {
    expect(GAME_RULES).toContain("ENSKU");
    expect(GAME_RULES).toContain("yfirskrifar MARKTUNGUMÁL");
    expect(GAME_RULES).not.toContain("Allur UI-texti á marktungumálinu");
  });

  it("stigatöflureglur eru á ensku (leikjatexti), ekki marktungumáli", () => {
    const rules = leaderboardRules("leikstig", "leikmadur", "stig");
    expect(rules).toContain("á ensku");
    expect(rules).toContain("No scores yet");
    expect(rules).not.toContain("á marktungumálinu");
  });
});

describe("Phase 50 — leikprófunarrás (iteration loop v1)", () => {
  it("vendor hefur playtest-rás: hermd inntak, villusöfnun, skýrsla", () => {
    const vendor = read("client/src/runtime/vendor.tsx");
    expect(vendor).toContain('"amplify:playtest"');
    expect(vendor).toContain("runPlaytest");
    expect(vendor).toContain("amplify:playtest-report");
    expect(vendor).toContain("KeyboardEvent");
    expect(vendor).toContain("__AMPLIFY_FRAME_COUNT__");
  });

  it("useGameLoop heldur ramma-teljara fyrir prófunina", () => {
    const game = read("client/src/runtime/game.tsx");
    expect(game).toContain("__AMPLIFY_FRAME_COUNT__");
  });

  it("CodeFrame sendir playtest-beiðni við ready (autoPlaytest) og afhendir skýrslu", () => {
    const frame = read("client/src/components/code/CodeFrame.tsx");
    expect(frame).toContain("amplify:playtest-report");
    expect(frame).toContain("autoPlaytest");
    expect(frame).toContain("CodeFramePlaytestReport");
  });

  it("Builder tengir autoPlaytest fyrir leikjaverkefni og veifar villum í handleRuntimeError", () => {
    const builder = read("client/src/pages/Builder.tsx");
    expect(builder).toContain("autoPlaytest={isGameProject}");
    expect(builder).toContain("handlePlaytest");
    expect(builder).toContain("wantsGame");
    expect(builder).toContain("Leikprófun fann villu");
  });

  it("BuilderPreview sendir playtest-props í gegn", () => {
    const preview = read("client/src/components/builder/BuilderPreview.tsx");
    expect(preview).toContain("autoPlaytest");
    expect(preview).toContain("onPlaytest");
  });

  it("RUNTIME_VERSION hækkaði fyrir playtest-rásina", () => {
    expect(Number(RUNTIME_VERSION)).toBeGreaterThanOrEqual(41);
  });

  it("wantsGame greinir leikjaverkefni fyrir autoPlaytest (sama mynstur og hönnunin)", () => {
    expect(wantsGame("3D FPS leikur í höfninni")).toBe(true);
    expect(wantsGame("Vefsíða fyrir arkitektastofu")).toBe(false);
  });
});
