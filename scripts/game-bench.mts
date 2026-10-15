/**
 * Phase 97 — game engine benchmark. Builds a fixed set of 2D genre briefs through the real code
 * pipeline (planDesign → planGameArt → generateNewApp) and scores each result with the QA gate
 * (playtest bot + rubric review). Re-run after engine changes and compare the JSON.
 *
 * Limits: no project row, so no AI texture pack / animated sprites — this measures the engine,
 * prompts and generated code, not the asset pipeline. Needs the dev server on PORT (runtime libs).
 *
 *   pnpm tsx scripts/game-bench.mts [genreId ...]   (default: all)   BENCH_CONCURRENCY=2
 */
import { buildGame2dArt } from "../server/codegen/worker";
import { withAnimatedCharacters } from "../server/animatedSprites";
import { capVisualAssets } from "../shared/visualKit";
import { mkdirSync, writeFileSync } from "node:fs";
import { injectDesignPlan, planDesign } from "../server/design";
import { planGameArt } from "../server/gameArtPlanner";
import { generateAppEdit, generateNewApp } from "../server/codegen/generate";
import { callCodegenModel } from "../server/codegen/llm";
import { compileProject } from "../server/codegen/compile";
import { resolveModelsForChoice } from "../server/codegen/modelChoice";
// Phase 99: same model chain as the production worker for games (premium first), not the generic default.
const GAME_DEPS = { callModel: callCodegenModel, compile: compileProject, models: resolveModelsForChoice(null, process.env, true) };
console.log(`[bench] models: ${GAME_DEPS.models.join(" > ")}`);
import { gameArtDesign } from "../server/codegen/worker";
import { applyDesignToSpec } from "../shared/designSkills";
import { normalizeGameSpec } from "../shared/gameArt";
import { improveWithQa, runGameQa } from "../server/gameQa";

const LOOK = "Visual look: 2D painted";
export const BENCH = [
  { id: "platformer", name: "Ember Hollow", prompt: `Build a 2D side-scrolling action platformer "Ember Hollow": a lantern-bearer explores a burning cave, double jump, dash, sword combo, bat and slime enemies, a lava golem boss after three areas, coins, health, checkpoints. All UI in English.\n${LOOK}` },
  { id: "topdown", name: "Moss Warden", prompt: `Build a top-down twin-stick action game "Moss Warden": WASD to move, mouse to aim and shoot, waves of forest spirits that path around ruins, pick-ups, dash, a score combo and a boss every fifth wave. All UI in English.\n${LOOK}` },
  { id: "shmup", name: "Aurora Strike", prompt: `Build a vertical scrolling shoot-'em-up "Aurora Strike": a fighter over a frozen sea, bullet patterns (spread, ring, spiral), power-ups, bombs, three stages with a mid-boss and a final boss, high score. All UI in English.\n${LOOK}` },
  { id: "match3", name: "Rune Cascade", prompt: `Build a match-3 puzzle game "Rune Cascade": swap carved rune stones on an 8x8 board, cascades, special stones for 4 and 5 matches, a move limit and a target score per level, 10 levels with stars. All UI in English.\n${LOOK}` },
  { id: "racer", name: "Fjord Rally", prompt: `Build a pseudo-3D (mode-7 style) kart racer "Fjord Rally": race three laps around a coastal track against five AI drivers, drift boost, item boxes, a minimap and lap timer. All UI in English.\n${LOOK}` },
] as const;

type Row = { animated?: number; tripoUsd?: number; artSec?: number; id: string; ok: boolean; score: number | null; firstScore?: number | null; firstHard?: string[]; repaired?: boolean; hard: string[]; issues: string[]; fps: unknown; started: boolean; genSec: number; qaSec: number; model?: string; error?: string };

const out = `.bench-tmp/game-bench/${new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-")}`;
mkdirSync(out, { recursive: true });

