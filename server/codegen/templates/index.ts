import type { CodeFile } from "../files";
import { IDLE_CORE_PATH, IDLE_CORE_SOURCE, IDLE_GUIDANCE, IDLE_SHELL_PATH, IDLE_SHELL_SOURCE } from "./idle";
import { QUIZ_CORE_PATH, QUIZ_CORE_SOURCE, QUIZ_GUIDANCE } from "./quiz";
import { TD_CORE_PATH, TD_CORE_SOURCE, TD_GUIDANCE, TD_SHELL_PATH, TD_SHELL_SOURCE } from "./td";
import { RUNNER_CORE_PATH, RUNNER_CORE_SOURCE, RUNNER_GUIDANCE } from "./runner";
import { PLATFORMER_CORE_PATH, PLATFORMER_CORE_SOURCE, PLATFORMER_GUIDANCE } from "./platformer";
import { TAFL_CORE_PATH, TAFL_CORE_SOURCE, TAFL_GUIDANCE } from "./tafl";
import { MATCH3_CORE_PATH, MATCH3_CORE_SOURCE, MATCH3_GUIDANCE } from "./match3";
export type GameTemplate = { id: string; matches: (prompt: string) => boolean; locked: CodeFile[]; guidance: string };
const MATCH3 = /match[\s-]?(3|three)|bejewel|candy[\s-]?crush|royal match|gem[\s-]?(swap|match|puzzle)|tile[\s-]?match|three[\s-]?in[\s-]?a[\s-]?row|þrjú í röð|3 í röð|þrautaleikur með (gimsteinum|steinum|rúnum)/i;
const QUIZ = /\b(quiz|trivia|pub quiz|flashcards?|spurningaleik|spurningakeppni|spurningar og svör)\b/i;
const TD = /tower[\s-]?defen[cs]e|\btd game\b|turnavörn|turnavarn|defend (the|your) (base|keep|gate|village)[^.]{0,60}\bwaves?\b|waves of enemies[^.]{0,60}\btowers?\b/i;
const IDLE = /\b(idle|incremental|clicker|tycoon clicker|cookie[\s-]?clicker|auto[\s-]?clicker|prestige game|aðgerðalaus)\b/i;
const RUNNER = /endless[\s-]?runner|infinite runner|auto[\s-]?runner|\brunner game\b|run and jump|jump(ing)? (over|across) (obstacles|gaps)|hlaupaleik|endalaus(t)? hlaup/i;
const PLATFORMER = /\bplatformer\b|platform game|jump[\s-]?(and|'n'|&)[\s-]?run|side[\s-]?scroller|side[\s-]?scrolling (game|adventure)|super mario|mario[\s-]?(like|style)|pallaleik|hoppleik|hopp og hlaup/i;
const TAFL = /hnefatafl|\btafl\b|brandub|tablut|viking chess|norse (board game|chess)|taflleik|víkingaskák|vikingaskak/i;
export const GAME_TEMPLATES: GameTemplate[] = [
  { id: "match3", matches: p => MATCH3.test(p), locked: [{ path: MATCH3_CORE_PATH, content: MATCH3_CORE_SOURCE }], guidance: MATCH3_GUIDANCE },
  { id: "quiz", matches: p => QUIZ.test(p), locked: [{ path: QUIZ_CORE_PATH, content: QUIZ_CORE_SOURCE }], guidance: QUIZ_GUIDANCE },
  { id: "td", matches: p => TD.test(p), locked: [{ path: TD_CORE_PATH, content: TD_CORE_SOURCE }, { path: TD_SHELL_PATH, content: TD_SHELL_SOURCE }], guidance: TD_GUIDANCE },
  { id: "platformer", matches: p => PLATFORMER.test(p) && !RUNNER.test(p), locked: [{ path: PLATFORMER_CORE_PATH, content: PLATFORMER_CORE_SOURCE }], guidance: PLATFORMER_GUIDANCE },
  { id: "runner", matches: p => RUNNER.test(p), locked: [{ path: RUNNER_CORE_PATH, content: RUNNER_CORE_SOURCE }], guidance: RUNNER_GUIDANCE },
  { id: "tafl", matches: p => TAFL.test(p), locked: [{ path: TAFL_CORE_PATH, content: TAFL_CORE_SOURCE }], guidance: TAFL_GUIDANCE },
  { id: "idle", matches: p => IDLE.test(p), locked: [{ path: IDLE_CORE_PATH, content: IDLE_CORE_SOURCE }, { path: IDLE_SHELL_PATH, content: IDLE_SHELL_SOURCE }], guidance: IDLE_GUIDANCE },
];
export function templateFor(prompt: string | null | undefined): GameTemplate | null {
  if (!prompt) return null;
  return GAME_TEMPLATES.find(t => t.matches(prompt)) ?? null;
}
/** Puts the locked files back if the model changed or deleted them. Returns the same array when nothing changed. */
export function enforceTemplate(files: CodeFile[], template: GameTemplate): { files: CodeFile[]; restored: string[] } {
  const restored: string[] = [];
  const map = new Map(files.map(f => [f.path, f.content]));
  for (const lock of template.locked) if (map.get(lock.path) !== lock.content) { map.set(lock.path, lock.content); restored.push(lock.path); }
  if (!restored.length) return { files, restored };
  return { files: Array.from(map, ([path, content]) => ({ path, content })).sort((a, b) => a.path.localeCompare(b.path)), restored };
}
