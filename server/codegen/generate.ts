import type { GameArtPlan } from "../../shared/gameArt";
import { decodeSelectionRequest, describeSelection } from "../../shared/elementSelection";
import { effectiveAccess } from "../../shared/appAccess";
import type { AppSpec } from "../../shared/appSpec";
import { checkSubmitContract } from "./contract";
import { resolveDesign, type EffectiveDesign } from "../../shared/designSkills";
import { runtimeFont } from "../../shared/runtimeFonts";
import type { SupportedLocale, SupportedMarket } from "../../shared/locales";
import { compileProject } from "./compile";
import { enforceTemplate, templateFor } from "./templates";
import { CodeEditApplyError, CodeOutputError, mergeFiles, parseCodeOutput, type CodeFile } from "./files";
import { resolveModelsForChoice } from "./modelChoice";
import { buildPolishPrompt, buildStagePrompt, isComplexGameBuild, mergePolishFiles, mergeStageFiles, planGameStages, requiredGameSystems, systemsCompliance } from "./staged";
import { callCodegenModel, CodegenModelError, modelLabel, providerOf, resolveCodegenModels } from "./llm";
import {
  buildCreatePrompt,
  buildEditPrompt,
  buildFixPrompt,
  CODEGEN_EDIT_RULES,
  CODEGEN_SYSTEM_PROMPT,
  codegenSystemPrompt,
  type CodegenAsset,
  type CodegenEntity,
  type CodegenTheme,
} from "./prompt";

export type CodegenStage = "generating" | "compiling" | "fixing";

export type CodegenResult = {
  files: CodeFile[];
  bundle: string;
  css: string;
  plan: string;
  model: string;
  /** Phase 71: suggested next prompts for the builder chat. */
  next?: string[];
};

export type CodegenContext = {
  theme: CodegenTheme;
  design: EffectiveDesign;
  entities: CodegenEntity[];
  assets: CodegenAsset[];
  locale: SupportedLocale;
  market: SupportedMarket;
  /** Phase 42: game contract (three + @amplify/game) and game prompt rules. */
  game: boolean;
  /** Phase 76: zones/characters/key art from the game art planner. */
  gameArt?: GameArtPlan;
};

type Deps = {
  callModel: typeof callCodegenModel;
  compile: typeof compileProject;
  /** Ordered model chain; defaults to the environment-resolved chain for each build. */
  models?: string[];
  /** Streamed reply so far (OpenRouter only), for live progress in the builder. */
  onText?: (text: string, context: { step: "generate" | "fix"; model: string }) => void;
};

/** Phase 79: which engine the game runs on (3D unless the art plan says 2D). */
export function gameDimension(context: Pick<CodegenContext, "gameArt">): "2d" | "3d" {
  return context.gameArt?.dimension === "2d" ? "2d" : "3d";
}

const defaultDeps: Deps = { callModel: callCodegenModel, compile: compileProject };

/** Design skill, data model and Visual Kit images that the generated code must respect. */
export function codegenContextFromSpec(spec: AppSpec): CodegenContext {
  const design = resolveDesign(spec);
  return {
    theme: {
      name: design.name,
      background: design.tokens.background,
      surface: design.tokens.surface,
      text: design.tokens.text,
      muted: design.tokens.muted,
      accent: design.tokens.accent,
      displayFont: runtimeFont(design.fonts.display)?.category === "serif" ? "serif" : "sans",
    },
    design,
    entities: spec.entities.map(entity => ({
      id: entity.id,
      label: entity.label,
      access: effectiveAccess(entity, spec),
      fields: entity.fields.map(field => ({
        id: field.id,
        label: field.label,
        type: field.type,
        required: field.required,
        ...(field.options?.length ? { options: field.options.map(option => ({ label: option.label, value: option.value })) } : {}),
      })),
    })),
    assets: spec.visualKit.assets
      .filter(asset => asset.src && !asset.archived && asset.src.startsWith("/manus-storage/"))
      // Phase 79: the latest 12 assets, plus every 2D sprite (a 2D game needs all of them).
      .filter((asset, index, list) => asset.kind === "sprite" || index >= list.length - 12)
      .map(asset => ({ url: asset.src as string, label: asset.label, alt: asset.alt, usage: asset.usage, textSafe: asset.crop.textSafe, ...(asset.kind === "model" || asset.kind === "texture" || asset.kind === "sprite" ? { kind: asset.kind } : {}), ...(asset.spriteKind ? { spriteKind: asset.spriteKind } : {}), ...(asset.importedKind ? { imported: asset.importedKind } : {}), ...(asset.credit ? { credit: { author: asset.credit.author, license: asset.credit.license, licenseUrl: asset.credit.licenseUrl, sourceUrl: asset.credit.sourceUrl } } : {}), ...(asset.clips?.length ? { clips: asset.clips } : {}), ...(asset.atlasSrc && asset.atlasMeta ? { atlas: { sheet: asset.atlasSrc, meta: asset.atlasMeta } } : {}) })),
    locale: spec.designSystem.locale,
    market: spec.designSystem.market,
    game: spec.designSystem.game === true,
    ...(spec.designSystem.gameArt ? { gameArt: spec.designSystem.gameArt } : {}),
  };
}

