/**
 * Phase 82: animated 2D characters.
 *
 *   AI reference image (A-pose, front) → Tripo image-to-3D (textured GLB)
 *   → autorig.py (fit a KayKit donor skeleton + transfer its ~70 animations)
 *   → render_sprites.py (Cycles, painted toon look, side view, N frames per state)
 *   → bakeSpriteAtlas (shared baseline, WebP sheet + atlas JSON) → project storage.
 *
 * The game then plays real frame-by-frame animation via createPuppet(sheet, { atlas }).
 * Every step is fail-soft for the build: on any error the character keeps its cut-out puppet.
 */
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { GameSprite, GameStyle2d } from "@shared/gameArt";
import { ensureDonor, runBlenderScript, withBlenderSlot, type DonorName } from "./blenderRuntime";
import { generateTextFreeImage } from "./imageProvider";
import { bakeSpriteAtlas, type SpriteGrade } from "./spriteBake";
import { storageGetSignedUrl, storagePut } from "./storage";
import { tripoImageToModel } from "./tripo";

export type CharacterRig = "armed" | "unarmed" | "undead";
type StateSpec = { action: string; frames: number; fps: number; loop?: boolean };

/** Donor + clip map per archetype (actions exist in the KayKit donor GLBs). */
export const RIG_TEMPLATES: Record<CharacterRig, { donor: DonorName; weapon: boolean; states: Record<string, StateSpec> }> = {
  armed: {
    donor: "rogue",
    weapon: true,
    states: {
      idle: { action: "Idle", frames: 8, fps: 8 },
      run: { action: "Running_A", frames: 8, fps: 14 },
      attack: { action: "1H_Melee_Attack_Chop", frames: 7, fps: 16, loop: false },
      attack2: { action: "1H_Melee_Attack_Slice_Horizontal", frames: 7, fps: 16, loop: false },
      heavy: { action: "2H_Melee_Attack_Spin", frames: 9, fps: 14, loop: false },
      dodge: { action: "Dodge_Forward", frames: 5, fps: 14, loop: false },
      jump: { action: "Jump_Start", frames: 3, fps: 12, loop: false },
      fall: { action: "Jump_Idle", frames: 4, fps: 8 },
      land: { action: "Jump_Land", frames: 3, fps: 14, loop: false },
      hurt: { action: "Hit_A", frames: 4, fps: 12, loop: false },
      cast: { action: "Spellcast_Shoot", frames: 6, fps: 12, loop: false },
      die: { action: "Death_A", frames: 7, fps: 10, loop: false },
    },
  },
  unarmed: {
    donor: "rogue",
    weapon: false,
    states: {
      idle: { action: "Unarmed_Idle", frames: 8, fps: 6 },
      run: { action: "Walking_A", frames: 10, fps: 8 },
      attack: { action: "Unarmed_Melee_Attack_Punch_A", frames: 7, fps: 10, loop: false },
      attack2: { action: "Unarmed_Melee_Attack_Punch_B", frames: 7, fps: 10, loop: false },
      heavy: { action: "2H_Melee_Attack_Chop", frames: 9, fps: 10, loop: false },
      cast: { action: "Throw", frames: 8, fps: 10, loop: false },
      hurt: { action: "Hit_B", frames: 4, fps: 10, loop: false },
      die: { action: "Death_B", frames: 8, fps: 8, loop: false },
    },
  },
  undead: {
    donor: "skeleton",
    weapon: true,
    states: {
      idle: { action: "Idle_B", frames: 8, fps: 6 },
      run: { action: "Walking_D_Skeletons", frames: 10, fps: 9 },
      attack: { action: "1H_Melee_Attack_Chop", frames: 7, fps: 12, loop: false },
      attack2: { action: "1H_Melee_Attack_Slice_Horizontal", frames: 7, fps: 12, loop: false },
      hurt: { action: "Hit_A", frames: 4, fps: 12, loop: false },
      die: { action: "Death_C_Skeletons", frames: 8, fps: 10, loop: false },
      rise: { action: "Skeletons_Awaken_Floor", frames: 10, fps: 8, loop: false },
    },
  },
};

const QUADRUPED = /\b(hound|wolf|dog|hound|fenrir|horse|boar|bear|beast|serpent|snake|dragon|wyrm|spider|bird|raven|bat|fish|slime|blob|worm|crab|insect)\b/i;
const UNDEAD = /\b(draugr|draugar|skeleton|undead|zombie|ghoul|lich|corpse|bone)\b/i;
const UNARMED = /\b(brute|giant|j[öo]tunn|jotunn|troll|ogre|golem|monk|boxer|brawler|fist|claws?|unarmed)\b/i;

