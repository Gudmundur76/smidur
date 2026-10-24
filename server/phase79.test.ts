/**
 * Phase 79 — the 2D path of the game engine: look detection, the 2D art plan, chroma-keyed
 * sprites, seamless parallax layers, the 2D prompt contract and compiling `@amplify/game/2d`.
 */
import { describe, expect, it } from "vitest";
import sharp from "sharp";
import { detectGameLook, fallbackGameArtPlan, GAME_LOOKS, MAX_GAME_SPRITES, normalizeGameArtPlan, style2dPrompt, withGameLook } from "../shared/gameArt";
import { gameRuntimeAddendum, GAME_RUNTIME_ADDENDUM, GAME_RULES_2D } from "../shared/games";
import { visualAssetSchema } from "../shared/visualKit";
import { alphaBounds, borderKey, keyRaw, keyResidue, keySprite, prepareParallaxLayer, seamlessX, topOpacity } from "./sprites2d";
import { buildCreatePrompt, codegenSystemPrompt, game2dArtBlock, type CodegenAsset } from "./codegen/prompt";
import { planGameStages, requiredGameSystems } from "./codegen/staged";
import { gameDimension } from "./codegen/generate";
import { compileProject } from "./codegen/compile";

const FUTHARK = "Build a third-person 3D action arena game called FÚÞARK, inspired by Norse mythology. Boss fights, runes, axe combo.";
const PLATFORMER = "A side-scrolling platformer where a fox explores a haunted forest, collects lanterns and fights wisps.";

describe("Phase 79 — game look", () => {
  it("lists the composer looks", () => {
    expect(GAME_LOOKS).toEqual(["auto", "2d-pixel", "2d-painted", "2d-vector", "3d"]);
  });
  it("appends one look line and never for auto", () => {
    expect(withGameLook("A game", "auto")).toBe("A game");
    const once = withGameLook("A game", "2d-pixel");
    expect(once).toContain("Visual look: 2D pixel art");
    expect(withGameLook(once, "2d-painted")).toBe(once);
  });
  it("detects the engine from the look line first, then keywords", () => {
    expect(detectGameLook(withGameLook(FUTHARK, "2d-painted"))).toEqual({ dimension: "2d", style2d: "painted" });
    expect(detectGameLook(withGameLook(PLATFORMER, "3d"))).toEqual({ dimension: "3d" });
    expect(detectGameLook(withGameLook("x", "2d-vector")).style2d).toBe("vector");
    expect(detectGameLook(FUTHARK).dimension).toBe("3d");
    expect(detectGameLook(PLATFORMER)).toEqual({ dimension: "2d", style2d: "painted" });
    expect(detectGameLook("A retro pixel art shmup").style2d).toBe("pixel");
    expect(detectGameLook("Build a cozy farming game").dimension).toBe("3d");
  });
  it("has a distinct style prompt per 2D style", () => {
    expect(new Set(["pixel", "painted", "vector"].map(s => style2dPrompt(s as "pixel")))).toHaveProperty("size", 3);
  });
});

describe("Phase 79 — 2D art plan", () => {
  it("falls back to hero, enemy and both parallax layers for 2D", () => {
    const plan = fallbackGameArtPlan(PLATFORMER);
    expect(plan.dimension).toBe("2d");
    expect(plan.sprites.map(s => s.kind)).toEqual(["hero", "enemy", "far", "mid"]);
  });
  it("keeps 3D plans sprite-free even when the planner returns sprites", () => {
    const plan = normalizeGameArtPlan({ textures: ["stone"], keyArt: "A hero on a cliff at dusk", sprites: [{ id: "hero", kind: "hero", subject: "a knight" }] }, FUTHARK);
    expect(plan.dimension).toBe("3d");
    expect(plan.sprites).toEqual([]);
  });
  it("clamps planner sprites: hero first, one far + one mid, at most the limit", () => {
    const sprites = [
      { id: "far", kind: "far", subject: "misty mountains" },
      ...Array.from({ length: 6 }, (_, i) => ({ id: `wisp-${i}`, kind: "enemy", subject: "a glowing wisp" })),
      { id: "fox", kind: "hero", subject: "a red fox with a lantern" },
      { id: "far-2", kind: "far", subject: "duplicate far" },
      { id: "mid", kind: "mid", subject: "dead trees" },
    ];
    const plan = normalizeGameArtPlan({ textures: ["moss"], keyArt: "A fox in a haunted forest at night", style2d: "pixel", sprites }, PLATFORMER);
    expect(plan.dimension).toBe("2d");
    expect(plan.style2d).toBe("pixel");
    expect(plan.sprites.length).toBeLessThanOrEqual(MAX_GAME_SPRITES);
    expect(plan.sprites[0].kind).toBe("hero");
    expect(plan.sprites.filter(s => s.kind === "far")).toHaveLength(1);
    expect(plan.sprites.filter(s => s.kind === "mid")).toHaveLength(1);
  });
  it("the look line overrides the planner's style", () => {
    const plan = normalizeGameArtPlan({ textures: ["moss"], keyArt: "A fox in a haunted forest", style2d: "pixel" }, withGameLook(PLATFORMER, "2d-vector"));
    expect(plan.style2d).toBe("vector");
    expect(plan.sprites[0].kind).toBe("hero");
  });
  it("sprites are valid visual assets", () => {
    const asset = visualAssetSchema.parse({ id: "sprite-hero", role: "sprite", templateId: "game-sprite", label: "hero", prompt: "p", alt: "a", crop: { desktop: "c", mobile: "c", textSafe: "c" }, variationBudget: "x", status: "generated", archived: false, kind: "sprite", spriteKind: "hero", src: "/manus-storage/visual-kit/a.png", aspect: "1:1" });
    expect(asset.kind).toBe("sprite");
  });
});