function hasChanges(parsed: ReturnType<typeof parseCodeOutput>) {
  return parsed.files.length > 0 || (parsed.edits?.length ?? 0) > 0 || parsed.deletes.length > 0;
}

/** Phase 97b: benchmark builds hit the 40k-token output cap in single stages; keep every stage bounded. */
export const STAGE_SIZE_BUDGET = "STÆRÐARMÖRK: hver skrá í þessum áfanga að hámarki ~600 línur og áfanginn allur undir ~1.200 línum. Þjappaðu gögnum (borð, bylgjur, óvinir) í stuttar töflur eða föll; skrifaðu aldrei sama kóðann tvisvar.";
function describeFailure(error: unknown) {
  if (error instanceof CodeOutputError || error instanceof CodegenModelError) return error.message;
  return error instanceof Error ? error.message.slice(0, 200) : "Óþekkt villa.";
}

/**
 * Runs one model attempt: generate → validate → compile → (one fix round) → compile.
 * Throws CodeOutputError/CodegenModelError on failure so the caller can try the fallback model.
 */
async function attempt(
  model: string,
  request: { system: string; user: string; base: CodeFile[]; originalPrompt: string; context: CodegenContext; images?: string[] },
  onStage: (stage: CodegenStage) => Promise<void> | void,
  deps: Deps,
): Promise<CodegenResult> {
  await onStage("generating");
  const reply = await deps.callModel({
    model,
    system: request.system,
    user: request.user,
    ...(request.images?.length ? { images: request.images } : {}),
    onText: deps.onText ? text => deps.onText?.(text, { step: "generate", model }) : undefined,
  });
  let parsed = parseCodeOutput(reply.text);
  if (!hasChanges(parsed)) throw new CodeOutputError("Líkanið skilaði engum skrám.");
  let files: CodeFile[];
  try {
    files = mergeFiles(request.base, parsed);
  } catch (error) {
    // Phase 70: a search block that does not match is recoverable — ask once for the whole file(s).
    if (!(error instanceof CodeEditApplyError)) throw error;
    await onStage("generating");
    const retry = await deps.callModel({
      model,
      system: request.system,
      user: `${request.user}\n\nLAGFÆRING: ${error.message} Skilaðu sömu breytingum aftur, en skrifaðu ${error.path} í heild sinni með <file path="${error.path}"> (ekki <edit>). Aðrar <edit> blokkir mega standa ef leitartexti þeirra er orðrétt úr núverandi skrá.`,
      onText: deps.onText ? text => deps.onText?.(text, { step: "generate", model }) : undefined,
    });
    parsed = parseCodeOutput(retry.text);
    if (!hasChanges(parsed)) throw new CodeOutputError("Líkanið skilaði engum skrám.");
    files = mergeFiles(request.base, parsed);
  }
  const compiledResult = await compileAndFix(model, files, request, onStage, deps);
  return { files: compiledResult.files, bundle: compiledResult.bundle, css: compiledResult.css, plan: parsed.plan, model, next: parsed.next ?? [] };
}

