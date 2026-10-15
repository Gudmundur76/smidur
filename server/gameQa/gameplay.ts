/**
 * Phase 113 — gameplay checks for the playtest bot.
 *
 * The game reports its state every frame with qaReport() from @amplify/game/2d (player position, score,
 * alive, onPath, state). The bot idles, then holds movement keys, then plays ~14 s; this module turns
 * those telemetry samples (and black-box screenshot diffs when telemetry is missing) into findings:
 *   hard     — a player hits it at once (input does not move the player, player leaves the track)
 *   issues   — fed into the polish round (game over within seconds, no score progress)
 *   facts    — plain lines for the LLM reviewer
 * All findings are English imperative sentences because they go straight into an edit prompt.
 */

export type QaSample = {
  t: number;
  state?: "menu" | "playing" | "paused" | "over" | "won";
  score?: number;
  player?: { x: number; y: number };
  alive?: boolean;
  health?: number;
  onPath?: boolean;
  level?: number;
};

/** One movement probe: the key(s) held and the telemetry/screens before and after. */
export type MoveProbe = { keys: string; before: QaSample | null; after: QaSample | null; screenDiff: number | null };

export type GameplayInput = {
  /** Telemetry samples collected during the whole desktop pass. */
  samples: QaSample[];
  /** Number of qaReport() calls (0 = the game never reports). */
  calls: number;
  /** performance.now() when the scripted play began / ended. */
  playFrom: number | null;
  playTo: number | null;
  /** Screen change while the bot did nothing (idle animation baseline). */
  idleDiff: number | null;
  probes: MoveProbe[];
  /** The page text after play (to spot a game-over screen when telemetry is missing). */
  textAfter?: string;
  /** Did the bot get past the title screen at all? */
  started: boolean;
};

export type GameplayReport = {
  telemetry: boolean;
  /** Largest player displacement (world units) caused by a movement probe, null without positions. */
  moved: number | null;
  /** Largest screen change from a movement probe minus the idle baseline (black-box). */
  inputEffect: number | null;
  /** Share of "playing" samples with onPath === false, null if the game never reports onPath. */
  offPathRatio: number | null;
  /** Score gained during scripted play, null without score. */
  scoreGain: number | null;
  /** Milliseconds from the start of play to the first over/dead sample, null if it never ended. */
  overAfterMs: number | null;
  hard: string[];
  issues: string[];
  facts: string[];
};

export const GAMEPLAY_LIMITS = {
  /** Displacement (world units) under which a movement probe counts as "did not move". */
  minMove: 4,
  /** Screen change above the idle baseline that counts as a visible reaction to input. */
  minInputEffect: 1.5,
  /** Off-track share of play time that fails the build (the Fjord Rally case). */
  hardOffPath: 0.35,
  warnOffPath: 0.15,
  /** A naive bot dying sooner than this means the opening is too punishing. */
  earlyOverMs: 8_000,
  /** Score samples needed before "no score progress" is reported. */
  minScoreSamples: 20,
};

const GAME_OVER_TEXT = /\b(game over|you died|you lose|you lost|wasted|crashed|defeat(ed)?|try again|run over|final score)\b/i;