async function magentaSprite(size = 256) {
  // Magenta backdrop, a blue body with a pink belt (kept), an enclosed backdrop pocket (keyed) and a tiny magenta speck (kept).
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><rect width="100%" height="100%" fill="#ff00ff"/><rect x="88" y="40" width="80" height="180" rx="20" fill="#2a4d8f"/><rect x="100" y="120" width="56" height="12" fill="#c0407a"/><rect x="110" y="160" width="36" height="30" fill="#ff00ff"/><rect x="124" y="70" width="6" height="6" fill="#ff00ff"/><rect x="140" y="70" width="6" height="6" fill="#e0308a"/></svg>`;
  return sharp(Buffer.from(svg)).jpeg({ quality: 85 }).toBuffer();
}

describe("Phase 79 — chroma key", () => {
  it("removes the border-connected backdrop, keeps interior key colours and trims", async () => {
    const keyed = await keySprite(await magentaSprite());
    const { data, info } = await sharp(keyed.buffer).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    expect(info.width).toBeLessThan(120);
    expect(info.height).toBeLessThan(215);
    expect(info.height).toBeGreaterThan(170);
    const alphaAt = (x: number, y: number) => data[(y * info.width + x) * 4 + 3];
    expect(alphaAt(0, 0)).toBe(0);
    expect(alphaAt(Math.floor(info.width / 2), Math.floor(info.height / 3))).toBe(255);
    // the belt is enclosed by the body → not flood-filled
    const beltY = Math.round((126 - 40) + (info.height - 180) / 2);
    expect(alphaAt(Math.floor(info.width / 2), beltY)).toBe(255);
    // pure-backdrop pockets (36×30 and a 6×6 speck) are keyed out; a near-key pink trim is kept
    const speckY = Math.round((73 - 40) + (info.height - 180) / 2);
    const left = Math.round((info.width - 80) / 2) - 88;
    expect(alphaAt(left + 127, speckY)).toBe(0);
    expect(alphaAt(left + 143, speckY)).toBe(255);
    const holeY = Math.round((175 - 40) + (info.height - 180) / 2);
    expect(alphaAt(Math.floor(info.width / 2), holeY)).toBe(0);
    expect(keyed.coverage).toBeGreaterThan(0.1);
    expect(keyed.coverage).toBeLessThan(0.4);
  });
  it("hardens pixel-art sprites to a small grid", async () => {
    const keyed = await keySprite(await magentaSprite(), { pixel: true, pixelHeight: 96 });
    expect(keyed.height).toBeLessThanOrEqual(96);
    const { data } = await sharp(keyed.buffer).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    for (let i = 3; i < data.length; i += 4) expect(data[i] === 0 || data[i] === 255).toBe(true);
  });
  it("rejects an image whose backdrop was ignored", async () => {
    const noisy = await sharp({ create: { width: 128, height: 128, channels: 3, background: "#808080" } }).png().toBuffer();
    // a uniform grey frame keys away entirely → empty subject
    await expect(keySprite(noisy)).rejects.toThrow();
  });
  it("keyRaw measures coverage and alphaBounds finds the subject", () => {
    const width = 20;
    const height = 20;
    const data = Buffer.alloc(width * height * 4);
    for (let p = 0; p < width * height; p += 1) data.set([255, 0, 255, 255], p * 4);
    for (let y = 5; y < 15; y += 1) for (let x = 8; x < 12; x += 1) data.set([20, 200, 40, 255], (y * width + x) * 4);
    const raw = { data, width, height };
    const { coverage } = keyRaw(raw);
    expect(coverage).toBeCloseTo(40 / 400, 2);
    expect(alphaBounds(raw)).toEqual({ left: 8, top: 5, width: 4, height: 10 });
  });
});

describe("Phase 79 — parallax layers", () => {
  it("seamlessX wraps: the first column continues from the last", () => {
    const width = 100;
    const height = 2;
    const data = Buffer.alloc(width * height * 4);
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) data.set([x * 2, 0, 0, 255], (y * width + x) * 4);
    const out = seamlessX({ data, width, height }, 0.1);
    expect(out.width).toBe(90);
    // out[0] == original[90] (start of the cut band), out[89] == original[89]
    expect(out.data[0]).toBe(180);
    expect(out.data[89 * 4]).toBe(178);
  });
  it("seamlessX blends premultiplied: keyed-out magenta never leaks into the cross-fade", () => {
    const width = 100;
    const height = 3;
    const data = Buffer.alloc(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        // Scenery (opaque grey) at the left end, transparent pixels that still carry the key colour at the right end.
        data.set(x < 50 ? [90, 100, 95, 255] : [255, 0, 255, 0], (y * width + x) * 4);
      }
    }
    const out = seamlessX({ data, width, height }, 0.1);
    for (let x = 0; x < 10; x += 1) {
      const i = x * 4;
      if (out.data[i + 3] === 0) continue;
      // Visible pixels in the seam keep the scenery colour exactly; only their opacity fades.
      expect([out.data[i], out.data[i + 1], out.data[i + 2]]).toEqual([90, 100, 95]);
    }
    expect(out.data[3]).toBe(0);
    expect(out.data[9 * 4 + 3]).toBeGreaterThan(200);
  });
  it("prepares an opaque far layer as JPEG and a keyed mid layer as PNG", async () => {
    const far = await sharp({ create: { width: 640, height: 360, channels: 3, background: "#203040" } }).jpeg().toBuffer();
    const farOut = await prepareParallaxLayer(far, { keyed: false });
    expect((await sharp(farOut.buffer).metadata()).format).toBe("jpeg");
    const midSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="100%" height="100%" fill="#ff00ff"/><path d="M0 360 L0 220 L80 160 L160 230 L260 140 L380 240 L500 170 L640 230 L640 360 Z" fill="#1e2b1f"/></svg>`;
    const midOut = await prepareParallaxLayer(await sharp(Buffer.from(midSvg)).png().toBuffer(), { keyed: true });
    const meta = await sharp(midOut.buffer).metadata();
    expect(meta.format).toBe("png");
    expect(meta.hasAlpha).toBe(true);
    expect(midOut.width).toBeLessThan(640);
  });
});

