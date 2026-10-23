import { describe, expect, it } from "vitest";
import { analyzeRunner, analyzeRunnerTouch, RUNNER_JUMP_BUTTONS, type RunnerSample } from "./runnerQa";
const sample = (t: number, distance: number, over = false, reason = ""): RunnerSample => ({ t, distance, score: distance, coins: 3, over, reason, speed: 330 + t * 10, lives: 3 });
describe("runner QA analysis", () => {
  it("passes a run the autopilot survived", () => {
    const r = analyzeRunner([sample(1, 400), sample(8, 3200), sample(14, 6000)]);
    expect(r.hard).toEqual([]); expect(r.issues).toEqual([]); expect(r.facts[0]).toContain("survived");
  });
  it("blames the game loop when a flawless autopilot dies, but only when asked to judge", () => {
    const run = [sample(1, 400), sample(4.2, 1700, true, "hit")];
    expect(analyzeRunner(run).issues.length).toBe(1); expect(analyzeRunner(run)).toHaveProperty("facts");
    expect(analyzeRunner(run, false, "phone").issues).toEqual([]); expect(analyzeRunner(run, false, "phone").facts[0]).toContain("phone");
  });
  it("fails a run that never advances", () => {
    const r = analyzeRunner([sample(1, 0), sample(5, 20)]); expect(r.hard.length).toBe(1);
  });
  it("is quiet when the game never exposed a runner", () => {
    const r = analyzeRunner([]); expect(r.hard).toEqual([]); expect(r.facts.length).toBe(1);
  });
  it("fails the phone only when every tap spot left the runner on the ground", () => {
    expect(analyzeRunnerTouch({ jumped: "the right half", tried: 1, inconclusive: false }).hard).toEqual([]);
    expect(analyzeRunnerTouch({ jumped: null, tried: 4, inconclusive: false }).hard.length).toBe(1);
    expect(analyzeRunnerTouch({ jumped: null, tried: 1, inconclusive: true }).hard).toEqual([]);
    expect(analyzeRunnerTouch({ jumped: null, tried: 0, inconclusive: false }).hard).toEqual([]);
  });
  it("only looks for jump-like buttons and never pause/menu/mute", () => {
    expect(RUNNER_JUMP_BUTTONS).toContain("pause|menu|mute"); expect(RUNNER_JUMP_BUTTONS).toContain("jump");
    expect(() => new Function("document", "innerHeight", "innerWidth", `return ${RUNNER_JUMP_BUTTONS}`)({ querySelectorAll: () => [] }, 390, 844)).not.toThrow();
  });
});
