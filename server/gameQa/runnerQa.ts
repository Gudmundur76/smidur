/**
 * Endless-runner QA. The locked runner core exposes the live state as window.__amplifyRunner and flies the run with its
 * reference autopilot when window.__amplifyQaBot is set, so the playtest sees real mid-run frames instead of a Game Over screen.
 * Pure analysis here; the browser steps live in playtest.ts.
 */
import { emptyDeep, type DeepReport } from "./deep";
export type RunnerSample = { t: number; distance: number; score: number; coins: number; over: boolean; reason: string; speed: number; lives: number };
/** Turns the autopilot on for the current and every future runner state; resolves true once a state exists. */
export const RUNNER_ARM = "(function(){window.__amplifyQaBot=true;var s=window.__amplifyRunner;if(!s)return false;s.qaBot=true;return true})()";
export const RUNNER_SNAPSHOT = "(function(){var s=window.__amplifyRunner;if(!s)return null;s.qaBot=true;return {t:s.time,distance:s.distance,score:s.score,coins:s.coins,over:!!s.over,reason:s.reason||'',speed:s.speed,lives:s.lives}})()";
export function analyzeRunner(samples: RunnerSample[], judge = true, label = "desktop"): DeepReport {
  const out = emptyDeep();
  if (samples.length === 0) { out.facts.push(`runner autopilot (${label}): the game never exposed a runner state`); return out; }
  const first = samples[0], last = samples[samples.length - 1];
  const secs = Math.max(0, last.t - first.t);
  const metres = Math.round((last.distance - first.distance) / 10);
  out.facts.push(`runner autopilot (${label}, flawless reference player): ${metres} m in ${secs.toFixed(0)} s of game time, ${last.coins} coins, speed ${Math.round(first.speed)} to ${Math.round(last.speed)}, ${last.over ? `died (${last.reason || "unknown"}) at ${last.t.toFixed(1)} s` : "survived the whole window"}`);
  if (!judge) return out;
  if (!last.over && secs >= 3 && last.distance - first.distance < 100) out.hard.push("The run never advanced: the game loop must call step(state, dt) once on every animation frame with the real frame time, and draw from state.distance.");
  else if (last.over && last.t >= 1) out.issues.push(`The reference autopilot, which never mistimes a jump, still died (${last.reason || "hit"}) after ${last.t.toFixed(1)} s. Call step(state, dt) exactly once per animation frame with the real frame time (never a fixed dt, never skipped frames), never change obstacles or speeds, and only call setInput from pointer/key events.`);
  return out;
}
/** Visible buttons that look like a jump control (never pause/menu/mute, which would derail the probe). */
export const RUNNER_JUMP_BUTTONS = "Array.from(document.querySelectorAll('button,[role=button],[data-jump],[class*=jump i],[class*=btn i]')).map(function(el){var r=el.getBoundingClientRect();var label=((el.getAttribute('aria-label')||'')+' '+(el.textContent||'')+' '+(typeof el.className==='string'?el.className:'')).trim();var ok=r.width>=20&&r.height>=20&&r.bottom>0&&r.top<innerHeight&&r.right>0&&r.left<innerWidth;return ok&&/\\bjump\\b|\\bflap\\b|\\bhop\\b|\\bup\\b|\\u25b2|\\u2b06|\\u2191/i.test(label)&&!/pause|menu|mute|sound|music|home|settings|quit|restart|retry|full/i.test(label)?{x:r.left+r.width/2,y:r.top+r.height/2,label:label.slice(0,24)}:null}).filter(Boolean).slice(0,3)";
/**
 * Pause the autopilot for a tap probe, but only when it is safe: the runner is grounded and the nearest obstacle is more than
 * about 1.2 s away (a 250 ms pause can then never cost the run). Also clears any held input so the tap is a fresh press.
 * Returns true when paused, false when the caller should re-arm and retry later.
 */
export const RUNNER_PAUSE_BOT = "(function(){var s=window.__amplifyRunner;if(!s||s.over||!s.grounded)return false;var px=s.distance+s.cfg.playerX,v=s.speed;for(var i=0;i<s.obstacles.length;i++){var o=s.obstacles[i],front=o.x-px,back=o.x+o.w-px;if(back<-40)continue;if(front<v*1.2+80)return false;break}window.__amplifyQaBot=false;s.qaBot=false;s.input.jump=false;s.input.duck=false;s.jumpHeldPrev=false;return true})()";
export const RUNNER_AIRBORNE = "(function(){var s=window.__amplifyRunner;return s?{air:!s.grounded||s.jumpsUsed>0||s.vy>0,over:!!s.over}:null})()";
export function analyzeRunnerTouch(res: { jumped: string | null; tried: number; inconclusive: boolean }): DeepReport {
  const out = emptyDeep();
  if (res.jumped) { out.facts.push(`phone touch: a tap on ${res.jumped} made the runner jump`); return out; }
  if (res.inconclusive || res.tried < 2) { out.facts.push("phone touch: the jump probe was inconclusive (run ended or the runner was not on the ground)"); return out; }
  out.hard.push(`On a phone, tapping the screen (${res.tried} spots: right half, centre, left half and any JUMP button) never made the runner jump. Bind pointerdown on the game root/canvas (touch-action: none) to setInput(state, { jump: true }) and pointerup/pointercancel to false, and show a clear on-screen hint.`);
  return out;
}

