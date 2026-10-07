import { useSyncExternalStore } from "react";
import { trpc } from "@/lib/trpc";
import { DEFAULT_MODEL_CHOICE, MODEL_CHOICES, creditsForChoice, isModelChoiceId, type ModelChoiceId, type ModelTier } from "@shared/aiModels";

const STORAGE_KEY = "amplify.modelChoice";

export type ModelChoiceOption = {
  id: ModelChoiceId;
  label: string;
  maker: string;
  tagline: string;
  speed: string;
  tier: ModelTier;
  recommended: boolean;
  credits: number;
  available: boolean;
};

/** Shown until the server list loads; the server re-validates every choice anyway. */
const FALLBACK_OPTIONS: ModelChoiceOption[] = MODEL_CHOICES.map(choice => ({
  id: choice.id,
  label: choice.label,
  maker: choice.maker,
  tagline: choice.tagline,
  speed: choice.speed,
  tier: choice.tier,
  recommended: Boolean(choice.recommended),
  credits: creditsForChoice(choice.id),
  available: true,
}));

const listeners = new Set<() => void>();
let current: ModelChoiceId | null = null;

function readStored(): ModelChoiceId {
  try {
    const value = window.localStorage.getItem(STORAGE_KEY);
    return isModelChoiceId(value) ? value : DEFAULT_MODEL_CHOICE;
  } catch {
    return DEFAULT_MODEL_CHOICE;
  }
}

function getSnapshot(): ModelChoiceId {
  if (current === null) current = readStored();
  return current;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key !== STORAGE_KEY) return;
    current = readStored();
    listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

export function setModelChoice(id: ModelChoiceId) {
  current = id;
  try {
    window.localStorage.setItem(STORAGE_KEY, id);
  } catch {
    // Private mode: the choice still applies for this page view.
  }
  listeners.forEach(listener => listener());
}

/** The user's code generation model, shared by every picker on the page and remembered in the browser. */
export function useModelChoice() {
  const stored = useSyncExternalStore(subscribe, getSnapshot, () => DEFAULT_MODEL_CHOICE);
  const list = trpc.ai.modelChoices.useQuery(undefined, { staleTime: 5 * 60_000, refetchOnWindowFocus: false });
  const options: ModelChoiceOption[] = list.data ?? FALLBACK_OPTIONS;
  const storedOption = options.find(option => option.id === stored);
  // A model that is unavailable right now (e.g. OpenRouter is off) falls back to the automatic choice.
  const option = storedOption?.available ? storedOption : options.find(item => item.id === DEFAULT_MODEL_CHOICE) ?? FALLBACK_OPTIONS[0];
  return { choice: option.id, option, options, credits: option.credits, setChoice: setModelChoice };
}
