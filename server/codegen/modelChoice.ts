import { creditsForChoice, getModelChoice, MODEL_CHOICES, type ModelChoiceId } from "../../shared/aiModels";
import { providerOf, resolveCodegenModels } from "./llm";

const MAX_CHAIN_LENGTH = 4;

export class ModelChoiceUnavailableError extends Error {
  constructor() {
    super("Þetta líkan er ekki í boði eins og er. Veldu „Sjálfvirkt“ eða annað líkan.");
    this.name = "ModelChoiceUnavailableError";
  }
}

export function isModelChoiceAvailable(id: ModelChoiceId, env: NodeJS.ProcessEnv = process.env) {
  const choice = getModelChoice(id);
  if (!choice.modelRef) return true;
  return providerOf(choice.modelRef) !== "openrouter" || Boolean(env.OPENROUTER_API_KEY?.trim());
}

export function assertModelChoiceAvailable(id: ModelChoiceId, env: NodeJS.ProcessEnv = process.env) {
  if (!isModelChoiceAvailable(id, env)) throw new ModelChoiceUnavailableError();
}

/** Public catalog for the picker. Provider references stay on the server. */
export function listModelChoices(env: NodeJS.ProcessEnv = process.env) {
  return MODEL_CHOICES.map(choice => ({
    id: choice.id,
    label: choice.label,
    maker: choice.maker,
    tagline: choice.tagline,
    speed: choice.speed,
    tier: choice.tier,
    recommended: Boolean(choice.recommended),
    credits: creditsForChoice(choice.id),
    available: isModelChoiceAvailable(choice.id, env),
  }));
}

/**
 * Model chain for one build: the chosen model first, then the default chain as fallback.
 * "auto", a missing choice or an unavailable model use the default chain unchanged.
 */
export function resolveModelsForChoice(id: string | null | undefined, env: NodeJS.ProcessEnv = process.env): string[] {
  const chain = resolveCodegenModels(env);
  const choice = getModelChoice(id);
  if (!choice.modelRef || !isModelChoiceAvailable(choice.id, env)) return chain;
  return [choice.modelRef, ...chain.filter(model => model !== choice.modelRef)].slice(0, MAX_CHAIN_LENGTH);
}