/** Which characters can use the humanoid pipeline (others keep their cut-out puppet). */
export function rigForSprite(sprite: Pick<GameSprite, "kind" | "subject"> & { rig?: string }): CharacterRig | null {
  if (sprite.kind === "far" || sprite.kind === "mid" || sprite.kind === "prop") return null;
  if (sprite.rig === "none") return null;
  if (sprite.rig === "armed" || sprite.rig === "unarmed" || sprite.rig === "undead") return sprite.rig;
  const text = sprite.subject;
  if (QUADRUPED.test(text) && !/\b(rider|warrior|man|woman|knight)\b/i.test(text)) return null;
  if (UNDEAD.test(text)) return "undead";
  if (UNARMED.test(text)) return "unarmed";
  return "armed";
}

/** Characters to animate: the hero first, then distinct enemies/bosses (max `limit`). */
export function pickAnimatedSprites<T extends Pick<GameSprite, "kind" | "subject" | "id"> & { rig?: string }>(sprites: T[], limit = 3): { sprite: T; rig: CharacterRig }[] {
  const order = { hero: 0, enemy: 1, boss: 2, prop: 3, far: 4, mid: 5 } as const;
  return sprites
    .map(sprite => ({ sprite, rig: rigForSprite(sprite) }))
    .filter((item): item is { sprite: T; rig: CharacterRig } => item.rig !== null)
    .sort((a, b) => order[a.sprite.kind] - order[b.sprite.kind])
    .slice(0, limit);
}

/** Line added to a 2D game brief when the user asks for animated characters. */
export const ANIMATED_CHARACTERS_LINE = "Character animation: 3D-rendered sprite atlases (Amplify Blender pipeline).";
export function wantsAnimatedCharacters(prompt: string): boolean {
  return /Character animation:\s*3D-rendered/i.test(prompt);
}
export function withAnimatedCharacters(prompt: string, enabled: boolean | undefined): string {
  if (!enabled || wantsAnimatedCharacters(prompt)) return prompt;
  return `${prompt.trimEnd()}\n\n${ANIMATED_CHARACTERS_LINE}`;
}

const STYLE_WORDS: Record<GameStyle2d, string> = {
  painted: "hand-painted stylised game character, painterly textures, readable shapes",
  pixel: "stylised game character with simple bold shapes and flat colours",
  vector: "clean stylised game character, flat colours, bold readable shapes",
};

export function referencePrompt(sprite: Pick<GameSprite, "subject">, style: GameStyle2d, palette?: string): string {
  return [
    `Character model sheet for 3D modelling: ${sprite.subject.slice(0, 240)}.`,
    `${STYLE_WORDS[style]}.`,
    "Exactly one character, full body from head to feet, front view, relaxed A-pose with arms 35 degrees away from the body and legs slightly apart,",
    "empty open hands holding nothing, no weapon, no shield, no cape or cloth covering the arms, symmetrical,",
    "the whole figure inside the frame with margin, plain flat light grey background, soft even studio lighting, no cast shadow, no text, no border.",
    palette ? `Colour palette: ${palette}.` : "",
  ].filter(Boolean).join(" ");
}

export type RenderJob = {
  glb: string;
  out: string;
  cell: number;
  style: "painted";
  yaw: number;
  elevation: number;
  samples: number;
  line: number;
  palette: { key: string; rim: string; ambient: string };
  states: Record<string, StateSpec>;
  weapon?: { glb: string; bone: string; scale: number };
};

const LIGHT_BY_KIND: Record<string, RenderJob["palette"]> = {
  hero: { key: "#E8E1D1", rim: "#7FB7C9", ambient: "#2A3A30" },
  enemy: { key: "#D9DCC8", rim: "#7FD6A0", ambient: "#24332B" },
  boss: { key: "#E8E1D1", rim: "#E0622A", ambient: "#2E2622" },
};

export function buildRenderJob(input: { glb: string; out: string; kind: GameSprite["kind"]; rig: CharacterRig; weaponGlb?: string; cell?: number; samples?: number }): RenderJob {
  const template = RIG_TEMPLATES[input.rig];
  return {
    glb: input.glb,
    out: input.out,
    cell: input.cell ?? 384,
    style: "painted",
    yaw: 90,
    elevation: 6,
    samples: input.samples ?? 16,
    line: 0.6,
    palette: LIGHT_BY_KIND[input.kind] ?? LIGHT_BY_KIND.enemy,
    states: template.states,
    ...(template.weapon && input.weaponGlb ? { weapon: { glb: input.weaponGlb, bone: "handslot.r", scale: 0.45 } } : {}),
  };
}

const GRADE: Record<string, SpriteGrade> = {
  hero: { saturation: 1.05, brightness: 1.28, outline: 1, outlineColor: "#14110E" },
  enemy: { saturation: 0.95, brightness: 1.32, outline: 1, outlineColor: "#101412" },
  boss: { saturation: 1.0, brightness: 1.25, outline: 2, outlineColor: "#140E0B" },
};

