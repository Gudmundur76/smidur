import { describe, expect, it } from "vitest";
import { wantsGame } from "../shared/games";
import { codegenSystemPrompt } from "./codegen/prompt";

describe("wantsGame negation", () => {
  it("is false when the text says it is not a game", () => {
    expect(wantsGame("Build a normal web app (a learning website, NOT a video game, no canvas, no 3D, no WebGL) with quizzes")).toBe(false);
    expect(wantsGame("Ekki tölvuleik, heldur kennsluvefur")).toBe(false);
  });
  it("stays true for real games", () => {
    expect(wantsGame("a 3D racing game")).toBe(true);
    expect(wantsGame("Smíðaðu leik með rúnum")).toBe(true);
    expect(wantsGame("quiz game with levels")).toBe(true);
  });
});
describe("performance rules", () => {
  it("are added to web prompts but not game prompts", () => {
    expect(codegenSystemPrompt(false)).toContain("shadowBlur");
    expect(codegenSystemPrompt(false)).toContain("Engin WebGL");
    expect(codegenSystemPrompt(true, "2d")).not.toContain("FRAMMISTÖÐUREGLUR");
  });
});