describe("Phase 79 — mid-layer seam has no purple smudge", () => {
  it("keeps the tile seam free of magenta when the left end has peaks and the cut right end is sky", async () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="400"><rect width="100%" height="100%" fill="#ff00ff"/><path d="M0 400 L0 90 L50 120 L110 80 L170 200 L300 260 L420 230 L560 300 L700 330 L800 340 L800 400 Z" fill="#3d5560"/></svg>`;
    const out = await prepareParallaxLayer(await sharp(Buffer.from(svg)).png().toBuffer(), { keyed: true });
    const { data, info } = await sharp(out.buffer).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    let purple = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 20) continue;
      if (Math.min(data[i], data[i + 2]) - data[i + 1] > 30) purple += 1;
    }
    expect(info.width).toBeLessThan(800);
    expect(purple).toBe(0);
  });
});
describe("Phase 79 — FÚÞARK mid-layer regression", () => {
  // Scenery fills the bottom edge and lower sides; the magenta sky carries painted fog.
  const midSvg = (w = 640, h = 360) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">
    <defs><radialGradient id="fog" cx="0.4" cy="0.45" r="0.5"><stop offset="0" stop-color="#a03ea3"/><stop offset="1" stop-color="#ff00ff"/></radialGradient></defs>
    <rect width="${w}" height="${h}" fill="url(#fog)"/>
    <rect y="${h * 0.5}" width="${w}" height="${h * 0.5}" fill="#1b2a1e"/>
    <path d="M0 ${h * 0.5} L${w * 0.2} ${h * 0.3} L${w * 0.4} ${h * 0.5} Z" fill="#26362a"/>
  </svg>`);
  it("borderKey picks the magenta backdrop even when half the ring is scenery", async () => {
    const { data, info } = await sharp(midSvg()).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const key = borderKey({ data, width: info.width, height: info.height });
    expect(key[0]).toBeGreaterThan(200);
    expect(key[1]).toBeLessThan(40);
    expect(key[2]).toBeGreaterThan(200);
  });
  it("keys a fog-shaded magenta sky out of a mid layer", async () => {
    const out = await prepareParallaxLayer(await sharp(midSvg()).png().toBuffer(), { keyed: true });
    const { data, info } = await sharp(out.buffer).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const raw = { data, width: info.width, height: info.height };
    expect(topOpacity(raw, 0.25)).toBeLessThan(0.05);
    expect(keyResidue(raw)).toBeLessThan(0.01);
    expect(data[(Math.round(info.height * 0.8) * info.width + 10) * 4 + 3]).toBe(255);
  });
  it("rejects a mid layer whose sky is not keyable", async () => {
    const solid = await sharp({ create: { width: 320, height: 180, channels: 3, background: "#203020" } }).png().toBuffer();
    await expect(prepareParallaxLayer(solid, { keyed: true })).rejects.toThrow(/not keyable/);
  });
  it("characters keep purple cloth that touches the backdrop", async () => {
    const svg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><rect width="200" height="200" fill="#ff00ff"/><rect x="60" y="40" width="80" height="140" fill="#7a2fa0"/></svg>`);
    const { data, info } = await sharp(svg).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    keyRaw({ data, width: info.width, height: info.height });
    expect(data[(100 * 200 + 100) * 4 + 3]).toBe(255);
    expect(data[(100 * 200 + 62) * 4 + 3]).toBeGreaterThan(200);
  });
});
describe("Phase 79 — 2D prompt contract", () => {
  const sprites: CodegenAsset[] = [
    { url: "/manus-storage/visual-kit/hero.png", label: "hero (hero)", alt: "2D hero: a fox", kind: "sprite", spriteKind: "hero" },
    { url: "/manus-storage/visual-kit/far.jpg", label: "far (far)", alt: "2D far", kind: "sprite", spriteKind: "far" },
    { url: "/manus-storage/visual-kit/mid.png", label: "mid (mid)", alt: "2D mid", kind: "sprite", spriteKind: "mid" },
  ];
  it("the 2D system prompt documents @amplify/game/2d and drops the three.js core", () => {
    const two = codegenSystemPrompt(true, "2d");
    expect(two).toContain("@amplify/game/2d");
    expect(two).toContain("createPuppet");
    expect(two).not.toContain("GRAFÍKKJARNI (Phase 67)");
    expect(codegenSystemPrompt(true)).toContain("GRAFÍKKJARNI (Phase 67)");
    expect(gameRuntimeAddendum("3d")).toBe(GAME_RUNTIME_ADDENDUM);
  });
  it("the create prompt lists the sprites and the 2D rules, not the 3D asset blocks", () => {
    const prompt = buildCreatePrompt({
      prompt: PLATFORMER,
      suggestion: "A fox platformer",
      name: "Lantern Fox",
      theme: { primary: "#C9A24B", background: "#0b0f12", surface: "#141a1c", text: "#e8e1d1", muted: "#9aa3a0", radius: 8, fontDisplay: "Inter", fontBody: "Inter" } as never,
      entities: [],
      assets: sprites,
      game: true,
      gameArt: { dimension: "2d", style2d: "pixel", characters: ["a red fox"], zones: [{ name: "Haunted Forest", preset: "mist" }] },
    });
    expect(prompt).toContain("2D-LIST LEIKSINS");
    expect(prompt).toContain("/manus-storage/visual-kit/hero.png");
    expect(prompt).toContain("pixelArt: true");
    expect(prompt).toContain(GAME_RULES_2D.trim().slice(0, 60));
    expect(prompt).not.toContain("EIGNASAFN");
    expect(prompt).not.toContain("createHumanoid / createQuadruped");
  });
  it("without sprites the 2D block asks for procedural silhouettes", () => {
    expect(game2dArtBlock([], "painted")).toContain("procedural");
  });
  it("staged builds swap the world/gameplay focus and the required systems", () => {
    const stages2d = planGameStages("2d");
    expect(stages2d.map(s => s.id)).toEqual(planGameStages().map(s => s.id));
    expect(stages2d.find(s => s.id === "world")!.focus).toContain("createTilemap");
    expect(stages2d.find(s => s.id === "gameplay")!.focus).toContain("createStage2D");
    const required = requiredGameSystems("A 2D boss rush with an axe warrior and rain", "2d");
    expect(required).toContain("createStage2D");
    expect(required).toContain("createBossPhases");
    expect(required).not.toContain("createHumanoid");
    expect(required).not.toContain("createWeather");
    expect(gameDimension({ gameArt: fallbackGameArtPlan(PLATFORMER) })).toBe("2d");
    expect(gameDimension({})).toBe("3d");
  });
});

describe("Phase 79 — @amplify/game/2d compiles into a game bundle", () => {
  it("bundles a small 2D platformer", async () => {
    const app = `import { useEffect, useRef } from "react";
import { useGameLoop, useKeys } from "@amplify/game";
import { createStage2D, createPuppet, createTilemap, drawTilemap, createBody2D, createPlatformerController, drawParallax, drawSkyGradient, createFx2D, createLighting2D, createWeather2D, drawVignette, drawText, drawBar, type Stage2D, type Puppet } from "@amplify/game/2d";
export default function App() {
  const ref = useRef<HTMLCanvasElement>(null);
  const st = useRef<{ stage: Stage2D; hero: Puppet } | null>(null);
  const keys = useKeys();
  const map = createTilemap({ tileSize: 32, rows: ["........", "...--...", "########"] });
  const body = createBody2D(64, 60, 22, 48);
  const pc = createPlatformerController({ airJumps: 1 });
  const fx = createFx2D();
  useEffect(() => {
    const stage = createStage2D({ canvas: ref.current!, height: 360, pixelArt: true });
    st.current = { stage, hero: createPuppet(null, { height: 48 }) };
    return () => stage.dispose();
  }, []);
  useGameLoop(dt => {
    const s = st.current; if (!s) return;
    const k = keys.current;
    pc.update(body, map, { left: k.has("ArrowLeft"), right: k.has("ArrowRight"), jump: k.has("Space") }, dt);
    s.hero.update(dt, { speed: Math.abs(body.vx) / 260 });
    s.stage.camera.follow({ x: body.x, y: body.y }, dt);
    s.stage.camera.update(dt);
    s.stage.begin();
    drawSkyGradient(s.stage, [[0, "#0d1b24"], [1, "#24343a"]]);
    drawParallax(s.stage, null, { factor: 0.1 });
    s.stage.world(ctx => { drawTilemap(ctx, map, s.stage, { "#": { fill: "#2a3a2c", top: "#5f8f4a" } }); s.hero.draw(ctx, body.x, body.y); fx.draw(ctx); });
    fx.update(dt);
    createLighting2D(s.stage).draw(dt);
    createWeather2D(s.stage, "snow").draw();
    drawVignette(s.stage);
    s.stage.screen(ctx => { drawBar(ctx, 8, 8, 100, 8, 0.7); drawText(ctx, "NIGHT 01 / 09", 180, 20); });
    s.stage.end();
  }, true);
  return <canvas ref={ref} style={{ position: "fixed", inset: 0, width: "100%", height: "100%" }} />;
}
`;
    const result = await compileProject([{ path: "src/App.tsx", content: app }]);
    if (!result.ok) throw new Error(JSON.stringify(result).slice(0, 1500));
    expect(result.bundle).toContain("NIGHT 01 / 09");
    expect(result.bundle).toMatch(/imageSmoothingEnabled/);
  }, 60_000);
});

describe("Phase 79c — robust touch buttons", () => {
  it("2D rules document bindTouchButtons and forbid pointer-capture hold buttons", async () => {
    const g = await import("../shared/games");
    const all = Object.values(g).filter(v => typeof v === "string").join("\n");
    expect(all).toContain("bindTouchButtons(");
    expect(all).toContain('data-touch="left');
    expect(all).toContain("setPointerCapture");
  });
  it("runtime exports bindTouchButtons", async () => {
    const src = (await import("node:fs")).readFileSync("client/src/runtime/twod.ts", "utf8");
    expect(src).toContain("export function bindTouchButtons(");
    expect(src).toMatch(/touchstart", onStart, \{ passive: false \}/);
  });
});