/** Compile + one fix round, shared by single-shot and staged builds. */
async function compileAndFix(
  model: string,
  initialFiles: CodeFile[],
  request: { originalPrompt: string; context: CodegenContext },
  onStage: (stage: CodegenStage) => Promise<void> | void,
  deps: Deps,
): Promise<{ files: CodeFile[]; bundle: string; css: string }> {
  let files = initialFiles;
  await onStage("compiling");
  let compiled = await deps.compile(files);
  const contractIssues = checkSubmitContract(files, request.context.entities);
  if (!compiled.ok || contractIssues.length) {
    await onStage("fixing");
    const fixUser = buildEditPrompt({
      request: buildFixPrompt([...(compiled.ok ? [] : compiled.errors), ...contractIssues]),
      originalPrompt: request.originalPrompt,
      files,
      theme: request.context.theme,
      design: request.context.design,
      entities: request.context.entities,
      assets: request.context.assets,
      locale: request.context.locale,
      market: request.context.market,
      game: request.context.game,
      gameDimension: gameDimension(request.context),
    });
    let fixed = false;
    let fixReason = "";
    // The fix round is the only unguarded model call in the pipeline: one dropped stream
    // used to fail the whole build with the generic "server error" message. Retry once.
    for (let tryIndex = 0; tryIndex < 2 && !fixed; tryIndex += 1) {
      // Phase 66: heartbeat per attempt — two silent non-streaming fix calls could exceed
      // BUILD_STALE_MS and get a healthy build swept, refunded and its result discarded.
      if (tryIndex > 0) await onStage("fixing");
      try {
        const fixReply = await deps.callModel({
          model,
          system: `${codegenSystemPrompt(request.context.game, gameDimension(request.context))}\n${CODEGEN_EDIT_RULES}`,
          user: tryIndex === 0 ? fixUser : `${fixUser}\n\nLAGFÆRING: síðasta tilraun brást (${fixReason}). Skilaðu NÁKVÆMlega sömu skrám aftur, lagfærðum.`,
          onText: deps.onText ? text => deps.onText?.(text, { step: "fix", model }) : undefined,
        });
        files = mergeFiles(files, parseCodeOutput(fixReply.text));
        fixed = true;
      } catch (error) {
        fixReason = error instanceof Error ? error.message.slice(0, 160) : "óþekkt";
        if (error instanceof CodeEditApplyError) fixReason += ` — skrifaðu ${error.path} í heild sinni með <file>`;
        if (error instanceof CodegenModelError && !error.retryable) throw error;
      }
    }
    if (!fixed) throw new CodeOutputError(`Lagfæringin brást (${fixReason})`);
    await onStage("compiling");
    compiled = await deps.compile(files);
    if (!compiled.ok) throw new CodeOutputError(`Kóðinn þýddist ekki eftir lagfæringu: ${compiled.errors[0] ?? "óþekkt villa"}`);
    const remaining = checkSubmitContract(files, request.context.entities);
    if (remaining.length) throw new CodeOutputError(`Form passa ekki við gagnalíkanið eftir lagfæringu: ${remaining[0]}`);
  }
  return { files, bundle: compiled.bundle, css: compiled.css };
}

async function runWithFallback(
  request: Parameters<typeof attempt>[1],
  onStage: (stage: CodegenStage) => Promise<void> | void,
  deps: Deps,
) {
  const failures: string[] = [];
  const models = deps.models ?? resolveCodegenModels();
  const downProviders = new Set<string>();
  let fatal: CodegenModelError | null = null;
  let providerIssue: CodegenModelError | null = null;
  for (const model of models) {
    if (downProviders.has(providerOf(model))) continue;
    try {
      return await attempt(model, request, onStage, deps);
    } catch (error) {
      if (error instanceof CodegenModelError && (error.providerDown || !error.retryable)) {
        downProviders.add(providerOf(model));
        if (error.issue) providerIssue = error;
        if (!error.retryable) fatal = error;
      }
      const reason = describeFailure(error);
      failures.push(`${modelLabel(model)}: ${reason}`);
      console.warn(`[Codegen] ${model} failed: ${reason}`);
    }
  }
  // A fatal error (e.g. exhausted Manus quota) is surfaced as-is when no other provider succeeded.
  if (fatal) throw providerIssue ?? fatal;
  if (providerIssue) throw providerIssue;
  throw new CodeOutputError(failures.join(" | ").slice(0, 600));
}