function dist(a?: { x: number; y: number }, b?: { x: number; y: number }) {
  if (!a || !b) return null;
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function analyzeGameplay(input: GameplayInput): GameplayReport {
  const out: GameplayReport = { telemetry: input.calls > 0, moved: null, inputEffect: null, offPathRatio: null, scoreGain: null, overAfterMs: null, hard: [], issues: [], facts: [] };
  const from = input.playFrom ?? -Infinity;
  const to = input.playTo ?? Infinity;

  // ---- movement: telemetry first, screenshots as a fallback ----
  const moves = input.probes.map(p => dist(p.before?.player, p.after?.player)).filter((v): v is number => v != null);
  if (moves.length > 0) out.moved = Math.round(Math.max(...moves) * 10) / 10;
  const diffs = input.probes.map(p => p.screenDiff).filter((v): v is number => v != null);
  if (diffs.length > 0) out.inputEffect = Math.round((Math.max(...diffs) - (input.idleDiff ?? 0)) * 10) / 10;

  // ---- samples inside the scripted play window ----
  const play = input.samples.filter(s => s.t >= from && s.t <= to);
  const playing = play.filter(s => s.state === undefined || s.state === "playing");
  const pathSamples = playing.filter(s => typeof s.onPath === "boolean");
  if (pathSamples.length >= 10) out.offPathRatio = Math.round((pathSamples.filter(s => s.onPath === false).length / pathSamples.length) * 100) / 100;
  const scored = play.filter(s => typeof s.score === "number");
  if (scored.length > 0) out.scoreGain = Math.max(...scored.map(s => s.score as number)) - (scored[0].score as number);
  const ended = input.samples.find(s => s.t >= from && (s.state === "over" || s.alive === false));
  if (ended && Number.isFinite(from)) out.overAfterMs = Math.max(0, Math.round(ended.t - from));

  // ---- verdicts ----
  if (input.started) {
    const hasPositions = input.probes.some(p => p.before?.player && p.after?.player);
    if (hasPositions && out.moved != null && out.moved < GAMEPLAY_LIMITS.minMove) {
      // Phase 115: tell the repair *why*, from what the game itself reported during the probe.
      const probeStates = input.probes.map(p => p.after?.state ?? p.before?.state).filter(Boolean);
      const stuckInMenu = probeStates.length > 0 && probeStates.every(st => st === "menu");
      const deadDuring = input.probes.some(p => p.after?.alive === false);
      // Phase 115: a start/reset effect that re-runs every render keeps snapping the player to spawn.
      const spawn = playing.find(x => x.player)?.player;
      const withPos = playing.filter(x => x.player);
      const atSpawn = spawn ? withPos.filter(x => dist(x.player, spawn)! < 0.5).length : 0;
      const snapping = withPos.length >= 10 && atSpawn / withPos.length > 0.6;
      let why = "";
      if (snapping) why = " Diagnosis: the player position keeps snapping back to the same spawn point and the run never progresses — the start/reset code is re-running constantly. Usual cause: a useEffect that resets the run lists an inline object/function prop (e.g. callbacks={{ onHud, onOver }}) or other per-render value in its dependency array, so every HUD update restarts the game. Reset ONLY when runId changes: keep callbacks in a ref (cbRef.current = callbacks) and use [runId] as the dependency.";
      else if (stuckInMenu) why = " Diagnosis: after Start was pressed the game still reported state 'menu' — the start handler never switched to playing. Look for an early return before the phase/state is set to playing (e.g. `if (!audio) return`, waiting for art, assets or an AudioContext) and make starting NEVER depend on audio or assets being ready; unlock audio after setting the phase.";
      else if (deadDuring) why = " Diagnosis: the game reported alive=false during the probe — the player starts dead or dies instantly; check spawn state and invulnerability on start.";
      else if (probeStates.includes("playing")) why = " Diagnosis: the game reported 'playing' but the position did not change — read the keys every frame (useKeys().current), make sure the running/alive gates are true right after start, and that nothing resets x/y afterwards.";
      out.hard.push(`Holding the arrow keys / WASD for over a second did not move the player (qaReport player position changed by only ${out.moved}). Make keyboard movement move the player right away, without extra clicks.${why}`);
    } else if (!out.telemetry && out.inputEffect != null && out.inputEffect < GAMEPLAY_LIMITS.minInputEffect && diffs.length >= 2) {
      // Screen diffs are too coarse to judge a small sprite on a static background — reviewer fact only.
      out.facts.push("holding movement keys changed the screen no more than idling did (black-box; may be a small sprite)");
    }
  }
  if (out.offPathRatio != null && out.offPathRatio >= GAMEPLAY_LIMITS.hardOffPath) {
    out.hard.push(`The player was off the track/path ${Math.round(out.offPathRatio * 100)}% of the bot's run. Add walls or edge collision that keep the player on the track (push back along the edge normal, slide along it, keep speed), and steer gently back toward the racing line.`);
  } else if (out.offPathRatio != null && out.offPathRatio >= GAMEPLAY_LIMITS.warnOffPath) {
    out.issues.push(`The player drifted off the track/path ${Math.round(out.offPathRatio * 100)}% of the run; make the track edges solid or more forgiving.`);
  }
  if (out.overAfterMs != null && out.overAfterMs < GAMEPLAY_LIMITS.earlyOverMs) {
    out.issues.push(`A simple bot reached game over after only ${(out.overAfterMs / 1000).toFixed(1)} s; give the first 30 seconds a gentle ramp (grace period, fewer/slower enemies, more health) so new players do not die at once.`);
  } else if (out.overAfterMs == null && !out.telemetry && input.textAfter && GAME_OVER_TEXT.test(input.textAfter)) {
    out.facts.push("the page showed a game-over screen after the bot's run");
  }
  // Puzzle/match-3 games report no player position: a key-mashing bot cannot score there, so skip it.
  const movesAround = play.some(sample => sample.player);
  if (movesAround && scored.length >= GAMEPLAY_LIMITS.minScoreSamples && out.scoreGain === 0 && (out.overAfterMs == null || out.overAfterMs > GAMEPLAY_LIMITS.earlyOverMs)) {
    out.issues.push("The score never changed during ~15 s of play; make early scoring reachable (first points within the first 5–10 seconds) and show it in the HUD.");
  }
  if (!out.telemetry) out.issues.push("Call qaReport({ state, score, player: { x, y }, alive, onPath }) from @amplify/game/2d once per frame so the automatic playtest can see the player.");

  out.facts.unshift(
    `telemetry: ${out.telemetry ? `yes (${input.calls} calls)` : "no"}`,
    `movement probe: player moved ${out.moved ?? "n/a"} units; screen reaction above idle ${out.inputEffect ?? "n/a"}`,
    `off track/path: ${out.offPathRatio == null ? "n/a" : Math.round(out.offPathRatio * 100) + "%"}`,
    `score gained during play: ${out.scoreGain ?? "n/a"}`,
    `game over after: ${out.overAfterMs == null ? "did not end" : (out.overAfterMs / 1000).toFixed(1) + " s"}`,
  );
  return out;
}
