import { describe, expect, it } from "vitest";
import { analyzeRunner, analyzeRunnerTouch, PORTRAIT_FILL_PROBE, portraitFillWarning, RUNNER_JUMP_BUTTONS, RUNNER_PAUSE_BOT, runnerSourceIssues, taflSourceIssues, analyzeTafl, type TaflSample, type RunnerSample } from "./runnerQa";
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
    expect(analyzeRunnerTouch({ jumped: null, tried: 1, inconclusive: false }).hard).toEqual([]);
  });
  it("only looks for jump-like buttons and never pause/menu/mute", () => {
    expect(RUNNER_JUMP_BUTTONS).toContain("pause|menu|mute"); expect(RUNNER_JUMP_BUTTONS).toContain("jump");
    expect(() => new Function("document", "innerHeight", "innerWidth", `return ${RUNNER_JUMP_BUTTONS}`)({ querySelectorAll: () => [] }, 390, 844)).not.toThrow();
  });
  it("warns when a portrait phone shows the runner in a thin strip, and stays quiet otherwise", () => {
    expect(portraitFillWarning(34)).toContain("34 px"); expect(portraitFillWarning(34)).toContain("viewWorld");
    expect(portraitFillWarning(51)).toBeNull(); expect(portraitFillWarning(-1)).toBeNull(); expect(portraitFillWarning(0)).toBeNull(); expect(portraitFillWarning(NaN)).toBeNull();
    const probe = (rect: { width: number; height: number } | null, world = { w: 640, h: 1300 }) =>
      new Function("document", "window", `return ${PORTRAIT_FILL_PROBE.replace("window.__amplifyRunner", "window.r")}`)(
        { querySelectorAll: () => (rect ? [{ getBoundingClientRect: () => rect }] : []) }, { r: { cfg: { standH: 84, world } } });
    expect(probe({ width: 390, height: 844 })).toBeCloseTo(84 * (390 / 640), 5);
    expect(probe({ width: 390, height: 844 }, { w: 960, h: 1100 })).toBeCloseTo(84 * (390 / 960), 5);
    expect(probe(null)).toBe(-1);
  });
});

describe("runner source audit", () => {
  const core = { path: "src/game/runner.ts", content: "export function playerBox(s){return {x:1,top:2,bottom:3}} export function obstacleRect(){return {}}" };
  const game = (body: string) => ({ path: "src/game/Game.tsx", content: `import { createRunner, step } from "./runner";\n${body}` });
  it("is quiet for games that do not use the runner core", () => {
    expect(runnerSourceIssues([{ path: "src/game/Game.tsx", content: "const b = playerBox(s); ctx.drawImage(img, b.x, b.y)" }])).toEqual([]);
    expect(runnerSourceIssues(undefined)).toEqual([]);
  });
  it("flags drawing with the world-space collision helpers and names the replacement", () => {
    const issues = runnerSourceIssues([core, game("const b = playerBox(s); ctx.drawImage(hero, b.x, b.y, b.w, b.h); for (const o of s.obstacles) { const r = obstacleRect(s, o); ctx.fillRect(r.x, r.y, r.w, r.h); }")]);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toContain("WORLD-space");
    expect(issues[0]).toContain("playerRect(state)");
    expect(issues[0]).toContain("obstacleView(state, o)");
  });
  it("accepts the screen-space helpers, even next to a debug hitbox, and ignores the core file itself", () => {
    expect(runnerSourceIssues([core, game("const p = playerRect(s); ctx.drawImage(hero, p.x, p.y, p.w, p.h); for (const o of s.obstacles) { const v = obstacleView(s, o); ctx.fillRect(v.x, v.y, v.w, v.h); } for (const c of s.pickups) { const v = coinView(s, c); ctx.arc(v.x, v.y, v.r, 0, 6.3); }")])).toEqual([]);
    expect(runnerSourceIssues([core, game("const p = playerRect(s); const dbg = playerBox(s);")])).toEqual([]);
  });
  it("flags a runner game that never draws the run from any helper", () => {
    const issues = runnerSourceIssues([core, game("ctx.fillStyle = 'red'; ctx.fillRect(10, 10, 20, 20);")]);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toContain("never calls");
  });
});

describe("runner touch probe pause", () => {
  const run = (state: unknown) => {
    const win: Record<string, unknown> = { __amplifyRunner: state, __amplifyQaBot: true };
    const result = new Function("window", `return ${RUNNER_PAUSE_BOT}`)(win);
    return { result, win };
  };
  const base = () => ({ over: false, grounded: true, distance: 100, speed: 400, cfg: { playerX: 200 }, qaBot: true, jumpHeldPrev: true, input: { jump: true, duck: true }, obstacles: [] as Array<{ x: number; w: number }> });
  it("pauses and clears held input when nothing is close", () => {
    const s = base(); s.obstacles = [{ x: 100 + 200 + 900, w: 50 }];
    const { result, win } = run(s);
    expect(result).toBe(true); expect(s.qaBot).toBe(false); expect(win.__amplifyQaBot).toBe(false);
    expect(s.input).toEqual({ jump: false, duck: false }); expect(s.jumpHeldPrev).toBe(false);
  });
  it("keeps the autopilot when an obstacle is about to arrive, when airborne, over, or missing", () => {
    const near = base(); near.obstacles = [{ x: 100 + 200 + 300, w: 50 }];
    expect(run(near).result).toBe(false); expect(near.qaBot).toBe(true); expect(near.input.jump).toBe(true);
    const air = base(); air.grounded = false; expect(run(air).result).toBe(false); expect(air.qaBot).toBe(true);
    const over = base(); over.over = true; expect(run(over).result).toBe(false);
    expect(run(null).result).toBe(false);
  });
  it("ignores obstacles already behind the runner and judges by the nearest one ahead", () => {
    const s = base(); s.obstacles = [{ x: 100 + 200 - 200, w: 50 }, { x: 100 + 200 + 1000, w: 50 }];
    expect(run(s).result).toBe(true);
    const t = base(); t.obstacles = [{ x: 100 + 200 - 200, w: 50 }, { x: 100 + 200 + 200, w: 50 }];
    expect(run(t).result).toBe(false);
  });
});

