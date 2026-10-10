/**
 * `@amplify/game` — small hand-written game helpers shipped inside the sandbox runtime (vendor.js).
 * Generated games get a stable, tested API surface: a requestAnimationFrame loop with clamped
 * delta time, live keyboard/pointer state, tiny WebAudio sound effects (no asset files) and an
 * in-memory best score (the frame has an opaque origin, so nothing persists).
 */
import * as React from "react";

export type GameLoopCallback = (dt: number, time: number) => void;

/**
 * Runs `callback(dt, time)` every animation frame while `running` is true.
 * `dt` is seconds since the previous frame, clamped to 50 ms so tab switches and hitches
 * never teleport entities. The clock resets when the tab becomes visible again.
 */
export function useGameLoop(callback: GameLoopCallback, running = true) {
  const callbackRef = React.useRef(callback);
  callbackRef.current = callback;
  React.useEffect(() => {
    if (!running) return;
    let raf = 0;
    let last = performance.now();
    const step = (now: number) => {
      const dt = Math.min((now - last) / 1000, 0.05);
      last = now;
      callbackRef.current(dt, now / 1000);
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    const onVisibility = () => {
      last = performance.now();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [running]);
}

/** Keys that games commonly use; default scrolling is prevented for these while the frame has focus. */
const GAME_KEY_CODES = new Set([
  "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space",
  "KeyW", "KeyA", "KeyS", "KeyD", "KeyZ", "KeyX", "Enter",
]);

/**
 * Live set of currently pressed `KeyboardEvent.code` values (e.g. "ArrowLeft", "Space").
 * Read `keys.current.has("Space")` inside the game loop — it never triggers React re-renders.
 */
export function useKeys() {
  const keysRef = React.useRef<Set<string>>(new Set());
  React.useEffect(() => {
    const keys = keysRef.current;
    const onKeyDown = (event: KeyboardEvent) => {
      if (GAME_KEY_CODES.has(event.code)) event.preventDefault();
      keys.add(event.code);
    };
    const onKeyUp = (event: KeyboardEvent) => {
      keys.delete(event.code);
    };
    const onBlur = () => keys.clear();
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
      keys.clear();
    };
  }, []);
  return keysRef;
}

export type PointerState = { x: number; y: number; down: boolean };

/** Live pointer position in viewport pixels (also tracks touch drags). Never re-renders. */
export function usePointer() {
  const pointerRef = React.useRef<PointerState>({ x: 0, y: 0, down: false });
  React.useEffect(() => {
    const state = pointerRef.current;
    const onMove = (event: PointerEvent) => {
      state.x = event.clientX;
      state.y = event.clientY;
      state.down = event.buttons > 0;
    };
    const onDown = (event: PointerEvent) => {
      state.x = event.clientX;
      state.y = event.clientY;
      state.down = true;
    };
    const onUp = () => {
      state.down = false;
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
  }, []);
  return pointerRef;
}

export type SfxName = "jump" | "coin" | "hit" | "score" | "lose" | "click";

const SFX_DEFS: Record<SfxName, { from: number; to: number; type: OscillatorType; duration: number; gain: number }> = {
  jump: { from: 220, to: 520, type: "square", duration: 0.16, gain: 0.05 },
  coin: { from: 880, to: 1320, type: "sine", duration: 0.12, gain: 0.05 },
  hit: { from: 200, to: 60, type: "sawtooth", duration: 0.18, gain: 0.06 },
  score: { from: 660, to: 990, type: "triangle", duration: 0.14, gain: 0.05 },
  lose: { from: 320, to: 70, type: "sawtooth", duration: 0.5, gain: 0.06 },
  click: { from: 520, to: 480, type: "sine", duration: 0.05, gain: 0.04 },
};

let audioContext: AudioContext | null = null;

function ensureAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  if (!audioContext) {
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    try {
      audioContext = new Ctor();
    } catch {
      return null;
    }
  }
  if (audioContext.state === "suspended") void audioContext.resume();
  return audioContext;
}

/**
 * Tiny synthesized sound effects — no audio files needed. Browsers only allow audio after a
 * user gesture, so call `sfx.unlock()` from the start button (sfx.play also tries lazily).
 */
export const sfx = {
  unlock() {
    ensureAudioContext();
  },
  play(name: SfxName) {
    const audio = ensureAudioContext();
    if (!audio || audio.state !== "running") return;
    const def = SFX_DEFS[name] ?? SFX_DEFS.click;
    const now = audio.currentTime;
    const oscillator = audio.createOscillator();
    const gain = audio.createGain();
    oscillator.type = def.type;
    oscillator.frequency.setValueAtTime(def.from, now);
    oscillator.frequency.exponentialRampToValueAtTime(Math.max(def.to, 1), now + def.duration);
    gain.gain.setValueAtTime(def.gain, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + def.duration);
    oscillator.connect(gain).connect(audio.destination);
    oscillator.start(now);
    oscillator.stop(now + def.duration + 0.02);
  },
};

/** Phase 44 — procedural background music. No audio files: a bass drone plus a generative
 * pentatonic arpeggio scheduled on the same AudioContext as sfx. Call music.start() from the
 * same user gesture that unlocks sfx (e.g. the start button). */
export type MusicMood = "rolegur" | "spennu" | "dokkur";

const MUSIC_MOODS: Record<MusicMood, { bpm: number; bassFreq: number; bassType: OscillatorType; bassGain: number; arpType: OscillatorType; arpGain: number; arpEvery: number }> = {
  rolegur: { bpm: 60, bassFreq: 55, bassType: "sine", bassGain: 0.045, arpType: "sine", arpGain: 0.028, arpEvery: 2 },
  spennu: { bpm: 128, bassFreq: 82.4, bassType: "sawtooth", bassGain: 0.03, arpType: "triangle", arpGain: 0.034, arpEvery: 1 },
  dokkur: { bpm: 84, bassFreq: 41.2, bassType: "sine", bassGain: 0.05, arpType: "sawtooth", arpGain: 0.02, arpEvery: 2 },
};
// A-minor pentatonic over two octaves.
const MUSIC_SCALE = [220, 261.63, 293.66, 329.63, 392, 440, 523.25, 587.33, 659.25, 784];

type MusicState = { mood: MusicMood; bass: OscillatorNode[]; bassGain: GainNode; timer: number; beat: number; step: number };
let musicState: MusicState | null = null;

function startBass(audio: AudioContext, mood: MusicMood) {
  const def = MUSIC_MOODS[mood];
  const gain = audio.createGain();
  gain.gain.setValueAtTime(0.0001, audio.currentTime);
  gain.gain.exponentialRampToValueAtTime(def.bassGain, audio.currentTime + 1.2);
  gain.connect(audio.destination);
  const lfo = audio.createOscillator();
  const lfoGain = audio.createGain();
  lfo.frequency.value = 0.12;
  lfoGain.gain.value = def.bassGain * 0.4;
  lfo.connect(lfoGain).connect(gain.gain);
  lfo.start();
  const bass = [0, 1.5].map(detune => {
    const osc = audio.createOscillator();
    osc.type = def.bassType;
    osc.frequency.value = def.bassFreq;
    osc.detune.value = detune;
    osc.connect(gain);
    osc.start();
    return osc;
  });
  return { bass: [...bass, lfo], bassGain: gain };
}

function scheduleArpNote(audio: AudioContext, mood: MusicMood, beat: number, step: number) {
  const def = MUSIC_MOODS[mood];
  if (step % def.arpEvery !== 0) return;
  // Walk semi-randomly through the scale; deterministic enough to feel composed.
  const index = (beat * 3 + ((beat * 7) % 5)) % MUSIC_SCALE.length;
  const osc = audio.createOscillator();
  const gain = audio.createGain();
  osc.type = def.arpType;
  osc.frequency.value = MUSIC_SCALE[index];
  const now = audio.currentTime;
  const len = 60 / def.bpm;
  gain.gain.setValueAtTime(def.arpGain, now);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + len * 0.9);
  osc.connect(gain).connect(audio.destination);
  osc.start(now);
  osc.stop(now + len);
}

export const music = {
  get playing() {
    return musicState !== null;
  },
  start(mood: MusicMood = "rolegur") {
    const audio = ensureAudioContext();
    if (!audio) return;
    if (musicState) {
      if (musicState.mood !== mood) music.setMood(mood);
      return;
    }
    const { bass, bassGain } = startBass(audio, mood);
    const def = MUSIC_MOODS[mood];
    const state: MusicState = { mood, bass, bassGain, beat: 0, step: 0, timer: 0 };
    state.timer = window.setInterval(() => {
      if (!audioContext) return;
      scheduleArpNote(audio, state.mood, state.beat, state.step);
      state.step += 1;
      if (state.step % 4 === 0) state.beat += 1;
    }, (60 / def.bpm) * 250);
    musicState = state;
  },
  setMood(mood: MusicMood) {
    if (!musicState) return;
    music.stop();
    music.start(mood);
  },
  stop() {
    if (!musicState) return;
    window.clearInterval(musicState.timer);
    const audio = audioContext;
    if (audio) {
      musicState.bassGain.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + 0.4);
      const nodes = musicState.bass;
      window.setTimeout(() => nodes.forEach(node => { try { node.stop(); } catch { /* already stopped */ } }), 500);
    }
    musicState = null;
  },
};

/** Best score of the session (the sandboxed frame cannot persist anything). */
export function useBestScore(): [number, (score: number) => void] {
  const [best, setBest] = React.useState(0);
  const save = React.useCallback((score: number) => {
    setBest(current => (score > current ? score : current));
  }, []);
  return [best, save];
}

export const game = { useGameLoop, useKeys, usePointer, sfx, music, useBestScore };
