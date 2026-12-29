import { buildRequirementFixRequest, missingRequirements } from "./requirements";
import { getProjectStyle, withProvenance, type ProvenanceContext } from "../assetPipeline";
import { appSpecSchema, type AppSpec } from "../../shared/appSpec";
import { generateBuildSuggestion } from "../ai";
import { architectAppSpec } from "../architect";
import { InsufficientCreditsError, applyBuildPlan, completeProjectBuild, failProjectBuild, getProjectBuildWork, persistVisualAsset, persistVisualAssets, recordAiUsageEvents, recordProjectBuildUsage, saveBuildCandidate, refundVisualAssetGeneration, reserveVisualAssetGeneration, setProjectBuildProgress, setProjectBuildStage } from "../db";
import { applyDesignToSpec, pickDesignSkill, resolveDesign, skillForEngineTheme, type ArtDirection, type DesignSpec } from "../../shared/designSkills";
import { generateArtDirections } from "../artDirector";
import { planGameArt } from "../gameArtPlanner";
import { generateAnimatedSprite, pickAnimatedSprites, wantsAnimatedCharacters, type AnimatedSpriteResult } from "../animatedSprites";
import { blenderAvailability } from "../blenderRuntime";
import { tripoConfigured, tripoImageToModelUsd } from "../tripo";
import { DEFAULT_GAME_PALETTE, extractPromptPalette, gameDesignFromPalette, normalizeGameSpec, style2dPrompt, surface2dFor, type GameArtPlan, type GameStyle2d } from "../../shared/gameArt";
import { generateGameKeyArt, generateGameSprite, generateGameTexture, generateVisualAsset, visualAssetIdFor, withVisualDeadline } from "../visualKit";
import { planDesign } from "../design";
import { compileProject } from "./compile";
import { improveWithQa, qaEnabled, qaOrigin, runGameQa, type GameQaSummary } from "../gameQa";
import { designLintEnabled, improveDesign, lintDesign } from "../designLint";
import { CodeOutputError } from "./files";
import { alternateModelChain, alternateVisualFixRequest, generateAppEdit, generateNewApp, isVisualFixRequest } from "./generate";
import { importSiteImages, type ImageImportResult } from "../siteImport/images";
import { siteImportPlanningContext, siteSourceBlock } from "../siteImport/prompt";
import { siteSnapshotSchema, type SiteSnapshot } from "../siteImport/types";
import { resolveModelsForChoice } from "./modelChoice";
import { BuildBudgetError, callCodegenModel, CodegenModelError, UsageMeter } from "./llm";
import { buildBudgetUsd } from "@shared/telegramStudio";
import { briefFromSuggestion, changedFiles, createProgressReporter, emptyProgress, extractDraftProgress, sanitizeProgress, startVisualLabel, type BuildProgress } from "./progress";
import { DEFAULT_LOCALE, DEFAULT_MARKET, localeSchema, marketSchema } from "../../shared/locales";

/** Code generation is slow (minutes) and memory-hungry (esbuild); keep a small, fixed concurrency per instance. */
const MAX_CONCURRENT_BUILDS = 3;
let activeBuilds = 0;
const waiting: Array<() => void> = [];

async function acquireSlot() {
  if (activeBuilds < MAX_CONCURRENT_BUILDS) {
    activeBuilds += 1;
    return;
  }
  await new Promise<void>(resolve => waiting.push(resolve));
  activeBuilds += 1;
}

function releaseSlot() {
  activeBuilds -= 1;
  waiting.shift()?.();
}

/** Builds that would be lost if this process stopped now, running or waiting for a slot. */
export function unfinishedBuilds() {
  return activeBuilds + waiting.length;
}

export function userFacingFailure(error: unknown) {
  let reason: string;
  if (error instanceof CodeOutputError || error instanceof CodegenModelError) {
    reason = error.message;
  } else {
    // Unknown errors used to hide behind a generic string — name the class and short message
    // so production failures stay diagnosable from the build row alone.
    const kind = error instanceof Error ? error.constructor.name : typeof error;
    const message = error instanceof Error ? error.message.slice(0, 140) : String(error).slice(0, 140);
    reason = `óvænt villa (${kind}: ${message || "engin skilaboð"})`;
  }
  return `Ekki tókst að byggja kóðann (${reason.slice(0, 240)}). Inneign hefur verið endurgreidd ef hún var dregin frá.`;
}

/** Tracks streamed output of the current model as builder progress (files restart when a fallback model takes over). */
export function createProgressTracker(initial: BuildProgress, publish: (progress: BuildProgress) => void) {
  let progress: BuildProgress = { ...initial };
  let model: string | null = null;
  const set = (next: BuildProgress) => {
    progress = next;
    publish(progress);
  };
  return {
    get current() {
      return progress;
    },
    phase(phase: BuildProgress["phase"]) {
      if (progress.phase !== phase) set({ ...progress, phase });
    },
    brief(brief: string) {
      set({ ...progress, brief });
    },
    design(design: NonNullable<BuildProgress["design"]>) {
      set({ ...progress, design });
    },
    visual(visual: NonNullable<BuildProgress["visual"]>) {
      set({ ...progress, visual });
    },
    source(source: NonNullable<BuildProgress["source"]>) {
      set({ ...progress, source });
    },
    text(text: string, context: { step: "generate" | "fix"; model: string }) {
      let next = progress;
      if (model !== null && model !== context.model) next = { ...next, attempt: next.attempt + 1, plan: "", files: [], fixFiles: [] };
      model = context.model;
      const draft = extractDraftProgress(text);
      if (context.step === "generate") next = { ...next, phase: "writing", plan: draft.plan || next.plan, files: draft.files };
      else next = { ...next, phase: "fixing", fixFiles: draft.files };
      set(next);
    },
  };
}

