/**
 * Phase 49 — self-check decision engine. When a freshly built version throws a runtime error
 * in the preview frame, Amplify fixes it automatically instead of waiting for the user to
 * click „Laga villu“. Bounded: at most MAX_AUTO_FIX_ATTEMPTS per version, and only for
 * boot-time errors (within the window after mount) so late gameplay errors never fight the user.
 */

/** Errors reported within this window after the frame mounts count as boot errors. */
export const AUTO_FIX_WINDOW_MS = 45_000;
/** Hard cap on automatic fix attempts per version — after that, the manual button stays. */
export const MAX_AUTO_FIX_ATTEMPTS = 2;

export type AutoFixDecision =
  | { action: "auto-fix"; attempt: number }
  | { action: "manual"; reason: "forbidden" | "attempts-exhausted" | "late-error" };

export function decideAutoFix(input: {
  /** When the error arrived (epoch ms). */
  errorAt: number;
  /** When this version's frame mounted (epoch ms); 0/unknown → treat as stale. */
  mountedAt: number;
  /** Auto-fix attempts already used for this version. */
  attempts: number;
  /** Whether fixing is allowed right now (edit rights, no build running, current version). */
  canFix: boolean;
  now?: number;
}): AutoFixDecision {
  if (!input.canFix) return { action: "manual", reason: "forbidden" };
  if (input.attempts >= MAX_AUTO_FIX_ATTEMPTS) return { action: "manual", reason: "attempts-exhausted" };
  if (!input.mountedAt || input.errorAt - input.mountedAt > AUTO_FIX_WINDOW_MS) return { action: "manual", reason: "late-error" };
  return { action: "auto-fix", attempt: input.attempts + 1 };
}

/** Icelandic UI notice shown while the automatic fix runs. */
export const AUTO_FIX_NOTICE = "Sjálfskoðun fann keyrsluvillu — Amplify lagar hana sjálfkrafa…";