export async function generateNewApp(
  input: { prompt: string; suggestion: string; name: string; spec: AppSpec; source?: string },
  onStage: (stage: CodegenStage) => Promise<void> | void = () => undefined,
  deps: Deps = defaultDeps,
) {
  const context = codegenContextFromSpec(input.spec);
  // Phase 47 (Áfangi E): complex game specs are built in deterministic stages — each stage is
  // a separate model call that receives the earlier files as a binding contract.
  const template = !input.source && context.game && gameDimension(context) === "2d" ? templateFor(`${input.prompt}\n${input.suggestion}`) : null;
  // A template game keeps its locked core and is written in one pass; only free-form complex games use stages.
  if (!input.source && !template && isComplexGameBuild(input.prompt, context.game)) {
    return generateStagedGame(input, context, onStage, deps);
  }
  // Template builds (Phase: templates): a locked, tested core is seeded into the project and restored if the model touches it.
  const result = await runWithFallback({
    system: codegenSystemPrompt(context.game, gameDimension(context)),
    user: `${buildCreatePrompt({ prompt: input.prompt, suggestion: input.suggestion, name: input.name, ...context, ...(input.source ? { source: input.source } : {}), game: context.game })}${template ? `\n\n${template.guidance}` : ""}`,
    base: template ? template.locked : [],
    originalPrompt: input.prompt,
    context,
  }, onStage, deps);
  if (!template) return result;
  const enforced = enforceTemplate(result.files, template);
  if (!enforced.restored.length) return result;
  try {
    const compiled = await deps.compile(enforced.files);
    if (!compiled.ok) return result;
    console.log(`[Codegen] template ${template.id}: restored ${enforced.restored.join(", ")}`);
    return { ...result, files: enforced.files, bundle: compiled.bundle, css: compiled.css };
  } catch {
    return result;
  }
}

export async function generateAppEdit(
  input: { request: string; originalPrompt: string; files: CodeFile[]; spec: AppSpec; images?: string[] },
  onStage: (stage: CodegenStage) => Promise<void> | void = () => undefined,
  deps: Deps = defaultDeps,
) {
  const context = codegenContextFromSpec(input.spec);
  // Phase 70: "Velja hluta" — resolve the picked element against the files being edited.
  const decoded = decodeSelectionRequest(input.request);
  const request = decoded.selection ? `${decoded.text}\n\n${describeSelection(decoded.selection, input.files)}` : decoded.text;
  return runWithFallback({
    system: `${codegenSystemPrompt(context.game, gameDimension(context))}\n${CODEGEN_EDIT_RULES}`,
    user: buildEditPrompt({ request, originalPrompt: input.originalPrompt, files: input.files, theme: context.theme, design: context.design, entities: context.entities, assets: context.assets, locale: context.locale, market: context.market, game: context.game, gameDimension: gameDimension(context) }),
    base: input.files,
    originalPrompt: input.originalPrompt,
    context,
    ...(input.images?.length ? { images: input.images } : {}),
  }, onStage, deps);
}

/** Request text for an automatic runtime-error fix. */
export function buildRuntimeFixRequest(message: string, stack?: string) {
  const cleanMessage = message.replace(/\s+/g, " ").slice(0, 400);
  const cleanStack = (stack ?? "").split("\n").slice(0, 6).join("\n").slice(0, 800);
  return `Appið hrundi í keyrslu með villunni: „${cleanMessage}“.${cleanStack ? `\nStack:\n${cleanStack}` : ""}\nFinndu orsökina og lagaðu hana án þess að breyta hönnun eða efni að óþörfu.`;
}

/**
 * Phase 54: a free visual-quality fix (the vision review found the build deviating from the
 * brief). Same bounded budget as runtime fixes; framed as deviation correction, not a crash.
 */
