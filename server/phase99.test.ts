import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { improveWithQa, qaShotImages, type GameQaSummary } from "./gameQa";
import { codegenSupportsVision } from "./codegen/llm";
import { surface2dFor } from "../shared/gameArt";
import { game2dArtBlock } from "./codegen/prompt";

function summary(over: Partial<GameQaSummary>): GameQaSummary {
  return {
    ran: true, ok: true, score: 6, hard: [], issues: ["Road is a flat grey plane"], warnings: [],
    fps: { desktop: 30, mobile: 30 }, started: true,
    ...over,
  } as GameQaSummary;
}
const jpeg = (tag: string) => Buffer.from(tag);

describe("Phase 99 — the polish pass can see the game", () => {
  it("orders screenshots play → mobile → title and encodes them as data URLs", () => {
    const images = qaShotImages({ summary: summary({}), report: { shots: [{ label: "title", jpeg: jpeg("t") }, { label: "mobile", jpeg: jpeg("m") }, { label: "play", jpeg: jpeg("p") }] } });
    expect(images).toEqual([
      `data:image/jpeg;base64,${jpeg("p").toString("base64")}`,
      `data:image/jpeg;base64,${jpeg("m").toString("base64")}`,
      `data:image/jpeg;base64,${jpeg("t").toString("base64")}`,
    ]);
    expect(qaShotImages({ summary: summary({}) })).toEqual([]);
  });
  it("improveWithQa hands the reviewed screenshots to the edit step", async () => {
    const seen: string[][] = [];
    await improveWithQa({
      result: "v0",
      first: { summary: summary({ score: 5 }), report: { shots: [{ label: "play", jpeg: jpeg("p") }] } } as never,
      edit: async (_request, current, images) => { seen.push(images); return `${current}+`; },
      playtest: async () => ({ summary: summary({ score: 4 }) }),
    });
    expect(seen[0]).toHaveLength(1);
    expect(seen[0][0]).toMatch(/^data:image\/jpeg;base64,/);
  });
  it("only vision models get image parts", () => {
    expect(codegenSupportsVision("openrouter:anthropic/claude-sonnet-5.5")).toBe(true);
    expect(codegenSupportsVision("openrouter:google/gemini-3-pro")).toBe(true);
    expect(codegenSupportsVision("openrouter:deepseek/deepseek-v4")).toBe(false);
  });
});

describe("Phase 99 — genre surface texture for 2D", () => {
  it("picks track / board / floor / ground and skips space shooters", () => {
    expect(surface2dFor("A neon kart racer with drifting")?.use).toBe("track");
    expect(surface2dFor("Match-3 gem puzzle in a crystal cave")?.use).toBe("board");
    expect(surface2dFor("Top-down twin-stick dungeon crawler")?.use).toBe("floor");
    expect(surface2dFor("Side-scrolling platformer in a forest", ["mossy bark"])?.subject).toContain("mossy bark");
    expect(surface2dFor("Vertical bullet hell space shooter")).toBeNull();
  });
  it("prompt block requires the surface instead of flat fills", () => {
    const block = game2dArtBlock([
      { kind: "sprite", spriteKind: "hero", url: "/manus-storage/hero.png", label: "hero" },
      { kind: "texture", url: "/manus-storage/track.png", label: "surface:track — asphalt" },
    ] as never, "painted")!;
    expect(block).toContain("YFIRBORÐSÁFERÐ");
    expect(block).toContain("/manus-storage/track.png (track)");
    expect(block).toContain("drawMode7");
  });
  it("worker generates the surface in the 2D art pass", () => {
    const worker = readFileSync("server/codegen/worker.ts", "utf8");
    expect(worker).toContain("surface2dFor(ctx.prompt, plan.textures)");
    expect(worker).toMatch(/generateAppEdit\(\{ request, originalPrompt: work\.base\.prompt, files: current\.files, spec, images \}/);
  });
});
