import { describe, expect, it } from "vitest";
import { analyzeGameFeel } from "./juice";
import { needsPolish, qaBetter, qaPolishRequest, type GameQaSummary } from "./index";
const sum = (o: Partial<GameQaSummary> = {}): GameQaSummary => ({ ran: true, score: 9, phase: "gameplay", started: true, fps: { desktop: 60, mobile: 40 }, hard: [], issues: [], warnings: [], durationMs: 1, ...o });
describe("analyzeGameFeel", () => {
  it("flags a bare game with several missing techniques", () => {
    const r = analyzeGameFeel([{ path: "src/App.tsx", content: "const enemy = {}; function hit(){ health -= 1 } function jump(){}" }]);
    expect(r.gaps.length).toBeGreaterThanOrEqual(4);
    expect(r.gaps.join(" ")).toMatch(/coyote/);
  });
  it("is quiet for a juicy game and for empty input", () => {
    const juicy = "stage.camera.shake(6,.2); fx.hitStop(.06); fx.burst(x,y); floatText('+10'); sfx({ pitch: 1+Math.random()*.2 }); ease(t); enemy health damage";
    expect(analyzeGameFeel([{ path: "a.ts", content: juicy }]).gaps).toEqual([]);
    expect(analyzeGameFeel([]).gaps).toEqual([]);
  });
  it("feeds polish: gaps trigger a round, appear in the request, and fewer gaps win ties", () => {
    const a = sum({ feelGaps: ["x", "y"] });
    expect(needsPolish(a)).toBe(true);
    expect(qaPolishRequest(a)).toContain("missing these game-feel techniques");
    expect(qaBetter(sum({ feelGaps: [] }), a)).toBe(true);
    expect(needsPolish(sum())).toBe(false);
  });
  it("tower-defense builds must use icons, landmarks and portrait mode", () => {
    const bad = analyzeGameFeel([{ path: "src/App.tsx", content: "import TdShell from './TdShell'; <TdShell/>" }]);
    expect(bad.gaps.join(" ")).toMatch(/towerIcon/); expect(bad.gaps.join(" ")).toMatch(/drawGate/); expect(bad.gaps.join(" ")).toMatch(/isPortraitScreen/);
    const ok = analyzeGameFeel([{ path: "src/App.tsx", content: "<TdShell/> towerIcon(c) drawGate(g,1,1) drawLanding(g,60,100) isPortraitScreen()" }]);
    expect(ok.gaps.join(" ")).not.toMatch(/towerIcon|drawGate|isPortraitScreen|waypoint/);
    const edge = analyzeGameFeel([{ path: "src/App.tsx", content: "<TdShell/> towerIcon(c) drawGate(g,1,1) drawLanding(g, 8, 100) isPortraitScreen()" }]);
    expect(edge.gaps.join(" ")).toMatch(/waypoint/);
  });
});
