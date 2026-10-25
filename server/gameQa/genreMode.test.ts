import { describe, expect, it } from "vitest";
import { analyzePointer, demoteMovementFindings, pointerBrief, qaModeFor } from "./deep";

describe("genre-aware QA mode", () => {
  it("treats tower defense, match-3 and puzzle briefs as pointer games", () => {
    expect(qaModeFor("A 2D tower defense game with 4 tower types")).toBe("pointer");
    expect(qaModeFor("Match-3 rune puzzle with combos")).toBe("pointer");
    expect(qaModeFor("Trivia quiz about Iceland")).toBe("pointer");
  });
  it("keeps runners, platformers and shooters as avatar games", () => {
    expect(qaModeFor("A side-scrolling platformer with a grappling hook")).toBe("platformer");
    expect(qaModeFor("Top-down survival shooter")).toBe("avatar");
    expect(qaModeFor(null)).toBe("avatar");
  });
  it("demotes movement failures for pointer games only", () => {
    const mk = () => ({ hard: ["Holding the arrow keys / WASD for over a second did not move the player (x)", "Game crashed"], issues: ["The score never changed during ~15 s of play; x"], facts: [] as string[] });
    const p = demoteMovementFindings(mk(), "pointer");
    expect(p.hard).toEqual(["Game crashed"]);
    expect(p.issues).toEqual([]);
    expect(p.facts.length).toBe(1);
    expect(demoteMovementFindings(mk(), "avatar").hard.length).toBe(2);
  });
  it("fails a pointer game only when no click had any effect", () => {
    expect(analyzePointer({ clicks: 12, reactions: 0, textChanges: 0, scoreGain: 0, controls: 4 }).hard.length).toBe(1);
    expect(analyzePointer({ clicks: 12, reactions: 5, textChanges: 2, scoreGain: 0, controls: 4 }).hard.length).toBe(0);
    expect(analyzePointer({ clicks: 12, reactions: 1, textChanges: 0, scoreGain: null, controls: 4 }).issues.length).toBe(1);
    expect(analyzePointer({ clicks: 3, reactions: 0, textChanges: 0, scoreGain: null, controls: 1 }).hard.length).toBe(0);
  });
  it("flies endless runners with the template autopilot instead of the avatar bot", () => {
    expect(qaModeFor("An endless runner through a fjord")).toBe("runner");
    expect(qaModeFor("Side-scrolling infinite runner with coins")).toBe("runner");
    const mk = () => ({ hard: ["Holding the arrow keys / WASD for over a second did not move the player (x)", "Game crashed"], issues: ["The score never changed during ~15 s of play; x"], facts: [] as string[] });
    const r = demoteMovementFindings(mk(), "runner");
    expect(r.hard).toEqual(["Game crashed"]);
    expect(r.facts[0]).toContain("runner game");
    expect(pointerBrief("runner")).toContain("endless runner");
  });
  it("gives the reviewer a genre note only for pointer games", () => {
    expect(pointerBrief("pointer")).toContain("NO avatar");
    expect(pointerBrief("avatar")).toBe("");
  });
});

import { qaModeFor as qaModeForTafl } from "./deep";
describe("tafl qa mode", () => {
  it("plays tafl as a pointer game", () => {
    expect(qaModeForTafl("A Viking tafl board game against an AI")).toBe("pointer");
  });
});