type Work = NonNullable<Awaited<ReturnType<typeof getProjectBuildWork>>>;

/**
 * A project started from one prompt has no plan yet: write the suggestion (fail-soft) and the app spec
 * before code is generated. Returns null if the build was stopped meanwhile.
 */
async function planStartedProject(
  work: Work,
  tracker: ReturnType<typeof createProgressTracker>,
  imported: { source: SiteSnapshot; images: Promise<ImageImportResult> | null } | null = null,
): Promise<{ suggestion: string; spec: AppSpec } | null> {
  // A rebuild from a URL plans from the request plus an outline of the existing site (Phase 34).
  const prompt = imported ? `${work.base.prompt}\n\n${siteImportPlanningContext(imported.source)}` : work.base.prompt;
  const target = {
    locale: localeSchema.catch(DEFAULT_LOCALE).parse(work.project.locale),
    market: marketSchema.catch(DEFAULT_MARKET).parse(work.project.market),
  };
  let suggestion = work.base.prompt;
  let designPlan = planDesign(prompt, null, target);
  try {
    const planned = await generateBuildSuggestion(prompt, work.build.requestedBy, { projectId: work.project.id, projectBuildId: work.build.id }, target);
    suggestion = planned.suggestion;
    designPlan = planned.designPlan;
  } catch (error) {
    console.warn(`[Codegen] build ${work.build.id}: suggestion failed, planning from the prompt`, error instanceof Error ? error.message : "unknown");
  }
  // Phase 43: an explicit game choice from the composer (stored on the creation spec) survives re-planning.
  try {
    if (appSpecSchema.parse(work.base.spec).designSystem.game) designPlan = { ...designPlan, game: true };
  } catch { /* keep the detected plan */ }
  tracker.brief(briefFromSuggestion(suggestion));
  const baseDesign = appSpecSchema.parse(work.base.spec).design;
  // Phase 72: the art director writes a project-specific direction in parallel with the architect
  // (no added latency). A direction picked in the composer or an imported DESIGN.md is kept; a
  // skill the user picked keeps its palette and fonts. Games and failures fall back to skills.
  const needsDirection = !designPlan.game && !baseDesign?.direction && baseDesign?.chosenBy !== "import";
  const directionPromise: Promise<ArtDirection | null> = needsDirection
    ? generateArtDirections({
      prompt,
      suggestion,
      count: 1,
      locale: target.locale,
      market: target.market,
      lockSkill: baseDesign?.chosenBy === "user" ? baseDesign.skillId : null,
      hintSkill: pickDesignSkill(`${prompt}\n${suggestion}`),
      ownerOpenId: work.build.requestedBy,
      projectId: work.project.id,
      projectBuildId: work.build.id,
    }).then(list => list[0] ?? null).catch(error => {
      console.warn(`[Codegen] build ${work.build.id}: art direction failed, using a design skill`, error instanceof Error ? error.message : "unknown");
      return null;
    })
    : Promise.resolve(null);
  // Phase 76: games get their own art plan (materials, key art, zone lighting) instead of a web direction.
  const gameArtPromise: Promise<GameArtPlan | null> = designPlan.game
    ? planGameArt({ prompt: work.base.prompt, ownerOpenId: work.build.requestedBy, projectId: work.project.id, projectBuildId: work.build.id })
    : Promise.resolve(null);
  const [built, direction, gameArt] = await Promise.all([
    architectAppSpec({ prompt, suggestion, name: work.project.name, designPlan, usage: { ownerOpenId: work.build.requestedBy, projectId: work.project.id, projectBuildId: work.build.id } }),
    directionPromise,
    gameArtPromise,
  ]);
  // A skill or direction the user picked in the composer wins; otherwise choose from the prompt + plan.
  const skillChoice: DesignSpec = baseDesign && baseDesign.chosenBy !== "auto"
    ? baseDesign
    : { skillId: pickDesignSkill(`${prompt}\n${suggestion}`, skillForEngineTheme(built.spec.theme.themeId)), chosenBy: "auto" };
  const chosen: DesignSpec = direction
    ? { skillId: direction.baseSkillId, chosenBy: skillChoice.chosenBy === "user" ? "user" : "auto", direction }
    : gameArt && skillChoice.chosenBy !== "user"
      // Phase 76: a game's HUD/menus use the palette written in the brief (dark, never a web skill).
      ? { skillId: "lava-cinematic", chosenBy: "auto", custom: gameArtDesign(work.base.prompt, built.spec.name || work.project.name, gameArt) }
      : skillChoice;
  const planned = gameArt
    ? { ...normalizeGameSpec(built.spec), designSystem: { ...normalizeGameSpec(built.spec).designSystem, gameArt } }
    : built.spec;
  const designed = applyDesignToSpec(planned, chosen);
  // The recreated site keeps its real name.
  if (imported) designed.name = imported.source.name.slice(0, 80) || designed.name;
  tracker.design({ skillId: chosen.skillId, name: resolveDesign(designed).name, chosenBy: chosen.chosenBy });
  const updated = await applyBuildPlan({ buildId: work.build.id, suggestion, spec: designed, provisionalName: work.project.name });
  if (!updated) return null;
  let spec = appSpecSchema.parse(updated.spec);
  // Imported images are stored after the plan (applyBuildPlan replaces the spec) and before the code is written.
  if (imported?.images) spec = await persistImportedImages(work, spec, imported.images, tracker);
  // Phase 76: games never get website photos (hero/product shots); their key art comes with the texture pack.
  if (tracker.current.visual?.status === "waiting" && spec.designSystem.game !== true) spec = await generateStartVisual(work, spec, tracker);
  // Phase 62: game builds get an AI texture pack so the first world is textured, not flat colors.
  if (spec.designSystem.game === true) spec = await generateGameTextures(work, spec, tracker);
  return { suggestion, spec };
}
async function persistImportedImages(work: Work, spec: AppSpec, images: Promise<ImageImportResult>, tracker: ReturnType<typeof createProgressTracker>): Promise<AppSpec> {
  const current = tracker.current.source;
  try {
    const result = await images;
    if (!result.assets.length) {
      if (current) tracker.source({ ...current, status: "failed", imported: 0 });
      return spec;
    }
    const updated = await persistVisualAssets({ ownerOpenId: work.build.requestedBy ?? work.build.ownerOpenId, projectId: work.project.id, assets: result.assets });
    const srcs = result.assets.map(asset => asset.src).filter((src): src is string => Boolean(src)).slice(0, 8);
    if (current) tracker.source({ ...current, status: "done", imported: result.assets.length, srcs });
    return updated ? appSpecSchema.parse(updated.spec) : spec;
  } catch (error) {
    console.warn(`[Codegen] build ${work.build.id}: imported images not stored`, error instanceof Error ? error.message : "unknown");
    if (current) tracker.source({ ...current, status: "failed" });
    return spec;
  }
}
/** Scene order of the cinematic pack (shot 1 keeps the Phase 31 request key, so re-runs stay idempotent). */
export const START_VISUAL_USAGES = ["hero", "atmosphere", "detail"] as const;
export function startVisualRequestKey(buildId: number, usage: (typeof START_VISUAL_USAGES)[number]) {
  return usage === "hero" ? `build:${buildId}` : `build:${buildId}:${usage}`;
}
/**
 * Optional Visual Kit images generated before the code is written, so the first version already uses
 * them: one hero image, or the cinematic pack (hero + scene 2 + insert shot in one continuous look).
 * Each image is charged like any Visual Kit image; fail-soft per image (refunded, build continues).
 */
