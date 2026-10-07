import { appSpecSchema } from "../../shared/appSpec";
import { completeProjectBuild, failProjectBuild, getProjectBuildWork, setProjectBuildStage } from "../db";
import { CodeOutputError } from "./files";
import { generateAppEdit, generateNewApp } from "./generate";
import { CodegenModelError } from "./llm";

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
  try {
    const work = await getProjectBuildWork(buildId);
    if (!work || work.build.status !== "running") return;
    const spec = appSpecSchema.parse(work.base.spec);
    const onStage = (stage: string) => setProjectBuildStage(buildId, stage);

    const result = work.build.kind === "create"
      ? await generateNewApp({ prompt: work.base.prompt, suggestion: work.base.suggestion ?? "", name: work.project.name, spec }, onStage)
      : await generateAppEdit({ request: work.build.request, originalPrompt: work.base.prompt, files: work.base.files ?? [], spec }, onStage);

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
    releaseSlot();
  }
}

/** Fire-and-forget: the request returns immediately and the client polls `projects.buildStatus`. */
export function enqueueCodeBuild(buildId: number) {
  void runCodeBuild(buildId);
}
