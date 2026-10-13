import { describe, expect, it, vi, afterEach } from "vitest";
import { buildRenderJob, pickAnimatedSprites, referencePrompt, rigForSprite, RIG_TEMPLATES, wantsAnimatedCharacters, withAnimatedCharacters } from "./animatedSprites";
import { tripoImageToModel } from "./tripo";
import { game2dArtBlock } from "./codegen/prompt";
import { visualAssetSchema } from "../shared/visualKit";
import { gameSpriteSchema } from "../shared/gameArt";

describe("Phase 82: animated 2D characters", () => {
  afterEach(() => {
    delete process.env.TRIPO_API_KEY;
  });

  it("infers a rig archetype per sprite", () => {
    expect(rigForSprite({ kind: "hero", subject: "hooded Norse wanderer with an axe" })).toBe("armed");
    expect(rigForSprite({ kind: "enemy", subject: "Draugr, slow undead Viking" })).toBe("undead");
    expect(rigForSprite({ kind: "enemy", subject: "Frost Jötunn brute throwing boulders" })).toBe("unarmed");
    expect(rigForSprite({ kind: "enemy", subject: "Hel-hound, fast leaping wolf" })).toBeNull();
    expect(rigForSprite({ kind: "far", subject: "sky" })).toBeNull();
    expect(rigForSprite({ kind: "enemy", subject: "wolf", rig: "armed" })).toBe("armed");
    expect(rigForSprite({ kind: "hero", subject: "knight", rig: "none" })).toBeNull();
  });

  it("picks the hero first and at most three characters", () => {
    const picked = pickAnimatedSprites([
      { id: "far", kind: "far", subject: "sky" },
      { id: "boss", kind: "boss", subject: "fire giant herald" },
      { id: "draugr", kind: "enemy", subject: "draugr" },
      { id: "hero", kind: "hero", subject: "seeker" },
      { id: "hound", kind: "enemy", subject: "hel hound" },
      { id: "troll", kind: "enemy", subject: "troll" },
    ]);
    expect(picked.map(p => p.sprite.id)).toEqual(["hero", "draugr", "troll"]);
  });

  it("adds and detects the brief line once", () => {
    const once = withAnimatedCharacters("A game", true);
    expect(wantsAnimatedCharacters(once)).toBe(true);
    expect(withAnimatedCharacters(once, true)).toBe(once);
    expect(withAnimatedCharacters("A game", false)).toBe("A game");
  });

  it("builds a reference prompt for an empty-handed A-pose", () => {
    const prompt = referencePrompt({ subject: "hooded wanderer" }, "painted", "#1E2B1F");
    expect(prompt).toMatch(/A-pose/);
    expect(prompt).toMatch(/no weapon/);
    expect(prompt).toContain("#1E2B1F");
  });

  it("builds a render job with weapon only for armed rigs", () => {
    const armed = buildRenderJob({ glb: "a.glb", out: "o", kind: "hero", rig: "armed", weaponGlb: "axe.glb" });
    expect(armed.weapon?.glb).toBe("axe.glb");
    expect(Object.keys(armed.states)).toContain("attack");
    const brute = buildRenderJob({ glb: "a.glb", out: "o", kind: "enemy", rig: "unarmed", weaponGlb: "axe.glb" });
    expect(brute.weapon).toBeUndefined();
    for (const template of Object.values(RIG_TEMPLATES)) expect(Object.keys(template.states).length).toBeLessThanOrEqual(16);
  });

  it("keeps atlas fields on visual assets and rig on sprites", () => {
    const sprite = gameSpriteSchema.parse({ id: "hero", kind: "hero", subject: "seeker", rig: "armed" });
    expect(sprite.rig).toBe("armed");
    const shape = visualAssetSchema.safeParse({});
    expect(shape.success).toBe(false);
    const fields = (visualAssetSchema as unknown as { shape?: Record<string, unknown> }).shape ?? (visualAssetSchema as unknown as { _def: { schema: { shape: Record<string, unknown> } } })._def.schema?.shape;
    if (fields) expect(Object.keys(fields)).toEqual(expect.arrayContaining(["atlasSrc", "atlasMeta"]));
  });

  it("documents atlas loading in the 2D art block", () => {
    const block = game2dArtBlock([
      { url: "/manus-storage/visual-kit/hero.png", label: "Hero", kind: "sprite", spriteKind: "hero", clips: ["idle", "run"], atlas: { sheet: "/manus-storage/visual-kit/hero-atlas_1.webp", meta: "/manus-storage/visual-kit/hero-atlas_2.json" } },
    ] as never, "painted");
    expect(block).toContain("loadPuppetAtlas");
    expect(block).toContain("hero-atlas_2.json");
    expect(block).toContain("clips: idle, run");
  });

  it("runs a Tripo task to a GLB", async () => {
    process.env.TRIPO_API_KEY = "test";
    const glb = Buffer.concat([Buffer.from("glTF"), Buffer.alloc(2048)]);
    let polls = 0;
    const fetchImpl = vi.fn(async (url: string) => {
      if (url.endsWith("/generation/image-to-model")) return new Response(JSON.stringify({ code: 0, data: { task_id: "t1" } }));
      if (url.includes("/tasks/t1")) {
        polls += 1;
        return new Response(JSON.stringify({ code: 0, data: polls < 2 ? { task_id: "t1", status: "running", progress: 50 } : { task_id: "t1", status: "success", output: { model_url: "https://cdn/x.glb" } } }));
      }
      return new Response(glb);
    });
    const result = await tripoImageToModel("https://img", { fetchImpl: fetchImpl as never, pollMs: 1 });
    expect(result.taskId).toBe("t1");
    expect(result.glb.length).toBe(glb.length);
  });

  it("surfaces Tripo failures", async () => {
    process.env.TRIPO_API_KEY = "test";
    const fetchImpl = vi.fn(async (url: string) => url.endsWith("/generation/image-to-model")
      ? new Response(JSON.stringify({ code: 0, data: { task_id: "t2" } }))
      : new Response(JSON.stringify({ code: 0, data: { task_id: "t2", status: "failed", error_message: "bad image" } })));
    await expect(tripoImageToModel("https://img", { fetchImpl: fetchImpl as never, pollMs: 1 })).rejects.toThrow(/failed/);
  });
});