async function generateStartVisual(work: Work, spec: AppSpec, tracker: ReturnType<typeof createProgressTracker>): Promise<AppSpec> {
  const ownerOpenId = work.build.requestedBy ?? work.build.ownerOpenId;
  const projectId = work.project.id;
  const count = Math.max(1, Math.min(3, tracker.current.visual?.count ?? 1));
  const label = startVisualLabel(count);
  const usages = START_VISUAL_USAGES.slice(0, count === 3 ? 3 : 1);
  const finished = new Map<string, string>();
  const ordered = () => usages.map(usage => finished.get(usage)).filter((src): src is string => Boolean(src));
  const report = (status: NonNullable<BuildProgress["visual"]>["status"]) => {
    const srcs = ordered();
    tracker.visual({ status, label, count, srcs, ...(srcs[0] ? { src: srcs[0] } : {}) });
  };
  report("generating");
  let latest = spec;
  let shortOfCredits = false;
  // Reserve sequentially (atomic, idempotent charges), then render the shots in parallel.
  const reservations: Array<{ usage: (typeof usages)[number]; requestKey: string; spec: AppSpec }> = [];
  for (const usage of usages) {
    const requestKey = startVisualRequestKey(work.build.id, usage);
    try {
      const reservation = await reserveVisualAssetGeneration({ ownerOpenId, projectId, requestKey });
      reservations.push({ usage, requestKey, spec: reservation.spec });
    } catch (error) {
      if (error instanceof InsufficientCreditsError) shortOfCredits = true;
      console.warn(`[Codegen] build ${work.build.id}: ${usage} image not reserved`, error instanceof Error ? error.message : "unknown");
      break;
    }
  }
  await Promise.all(reservations.map(async ({ usage, requestKey, spec: reservedSpec }, index) => {
    try {
      const generatedVisual = await withVisualDeadline(signal => generateVisualAsset({
        signal,
        projectName: spec.name || work.project.name,
        projectPrompt: work.base.prompt,
        spec: reservedSpec,
        recipeId: usage,
        assetId: visualAssetIdFor(projectId, requestKey),
        ...(count > 1 ? { sequence: { index: index + 1, total: count } } : {}),
      }));
      await recordAiUsageEvents([{
        ownerOpenId,
        projectId,
        projectBuildId: work.build.id,
        category: "visual",
        provider: generatedVisual.usage.provider,
        model: generatedVisual.usage.model,
        promptTokens: 0,
        completionTokens: 0,
        costMicroUsd: generatedVisual.usage.costUsd === null ? null : Math.round(generatedVisual.usage.costUsd * 1_000_000),
        estimated: generatedVisual.usage.costUsd === null,
        durationMs: generatedVisual.usage.ms,
      }]).catch(error => console.warn(`[Codegen] build ${work.build.id}: could not record visual usage`, error instanceof Error ? error.message : error));
      const asset = generatedVisual.asset;
      const updated = await persistVisualAsset({ ownerOpenId, projectId, asset });
      latest = appSpecSchema.parse(updated.spec);
      if (asset.src) finished.set(usage, asset.src);
      report("generating");
    } catch (error) {
      await refundVisualAssetGeneration({ ownerOpenId, projectId, requestKey }).catch(() => undefined);
      console.warn(`[Codegen] build ${work.build.id}: ${usage} image skipped`, error instanceof Error ? error.message : "unknown");
    }
  }));
  report(finished.size > 0 ? "done" : shortOfCredits ? "skipped" : "failed");
  return latest;
}

