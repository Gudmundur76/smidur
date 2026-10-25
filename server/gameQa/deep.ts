/**
 * Phase 132 — deeper playtest checks. Pure analysis; the browser steps live in playtest.ts.
 *
 *   restart   the bot dies on purpose (or waits for game over), presses Try again and checks that the run
 *             really restarts with a reset player (the FÚÞARK "restart with 0 HP" case)
 *   goal      the score passes a goal the screen shows, but no level-complete screen appears (Rune Cascade)
 *   progress  after a complete screen, the "next" control must lead somewhere
 *   pause     Escape/P pauses, and pressing it again resumes
 *   touch     joystick / on-screen buttons / drags on a phone must move the player
 *
 * Findings are English imperative sentences because they go straight into an edit prompt.
 * `hard` = a player hits it at once; `issues` = polish round; `facts` = lines for the reviewer.
 */
import { detectGenre } from "../../shared/gameGenres";
import { templateFor } from "../codegen/templates";
import type { QaSample } from "./gameplay";

export type DeepReport = { hard: string[]; issues: string[]; facts: string[] };

export const COMPLETE_TEXT = /\b(level (complete|cleared)|stage (clear|complete)|you win|you won|victory|well done|complete!?|cleared|next level|great job|all levels)\b/i;
export const OVER_TEXT = /\b(game over|you died|you lose|you lost|wasted|crashed|defeat(ed)?|try again|run over|final score|out of moves|no moves left|time'?s up)\b/i;
export const RETRY_RE = /^(try again|play again|restart|retry|again|new run|new game|rematch|respawn|revive|one more|go again|run again|start again|replay|continue)\b/i;
export const NEXT_RE = /^(next|next level|continue|next stage|keep going|proceed|go on|play next)\b/i;

export function emptyDeep(): DeepReport {
  return { hard: [], issues: [], facts: [] };
}

// ---------------------------------------------------------------- restart
export type RestartProbe = {
  /** The bot saw the game end (state over / alive=false / game-over text) within the wait window. */
  ended: boolean;
  /** Visible control labels on the end screen. */
  buttons: string[];
  /** A retry-like control was found and pressed. */
  pressed: boolean;
  /** Telemetry just after the press (about 0.8 s) and after 3 s with no input. */
  soon: QaSample | null;
  later: QaSample | null;
  /** Telemetry of the first playing sample of the original run, for the health baseline. */
  firstPlaying: QaSample | null;
  /** Page text 3 s after the press. */
  textLater: string;
};

export function analyzeRestart(p: RestartProbe): DeepReport {
  const out = emptyDeep();
  if (!p.ended) {
    out.facts.push("restart probe: the game did not end during the extra idle wait, so Try again was not tested");
    return out;
  }
  if (p.buttons.length === 0) {
    out.hard.push("The game-over screen has no visible button. Add a Try again / Play again button (a real <button>) that restarts the run, reachable by mouse, keyboard (Enter/Space) and touch.");
    return out;
  }
  if (!p.pressed) {
    out.issues.push(`The game-over screen shows ${p.buttons.slice(0, 3).map(b => `"${b}"`).join(", ")} but no clear "Try again" button; add one so a player can restart in one tap.`);
    return out;
  }
  const states = [p.soon?.state, p.later?.state];
  const restarted = states.includes("playing") || p.later?.alive === true || p.soon?.alive === true;
  if (p.soon || p.later) {
    if (!restarted && (p.later?.state === "over" || p.later?.alive === false)) {
      out.hard.push("Pressing Try again did not restart the run: the game still reported game over / dead 3 s later. Reset every piece of run state (state, alive, health, enemies, score, timers) in one restart() function and call it from the button.");
    }
  } else if (OVER_TEXT.test(p.textLater) && !/\b(wave|night|level|score)\s*\d/i.test(p.textLater)) {
    out.hard.push("Pressing Try again left the game-over screen on display; the button must restart the run.");
  }
  // Health after restart must be back to the start of the first run.
  const base = p.firstPlaying?.health;
  for (const s of [p.soon, p.later]) {
    if (s && typeof s.health === "number" && typeof base === "number" && base > 0 && s.health < base * 0.5 && s.alive !== false) {
      out.hard.push(`After Try again the player's health was ${Math.round(s.health * 100) / 100} (the first run started at ${Math.round(base * 100) / 100}). Reset health to full, clear enemies and projectiles, and give a short spawn grace (3–5 s) when a run restarts.`);
      break;
    }
  }
  // Dying again within ~3 s of a restart with no input at all.
  if (p.later && (p.later.state === "over" || p.later.alive === false) && restarted === false) {
    // already reported above
  } else if (p.soon && p.soon.alive === true && p.later && p.later.alive === false) {
    out.issues.push("The player died within 3 seconds of pressing Try again without any input; start every restart with a spawn grace period and cleared enemies.");
  }
  out.facts.push(`restart probe: Try again pressed, state after 0.8 s = ${p.soon?.state ?? "n/a"}, after 3 s = ${p.later?.state ?? "n/a"}, health ${p.soon?.health ?? "n/a"} → ${p.later?.health ?? "n/a"} (first run ${base ?? "n/a"})`);
  return out;
}

// ------------------------------------------------------------------- goal
export type GoalProbe = {
  samples: QaSample[];
  /** Page text at the end of play and 2.5 s later. */
  textEnd: string;
  textLater: string;
  /** Telemetry state after the extra wait. */
  stateLater?: QaSample["state"];
};

function toNumber(raw: string) {
  const n = Number(raw.replace(/[,\s]/g, "").replace(/\.(?=\d{3}\b)/g, ""));
  return Number.isFinite(n) ? n : null;
}

/** Finds a numeric goal on screen: "Goal 900", "Target: 1,700", "340 / 900", "score 120 of 900". */
export function findGoal(text: string): { goal: number; shown: number | null } | null {
  const t = text.replace(/\s+/g, " ");
  const ratio = t.match(/\b(?:score|points?|goal|progress)\D{0,14}(\d[\d,]*)\s*(?:\/|of|out of)\s*(\d[\d,]*)/i);
  if (ratio) {
    const shown = toNumber(ratio[1]);
    const goal = toNumber(ratio[2]);
    if (goal && goal >= 10) return { goal, shown };
  }
  const goal = t.match(/\b(?:goal|target|objective|needed|to clear|reach)\D{0,12}(\d[\d,]*)/i);
  if (goal) {
    const g = toNumber(goal[1]);
    if (g && g >= 10) return { goal: g, shown: null };
  }
  return null;
}

export function analyzeGoal(p: GoalProbe): DeepReport {
  const out = emptyDeep();
  const found = findGoal(p.textEnd) ?? findGoal(p.textLater);
  const scored = p.samples.filter(s => typeof s.score === "number");
  const best = scored.length ? Math.max(...scored.map(s => s.score as number)) : null;
  if (!found) return out;
  const reached = (best != null && best >= found.goal) || (found.shown != null && found.shown >= found.goal);
  out.facts.push(`goal probe: goal ${found.goal}, best score seen ${best ?? "n/a"}, shown ${found.shown ?? "n/a"}, reached ${reached}`);
  if (!reached) return out;
  const completed = p.stateLater === "won" || p.stateLater === "over" || COMPLETE_TEXT.test(p.textLater) || COMPLETE_TEXT.test(p.textEnd);
  if (!completed) {
    out.hard.push(`The score reached the level goal (${found.goal}) but no level-complete screen appeared and the next level did not unlock. When score >= goal, end the level immediately: set state "won", show a Level complete panel with a Next level button, and persist the unlock.`);
  }
  return out;
}

// --------------------------------------------------------------- progress
export type ProgressProbe = {
  /** A next-like control was found on a complete screen and pressed. */
  pressed: boolean;
  textBefore: string;
  textAfter: string;
  before: QaSample | null;
  after: QaSample | null;
};

export function analyzeProgress(p: ProgressProbe): DeepReport {
  const out = emptyDeep();
  if (!p.pressed) return out;
  const levelUp = typeof p.before?.level === "number" && typeof p.after?.level === "number" && p.after.level > p.before.level;
  const playing = p.after?.state === "playing";
  const textChanged = p.textBefore.trim() !== p.textAfter.trim();
  out.facts.push(`progress probe: Next pressed, level ${p.before?.level ?? "n/a"} → ${p.after?.level ?? "n/a"}, state ${p.after?.state ?? "n/a"}`);
  if (!levelUp && !playing && !textChanged) {
    out.hard.push("The Next level button on the level-complete screen did nothing. It must load the next level (or the level select with the next level unlocked).");
  }
  return out;
}

// ------------------------------------------------------------------ pause
export type PauseProbe = {
  /** state right after the first Escape/P press */
  afterFirst: QaSample["state"] | null;
  /** state after the second press */
  afterSecond: QaSample["state"] | null;
  /** player position/score samples around the resume, to see a frozen game */
  movedAfterResume: boolean | null;
};

export function analyzePause(p: PauseProbe): DeepReport {
  const out = emptyDeep();
  if (p.afterFirst !== "paused") return out;
  if (p.afterSecond !== "playing") {
    out.issues.push("Pause works (Escape/P) but pressing the same key again did not resume; the game stayed paused. Make the pause key toggle and show a visible Resume button.");
  } else if (p.movedAfterResume === false) {
    out.issues.push("After resuming from pause the game reports playing but nothing moves; clear the paused flag in the game loop and reset the frame timer so dt does not spike.");
  }
  out.facts.push(`pause probe: paused=${p.afterFirst}, resumed=${p.afterSecond}`);
  return out;
}

// ------------------------------------------------------------------ touch
export type TouchProbe = {
  /** what was tried: "joystick drag right", "button right", "left-zone drag", "tap centre" ... */
  label: string;
  before: QaSample | null;
  after: QaSample | null;
  screenDiff: number | null;
};
export type TouchInput = {
  probes: TouchProbe[];
  controls: Array<{ w: number; h: number; a: string }>;
  hasJoystick: boolean;
  /** screen change from idling for the same time, as a baseline */
  idleDiff: number | null;
  telemetry: boolean;
};

export const MIN_TOUCH_PX = 40;
export const MIN_TOUCH_MOVE = 4;

function moveOf(p: TouchProbe) {
  if (!p.before?.player || !p.after?.player) return null;
  return Math.hypot(p.after.player.x - p.before.player.x, p.after.player.y - p.before.player.y);
}

export function analyzeTouch(p: TouchInput): DeepReport {
  const out = emptyDeep();
  const small = p.controls.filter(c => Math.min(c.w, c.h) < MIN_TOUCH_PX);
  if (small.length > 0) {
    out.issues.push(`${small.length} on-screen touch control${small.length > 1 ? "s are" : " is"} smaller than ${MIN_TOUCH_PX} px (smallest ${Math.round(Math.min(...small.map(c => Math.min(c.w, c.h))))} px); make touch targets at least 44×44 px.`);
  }
  const moves = p.probes.map(moveOf).filter((v): v is number => v != null);
  if (moves.length > 0) {
    const best = Math.max(...moves);
    out.facts.push(`touch probe: best player movement ${Math.round(best * 10) / 10} over ${p.probes.length} probes (${p.probes.map(x => x.label).join("; ")})`);
    if (best < MIN_TOUCH_MOVE) {
      const what = p.hasJoystick ? "The on-screen joystick" : p.controls.length > 0 ? "The on-screen move buttons" : "Touch input";
      out.hard.push(`${what} did not move the player on a phone (touch-only test: joystick drag, button holds, left/right screen drags and a tap; best player movement ${Math.round(best * 10) / 10}). Read pointer/touch events with setPointerCapture on the control, handle pointermove, set touch-action: none, and feed the result into the same input state the keyboard uses.`);
    }
  } else if (p.probes.length > 0) {
    const diffs = p.probes.map(x => x.screenDiff).filter((v): v is number => v != null);
    if (diffs.length > 0) out.facts.push(`touch probe (no telemetry positions): largest screen change ${Math.round(Math.max(...diffs) * 10) / 10}, idle ${p.idleDiff ?? "n/a"}`);
  }
  return out;
}

export function mergeDeep(...reports: DeepReport[]): DeepReport {
  const out = emptyDeep();
  for (const r of reports) {
    out.hard.push(...r.hard);
    out.issues.push(...r.issues);
    out.facts.push(...r.facts);
  }
  return out;
}

/**
 * Genre-aware QA: "avatar" games (runner, platformer, shooter, racing...) are judged by moving a player;
 * "pointer" games (tower defense, puzzle/match-3, card, idle/clicker) are controlled by clicks/taps and
 * have no avatar to move, so the movement/touch-movement checks do not apply.
 */
export type QaMode = "avatar" | "pointer" | "runner" | "platformer";
const POINTER_BRIEF = /tower[- ]defen[cs]e|match[- ]?3|match three|puzzle|merge|clicker|idle game|card game|deck|tap to|click to|point[- ]and[- ]click|turn[- ]based|board game|chess|checkers|sudoku|quiz|trivia|solitaire/i;
export function qaModeFor(brief: string | null | undefined): QaMode {
  if (!brief) return "avatar";
  if (templateFor(brief)?.id === "runner") return "runner";
  if (templateFor(brief)?.id === "platformer") return "platformer";
  if (templateFor(brief)?.id === "tafl") return "pointer";
  const genre = detectGenre(brief);
  if (genre && (genre.id === "defense" || genre.id === "puzzle")) return "pointer";
  return POINTER_BRIEF.test(brief) ? "pointer" : "avatar";
}
/** Pointer games: "the player did not move" is not a defect. Demote it to a reviewer fact. */
export function demoteMovementFindings<T extends { hard: string[]; issues: string[]; facts: string[] }>(report: T, mode: QaMode): T {
  if (mode === "avatar") return report;
  const isMove = (line: string) => /did not move the player|Holding the arrow keys/i.test(line);
  const demoted = report.hard.filter(isMove);
  report.hard = report.hard.filter(line => !isMove(line));
  report.issues = report.issues.filter(line => !/The score never changed during/.test(line));
  for (const line of demoted) report.facts.push(`(${mode} game — movement check skipped) ${line.slice(0, 120)}`);
  return report;
}
export type PointerProbe = { clicks: number; reactions: number; textChanges: number; scoreGain: number | null; controls: number };
export function analyzePointer(p: PointerProbe): DeepReport {
  const out = emptyDeep();
  out.facts.push(`pointer bot: ${p.clicks} clicks/taps on ${p.controls} controls and playfield spots; ${p.reactions} changed the screen beyond idle animation, ${p.textChanges} changed the HUD/text${p.scoreGain != null ? `, score gain ${p.scoreGain}` : ""}`);
  if (p.clicks >= 8 && p.reactions === 0 && p.textChanges === 0 && !(p.scoreGain && p.scoreGain > 0)) {
    out.hard.push("Clicking and tapping the playfield and the on-screen buttons produced no visible reaction at all (no screen change, no HUD change, no score). Make placing/selecting/matching respond to pointer clicks immediately (use onPointerDown on the canvas or buttons, convert coordinates with getBoundingClientRect) and show feedback such as a highlight, sound or particle burst.");
  } else if (p.clicks >= 8 && p.reactions <= 1 && p.textChanges === 0) {
    out.issues.push("Almost none of the bot's clicks had a visible effect. Give every valid click clear feedback (highlight, sound, particles) and make the first useful action (e.g. placing the first tower or making the first match) obvious within 5 seconds.");
  }
  return out;
}
export function pointerBrief(mode: QaMode): string {
  if (mode === "runner") {
    return "GENRE NOTE: this is an endless runner. The player stays at a fixed x on purpose and the world scrolls; do NOT penalise missing horizontal movement. A flawless reference autopilot flew the run, so the screenshots show real mid-run gameplay. Judge instead: can you tell low obstacles (jump), hanging bars (duck) and chasms (jump) apart at a glance, contrast of the runner and the obstacles against the scrolling background, the sensation of speed (parallax, speed lines, dust), readable HUD (score, coins, best), and whether the game-over screen leaves the play area usable and offers an obvious retry.";
  }
  return mode === "pointer"
    ? "GENRE NOTE: this is a pointer/tap-controlled game (tower defense, puzzle or similar). It has NO avatar to move; do not penalise missing movement. Judge instead: clarity of the path/board versus build spots or tiles, contrast of enemies/pieces against the background, readable HUD (resources, wave/moves, goal), obvious feedback on every click/tap, tower/piece variety and a sensible first 30 seconds. Touch targets must fit a phone."
    : "";
}
