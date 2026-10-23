import { BUILD_COST_CREDITS } from "./const";

/**
 * User-selectable code generation models. Planning (suggestions, architect) always uses the fast
 * default chain; this choice only steers code builds and prompt edits.
 *
 * Pricing has two tiers so the ledger stays simple: standard builds cost BUILD_COST_CREDITS and
 * premium builds add PREMIUM_SURCHARGE_CREDITS. If a premium model fails and a fallback model
 * finishes the build, the surcharge is refunded.
 */
export const PREMIUM_SURCHARGE_CREDITS = BUILD_COST_CREDITS;

export const MODEL_CHOICE_IDS = ["auto", "gemini-flash", "gpt-terra", "deepseek-flash", "claude-sonnet", "gpt-52", "kimi-k3", "kimi-k31-pro"] as const;
export type ModelChoiceId = (typeof MODEL_CHOICE_IDS)[number];
export type ModelTier = "standard" | "premium";

export type ModelChoice = {
  id: ModelChoiceId;
  label: string;
  maker: string;
  tagline: string;
  speed: string;
  tier: ModelTier;
  /** Provider model reference used by the code generator; null means the default chain. */
  modelRef: string | null;
  recommended?: boolean;
};

export const MODEL_CHOICES: readonly ModelChoice[] = [
  {
    id: "auto",
    label: "Sjálfvirkt",
    maker: "Amplify velur",
    tagline: "Besta tiltæka líkanið hverju sinni og sjálfvirk varaleið ef eitt svarar ekki.",
    speed: "1–3 mín.",
    tier: "standard",
    modelRef: null,
    recommended: true,
  },
  {
    id: "gemini-flash",
    label: "Gemini 3.8 Flash",
    maker: "Google",
    tagline: "Sterkasta hönnunin: eigin teikningar, ríkulegar og vandaðar síður.",
    speed: "2–3 mín.",
    tier: "standard",
    modelRef: "openrouter:google/gemini-3.8-flash",
  },
  {
    id: "gpt-terra",
    label: "GPT-5.6 Terra",
    maker: "OpenAI",
    tagline: "Fágað og hnitmiðað: stílhreinar síður með sterkri leturfræði.",
    speed: "1–2 mín.",
    tier: "standard",
    modelRef: "openrouter:openai/gpt-5.6-terra",
  },
  {
    id: "deepseek-flash",
    label: "DeepSeek V4.1 Flash",
    maker: "DeepSeek",
    tagline: "Hraðast: traustar og heilar síður á um einni og hálfri mínútu.",
    speed: "1–2 mín.",
    tier: "standard",
    modelRef: "openrouter:deepseek/deepseek-v4.1-flash",
  },
  {
    id: "claude-sonnet",
    label: "Claude Sonnet 5.5",
    maker: "Anthropic",
    tagline: "Heildstæðast: flestir kaflar og síður, fyrir stærri vefi og öpp.",
    speed: "3–4 mín.",
    tier: "premium",
    modelRef: "openrouter:anthropic/claude-sonnet-5.5",
  },
  {
    id: "gpt-52",
    label: "GPT-5.2",
    maker: "OpenAI",
    tagline: "Nýjasta flaggskip OpenAI: skarpur kóði og traust, stöðug niðurstaða.",
    speed: "2–4 mín.",
    tier: "premium",
    modelRef: "openrouter:openai/gpt-5.2",
  },
  {
    id: "kimi-k3",
    label: "Kimi K3",
    maker: "Moonshot",
    tagline: "Risastórt samhengi (1M tóken) og sterk rökhugsun fyrir stór verkefni.",
    speed: "2–4 mín.",
    tier: "premium",
    modelRef: "openrouter:moonshotai/kimi-k3",
  },
  {
    id: "kimi-k31-pro",
    label: "Kimi K3.1 Pro",
    maker: "Moonshot",
    tagline: "Nýjasta Kimi: 1M tóken samhengi, sterkt í leikjakóða og stórum verkefnum.",
    speed: "3–5 mín.",
    tier: "premium",
    modelRef: "openrouter:moonshotai/kimi-k3.1-pro",
  },
];

export const DEFAULT_MODEL_CHOICE: ModelChoiceId = "auto";

export function isModelChoiceId(value: unknown): value is ModelChoiceId {
  return typeof value === "string" && (MODEL_CHOICE_IDS as readonly string[]).includes(value);
}

export function getModelChoice(id: string | null | undefined): ModelChoice {
  return MODEL_CHOICES.find(choice => choice.id === id) ?? MODEL_CHOICES[0];
}

export function creditsForTier(tier: ModelTier) {
  return tier === "premium" ? BUILD_COST_CREDITS + PREMIUM_SURCHARGE_CREDITS : BUILD_COST_CREDITS;
}

export function creditsForChoice(id: string | null | undefined) {
  return creditsForTier(getModelChoice(id).tier);
}

export function isPremiumChoice(id: string | null | undefined) {
  return getModelChoice(id).tier === "premium";
}

/** True when the model that actually produced a build belongs to the premium tier. */
export function isPremiumModelRef(modelRef: string | null | undefined) {
  return Boolean(modelRef) && MODEL_CHOICES.some(choice => choice.tier === "premium" && choice.modelRef === modelRef);
}

/**
 * Credits to return when a premium model was chosen but another model finished the build
 * (fallback): the premium surcharge, never more than what was actually charged.
 */
export function premiumSurchargeRefund(modelChoice: string | null | undefined, creditsCharged: number, actualModelRef: string | null | undefined) {
  if (!isPremiumChoice(modelChoice) || isPremiumModelRef(actualModelRef)) return 0;
  return creditsCharged >= PREMIUM_SURCHARGE_CREDITS ? PREMIUM_SURCHARGE_CREDITS : 0;
}