/** Browser-side: on-screen height (css px) of the standing hero = cfg.standH x the contain-scale of the world inside the largest canvas (-1 = unknown). */
export const PORTRAIT_FILL_PROBE = "(() => { const s = window.__amplifyRunner; const list = Array.from(document.querySelectorAll('canvas')); let best = null, area = 0; for (const c of list) { const r = c.getBoundingClientRect(); const a = r.width * r.height; if (a > area) { area = a; best = r; } } if (!s || !s.cfg || !s.cfg.world || !best) return -1; const sc = Math.min(best.width / s.cfg.world.w, best.height / s.cfg.world.h); return s.cfg.standH * sc; })()";
/** A runner that letterboxes a wide world on a tall phone leaves a tiny hero; viewWorld() gives portrait a narrower world. */
export function portraitFillWarning(heroPx: number): string | null {
  if (!(heroPx > 0) || heroPx >= 44) return null;
  return `On a portrait phone the hero is only ${Math.round(heroPx)} px tall, so the runner, obstacles and coins are tiny. Create each run with makeRunnerConfig({ world: viewWorld(innerWidth, innerHeight) }) (portrait gets a narrower 640-wide world), read state.cfg.world everywhere you draw and scale it to fill the full screen width.`;
}
/**
 * Static check of a runner-template game's source (pure). The locked core exposes WORLD-space collision helpers
 * (playerBox/obstacleRect: { x, w, top, bottom }) and SCREEN-space drawing helpers (playerRect/obstacleView/coinView:
 * { x, y, w, h }). Drawing with the first kind reads y/h from objects that have none, every coordinate becomes NaN and
 * nothing is drawn: observed once, hero and obstacles were invisible while the run itself worked. Each finding is a hard
 * repair item with the exact replacement.
 */