/** Phase 75: every visual fix request starts with this sentence (see buildVisualFixRequest). */
export const VISUAL_FIX_PREFIX = "Sjónræn endurskoðun (vision-líkan)";
export function isVisualFixRequest(request: string) {
  return request.startsWith(VISUAL_FIX_PREFIX);
}
/**
 * Phase 75: the second, deliberately different attempt of a website design fix. Same critique,
 * but the model is asked for a bolder interpretation so the two candidates actually differ.
 */
export function alternateVisualFixRequest(request: string) {
  return `${request}\n\nÖNNUR TILLAGA: Þetta er seinni af tveimur samhliða tillögum sem verða bornar saman á skjámynd. Farðu markvisst aðra leið en augljósasta lagfæringin — endurhugsaðu uppbyggingu, hlutföll og leturstigveldi þeirra kafla sem gagnrýnin snýr að (áræðnari, ritstjórnarlegri útfærsla samkvæmt stefnunni), en haltu öllu efni, síðum, leiðum, gögnum og formum óbreyttum.`;
}
/** Phase 75: model chain for the alternate attempt — start from the second model when there is one. */
export function alternateModelChain(models: string[]) {
  return models.length > 1 ? [...models.slice(1), models[0]!] : models;
}
export function buildVisualFixRequest(critique: string) {
  const clean = critique.replace(/\s+\n/g, "\n").slice(0, 2600);
  return `Sjónræn endurskoðun (vision-líkan) berð saman lifandi mynd af verkefninu við upphaflega bréfið og fann þessar ósamsvörun. Lagaðu þær nákvæmlega án þess að breyta öðru sem virkar:\n${clean}`;
}

/**
 * Staged game build (Phase 47): core contract → world → gameplay, one model call per stage.
 * Stages run on the model chain head; a stage that fails structurally retries once with a
 * correction note, then the next model in the chain takes over that stage. The merged project
 * goes through the shared compile+fix round at the end.
 */