async function runOne(benchItem: (typeof BENCH)[number]): Promise<Row> {
  let item = benchItem;
  const t0 = Date.now();
  const benchArt = { animated: 0, tripoUsd: 0, artSec: 0 };
  // Phase 114: BENCH_ANIMATED=1 = same brief + the animated-characters line the web composer adds by default.
  if (process.env.BENCH_ANIMATED === "1") item = { ...item, prompt: withAnimatedCharacters(item.prompt, true) };
  try {
    const plan = planDesign(item.prompt, null);
    if (!plan.game) throw new Error("planDesign did not detect a game");
    const gameArt = await planGameArt({ prompt: item.prompt, ownerOpenId: "game-bench" });
    const base = normalizeGameSpec(injectDesignPlan(plan, item.name));
    // Same design path as the worker: a game HUD/menu design from the brief's palette, never a web skill.
    let spec = applyDesignToSpec({ ...base, designSystem: { ...base.designSystem, gameArt } }, { skillId: "lava-cinematic", chosenBy: "auto", custom: gameArtDesign(item.prompt, item.name, gameArt) });
    // Phase 98: same 2D art pass as the worker (key art + painted sprites + animated atlases).
    if (gameArt?.dimension === "2d" && process.env.BENCH_NO_ART !== "1") {
      const ta = Date.now();
      const art = await buildGame2dArt({ projectId: 990_000 + BENCH.indexOf(benchItem), buildId: `bench-${item.id}`, prompt: item.prompt, onCost: event => { benchArt.tripoUsd += event.costUsd; } }, gameArt);
      benchArt.animated = art.filter(a => (a as { atlasSrc?: string }).atlasSrc).length;
      benchArt.artSec = Math.round((Date.now() - ta) / 1000);
      spec = { ...spec, visualKit: { ...spec.visualKit, assets: capVisualAssets([...spec.visualKit.assets.filter(asset => !art.some(a => a.id === asset.id)), ...art] as never) } } as typeof spec;
      console.log(`[bench] ${item.id}: art ${art.length} assets (${art.filter(a => (a as { atlasSrc?: string }).atlasSrc).length} animated) in ${Math.round((Date.now() - ta) / 1000)}s`);
    }
    let result = await generateNewApp({ prompt: item.prompt, suggestion: "", name: item.name, spec } as never, () => undefined, GAME_DEPS);
    const genSec = Math.round((Date.now() - t0) / 1000);
    const t1 = Date.now();
    const qaInput = { title: item.name, brief: item.prompt, ownerOpenId: "game-bench" };
    const first = await runGameQa({ bundle: result.bundle, css: result.css, ...qaInput });
    const loop = await improveWithQa({
      result,
      first,
      edit: (request, current, images) => generateAppEdit({ request, originalPrompt: item.prompt, files: current.files, spec, images } as never, async () => undefined, GAME_DEPS),
      playtest: candidate => runGameQa({ bundle: candidate.bundle, css: candidate.css, ...qaInput }),
      log: message => console.log(`[bench] ${item.id}: ${message}`),
    });
    result = { ...result, ...loop.result };
    const qa = loop.qa;
    const repaired = loop.improved;
    mkdirSync(`${out}/${item.id}`, { recursive: true });
    for (const file of result.files) writeFileSync(`${out}/${item.id}/${file.path.replace(/\//g, "__")}`, file.content);
    for (const shot of qa.report.shots) writeFileSync(`${out}/${item.id}/qa-${shot.label}.jpg`, shot.jpeg);
    const s = qa.summary;
    const row: Row = { ...benchArt, id: item.id, ok: s.ran && s.hard.length === 0, score: s.score, firstScore: first.summary.score, firstHard: first.summary.hard, repaired, hard: s.hard, issues: s.issues, fps: s.fps, started: s.started, genSec, qaSec: Math.round((Date.now() - t1) / 1000), model: result.model };
    const gp = qa.report.gameplay;
    (row as Row & { gameplay?: unknown }).gameplay = gp ? { telemetry: gp.telemetry, moved: gp.moved, offPathRatio: gp.offPathRatio, scoreGain: gp.scoreGain, overAfterMs: gp.overAfterMs, hard: gp.hard, issues: gp.issues, firstHard: first.report.gameplay?.hard ?? [], firstIssues: first.report.gameplay?.issues ?? [] } : null;
    console.log(`[bench] ${item.id}: gameplay ${JSON.stringify({ tel: gp?.telemetry, moved: gp?.moved, off: gp?.offPathRatio, gain: gp?.scoreGain, over: gp?.overAfterMs })}`);
    console.log(`[bench] ${item.id}: score ${row.firstScore ?? "-"}→${row.score ?? "-"} hard ${first.summary.hard.length}→${row.hard.length} repaired ${repaired} gen ${genSec}s`);
    return row;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.log(`[bench] ${item.id}: FAILED ${message.slice(0, 200)}`);
    return { id: item.id, ok: false, score: null, hard: [`build failed: ${message.slice(0, 200)}`], issues: [], fps: null, started: false, genSec: Math.round((Date.now() - t0) / 1000), qaSec: 0, error: message.slice(0, 500) };
  }
}

const wanted = process.argv.slice(2);
const items = BENCH.filter(item => wanted.length === 0 || wanted.includes(item.id));
const concurrency = Math.max(1, Number(process.env.BENCH_CONCURRENCY) || 2);
const rows: Row[] = [];
let next = 0;
await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, async () => {
  while (next < items.length) {
    const item = items[next++];
    rows.push(await runOne(item));
  }
}));
rows.sort((a, b) => items.findIndex(i => i.id === a.id) - items.findIndex(i => i.id === b.id));
const scored = rows.filter(row => row.score != null);
const report = {
  at: new Date().toISOString(),
  passRate: rows.filter(row => row.ok).length / rows.length,
  meanScore: scored.length ? Math.round(scored.reduce((sum, row) => sum + (row.score ?? 0), 0) / scored.length * 10) / 10 : null,
  rows,
};
writeFileSync(`${out}/report.json`, JSON.stringify(report, null, 2));
console.log(JSON.stringify({ passRate: report.passRate, meanScore: report.meanScore, out }, null, 1));
process.exit(0);