/** Phase 76: the brief's palette (or the dark Nordic default) as a custom game design. */
export function gameArtDesign(prompt: string, name: string, plan: GameArtPlan) {
  const palette = extractPromptPalette(prompt);
  return gameDesignFromPalette({
    name,
    palette: palette.length >= 2 ? palette : DEFAULT_GAME_PALETTE,
    displayFont: plan.displayFont,
    bodyFont: plan.bodyFont,
    mood: plan.mood,
  });
}
/** Phase 62 material keywords: one themed texture is picked from the game prompt. */
const TEXTURE_THEMES: Array<[RegExp, string]> = [
  [/höfn|harbor|skip|ship|tanker|verksté|industr|paharn|vannahafn/i, "wet cracked harbor concrete with seawater stains"],
  [/skógur|forest|trjá|tree|mós|jungle/i, "mossy forest floor with bark fragments"],
  [/eyðimörk|desert|sand|wüst|öskur/i, "wind-rippled desert sand"],
  [/snjór|snow|ís|ice|vinter|frost/i, "packed snow with ice cracks"],
  [/mars|space|geim|rúst|planet|moon/i, "rusty red planet regolith"],
  [/borg|city|göt|street|asphalt|urban/i, "wet city asphalt with painted markings"],
];
export const GAME_TEXTURE_COUNT = 4;
/**
 * Phase 62: the texture pack — AI-generated tileable materials the generated world maps onto
 * its meshes. Free (part of the build cost), fail-soft: a missing texture never blocks a build.
 */
async function generateGameTextures(work: Work, spec: AppSpec, tracker: ReturnType<typeof createProgressTracker>): Promise<AppSpec> {
  const ownerOpenId = work.build.requestedBy ?? work.build.ownerOpenId;
  const projectId = work.project.id;
  // Phase 76: materials come from the game art plan (the brief's own world), not a fixed concrete/rust/asphalt set.
  const plan = spec.designSystem.gameArt;
  if (plan?.dimension === "2d") return generateGame2dArt(work, spec, plan, tracker);
  const themed = TEXTURE_THEMES.find(([re]) => re.test(work.base.prompt))?.[1];
  const subjects = (plan?.textures.length ? plan.textures : [
    "weathered rough concrete",
    "rusted corrugated metal panels",
    ...(themed ? [themed] : ["worn wooden planks"]),
    "wet dark asphalt with puddle reflections",
  ]).slice(0, GAME_TEXTURE_COUNT);
  const total = subjects.length + (plan?.keyArt ? 1 : 0);
  const report = (status: NonNullable<BuildProgress["visual"]>["status"], done: number) =>
    tracker.visual({ status, label: "Vefja-pakki og key art leiksins", count: total, ...(done ? { imported: done } : {}) });
  report("generating", 0);
  const jobs: Array<() => Promise<VisualAssetResult>> = subjects.map((subject, index) => () =>
    withVisualDeadline(signal => generateGameTexture({ subject, assetId: visualAssetIdFor(projectId, `texture-${index}`), signal })));
  if (plan?.keyArt) {
    jobs.unshift(() => withVisualDeadline(signal => generateGameKeyArt({ prompt: plan.keyArt, assetId: visualAssetIdFor(projectId, "key-art"), signal })));
  }
  // Two at a time: four parallel 3–4 MB image responses used to starve each other past the deadline.
  const assets: VisualAssetResult[] = [];
  let cursor = 0;
  let done = 0;
  await Promise.all(Array.from({ length: Math.min(2, jobs.length) }, async () => {
    while (cursor < jobs.length) {
      const job = jobs[cursor++];
      try {
        assets.push(await job());
        done += 1;
        report("generating", done);
      } catch (error) {
        console.warn(`[Codegen] build ${work.build.id}: game image skipped`, error instanceof Error ? error.message : "unknown");
      }
    }
  }));
  if (!assets.length) {
    report("failed", 0);
    return spec;
  }
  const updated = await persistVisualAssets({ ownerOpenId, projectId, assets }).catch(error => {
    console.warn(`[Codegen] build ${work.build.id}: textures not stored`, error instanceof Error ? error.message : "unknown");
    return null;
  });
  report("done", assets.length);
  return updated ? appSpecSchema.parse(updated.spec) : spec;
}
type VisualAssetResult = Awaited<ReturnType<typeof generateGameTexture>>;

/**
 * Phase 79: the 2D art pack — key art, cut-out sprites (one consistent image per character,
 * keyed to transparent PNG) and the far/mid parallax layers, all in one shared 2D style.
 * Three at a time (smaller images than PBR textures), fail-soft per image.
 */
export type ArtCostEvent = { provider: "tripo"; model: string; costUsd: number; ms: number };
export type Game2dArtContext = {
  projectId: number;
  buildId: number | string;
  prompt: string;
  /** Phase 114: most this pass may spend on Tripo meshes (USD); null/undefined = no limit. */
  meshBudgetUsd?: number | null;
  onCost?: (event: ArtCostEvent) => void;
};
/** Phase 114: share of a build's cost cap that animated-character meshes may use. */
export const MESH_BUDGET_SHARE = 0.4;
/** Characters the mesh budget allows (each Tripo image-to-model costs tripoImageToModelUsd()). */
export function animatedCharacterLimit(meshBudgetUsd: number | null | undefined, max = 3): number {
  if (meshBudgetUsd == null) return max;
  return Math.max(0, Math.min(max, Math.floor((meshBudgetUsd + 1e-9) / tripoImageToModelUsd())));
}
/** Live meters of running builds (art passes run deep inside planning and need the build's cap). */
const buildMeters = new Map<number, UsageMeter>();
type Game2dArtReport = (status: NonNullable<BuildProgress["visual"]>["status"], label: string, total: number, done: number) => void;
/**
 * Phase 98: pure 2D art pass (key art + painted sprites + optional animated atlases) shared by the
 * worker and scripts/game-bench.mts. Returns the generated Visual Kit assets; persisting is the caller's job.
 */