export async function generateStagedGame(
  input: { prompt: string; suggestion: string; name: string; spec: AppSpec },
  context: CodegenContext,
  onStage: (stage: CodegenStage) => Promise<void> | void = () => undefined,
  deps: Deps = defaultDeps,
): Promise<CodegenResult> {
  const stages = planGameStages(gameDimension(context));
  // Phase 61: the staged default chain leads with the strongest codegen model — flash-class
  // models are below the expected game-quality bar (the fast chain stays as fallback).
  const models = deps.models ?? resolveModelsForChoice(null, process.env, true);
  if (!models.length) throw new CodeOutputError("Engin kóðagerðarlíkön eru uppsett.");
  let files: CodeFile[] = [];
  const plans: string[] = [];
  const usedModels: string[] = [];
  let lastModel = models[0];

  const runStage = async (stage: (typeof stages)[number], index: number, prior: CodeFile[]) => {
    const user = buildStagePrompt({
      prompt: input.prompt,
      suggestion: input.suggestion,
      name: input.name,
      context,
      stage,
      index,
      total: stages.length,
      prior,
    });
    let stagePlan = "";
    let stageModel = models[0];
      let stageFiles: CodeFile[] | null = null;
      let lastReason = "";
      for (const model of models) {
        for (let retry = 0; retry < 2; retry += 1) {
          await onStage("generating");
          let reply;
          try {
            reply = await deps.callModel({
              model,
              system: codegenSystemPrompt(true, gameDimension(context)),
              user: retry === 0
                ? `${user}\n\n${STAGE_SIZE_BUDGET}`
                : /úttak of langt/.test(lastReason)
                  // Phase 97b: a runaway answer burns ~40k tokens (≈10 min) — the retry must be half the size, not the same request again.
                  ? `${user}\n\n${STAGE_SIZE_BUDGET}\nLAGFÆRING: síðasta svar fór yfir hámarkslengd úttaks. Skrifaðu skrárnar ${stage.files.join(", ")} HELMINGI styttri: engar langar athugasemdir, engin löng gagnafylki (búðu til gögn með lykkjum/föllum), ekkert endurtekið.`
                  : `${user}\n\n${STAGE_SIZE_BUDGET}\nLAGFÆRING: síðasta tilraun skilaði ekki öllum skrám áfangans (${lastReason}). Skrifaðu NÁKVÆMILEGA skrárnar: ${stage.files.join(", ")}.`,
              onText: deps.onText ? text => deps.onText?.(text, { step: "generate", model }) : undefined,
            });
          } catch (error) {
            lastReason = describeFailure(error);
            if (error instanceof CodegenModelError && !error.retryable) break; // next model
            continue; // retry same stage once
          }
          try {
            const merged = mergeStageFiles(prior, stage, reply.text);
            if (merged.warnings.length) console.warn("[Staged]", merged.warnings.join(" "));
            stageFiles = merged.files;
            stagePlan = reply.text.match(/<plan>([\s\S]*?)<\/plan>/)?.[1]?.trim().slice(0, 300) ?? "";
            stageModel = model;
            break;
          } catch (error) {
            lastReason = error instanceof Error ? error.message.slice(0, 160) : "óþekkt";
          }
        }
        if (stageFiles) break;
        console.warn(`[Staged] ${model} failed stage ${stage.id}: ${lastReason}`);
      }
      if (!stageFiles) throw new CodeOutputError(`Áfangi „${stage.title}“ mistókst: ${lastReason}`.slice(0, 300));
    return { files: stageFiles, plan: stagePlan, model: stageModel };
  };
  // Phase 98: world/combat/audio only read the core contracts (types.ts), so they run in parallel
  // after core; gameplay wires everything together last. STAGED_PARALLEL=0 restores the serial order.
  const parallelIds = new Set(["world", "combat", "audio"]);
  const serial = process.env.STAGED_PARALLEL === "0";
  for (let index = 0; index < stages.length; ) {
    const group = serial || !parallelIds.has(stages[index].id) ? [index] : stages.map((stage, k) => ({ stage, k })).filter(({ stage, k }) => k >= index && parallelIds.has(stage.id)).map(({ k }) => k);
    const contiguous = group.filter((k, n) => k === index + n);
    const prior = files;
    const results = await Promise.all(contiguous.map(k => runStage(stages[k], k, prior)));
    if (results.length === 1) {
      files = results[0].files;
    } else {
      const merged = new Map(prior.map(file => [file.path, file]));
      for (const result of results) {
        for (const file of result.files) {
          const before = prior.find(old => old.path === file.path);
          if (!before || before.content !== file.content) merged.set(file.path, file);
        }
      }
      files = [...merged.values()];
    }
    for (const result of results) {
      plans.push(result.plan);
      usedModels.push(result.model);
      lastModel = result.model;
    }
    index += contiguous.length;
  }
  // Phase 59 — enforce @amplify/game systems: one bounded corrective stage re-wires the
  // combat/gameplay files when the brief demanded systems the model ignored.
  const required = requiredGameSystems(input.prompt, gameDimension(context));
  const missing = systemsCompliance(files, required);
  if (missing.length) {
    console.warn("[Staged] kerfis-samræmi vantar:", missing.join(", "));
    const correctivePaths = files.filter(f => f.path === "src/game/types.ts" || f.path === "src/game/combat.ts" || f.path === "src/game/GameView.tsx" || (missing.includes("createRenderKit") && f.path === "src/game/scene.ts")).map(f => f.path);
    const corrective = [
      buildCreatePrompt({
        prompt: input.prompt,
        suggestion: input.suggestion,
        name: input.name,
        theme: context.theme,
        design: context.design,
        entities: context.entities,
        assets: context.assets,
        locale: context.locale,
        market: context.market,
        game: true,
        ...(context.gameArt ? { gameArt: context.gameArt } : {}),
      }),
      "",
      "KERFIS-SAMRÆMI: þessir @amplify/game-kerfi vanta í kóðann sem áfangar skiluðu: " + missing.join(", ") + ".",
      "- ÞÚ INNLEIDUR EKKI kerfin sjálf/ur — importeraðu þau frá @amplify/game og tengdu rökfræðina þína á þau (bylgjur → createWaveManager, líkami/armor → createPlayerStats, vopn → createWeaponRig, style-rank → createStyleMeter, augments → createAugmentDeck, overdrive → createOverdrive, boss-fasar → createBossPhases, touch → createTouchControls, damage numbers → createDamageNumbers; renderer/ljós/himinn/þoka/post → createRenderKit úr \"@amplify/game/render\" með kit.render() og kit.followShadow(); vopnahreyfing → createViewmodelRig + applyViewmodel; veður → createWeather; pollar → createPuddles — öll úr \"@amplify/game/render\").",
      "- Eigin bylgjustjórnun/spawn-ítrun, health/armor-reikningur og style-rank inni í eigin kóða eru BÖNNUÐ — kerfin bera þau.",
      ...(missing.includes("createStage2D") ? ["- 2D-leikur: createStage2D (og createPuppet, drawParallax, createTilemap, createFx2D) koma úr \"@amplify/game/2d\" — teiknaðu heiminn í gegnum stage, ekki eigin canvas-uppsetningu."] : []),
      "- ÞESSAR SKRÁR ERU ÞEGAR SKRIFAÐAR (bindandi samningur):",
      correctivePaths.map(path => { const f = files.find(x => x.path === path)!; return `<contract-file path="${f.path}">\n${f.content}\n</contract-file>`; }).join("\n"),
      "- Skrifaðu NÁKVÆMlega þær skrár sem verða að breyta (skiptu út eigin innleiðingu fyrir kerfin) — heildar skrár, ekki brot.",
      "- <plan>-ið þitt lýsir samræmingar-áfanganum.",
    ].join("\n");
    for (const model of models) {
      await onStage("fixing");
      try {
        const reply = await deps.callModel({
          model,
          system: codegenSystemPrompt(true, gameDimension(context)),
          user: corrective,
          onText: deps.onText ? text => deps.onText?.(text, { step: "generate", model }) : undefined,
        });
        const merged = mergeStageFiles(files, { id: "gameplay", title: "Kerfis-samræmi", files: correctivePaths, focus: "" }, reply.text);
        files = merged.files;
        usedModels.push(model);
        lastModel = model;
        console.log("[Staged] kerfis-samræmi sett saman með", model);
        break;
      } catch (error) {
        console.warn(`[Staged] samræmis-úrbót mistókst með ${model}:`, error instanceof Error ? error.message.slice(0, 120) : error);
      }
    }
  }

  const compiled = await compileAndFix(lastModel, files, { originalPrompt: input.prompt, context }, onStage, deps);

  // Phase 61 — one bounded quality-polish pass: the model rewrites the files that fall below
  // the checklist, the merge keeps everything else, and a failed polish never breaks the build.
  let finalFiles = compiled.files;
  let finalBundle = compiled.bundle;
  let finalCss = compiled.css;
  await onStage("fixing");
  try {
    const polishUser = buildPolishPrompt({ prompt: input.prompt, suggestion: input.suggestion, name: input.name, context, files: compiled.files });
    const polishReply = await deps.callModel({
      model: lastModel,
      system: codegenSystemPrompt(true, gameDimension(context)),
      user: polishUser,
      onText: deps.onText ? text => deps.onText?.(text, { step: "generate", model: lastModel }) : undefined,
    });
    const merged = mergePolishFiles(compiled.files, polishReply.text);
    const polished = await deps.compile(merged.files);
    if (polished.ok) {
      finalFiles = merged.files;
      finalBundle = polished.bundle;
      finalCss = polished.css;
      plans.push("Gæðapússun framkvæmd.");
      console.log("[Staged] gæðapússun sett saman —", merged.files.length, "skrár");
    } else {
      console.warn("[Staged] pússun brót þýðingu — nýtur fyrri útgáfu:", polished.errors[0]?.slice(0, 120));
    }
  } catch (error) {
    console.warn("[Staged] gæðapússun Sleppt:", error instanceof Error ? error.message.slice(0, 120) : error);
  }

  return {
    files: finalFiles,
    bundle: finalBundle,
    css: finalCss,
    plan: plans.filter(Boolean).join(" — ") || "Áfangsbygging lokið.",
    model: usedModels.join(" + "),
  };
}
