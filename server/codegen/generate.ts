import type { AppSpec } from "../../shared/appSpec";
import { checkSubmitContract } from "./contract";
import { resolveDesign, type EffectiveDesign } from "../../shared/designSkills";
import { runtimeFont } from "../../shared/runtimeFonts";
import type { SupportedLocale, SupportedMarket } from "../../shared/locales";
import { compileProject } from "./compile";
import { CodeOutputError, mergeFiles, parseCodeOutput, type CodeFile } from "./files";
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
};

type Deps = {
  callModel: typeof callCodegenModel;
  compile: typeof compileProject;
  /** Ordered model chain; defaults to the environment-resolved chain for each build. */
  models?: string[];
  /** Streamed reply so far (OpenRouter only), for live progress in the builder. */
  onText?: (text: string, context: { step: "generate" | "fix"; model: string }) => void;
};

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
      .slice(-12)
      .map(asset => ({ url: asset.src as string, label: asset.label, alt: asset.alt, usage: asset.usage, textSafe: asset.crop.textSafe, ...(asset.kind === "model" ? { kind: "model" as const } : {}), ...(asset.importedKind ? { imported: asset.importedKind } : {}) })),
    locale: spec.designSystem.locale,
    market: spec.designSystem.market,
    game: spec.designSystem.game === true,
  };
}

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
  request: { system: string; user: string; base: CodeFile[]; originalPrompt: string; context: CodegenContext },
  onStage: (stage: CodegenStage) => Promise<void> | void,
  deps: Deps,
): Promise<CodegenResult> {
  await onStage("generating");
  const reply = await deps.callModel({
    model,
    system: request.system,
    user: request.user,
    onText: deps.onText ? text => deps.onText?.(text, { step: "generate", model }) : undefined,
  });
  const parsed = parseCodeOutput(reply.text);
  if (!parsed.files.length) throw new CodeOutputError("Líkanið skilaði engum skrám.");
  let files = mergeFiles(request.base, parsed);

  await onStage("compiling");
  let compiled = await deps.compile(files);
  const contractIssues = checkSubmitContract(files, request.context.entities);
  if (!compiled.ok || contractIssues.length) {
    await onStage("fixing");
    const fixReply = await deps.callModel({
      model,
      system: `${codegenSystemPrompt(request.context.game)}\n${CODEGEN_EDIT_RULES}`,
        user: buildEditPrompt({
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
        }),
      onText: deps.onText ? text => deps.onText?.(text, { step: "fix", model }) : undefined,
    });
    files = mergeFiles(files, parseCodeOutput(fixReply.text));
    await onStage("compiling");
    compiled = await deps.compile(files);
    if (!compiled.ok) throw new CodeOutputError(`Kóðinn þýddist ekki eftir lagfæringu: ${compiled.errors[0] ?? "óþekkt villa"}`);
    const remaining = checkSubmitContract(files, request.context.entities);
    if (remaining.length) throw new CodeOutputError(`Form passa ekki við gagnalíkanið eftir lagfæringu: ${remaining[0]}`);
  }
  return { files, bundle: compiled.bundle, css: compiled.css, plan: parsed.plan, model };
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
  return runWithFallback({
    system: codegenSystemPrompt(context.game),
    user: buildCreatePrompt({ prompt: input.prompt, suggestion: input.suggestion, name: input.name, ...context, ...(input.source ? { source: input.source } : {}), game: context.game }),
    base: [],
    originalPrompt: input.prompt,
    context,
  }, onStage, deps);
}

export async function generateAppEdit(
  input: { request: string; originalPrompt: string; files: CodeFile[]; spec: AppSpec },
  onStage: (stage: CodegenStage) => Promise<void> | void = () => undefined,
  deps: Deps = defaultDeps,
) {
  const context = codegenContextFromSpec(input.spec);
  return runWithFallback({
    system: `${codegenSystemPrompt(context.game)}\n${CODEGEN_EDIT_RULES}`,
    user: buildEditPrompt({ request: input.request, originalPrompt: input.originalPrompt, files: input.files, theme: context.theme, design: context.design, entities: context.entities, assets: context.assets, locale: context.locale, market: context.market, game: context.game }),
    base: input.files,
    originalPrompt: input.originalPrompt,
    context,
  }, onStage, deps);
}

/** Request text for an automatic runtime-error fix. */
export function buildRuntimeFixRequest(message: string, stack?: string) {
  const cleanMessage = message.replace(/\s+/g, " ").slice(0, 400);
  const cleanStack = (stack ?? "").split("\n").slice(0, 6).join("\n").slice(0, 800);
  return `Appið hrundi í keyrslu með villunni: „${cleanMessage}“.${cleanStack ? `\nStack:\n${cleanStack}` : ""}\nFinndu orsökina og lagaðu hana án þess að breyta hönnun eða efni að óþörfu.`;
}