export async function buildGame2dArt(ctx: Game2dArtContext, plan: GameArtPlan, report: Game2dArtReport = () => undefined): Promise<VisualAssetResult[]> {
  const { projectId } = ctx;
  const style = plan.style2d ?? "painted";
  const palette = extractPromptPalette(ctx.prompt).map(color => color.hex).slice(0, 6).join(", ") || undefined;
  const jobs: Array<() => Promise<VisualAssetResult>> = [];
  if (plan.keyArt) {
    jobs.push(() => withVisualDeadline(signal => generateGameKeyArt({ prompt: `${style2dPrompt(style)}. ${plan.keyArt}`.slice(0, 900), assetId: visualAssetIdFor(projectId, "key-art"), signal })));
  }
  // Phase 82: 3D-rendered animation atlases run alongside the image pool (fail-soft per character).
  const animation = startCharacterAnimation(ctx, plan, style, palette);
  const surface = surface2dFor(ctx.prompt, plan.textures);
  if (surface) {
    jobs.push(() => withVisualDeadline(signal => generateGameTexture({ subject: surface.subject, style: style2dPrompt(style), assetId: visualAssetIdFor(projectId, `surface-${surface.use}`), signal })
      .then(asset => ({ ...asset, label: `surface:${surface.use} — ${asset.label}`.slice(0, 80) }))));
  }
  for (const sprite of plan.sprites) {
    jobs.push(() => withVisualDeadline(signal => generateGameSprite({ sprite, style, ...(palette ? { palette } : {}), ...(plan.mood ? { mood: plan.mood } : {}), assetId: visualAssetIdFor(projectId, `sprite-${sprite.id}`), signal })));
  }
  const total = jobs.length;
  const label = "2D-list leiksins (persónur og bakgrunnar)";
  if (!total) return [];
  report("generating", label, total, 0);
  const assets: VisualAssetResult[] = [];
  let cursor = 0;
  let done = 0;
  await Promise.all(Array.from({ length: Math.min(3, jobs.length) }, async () => {
    while (cursor < jobs.length) {
      const job = jobs[cursor++];
      try {
        assets.push(await job());
        done += 1;
        report("generating", label, total, done);
      } catch (error) {
        console.warn(`[Codegen] build ${ctx.buildId}: 2D image skipped`, error instanceof Error ? error.message : "unknown");
      }
    }
  }));
  if (!assets.length) {
    animation?.abort();
    report("failed", label, total, 0);
    return [];
  }
  if (animation) {
    report("generating", "Hreyfðar persónur (3D-teiknaðir rammar)", animation.total, 0);
    const atlases = await animation.done;
    for (const asset of assets) {
      const atlas = atlases.get(asset.id);
      if (atlas) Object.assign(asset, { atlasSrc: atlas.atlasSrc, atlasMeta: atlas.atlasMetaSrc, clips: atlas.clips.slice(0, 16) });
    }
  }
  report("done", label, total, assets.length);
  return assets;
}
async function generateGame2dArt(work: Work, spec: AppSpec, plan: GameArtPlan, tracker: ReturnType<typeof createProgressTracker>): Promise<AppSpec> {
  const ownerOpenId = work.build.requestedBy ?? work.build.ownerOpenId;
  const projectId = work.project.id;
  const meter = buildMeters.get(work.build.id);
  const meshBudgetUsd = meter?.limitUsd != null ? Math.max(0, meter.limitUsd * MESH_BUDGET_SHARE - meter.externalUsd) : null;
  const onCost = (event: ArtCostEvent) => {
    if (meter) meter.externalUsd += event.costUsd;
    void recordAiUsageEvents([{
      ownerOpenId, projectId, projectBuildId: work.build.id, category: "visual", provider: event.provider, model: event.model.slice(0, 128),
      promptTokens: 0, completionTokens: 0, costMicroUsd: Math.round(event.costUsd * 1_000_000), estimated: true, durationMs: event.ms,
    }]).catch(error => console.warn(`[Codegen] build ${work.build.id}: could not record Tripo usage`, error instanceof Error ? error.message : error));
  };
  const assets = await buildGame2dArt({ projectId, buildId: work.build.id, prompt: work.base.prompt, meshBudgetUsd, onCost }, plan, (status, label, count, done) =>
    tracker.visual({ status, label, count, ...(done ? { imported: done } : {}) }));
  if (!assets.length) return spec;
  const updated = await persistVisualAssets({ ownerOpenId, projectId, assets }).catch(error => {
    console.warn(`[Codegen] build ${work.build.id}: 2D art not stored`, error instanceof Error ? error.message : "unknown");
    return null;
  });
  return updated ? appSpecSchema.parse(updated.spec) : spec;
}
/** Whole-stage budget for animated characters (Tripo runs in parallel, Blender one at a time). */
const CHARACTER_ANIMATION_BUDGET_MS = 24 * 60_000;
/**
 * Phase 82: starts the animated-character pipeline when the brief asks for it and the host can run
 * Blender. Resolves a map of Visual Kit asset id → atlas; characters that fail keep their puppet.
 */