export type AnimatedSpriteResult = { atlasSrc: string; atlasMetaSrc: string; clips: string[]; frames: number; ms: number };

export async function generateAnimatedSprite(input: {
  sprite: Pick<GameSprite, "id" | "kind" | "subject">;
  rig: CharacterRig;
  style: GameStyle2d;
  palette?: string;
  assetId: string;
  signal?: AbortSignal;
  log?: (message: string) => void;
  /** Phase 114: called once Tripo has billed the mesh, so the build meter and usage log see it. */
  onCost?: (event: { provider: "tripo"; model: string; costUsd: number; ms: number }) => void;
}): Promise<AnimatedSpriteResult> {
  const started = Date.now();
  const log = input.log ?? (() => undefined);
  const work = await mkdtemp(path.join(tmpdir(), `anim-${input.sprite.id.slice(0, 16)}-`));
  try {
    // 1. Reference image (stored so Tripo can fetch it by URL).
    const reference = await generateTextFreeImage({ prompt: referencePrompt(input.sprite, input.style, input.palette), aspect: "1:1", quality: "standard", ...(input.signal ? { signal: input.signal } : {}) });
    const storedRef = await storagePut(`visual-kit/${input.assetId}-ref.jpg`, reference.buffer, "image/jpeg");
    const refUrl = await storageGetSignedUrl(storedRef.key);
    log(`reference ready (${((Date.now() - started) / 1000).toFixed(0)}s)`);
    // 2. Image → textured GLB.
    const tripoStarted = Date.now();
    const model = await tripoImageToModel(refUrl, { faceLimit: 30000, ...(input.signal ? { signal: input.signal } : {}) });
    input.onCost?.({ provider: "tripo", model: `tripo:${model.model}`, costUsd: model.costUsd, ms: Date.now() - tripoStarted });
    const meshFile = path.join(work, "mesh.glb");
    await writeFile(meshFile, model.glb);
    log(`mesh ready ${Math.round(model.glb.length / 1024)} KiB (${((Date.now() - started) / 1000).toFixed(0)}s)`);
    const atlas = await atlasFromMesh({ meshFile, work, kind: input.sprite.kind, rig: input.rig, assetId: input.assetId, log, ...(input.signal ? { signal: input.signal } : {}) });
    return { ...atlas, ms: Date.now() - started };
  } finally {
    await rm(work, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** Rig + render + bake + store an AI mesh (GLB) as an animation atlas. */
export async function atlasFromMesh(input: { meshFile: string; work: string; kind: GameSprite["kind"]; rig: CharacterRig; assetId: string; signal?: AbortSignal; log?: (message: string) => void }): Promise<Omit<AnimatedSpriteResult, "ms">> {
  const started = Date.now();
  const log = input.log ?? (() => undefined);
  const { meshFile, work } = input;
  {
    const template = RIG_TEMPLATES[input.rig];
    const donor = await ensureDonor(template.donor);
    const weapon = template.weapon ? await ensureDonor("axe") : undefined;
    const rigged = path.join(work, "rigged.glb");
    const out = path.join(work, "render");
    const jobFile = path.join(work, "job.json");
    await writeFile(jobFile, JSON.stringify(buildRenderJob({ glb: rigged, out, kind: input.kind, rig: input.rig, ...(weapon ? { weaponGlb: weapon } : {}) })));
    // 3+4. Rig and render, one Blender job at a time per instance.
    await withBlenderSlot(async () => {
      await runBlenderScript("autorig.py", ["--mesh", meshFile, "--donor", donor, "--out", rigged], { timeoutMs: 5 * 60_000, ...(input.signal ? { signal: input.signal } : {}) });
      log(`rigged (${((Date.now() - started) / 1000).toFixed(0)}s)`);
      await runBlenderScript("render_sprites.py", ["--config", jobFile], { timeoutMs: 12 * 60_000, ...(input.signal ? { signal: input.signal } : {}) });
      log(`rendered (${((Date.now() - started) / 1000).toFixed(0)}s)`);
    });
    // 5. Atlas.
    const baked = await bakeSpriteAtlas(out, { grade: GRADE[input.kind] ?? GRADE.enemy, facing: 1 });
    const sheet = await storagePut(`visual-kit/${input.assetId}-atlas.webp`, baked.webp, "image/webp");
    const meta = await storagePut(`visual-kit/${input.assetId}-atlas.json`, Buffer.from(JSON.stringify(baked.meta)), "application/json");
    return {
      atlasSrc: `/manus-storage/${sheet.key}`,
      atlasMetaSrc: `/manus-storage/${meta.key}`,
      clips: Object.keys(baked.meta.clips),
      frames: baked.meta.count,
    };
  }
}