describe("taflSourceIssues", () => {
  const f = (content: string) => [{ path: "src/game/Game.tsx", content }];
  it("ignores games that do not use the tafl core", () => {
    expect(taflSourceIssues(f("const x = 1;"))).toEqual([]);
  });
  it("accepts a game that uses applyMove, movesFrom and chooseMove", () => {
    expect(taflSourceIssues(f('import { applyMove, movesFrom, chooseMove, installTaflQa, staticLayer, bakeSprite, canvasDpr } from "./tafl"; applyMove(s,m); movesFrom(s,1,1); chooseMove(s,{}); installTaflQa({}); staticLayer(); bakeSprite(i,1,1); canvasDpr();'))).toEqual([]);
  });
  it("flags missing core calls, hand-made captures and stretched buttons", () => {
    const out = taflSourceIssues(f('import { createTafl } from "./tafl"; function captureAt(){} .btn{flex:1}'));
    expect(out.length).toBe(8);
  });
});

describe("analyzeTafl", () => {
  const ok: TaflSample = { hook: true, sawBoard: true, tries: 10, advanced: 10, aiExpected: 10, aiReplies: 10, illegalTried: 2, illegalAccepted: 0, ended: null, maxMoves: 22 };
  it("passes a healthy game", () => {
    const r = analyzeTafl(ok, "desktop");
    expect(r.hard).toEqual([]);
    expect(r.facts[0]).toContain("10/10");
  });
  it("fails without the hook or a position", () => {
    expect(analyzeTafl({ ...ok, hook: false }, "d").hard.length).toBe(1);
    expect(analyzeTafl({ ...ok, sawBoard: false }, "d").hard.length).toBe(1);
  });
  it("fails when taps never move pieces, illegal moves are accepted or the AI is silent", () => {
    expect(analyzeTafl({ ...ok, advanced: 0, aiExpected: 0, aiReplies: 0 }, "d").hard.length).toBe(1);
    expect(analyzeTafl({ ...ok, illegalAccepted: 1 }, "d").hard.length).toBe(1);
    expect(analyzeTafl({ ...ok, aiReplies: 0 }, "d").hard.length).toBe(1);
  });
  it("warns when only some taps are accepted", () => {
    expect(analyzeTafl({ ...ok, advanced: 4 }, "d").issues.length).toBe(1);
  });
});

describe("taflSourceIssues installTaflQa detection", () => {
  it("accepts a cast call and rejects import-only", () => {
    const mk = (g: string) => [{ path: "src/game/Game.tsx", content: g }, { path: "src/game/tafl.ts", content: "export function createTafl(){}" }];
    const imp = 'import { createTafl, installTaflQa } from "./tafl";\n';
    const withCall = taflSourceIssues(mk(imp + "const off: any = (installTaflQa as any)({ state: () => s });"));
    const without = taflSourceIssues(mk(imp + "createTafl();"));
    expect(withCall.some(x => x.includes("never calls installTaflQa"))).toBe(false);
    expect(without.some(x => x.includes("never calls installTaflQa"))).toBe(true);
  });
});

describe("analyzeTafl restart", () => {
  const base: TaflSample = { hook: true, sawBoard: true, tries: 8, advanced: 8, aiExpected: 8, aiReplies: 8, illegalTried: 1, illegalAccepted: 0, ended: "raiders won", maxMoves: 30 };
  it("flags a failed restart but not an ok one", () => {
    expect(analyzeTafl({ ...base, restart: "ok" }, "d").hard).toEqual([]);
    expect(analyzeTafl({ ...base, restart: "failed" }, "d").hard.length).toBe(1);
    expect(analyzeTafl({ ...base, restart: "nobutton" }, "d").issues.length).toBe(1);
  });
});

import { ENDS_RUN_BUTTON } from "./playtest";
describe("ENDS_RUN_BUTTON", () => {
  it("blocks run-ending buttons only", () => {
    for (const t of ["YIELD", "Resign", "Give up", "MENU", "Main Menu", "Quit"]) expect(ENDS_RUN_BUTTON.test(t)).toBe(true);
    for (const t of ["UNDO", "NEW GAME", "Play again", "Start", "Hint"]) expect(ENDS_RUN_BUTTON.test(t)).toBe(false);
  });
});

describe("taflSourceIssues perf rules", () => {
  const f = (c: string) => [{ path: "src/game/Game.tsx", content: c }];
  const base = 'import { applyMove, movesFrom, chooseMove, installTaflQa } from "./tafl"; applyMove(s,m); movesFrom(s,1,1); chooseMove(s,{}); installTaflQa({});';
  it("flags an uncached board, raw devicePixelRatio and unbaked sprites", () => {
    const out = taflSourceIssues(f(base + " const d = devicePixelRatio;"));
    expect(out.some(x => /staticLayer/.test(x))).toBe(true);
    expect(out.some(x => /canvasDpr/.test(x))).toBe(true);
    expect(out.some(x => /bakeSprite/.test(x))).toBe(true);
  });
});
