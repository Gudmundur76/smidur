import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { appSpecSchema } from "../shared/appSpec";
import { GAME_LEADERBOARD_ENTITY, leaderboardRules, withGameLeaderboard } from "../shared/games";
import { normalizeArchitectOutput } from "./architect";
import { planDesign } from "./design";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

describe("Phase 92 — Valhöll leaderboard and save data", () => {
  it("withGameLeaderboard appends leikstig once and keeps existing entities", () => {
    const runs = { id: "runs", label: "Run", fields: [{ id: "score", label: "Score", type: "number", required: true }] };
    const out = withGameLeaderboard([runs]);
    expect(out.map(e => e.id)).toEqual(["runs", GAME_LEADERBOARD_ENTITY.id]);
    expect((out[1] as any).access).toBe("public");
    expect(withGameLeaderboard(out)).toHaveLength(2);
  });

  it("a game spec keeps its leaderboard even when the architect plans other entities", () => {
    const plan = { ...planDesign("Build a 2D Norse action game with waves and runes", ""), game: true };
    const spec = normalizeArchitectOutput({
      appType: "generic",
      name: "FÚÞARK",
      pages: [{ id: "home", title: "Home", layout: "landing", sections: [{ type: "hero", heading: "FÚÞARK", body: "Nine nights." }] }],
      entities: [
        { id: "runes", label: "Rune", pluralLabel: "Runes", fields: [{ id: "name", label: "Name", type: "text", required: true }] },
        { id: "runs", label: "Run", pluralLabel: "Runs", fields: [{ id: "score", label: "Score", type: "number", required: true }] },
      ],
    }, { name: "FÚÞARK", plan: plan as any, fallbackAppType: "generic" });
    expect(appSpecSchema.parse(spec).entities.map(e => e.id)).toContain("leikstig");
  });

  it("leaderboard prompt teaches device.id() for per-player saves", () => {
    const rules = leaderboardRules("leikstig", "leikmadur", "stig");
    expect(rules).toContain("device.id()");
    expect(rules).toContain('import { device } from "@amplify/sdk"');
  });

  it("game prompt prefers the platform leaderboard over the first entity", () => {
    expect(read("server/codegen/prompt.ts")).toContain('entities.find(item => item.id === "leikstig") ?? entities[0]');
  });

  it("SDK exposes device.id() and the host answers amplify:device with a per-app id", () => {
    const backend = read("client/src/runtime/backend.ts");
    expect(backend).toContain("export const device");
    expect(backend).toContain('type: "amplify:device"');
    expect(backend).toContain('"amplify:device-result"');
    expect(read("client/src/runtime/vendor.tsx")).toMatch(/auth, data, device,/);
    const frame = read("client/src/components/code/CodeFrame.tsx");
    expect(frame).toContain('message.type === "amplify:device"');
    expect(frame).toContain("hostDeviceId(handlers.current.appKey");
    expect(frame).toMatch(/amplify:device:\$\{appKey/);
  });
});
