import { appSpecSchema, type AppSpec } from "../../shared/appSpec";
import { generateBuildSuggestion } from "../ai";
import { architectAppSpec } from "../architect";
import { InsufficientCreditsError, applyBuildPlan, completeProjectBuild, failProjectBuild, getProjectBuildWork, persistVisualAsset, recordProjectBuildUsage, refundVisualAssetGeneration, reserveVisualAssetGeneration, setProjectBuildProgress, setProjectBuildStage } from "../db";
import { applyDesignToSpec, pickDesignSkill, resolveDesign, skillForEngineTheme, type DesignSpec } from "../../shared/designSkills";
import { generateVisualAsset, visualAssetIdFor, withVisualDeadline } from "../visualKit";
import { planDesign } from "../design";
import { compileProject } from "./compile";
import { CodeOutputError } from "./files";
import { generateAppEdit, generateNewApp } from "./generate";
import { resolveModelsForChoice } from "./modelChoice";
import { callCodegenModel, CodegenModelError, UsageMeter } from "./llm";
import { briefFromSuggestion, changedFiles, createProgressReporter, emptyProgress, extractDraftProgress, sanitizeProgress, startVisualLabel, type BuildProgress } from "./progress";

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

function userFacingFailure(error: unknown) {
  const reason = error instanceof CodeOutputError || error instanceof CodegenModelError ? error.message : "óvænt villa á þjóninum";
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
async function planStartedProject(work: Work, tracker: ReturnType<typeof createProgressTracker>): Promise<{ suggestion: string; spec: AppSpec } | null> {
  const prompt = work.base.prompt;
  let suggestion = prompt;
  let designPlan = planDesign(prompt, null);
  try {
    const planned = await generateBuildSuggestion(prompt, work.build.requestedBy);
    suggestion = planned.suggestion;
    designPlan = planned.designPlan;
  } catch (error) {
    console.warn(`[Codegen] build ${work.build.id}: suggestion failed, planning from the prompt`, error instanceof Error ? error.message : "unknown");
  }
  tracker.brief(briefFromSuggestion(suggestion));
  const built = await architectAppSpec({ prompt, suggestion, name: work.project.name, designPlan });
  // A skill the user picked in the composer wins; otherwise choose from the prompt + plan.
  const baseDesign = appSpecSchema.parse(work.base.spec).design;
  const chosen: DesignSpec = baseDesign && baseDesign.chosenBy !== "auto"
    ? baseDesign
    : { skillId: pickDesignSkill(`${prompt}\n${suggestion}`, skillForEngineTheme(built.spec.theme.themeId)), chosenBy: "auto" };
  const designed = applyDesignToSpec(built.spec, chosen);
  tracker.design({ skillId: chosen.skillId, name: resolveDesign(designed).name, chosenBy: chosen.chosenBy });
  const updated = await applyBuildPlan({ buildId: work.build.id, suggestion, spec: designed, provisionalName: work.project.name });
  if (!updated) return null;
  let spec = appSpecSchema.parse(updated.spec);
  if (tracker.current.visual?.status === "waiting") spec = await generateStartVisual(work, spec, tracker);
  return { suggestion, spec };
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
      const asset = await withVisualDeadline(signal => generateVisualAsset({
        signal,
        projectName: spec.name || work.project.name,
        projectPrompt: work.base.prompt,
        spec: reservedSpec,
        recipeId: usage,
        assetId: visualAssetIdFor(projectId, requestKey),
        ...(count > 1 ? { sequence: { index: index + 1, total: count } } : {}),
      }));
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

/** Runs one build to completion. Never throws: failures are recorded on the build row (and refunded). */
export async function runCodeBuild(buildId: number) {
  await acquireSlot();
  const startedAt = Date.now();
  const meter = new UsageMeter();
  const reporter = createProgressReporter(progress => setProjectBuildProgress(buildId, progress));
  try {
    const work = await getProjectBuildWork(buildId);
    if (!work || work.build.status !== "running") return;
    const needsPlan = work.build.kind === "create" && !(work.base.suggestion ?? "").trim();
    // Keep what the start request recorded (e.g. a requested hero image) in the live progress.
    const recorded = sanitizeProgress(work.build.progress);
    const initialProgress: BuildProgress = {
      ...emptyProgress(needsPlan ? "planning" : "writing"),
      ...(recorded?.visual ? { visual: recorded.visual } : {}),
      ...(recorded?.design ? { design: recorded.design } : {}),
    };
    const tracker = createProgressTracker(initialProgress, progress => reporter.update(progress));

    let spec = appSpecSchema.parse(work.base.spec);
    let suggestion = work.base.suggestion ?? "";
    if (needsPlan) {
      await setProjectBuildProgress(buildId, tracker.current, "planning");
      const planned = await planStartedProject(work, tracker);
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
      models: resolveModelsForChoice(work.build.kind === "fix" ? null : work.build.modelChoice),
      onText: (text: string, context: { step: "generate" | "fix"; model: string }) => tracker.text(text, context),
    };

    const baseFiles = work.base.files ?? [];
    const result = work.build.kind === "create"
      ? await generateNewApp({ prompt: work.base.prompt, suggestion, name: projectName, spec }, onStage, deps)
      : await generateAppEdit({ request: work.build.request, originalPrompt: work.base.prompt, files: baseFiles, spec }, onStage, deps);

    await reporter.flush();
    await setProjectBuildStage(buildId, "saving");
    const final: BuildProgress = { ...tracker.current, plan: result.plan.slice(0, 600) || tracker.current.plan, files: changedFiles(work.build.kind === "create" ? [] : baseFiles, result.files), fixFiles: [] };
    reporter.dispose();
    const saved = await completeProjectBuild({
      buildId,
      files: result.files,
      bundle: result.bundle,
      css: result.css,
      summary: result.plan || (work.build.kind === "create" ? "Kóðinn var byggður úr lýsingunni." : "Breytingin var gerð á kóðanum."),
      model: result.model,
      progress: final,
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
    }
    releaseSlot();
  }
}

/** Fire-and-forget: the request returns immediately and the client polls `projects.buildStatus`. */
export function enqueueCodeBuild(buildId: number) {
  void runCodeBuild(buildId);
}
