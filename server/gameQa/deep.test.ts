import { describe, expect, it } from "vitest";
import { analyzeGoal, analyzePause, analyzeProgress, analyzeRestart, analyzeTouch, findGoal } from "./deep";

const s = (o: Record<string, unknown>) => ({ t: 0, ...o }) as never;

describe("deep playtest analysis", () => {
  it("flags a restart that keeps low health", () => {
    const r = analyzeRestart({ ended: true, buttons: ["Try again"], pressed: true, soon: s({ state: "playing", health: 3, alive: true }), later: s({ state: "playing", health: 3, alive: true }), firstPlaying: s({ state: "playing", health: 100 }), textLater: "" });
    expect(r.hard.join(" ")).toMatch(/health/i);
  });
  it("passes a clean restart and flags a missing or dead restart button", () => {
    const ok = analyzeRestart({ ended: true, buttons: ["Try again"], pressed: true, soon: s({ state: "playing", health: 100, alive: true }), later: s({ state: "playing", health: 100, alive: true }), firstPlaying: s({ health: 100 }), textLater: "" });
    expect(ok.hard).toEqual([]);
    expect(analyzeRestart({ ended: true, buttons: [], pressed: false, soon: null, later: null, firstPlaying: null, textLater: "" }).hard.length).toBe(1);
    const dead = analyzeRestart({ ended: true, buttons: ["Try again"], pressed: true, soon: s({ state: "over", alive: false }), later: s({ state: "over", alive: false }), firstPlaying: null, textLater: "" });
    expect(dead.hard.join(" ")).toMatch(/did not restart/);
  });
  it("finds goals and flags a missing level-complete", () => {
    expect(findGoal("Score 2340 / 900 Moves 19")).toEqual({ goal: 900, shown: 2340 });
    expect(findGoal("Goal: 1,700")?.goal).toBe(1700);
    const bad = analyzeGoal({ samples: [s({ score: 2340 })], textEnd: "Score 2340 / 900", textLater: "Score 2340 / 900", stateLater: "playing" });
    expect(bad.hard.length).toBe(1);
    const good = analyzeGoal({ samples: [s({ score: 2340 })], textEnd: "Score 2340 / 900", textLater: "Level complete Next level", stateLater: "won" });
    expect(good.hard).toEqual([]);
    expect(analyzeGoal({ samples: [s({ score: 10 })], textEnd: "Score 10 / 900", textLater: "", stateLater: "playing" }).hard).toEqual([]);
  });
  it("flags a Next button that does nothing", () => {
    expect(analyzeProgress({ pressed: true, textBefore: "Level complete", textAfter: "Level complete", before: s({ level: 1, state: "won" }), after: s({ level: 1, state: "won" }) }).hard.length).toBe(1);
    expect(analyzeProgress({ pressed: true, textBefore: "a", textAfter: "b", before: s({ level: 1 }), after: s({ level: 2, state: "playing" }) }).hard).toEqual([]);
  });
  it("flags a pause that never resumes", () => {
    expect(analyzePause({ afterFirst: "paused", afterSecond: "paused", movedAfterResume: null }).issues.length).toBe(1);
    expect(analyzePause({ afterFirst: "playing", afterSecond: null, movedAfterResume: null }).issues).toEqual([]);
  });
  it("flags touch controls that do not move the player and tiny targets", () => {
    const probe = (dx: number) => ({ label: "x", before: s({ player: { x: 0, y: 0 } }), after: s({ player: { x: dx, y: 0 } }), screenDiff: null });
    const dead = analyzeTouch({ probes: [probe(0), probe(1)], controls: [{ w: 30, h: 30, a: "left" }], hasJoystick: false, idleDiff: null, telemetry: true });
    expect(dead.hard.length).toBe(1);
    expect(dead.issues.length).toBe(1);
    expect(analyzeTouch({ probes: [probe(0), probe(90)], controls: [], hasJoystick: true, idleDiff: null, telemetry: true }).hard).toEqual([]);
  });
});
