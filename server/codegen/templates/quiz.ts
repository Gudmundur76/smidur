/** Locked quiz core shipped into every quiz/trivia game build. Pure logic, unit-tested here. */
export const QUIZ_CORE_PATH = "src/game/quiz.ts";
export const QUIZ_CORE_SOURCE = `// AMPLIFY QUIZ CORE — LOCKED. Pure session/scoring logic, tested. Import from "./quiz"; never edit or rewrite this file.
export type Question = { id: string; q: string; options: string[]; answer: number; explain?: string; category?: string };
export type Rng = () => number;
export type Item = { q: Question; order: number[] };
export type Session = { items: Item[]; index: number; score: number; correct: number; wrong: number; streak: number; bestStreak: number; lives: number; maxLives: number; finished: boolean };
export type AnswerResult = { correct: boolean; points: number; streak: number; correctDisplayIndex: number; explain: string; finished: boolean; lostLife: boolean };
const clean = (s: string) => s.trim().replace(/\\s+/g, " ").toLowerCase();
/** Drops broken questions (bad answer index, <2 or duplicate options, duplicate id/text). Show problems in dev only; never crash on them. */
export function validateQuestions(list: Question[]): { valid: Question[]; problems: string[] } {
  const valid: Question[] = [], problems: string[] = [];
  const ids = new Set<string>(), texts = new Set<string>();
  for (const q of list) {
    const tag = q && q.id ? String(q.id) : "?";
    if (!q || typeof q.q !== "string" || !q.q.trim()) { problems.push(tag + ": empty question"); continue; }
    if (!Array.isArray(q.options) || q.options.length < 2 || q.options.some(o => typeof o !== "string" || !o.trim())) { problems.push(tag + ": needs 2+ non-empty options"); continue; }
    if (new Set(q.options.map(clean)).size !== q.options.length) { problems.push(tag + ": duplicate options"); continue; }
    if (!Number.isInteger(q.answer) || q.answer < 0 || q.answer >= q.options.length) { problems.push(tag + ": answer index out of range"); continue; }
    if (ids.has(q.id) || texts.has(clean(q.q))) { problems.push(tag + ": duplicate question"); continue; }
    ids.add(q.id); texts.add(clean(q.q)); valid.push(q);
  }
  return { valid, problems };
}
export function shuffled<T>(list: T[], rng: Rng): T[] {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
/** Starts a run: picks up to \`count\` valid questions at random, shuffles the answer order of each (order[displayIndex] = original option index). */
export function createSession(list: Question[], opts: { count?: number; lives?: number; rng: Rng; category?: string; shuffleOptions?: boolean }): Session {
  const pool = validateQuestions(list).valid.filter(q => !opts.category || q.category === opts.category);
  const picked = shuffled(pool, opts.rng).slice(0, Math.max(1, opts.count ?? pool.length));
  const items = picked.map(q => ({ q, order: opts.shuffleOptions === false ? q.options.map((_, i) => i) : shuffled(q.options.map((_, i) => i), opts.rng) }));
  const lives = opts.lives ?? 0;
  return { items, index: 0, score: 0, correct: 0, wrong: 0, streak: 0, bestStreak: 0, lives, maxLives: lives, finished: items.length === 0 };
}
export function current(s: Session): { q: Question; options: string[]; number: number; total: number } | null {
  const it = s.items[s.index];
  if (!it || s.finished) return null;
  return { q: it.q, options: it.order.map(i => it.q.options[i]), number: s.index + 1, total: s.items.length };
}
/** Points for a correct answer: 100 base + up to 50 for speed (timeLeft 0..1) + 20 per streak step (max 5). */
export function pointsFor(streakBefore: number, timeLeft: number) { return 100 + Math.round(50 * Math.min(1, Math.max(0, timeLeft))) + Math.min(5, Math.max(0, streakBefore)) * 20; }
/** Answers with the DISPLAYED option index (null = time ran out). Advances the session; call current() again for the next question. */
export function answer(s: Session, displayIndex: number | null, timeLeft = 0): AnswerResult {
  const it = s.items[s.index];
  if (!it || s.finished) return { correct: false, points: 0, streak: s.streak, correctDisplayIndex: -1, explain: "", finished: true, lostLife: false };
  const correctDisplayIndex = it.order.indexOf(it.q.answer);
  const ok = displayIndex !== null && displayIndex === correctDisplayIndex;
  let points = 0, lostLife = false;
  if (ok) { points = pointsFor(s.streak, timeLeft); s.score += points; s.correct++; s.streak++; s.bestStreak = Math.max(s.bestStreak, s.streak); }
  else { s.wrong++; s.streak = 0; if (s.maxLives > 0) { s.lives = Math.max(0, s.lives - 1); lostLife = true; } }
  s.index++;
  if (s.index >= s.items.length || (s.maxLives > 0 && s.lives <= 0)) s.finished = true;
  return { correct: ok, points, streak: s.streak, correctDisplayIndex, explain: it.q.explain ?? "", finished: s.finished, lostLife };
}
export function accuracy(s: Session) { const n = s.correct + s.wrong; return n ? s.correct / n : 0; }
/** 0-3 stars: 3 ≥ 90 %, 2 ≥ 70 %, 1 ≥ 50 %, else 0. A run that ended early on lives is capped at 1. */
export function starsFor(s: Session) { const a = accuracy(s); const base = a >= 0.9 ? 3 : a >= 0.7 ? 2 : a >= 0.5 ? 1 : 0; return s.maxLives > 0 && s.lives <= 0 && s.index < s.items.length ? Math.min(1, base) : base; }
`;
export const QUIZ_GUIDANCE = `QUIZ TEMPLATE (LOCKED CORE). The file ${QUIZ_CORE_PATH} ALREADY EXISTS in the project and is tested: do NOT output, edit or reimplement it — import from "./quiz".
API: validateQuestions(list) → { valid, problems } · createSession(list, { count, lives, rng, category, shuffleOptions }) → Session (answer order already shuffled) · current(session) → { q, options (display order), number, total } | null · answer(session, displayIndex | null, timeLeft0to1) → { correct, points, streak, correctDisplayIndex, explain, finished, lostLife } (null = timeout; it advances the session) · accuracy, starsFor (0-3), pointsFor.
Pass gameRandom from "@amplify/game/2d" as rng. Question = { id, q, options[2-5], answer (index into options), explain?, category? }.
YOUR JOB (content, theme and feel — not rules): write the question bank in a SEPARATE file src/game/questions.ts (at least 8 categories-worth of variety, minimum 60 questions; every question factually correct, one clearly right option, plausible distractors, short explain line; no duplicates; the language the brief asks for, UI stays English unless the brief says otherwise), call validateQuestions once and use only .valid. Screens: title, category/level pick, question (timer bar per question, 4 large answer buttons ≥56 px, keyboard 1-4 and tap), feedback (green/red + explain, ~1.2 s, then next), results (stars, score, best streak, replay). Juicy: streak flame/multiplier popup, particles and shake on wrong, rising sfx per streak step. Save best score and stars per category with localStorage. No external network calls; bake all content in.`;