function startCharacterAnimation(ctx: Game2dArtContext, plan: GameArtPlan, style: GameStyle2d, palette: string | undefined) {
  if (!wantsAnimatedCharacters(ctx.prompt) || !tripoConfigured()) return null;
  const limit = animatedCharacterLimit(ctx.meshBudgetUsd);
  if (limit < 1) {
    console.log(`[Codegen] build ${ctx.buildId}: animated characters skipped (mesh budget $${(ctx.meshBudgetUsd ?? 0).toFixed(2)})`);
    return null;
  }
  const picked = pickAnimatedSprites(plan.sprites, limit);
  if (!picked.length) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CHARACTER_ANIMATION_BUDGET_MS);
  const projectId = ctx.projectId;
  const done = (async () => {
    const results = new Map<string, AnimatedSpriteResult>();
    const availability = await blenderAvailability();
    if (!availability.ok) {
      console.warn(`[Codegen] build ${ctx.buildId}: animated characters skipped (${availability.reason})`);
      return results;
    }
    await Promise.all(picked.map(async ({ sprite, rig }) => {
      const assetId = visualAssetIdFor(projectId, `sprite-${sprite.id}`);
      try {
        const result = await generateAnimatedSprite({
          sprite, rig, style, ...(palette ? { palette } : {}), assetId, signal: controller.signal,
          ...(ctx.onCost ? { onCost: ctx.onCost } : {}),
          log: message => console.log(`[Codegen] build ${ctx.buildId}: ${sprite.id} ${message}`),
        });
        results.set(assetId, result);
        console.log(`[Codegen] build ${ctx.buildId}: ${sprite.id} animated (${result.frames} frames, ${Math.round(result.ms / 1000)}s)`);
      } catch (error) {
        console.warn(`[Codegen] build ${ctx.buildId}: ${sprite.id} animation skipped`, error instanceof Error ? error.message.slice(0, 300) : "unknown");
      }
    }));
    return results;
  })().finally(() => clearTimeout(timer));
  return { total: picked.length, done, abort: () => controller.abort() };
}
/** Runs one build to completion. Never throws: failures are recorded on the build row (and refunded). */
export async function runCodeBuild(buildId: number) {
  // Phase 131: every image generated during this build is recorded (provenance) against its project.
  const ctx: ProvenanceContext = { projectId: null, kind: "build" };
  return withProvenance(ctx, () => runCodeBuildInner(buildId, ctx));
}
async function runCodeBuildInner(buildId: number, provenance: ProvenanceContext) {
  // Phase 66: keep queued builds alive while they wait for a slot (otherwise a long queue
  // exceeds BUILD_STALE_MS and the build is falsely "timed out").
  const queueHeartbeat = activeBuilds >= MAX_CONCURRENT_BUILDS
    ? setInterval(() => { void setProjectBuildStage(buildId, "queued").catch(() => undefined); }, 120_000)
    : null;
  try {
    await acquireSlot();
  } finally {
    if (queueHeartbeat) clearInterval(queueHeartbeat);
  }
  const startedAt = Date.now();
  const meter = new UsageMeter();
  const reporter = createProgressReporter(progress => setProjectBuildProgress(buildId, progress));
  let usageContext: { ownerOpenId: string; projectId: number; projectBuildId: number } | null = null;
  try {
    const work = await getProjectBuildWork(buildId);
    if (!work || work.build.status !== "running") return;
    // Phase 109: per-build cost cap (tight for Telegram Studio, generous safety cap elsewhere).
    meter.limitUsd = buildBudgetUsd(work.build.requestedBy, work.build.kind);
    buildMeters.set(buildId, meter);
    usageContext = { ownerOpenId: work.build.requestedBy, projectId: work.project.id, projectBuildId: buildId };
    provenance.projectId = work.project.id;
    provenance.style = await getProjectStyle(work.project.id).catch(() => null);
    provenance.maxCostUsd = Number(process.env.ASSET_COST_CAP_USD ?? 3);
    const needsPlan = work.build.kind === "create" && !(work.base.suggestion ?? "").trim();
    // Keep what the start request recorded (e.g. a requested hero image) in the live progress.
    const recorded = sanitizeProgress(work.build.progress);
    const parsedSource = work.build.kind === "create" && work.source ? siteSnapshotSchema.safeParse(work.source) : null;
    const source = parsedSource?.success ? parsedSource.data : null;
    let spec = appSpecSchema.parse(work.base.spec);
    // Images are copied only on the first planning pass (a retry reuses those already in the Visual Kit).
    const wantImages = Boolean(source) && needsPlan && (recorded?.source ? recorded.source.status === "waiting" : !spec.visualKit.assets.some(asset => asset.importedFrom));
    const initialProgress: BuildProgress = {
      ...emptyProgress(needsPlan ? "planning" : "writing"),
      ...(recorded?.visual ? { visual: recorded.visual } : {}),
      ...(recorded?.design ? { design: recorded.design } : {}),
      ...(source ? { source: { host: source.host, name: source.name, pages: source.pages.length, status: wantImages ? "importing" : recorded?.source?.status === "done" ? "done" : "skipped", images: recorded?.source?.images ?? 0, imported: recorded?.source?.imported ?? 0, ...(recorded?.source?.srcs ? { srcs: recorded.source.srcs } : {}) } } : {}),
    };
    const tracker = createProgressTracker(initialProgress, progress => reporter.update(progress));

    let suggestion = work.base.suggestion ?? "";
    if (needsPlan) {
      await setProjectBuildProgress(buildId, tracker.current, "planning");
      // Copy images while the plan is written; they are stored once the plan exists. If planning fails or the
      // build is stopped, the copy is aborted and awaited so no fetch/upload outlives the build.
      const imageAbort = new AbortController();
      const images = source && wantImages
        ? importSiteImages(source, work.project.id, {
          signal: imageAbort.signal,
          onProgress: (done, total) => {
            const current = tracker.current.source;
            if (current) tracker.source({ ...current, status: "importing", images: total, imported: done });
          },
        }).catch((): ImageImportResult => ({ assets: [], failed: 0 }))
        : null;
      let planned: Awaited<ReturnType<typeof planStartedProject>> = null;
      try {
        planned = await planStartedProject(work, tracker, source ? { source, images } : null);
      } finally {
        if (!planned && images) {
          imageAbort.abort();
          await images;
        }
      }
      if (!planned) return;
      spec = planned.spec;
      suggestion = planned.suggestion;
    }
    const projectName = needsPlan ? spec.name || work.project.name : work.project.name;

    const onStage = async (stage: string) => {
      if (stage === "compiling") tracker.phase("compiling");
      else if (stage === "fixing") tracker.phase("fixing");
      else if (stage === "generating") tracker.phase("writing");
      await setProjectBuildStage(buildId, stage);
    };
    // Free runtime fixes always use the automatic chain; create/edit honor the user's model choice.
    const deps = {
      callModel: meter.wrap(callCodegenModel),
      compile: compileProject,
      models: resolveModelsForChoice(work.build.kind === "fix" ? null : work.build.modelChoice, process.env, spec.designSystem.game === true),
      onText: (text: string, context: { step: "generate" | "fix"; model: string }) => tracker.text(text, context),
    };

    const baseFiles = work.base.files ?? [];
    // Phase 75: free visual fixes of websites run two different attempts in parallel. The first
    // becomes the result version as before; the second is stored for the builder to screenshot,
    // review and adopt if it scores higher. The alternate is silent (no stage/stream updates).
    const bestOfTwo = work.build.kind === "fix" && spec.designSystem.game !== true && isVisualFixRequest(work.build.request);
    const editInput = { request: work.build.request, originalPrompt: work.base.prompt, files: baseFiles, spec };
    let alternate: Awaited<ReturnType<typeof generateAppEdit>> | null = null;
    let result: Awaited<ReturnType<typeof generateAppEdit>>;
    if (work.build.kind === "create") {
      result = await generateNewApp({ prompt: work.base.prompt, suggestion, name: projectName, spec, ...(source ? { source: siteSourceBlock(source) } : {}) }, onStage, deps);
      // Requirement check: explicit, checkable asks (browser persistence, links, brand colors, timed/combo) that never
      // reached the code get one automatic repair edit. Non-fatal: keep the first result if the repair fails.
      if (spec.designSystem.game !== true && !source) {
        const missing = missingRequirements(work.base.prompt, result.files);
        if (missing.length) {
          console.log(`[Codegen] build ${buildId}: requirement check found ${missing.length} gap(s)`);
          try {
            result = await generateAppEdit({ request: buildRequirementFixRequest(missing), originalPrompt: work.base.prompt, files: result.files, spec }, onStage, deps);
          } catch (error) {
            console.warn(`[Codegen] build ${buildId}: requirement repair failed`, error instanceof Error ? error.message : error);
          }
        }
      }
    } else if (bestOfTwo) {
      const [primary, second] = await Promise.allSettled([
        generateAppEdit(editInput, onStage, deps),
        generateAppEdit({ ...editInput, request: alternateVisualFixRequest(work.build.request) }, async () => undefined, { ...deps, models: alternateModelChain(deps.models), onText: () => undefined }),
      ]);
      if (primary.status === "fulfilled") {
        result = primary.value;
        if (second.status === "fulfilled" && second.value.bundle !== primary.value.bundle) alternate = second.value;
      } else if (second.status === "fulfilled") {
        result = second.value; // the alternate rescues a failed primary attempt
      } else {
        throw primary.reason;
      }
    } else {
      result = await generateAppEdit(editInput, onStage, deps);
    }
    if (alternate) {
      const stored = await saveBuildCandidate({ buildId, projectId: work.build.projectId, files: alternate.files, bundle: alternate.bundle, css: alternate.css, summary: alternate.plan || "Önnur tillaga að lagfæringu.", model: alternate.model })
        .catch(error => { console.warn(`[Codegen] build ${buildId}: could not store the alternate`, error instanceof Error ? error.message : error); return null; });
      if (!stored) alternate = null;
    }

    // Phase 97: QA gate — an automatic bot plays every game build before the user sees it. Hard failures
    // (crash, blank, stuck on title, unplayable fps) get one repair round; the better attempt wins.
    let qa: GameQaSummary | null = null;
    if (spec.designSystem.game === true && qaEnabled()) {
      try {
        await reporter.flush();
        await setProjectBuildStage(buildId, "testing");
        const qaInput = { title: projectName, brief: work.base.prompt, ownerOpenId: work.build.requestedBy, usage: { projectId: work.project.id, projectBuildId: buildId } };
        const first = await runGameQa({ bundle: result.bundle, css: result.css, files: result.files, ...qaInput });
        qa = first.summary;
        // Phase 109: polish rounds are optional — skip them once 70 % of the cost cap is spent.
        if (meter.budgetUsed >= 0.7) {
          console.log(`[Codegen] build ${buildId}: QA polish skipped (cost $${meter.costUsd.toFixed(2)} of $${meter.limitUsd?.toFixed(2)} cap)`);
          throw new BuildBudgetError(meter.limitUsd ?? 0, meter.costUsd);
        }
        const loop = await improveWithQa({
          result,
          first,
          edit: (request, current, images) => generateAppEdit({ request, originalPrompt: work.base.prompt, files: current.files, spec, images }, async () => undefined, { ...deps, onText: () => undefined })
            .then(edited => ({ ...edited, plan: current.plan, next: current.next })),
          playtest: candidate => runGameQa({ bundle: candidate.bundle, css: candidate.css, files: candidate.files, ...qaInput }),
          onStage: stage => setProjectBuildStage(buildId, stage),
          log: message => console.log(`[Codegen] build ${buildId}: ${message}`),
        });
        result = loop.result;
        qa = loop.improved ? { ...loop.qa.summary, repaired: true } : loop.qa.summary;
        console.log(`[Codegen] build ${buildId}: QA ${qa.ran ? `score ${qa.score ?? "-"} hard ${qa.hard.length} fps ${qa.fps.desktop}/${qa.fps.mobile}` : `skipped (${qa.skipped})`}`);
      } catch (error) {
        console.warn(`[Codegen] build ${buildId}: QA gate skipped`, error instanceof Error ? error.message : error);
      }
    }
    // Design floor: sites and web apps are measured in a real browser at 320 / 768 / 1440 px (contrast, focus ring,
    // tiny text, horizontal scroll, wrapping buttons). Failures get up to two automatic edit rounds; the better attempt wins.
    if (spec.designSystem.game !== true && designLintEnabled()) {
      try {
        await reporter.flush();
        await setProjectBuildStage(buildId, "compiling");
        const lintInput = (candidate: { bundle: string; css: string }) => ({ bundle: candidate.bundle, css: candidate.css, title: projectName, origin: qaOrigin() });
        const firstLint = await lintDesign(lintInput(result));
        console.log(`[Codegen] build ${buildId}: design lint ${firstLint.ran ? `${firstLint.fails} FAIL, ${firstLint.reflex} REFLEX (${firstLint.durationMs}ms)` : `skipped (${firstLint.skipped})`}`);
        if (firstLint.ran && firstLint.fails > 0 && meter.budgetUsed < 0.7) {
          const designLoop = await improveDesign({
            result,
            first: firstLint,
            edit: (request, current) => generateAppEdit({ request, originalPrompt: work.base.prompt, files: current.files, spec }, async () => undefined, { ...deps, onText: () => undefined })
              .then(edited => ({ ...edited, plan: current.plan, next: current.next })),
            lint: candidate => lintDesign(lintInput(candidate)),
            onStage: stage => setProjectBuildStage(buildId, stage === "fixing" ? "fixing" : "compiling"),
            log: message => console.log(`[Codegen] build ${buildId}: ${message}`),
          });
          result = designLoop.result;
          console.log(`[Codegen] build ${buildId}: design lint final ${designLoop.lint.fails} FAIL after ${designLoop.rounds} round(s)${designLoop.improved ? " (improved)" : ""}`);
        }
      } catch (error) {
        console.warn(`[Codegen] build ${buildId}: design lint skipped`, error instanceof Error ? error.message : error);
      }
    }
    await reporter.flush();
    await setProjectBuildStage(buildId, "saving");
    const final: BuildProgress = { ...tracker.current, ...(qa ? { qa } : {}), plan: result.plan.slice(0, 600) || tracker.current.plan, files: changedFiles(work.build.kind === "create" ? [] : baseFiles, result.files), fixFiles: [], ...(result.next && result.next.length > 0 ? { next: result.next } : {}) };
    reporter.dispose();
    const saved = await completeProjectBuild({
      buildId,
      files: result.files,
      bundle: result.bundle,
      css: result.css,
      summary: result.plan || (work.build.kind === "create" ? "Kóðinn var byggður úr lýsingunni." : "Breytingin var gerð á kóðanum."),
      model: result.model,
      progress: alternate ? { ...final, alternate: true } : final,
    });
    console.log(`[Codegen] build ${buildId} ${saved ? `succeeded → v${saved.version}` : "finished after it was stopped"} in ${Math.round((Date.now() - startedAt) / 1000)}s (${result.model}, ${result.files.length} files)`);
  } catch (error) {
    console.error(`[Codegen] build ${buildId} failed after ${Math.round((Date.now() - startedAt) / 1000)}s:`, error instanceof Error ? error.message : error);
    await reporter.flush().catch(() => undefined);
    await failProjectBuild(buildId, userFacingFailure(error)).catch(failError => {
      console.error(`[Codegen] could not mark build ${buildId} as failed:`, failError instanceof Error ? failError.message : failError);
    });
  } finally {
    reporter.dispose();
    if (meter.calls > 0) {
      console.log(`[Codegen] build ${buildId} usage: ${meter.calls} calls, ${meter.promptTokens} in / ${meter.completionTokens} out, $${meter.costUsd.toFixed(4)} reported (${meter.unpricedCalls} unpriced)`);
      await recordProjectBuildUsage(buildId, meter).catch(usageError => {
        console.error(`[Codegen] could not record usage for build ${buildId}:`, usageError instanceof Error ? usageError.message : usageError);
      });
      const context = usageContext;
      if (context) {
        await recordAiUsageEvents(meter.events.map(event => ({ ...event, ...context, category: "codegen" as const, durationMs: 0 }))).catch(usageError => {
          console.error(`[Codegen] could not record usage events for build ${buildId}:`, usageError instanceof Error ? usageError.message : usageError);
        });
      }
    }
    buildMeters.delete(buildId);
    releaseSlot();
  }
}

/** Fire-and-forget: the request returns immediately and the client polls `projects.buildStatus`. */
export function enqueueCodeBuild(buildId: number) {
  void runCodeBuild(buildId);
}