export function runnerSourceIssues(files: Array<{ path: string; content: string }> | undefined | null): string[] {
  const src = (files ?? []).filter(f => /\.(tsx?|jsx?)$/.test(f.path) && !/(^|\/)runner\.ts$/.test(f.path)).map(f => f.content).join("\n");
  if (!/from\s+["']\.\.?\/(?:game\/)?runner["']/.test(src)) return [];
  const issues: string[] = [];
  const usesWorld = /\b(playerBox|obstacleRect)\s*\(/.test(src);
  const usesView = /\b(playerRect|obstacleView|coinView)\s*\(/.test(src);
  // Mixed use (world helpers for hitbox debugging next to the view helpers) is left to the runtime NaN trap.
  if (!usesView) {
    issues.push(usesWorld
      ? "The game draws with playerBox()/obstacleRect(), which are WORLD-space collision boxes ({ x, w, top, bottom }, no y or h), so the coordinates become NaN and the hero or obstacles never appear. Draw the hero with playerRect(state), every obstacle with obstacleView(state, o) and every coin with coinView(state, p) (screen-space { x, y, w, h }); never subtract state.distance again and never cast to any to read other fields."
      : "The game never calls playerRect(state), obstacleView(state, o) or coinView(state, p), so it cannot be drawing the run correctly. Draw the hero, every obstacle of state.obstacles and every coin of state.pickups from these screen-space helpers.");
  }
  return issues;
}

/** Tafl template: the locked core owns the rules, the game must use it for moves, AI and drawing, and keep buttons compact. */
export function taflSourceIssues(files: Array<{ path: string; content: string }> | undefined | null): string[] {
  const list = (files ?? []).filter(f => /\.(tsx?|jsx?|css)$/.test(f.path) && !/(^|\/)tafl\.ts$/.test(f.path));
  const src = list.map(f => f.content).join("\n");
  if (!/from\s+["']\.\.?\/(?:game\/)?tafl["']/.test(src)) return [];
  const issues: string[] = [];
  if (!/\bapplyMove\s*\(/.test(src)) issues.push("The game imports the tafl core but never calls applyMove(state, move), so moves are not going through the tested rules (captures, king capture and escape would be wrong). Play every move with applyMove().");
  if (!/\blegalMoves\s*\(|\bmovesFrom\s*\(/.test(src)) issues.push("The game never calls movesFrom(state, x, y) or legalMoves(state), so it cannot show legal-move hints or reject illegal taps. Use them for the highlighted targets.");
  if (!/\bchooseMove\s*\(/.test(src)) issues.push("The game never calls chooseMove(state, { depth }) so there is no AI opponent. Use it for the computer side with Easy/Normal/Hard depth and noise.");
  if (!/\binstallTaflQa\b/.test(src.replace(/^\s*import[^;]*;/gm, ""))) issues.push("The game never calls installTaflQa({ state, human, cell }), so the automatic playtester cannot play it. Call it once the state exists (and re-point state() to the live game).");
  // Mobile fps: the static board must be cached and sprites baked, or phones drop to ~25 fps.
  const code = src.replace(/^\s*import[^;]*;/gm, "");
  if (!/\bstaticLayer\s*\(/.test(code)) issues.push("The board and backdrop are redrawn every frame (49+ pattern fills and a full-screen image), which runs at ~25 fps on phones. Draw them once into staticLayer() and only drawImage(layer) per frame.");
  if (!/\bcanvasDpr\s*\(/.test(code) && /devicePixelRatio/.test(code)) issues.push("The canvas uses raw devicePixelRatio. Use canvasDpr() (capped for phones).");
  if (!/\bbakeSprite\s*\(/.test(code)) issues.push("Piece sprites are rescaled from the 768px source every frame. Pre-render them with bakeSprite(img, w, h) and draw the baked canvas.");
  // Reimplementing captures by hand diverges from the core.
  if (/function\s+(checkCapture|captureAt|isCaptured|kingCaptured)\b/.test(src)) issues.push("The game re-implements capture logic. Delete it and use the events returned by applyMove().");
  // Buttons stretched into huge slabs (seen on desktop: 230x230 Undo / How to play tiles).
  if (/(button|btn)[^{}]*\{[^}]*(flex\s*:\s*1\b|height\s*:\s*100%)/i.test(src) || /<button[^>]*className="[^"]*\b(h-full|flex-1)\b/.test(src)) {
    issues.push("Action buttons are stretched (flex:1 / height:100% / h-full), which makes giant empty tiles on desktop. Give buttons a fixed 44-52 px height and natural width and keep the HUD column align-content:start.");
  }
  return issues;
}

export type TaflSnapshot = { size: number; turn: "A" | "D"; winner: "A" | "D" | "draw" | null; moves: number; human: "A" | "D" | "both"; legal: number[][] } | null;
export const TAFL_SNAPSHOT = "(() => { try { const h = window.__amplifyTafl; return h ? h.snapshot() : undefined; } catch (e) { return null; } })()";
export const taflCell = (cx: number, cy: number) => "(() => { try { return window.__amplifyTafl.cell(" + cx + "," + cy + "); } catch (e) { return null; } })()";
export type TaflSample = { hook: boolean; sawBoard: boolean; tries: number; advanced: number; aiExpected: number; aiReplies: number; illegalTried: number; illegalAccepted: number; ended: string | null; maxMoves: number; restart?: "ok" | "failed" | "nobutton" | null };
export function analyzeTafl(t: TaflSample, where: string): { hard: string[]; issues: string[]; facts: string[] } {
  const hard: string[] = [], issues: string[] = [], facts: string[] = [];
  if (!t.hook) { hard.push("window.__amplifyTafl is missing: call installTaflQa({ state, human, cell }) once the game state exists so the playtester can play."); return { hard, issues, facts }; }
  if (!t.sawBoard) { hard.push("installTaflQa is installed but state() never returned a position (" + where + "); the menu may not start a game, or state() is not wired to the live game."); return { hard, issues, facts }; }
  if (t.tries >= 3 && t.advanced === 0) hard.push("Tapping a piece and then one of its legal target cells never moved it (" + t.tries + " tries, " + where + "). Moves must be playable by tapping: select the piece, then tap a highlighted cell.");
  else if (t.tries >= 4 && t.advanced / t.tries < 0.6) issues.push("Only " + t.advanced + " of " + t.tries + " legal tap-moves were accepted (" + where + "); check selection state, deselect on re-tap and cell hit-testing.");
  if (t.illegalAccepted > 0) hard.push("An illegal move (to a cell that is not a legal target) was accepted " + t.illegalAccepted + " time(s) (" + where + "). Moves must be validated with movesFrom()/applyMove().");
  if (t.aiExpected >= 2 && t.aiReplies === 0) hard.push("The AI never answered after " + t.aiExpected + " human moves (" + where + "); chooseMove must run and applyMove its reply within a few seconds.");
  if (t.restart === "failed") hard.push("After the game ended, pressing the restart button did not start a fresh game (" + where + "): the board still showed the finished position. Remount or reset all state (board, turn, winner, history) in one restart().");
  else if (t.restart === "nobutton") issues.push("The finished game (" + where + ") shows no visible Play again / New game button.");
  facts.push("tafl bot (" + where + "): " + t.advanced + "/" + t.tries + " tap-moves played, AI replies " + t.aiReplies + "/" + t.aiExpected + ", illegal taps rejected " + (t.illegalTried - t.illegalAccepted) + "/" + t.illegalTried + ", reached ply " + t.maxMoves + (t.ended ? ", game ended: " + t.ended : "") + (t.restart ? ", restart: " + t.restart : ""));
  return { hard, issues, facts };
}
