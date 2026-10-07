import { appSpecSchema } from "../../shared/appSpec";
import { completeProjectBuild, failProjectBuild, getProjectBuildWork, recordProjectBuildUsage, setProjectBuildStage } from "../db";
import { compileProject } from "./compile";
import { CodeOutputError } from "./files";
import { generateAppEdit, generateNewApp } from "./generate";
import { resolveModelsForChoice } from "./modelChoice";
import { callCodegenModel, CodegenModelError, UsageMeter } from "./llm";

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

/** Runs one build to completion. Never throws: failures are recorded on the build row (and refunded). */
export async function runCodeBuild(buildId: number) {
  await acquireSlot();
  const startedAt = Date.now();
  const meter = new UsageMeter();
  const baseDeps = { callModel: meter.wrap(callCodegenModel), compile: compileProject };
  try {
    const work = await getProjectBuildWork(buildId);
    if (!work || work.build.status !== "running") return;
    const spec = appSpecSchema.parse(work.base.spec);
    const onStage = (stage: string) => setProjectBuildStage(buildId, stage);
    // Free runtime fixes always use the automatic chain; create/edit honor the user's model choice.
    const deps = { ...baseDeps, models: resolveModelsForChoice(work.build.kind === "fix" ? null : work.build.modelChoice) };

    const result = work.build.kind === "create"
      ? await generateNewApp({ prompt: work.base.prompt, suggestion: work.base.suggestion ?? "", name: work.project.name, spec }, onStage, deps)
      : await generateAppEdit({ request: work.build.request, originalPrompt: work.base.prompt, files: work.base.files ?? [], spec }, onStage, deps);

    await setProjectBuildStage(buildId, "saving");
    const saved = await completeProjectBuild({
      buildId,
      files: result.files,
      bundle: result.bundle,
      css: result.css,
      summary: result.plan || (work.build.kind === "create" ? "Kóðinn var byggður úr lýsingunni." : "Breytingin var gerð á kóðanum."),
      model: result.model,
    });
    console.log(`[Codegen] build ${buildId} ${saved ? `succeeded → v${saved.version}` : "finished after it was stopped"} in ${Math.round((Date.now() - startedAt) / 1000)}s (${result.model}, ${result.files.length} files)`);
  } catch (error) {
    console.error(`[Codegen] build ${buildId} failed after ${Math.round((Date.now() - startedAt) / 1000)}s:`, error instanceof Error ? error.message : error);
    await failProjectBuild(buildId, userFacingFailure(error)).catch(failError => {
      console.error(`[Codegen] could not mark build ${buildId} as failed:`, failError instanceof Error ? failError.message : failError);
    });
  } finally {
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
