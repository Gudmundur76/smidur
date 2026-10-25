import { emptyDeep, type DeepReport } from "./deep";

/** Arms the locked platformer core's reference autopilot (it then drives the hero; the generic bot would walk into the first walker). */
export const PLATFORMER_ARM = "(function(){window.__amplifyQaBot=true;var s=window.__amplifyPlatformer;if(!s)return false;s.qaBot=true;return true})()";
export const PLATFORMER_SNAPSHOT = "(function(){var s=window.__amplifyPlatformer;if(!s)return null;s.qaBot=true;return {t:s.time,x:s.player.x,col:s.maxCol||0,cols:s.cols,score:s.score,coins:s.coins,coinTotal:s.coinTotal,lives:s.lives,over:!!s.over,won:!!s.won,reason:s.reason||''}})()";
export type PlatformerSample = { t: number; x: number; col: number; cols: number; score: number; coins: number; coinTotal: number; lives: number; over: boolean; won: boolean; reason: string };

/** Judges the autopilot run: the core is tested to be beatable, so a stall or a death means the game shell (UI, input, overlays) interferes. */
export function analyzePlatformer(samples: PlatformerSample[], label = "desktop"): DeepReport {
  const out = emptyDeep();
  if (samples.length === 0) { out.facts.push(`platformer autopilot (${label}): the game never exposed a platformer state`); return out; }
  const first = samples[0], last = samples[samples.length - 1];
  const reached = Math.round((last.col / Math.max(1, last.cols)) * 100);
  out.facts.push(`platformer autopilot (${label}): ${samples.length} samples, ${reached}% of the level, ${last.coins}/${last.coinTotal} coins, lives ${first.lives}→${last.lives}, ${last.won ? "level cleared" : last.over ? `game over (${last.reason})` : "still running"}`);
  if (last.col <= first.col + 1 && last.t > 4 && !last.won) {
    out.hard.push("The platformer autopilot could not move the hero for several seconds. Something in the game shell blocks the core: an overlay or pause state, step() not called every frame, or setInput overwritten. Call step(state, dt) every animation frame while playing and never gate it behind UI.");
    return out;
  }
  if (last.over && !last.won) out.issues.push(`The reference autopilot lost all lives (${last.reason}) although the locked levels are beatable. Check that step() gets the real dt (capped), that the shell does not reset or modify state.player/enemies, and that respawn is not overridden.`);
  else if (first.lives - last.lives >= 2) out.issues.push(`The autopilot lost ${first.lives - last.lives} lives on a beatable level; the shell probably alters timing (dt, speed, gravity) or input.`);
  if (!last.over && !last.won && samples.length >= 6) {
    const tail = samples.slice(-5);
    if (tail.every(s => s.col === tail[0].col)) out.issues.push("The hero stopped making progress during the last seconds of the autopilot run.");
  }
  return out;
}
