import { createPlayerStats, createWeaponRig, createWaveManager, createStyleMeter, createAugmentDeck, createOverdrive, createBossPhases, createTouchControls, createDamageNumbers } from "./systems";
/**
 * `@amplify/game` — small hand-written game helpers shipped inside the sandbox runtime (vendor.js).
 * Generated games get a stable, tested API surface: a requestAnimationFrame loop with clamped
 * delta time, live keyboard/pointer state, tiny WebAudio sound effects (no asset files) and an
 * in-memory best score (the frame has an opaque origin, so nothing persists).
 */
import { submitScore } from "./score";
import * as React from "react";

export type GameLoopCallback = (dt: number, time: number) => void;

/**
 * Runs `callback(dt, time)` every animation frame while `running` is true.
 * `dt` is seconds since the previous frame, clamped to 50 ms so tab switches and hitches
 * never teleport entities. The clock resets when the tab becomes visible again.
 */
/** Max width of the review screenshot; keeps the postMessage + tRPC payload small. */
const SCREENSHOT_MAX_WIDTH = 960;

/**
 * Phase 52 — visual feedback loop. Captures the game canvas as a JPEG data URL and posts it to
 * the host ("amplify:screenshot-result"). Called from inside useGameLoop (see above) so WebGL
 * frames are still in the drawing buffer; 2D canvases work the same way.
 */
function captureGameFrame() {
  try {
    const canvas = document.querySelector("canvas");
    if (!canvas) {
      window.parent.postMessage({ protocol: "amplify:v1", type: "amplify:screenshot-result", ok: false, error: "no-canvas" }, "*");
      return;
    }
    const scale = Math.min(1, SCREENSHOT_MAX_WIDTH / (canvas.width || SCREENSHOT_MAX_WIDTH));
    const off = document.createElement("canvas");
    off.width = Math.max(1, Math.round(canvas.width * scale));
    off.height = Math.max(1, Math.round(canvas.height * scale));
    const ctx = off.getContext("2d");
    if (!ctx) throw new Error("no 2d context");
    ctx.drawImage(canvas, 0, 0, off.width, off.height);
    const image = off.toDataURL("image/jpeg", 0.72);
    window.parent.postMessage({ protocol: "amplify:v1", type: "amplify:screenshot-result", ok: true, image }, "*");
  } catch (error) {
    window.parent.postMessage({ protocol: "amplify:v1", type: "amplify:screenshot-result", ok: false, error: error instanceof Error ? error.message : "capture failed" }, "*");
  }
}

export function useGameLoop(callback: GameLoopCallback, running = true) {
  const callbackRef = React.useRef(callback);
  callbackRef.current = callback;
  React.useEffect(() => {
    if (!running) return;
    let raf = 0;
    let loopErrors = 0;
    let last = performance.now();
    const step = (now: number) => {
      const dt = Math.min((now - last) / 1000, 0.05);
      last = now;
      // Phase 66: always reschedule first — one throwing tick must not freeze the game forever.
      raf = requestAnimationFrame(step);
      try {
        callbackRef.current(dt, now / 1000);
      } catch (error) {
        loopErrors += 1;
        if (loopErrors <= 3) setTimeout(() => { throw error; });
      }
      // Phase 50: the playtest probe reads this to verify the game loop is actually ticking.
      const g = globalThis as { __AMPLIFY_FRAME_COUNT__?: number; __AMPLIFY_SCREENSHOT_REQUEST__?: boolean };
      g.__AMPLIFY_FRAME_COUNT__ = (g.__AMPLIFY_FRAME_COUNT__ ?? 0) + 1;
      // Phase 52: visual review — capture inside the loop task, right after the game rendered,
      // so WebGL canvases (drawing buffer cleared at compositing) still hold the fresh frame.
      if (g.__AMPLIFY_SCREENSHOT_REQUEST__) {
        g.__AMPLIFY_SCREENSHOT_REQUEST__ = false;
        captureGameFrame();
      }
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

export type SfxName = "jump" | "coin" | "hit" | "score" | "lose" | "click" | "shot" | "shotgun" | "explosion" | "reload" | "empty" | "heal";

type SfxDef = { from: number; to: number; type: OscillatorType; duration: number; gain: number; noise?: boolean };
const SFX_DEFS: Record<SfxName, SfxDef> = {
  jump: { from: 220, to: 520, type: "square", duration: 0.16, gain: 0.05 },
  coin: { from: 880, to: 1320, type: "sine", duration: 0.12, gain: 0.05 },
  hit: { from: 200, to: 60, type: "sawtooth", duration: 0.18, gain: 0.06 },
  score: { from: 660, to: 990, type: "triangle", duration: 0.14, gain: 0.05 },
  lose: { from: 320, to: 70, type: "sawtooth", duration: 0.5, gain: 0.06 },
  click: { from: 520, to: 480, type: "sine", duration: 0.05, gain: 0.04 },
  // Phase 46: layered combat sounds — noise burst through a bandpass filter (no asset files).
  shot: { from: 900, to: 300, type: "square", duration: 0.1, gain: 0.05, noise: true },
  shotgun: { from: 480, to: 120, type: "square", duration: 0.28, gain: 0.07, noise: true },
  explosion: { from: 150, to: 45, type: "sawtooth", duration: 0.7, gain: 0.08, noise: true },
  reload: { from: 240, to: 140, type: "square", duration: 0.1, gain: 0.04 },
  empty: { from: 900, to: 640, type: "square", duration: 0.04, gain: 0.03 },
  heal: { from: 440, to: 880, type: "sine", duration: 0.25, gain: 0.04 },
};

let noiseBuffer: AudioBuffer | null = null;
function getNoiseBuffer(audio: AudioContext): AudioBuffer {
  if (!noiseBuffer) {
    noiseBuffer = audio.createBuffer(1, audio.sampleRate, audio.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    for (let i = 0; i < data.length; i += 1) data[i] = Math.random() * 2 - 1;
  }
  return noiseBuffer;
}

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
  if (audioContext.state === "suspended") audioContext.resume().catch(() => undefined);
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
    if (def.noise) {
      // Noise burst through a sweeping bandpass filter, with a low sine "thump" underneath.
      const source = audio.createBufferSource();
      source.buffer = getNoiseBuffer(audio);
      const filter = audio.createBiquadFilter();
      filter.type = "bandpass";
      filter.Q.value = 0.9;
      filter.frequency.setValueAtTime(def.from, now);
      filter.frequency.exponentialRampToValueAtTime(Math.max(def.to, 1), now + def.duration);
      const gain = audio.createGain();
      gain.gain.setValueAtTime(def.gain * 1.6, now);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + def.duration);
      source.connect(filter).connect(gain).connect(audio.destination);
      source.start(now);
      source.stop(now + def.duration + 0.02);
      const thump = audio.createOscillator();
      const thumpGain = audio.createGain();
      thump.type = "sine";
      thump.frequency.setValueAtTime(Math.max(def.to, 60), now);
      thumpGain.gain.setValueAtTime(def.gain, now);
      thumpGain.gain.exponentialRampToValueAtTime(0.0001, now + def.duration * 0.6);
      thump.connect(thumpGain).connect(audio.destination);
      thump.start(now);
      thump.stop(now + def.duration * 0.6 + 0.02);
      return;
    }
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

let pendingMusicMood: MusicMood | null = null;
let pendingMusicListener: (() => void) | null = null;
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
    // Phase 66: before the user gesture the context is suspended and nodes would pile up
    // silently. Defer the real start until the context is running.
    if (audio.state !== "running") {
      pendingMusicMood = mood;
      if (!pendingMusicListener) {
        pendingMusicListener = () => {
          if (audio.state !== "running" || !pendingMusicMood) return;
          audio.removeEventListener("statechange", pendingMusicListener!);
          pendingMusicListener = null;
          const next = pendingMusicMood;
          pendingMusicMood = null;
          music.start(next);
        };
        audio.addEventListener("statechange", pendingMusicListener);
      }
      return;
    }
    const { bass, bassGain } = startBass(audio, mood);
    const def = MUSIC_MOODS[mood];
    const state: MusicState = { mood, bass, bassGain, beat: 0, step: 0, timer: 0 };
    state.timer = window.setInterval(() => {
      if (!audioContext || audioContext.state !== "running") return;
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
    pendingMusicMood = null;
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

/** Phase 46 — FX factory: particle bursts, trauma camera shake, hit-stop and screen flashes.
 * Lives in the vendor runtime so every game gets juice without spending its size budget.
 * Usage: `import * as THREE from "three"; const fx = createFX(scene, THREE);` then
 * `fx.update(dt)` at the end of useGameLoop and `const sdt = dt * fx.timeScale()` for game time. */
type ThreeLike = {
  BufferGeometry: new () => any;
  BufferAttribute: new (array: Float32Array, itemSize: number) => any;
  PointsMaterial: new (opts: Record<string, unknown>) => any;
  Points: new (geometry: any, material: any) => any;
};
type FxScene = { add(obj: unknown): void; remove(obj: unknown): void };
type Burst = { points: any; velocity: Float32Array; life: number; maxLife: number; gravity: number };

export function createFX(scene: FxScene, THREE: ThreeLike) {
  const bursts: Burst[] = [];
  let trauma = 0;
  let hitStopUntil = 0;
  let vignetteEl: HTMLDivElement | null = null;
  return {
    /** Spawns a GPU point-burst (debris, sparks, impact puffs). Auto-removed after `life` seconds. */
    burst(opts: { x: number; y: number; z: number; color?: number; count?: number; speed?: number; size?: number; life?: number; gravity?: number }) {
      const { x, y, z, color = 0xffcc88, count = 24, speed = 6, size = 0.07, life = 0.55, gravity = -9 } = opts;
      const positions = new Float32Array(count * 3);
      const velocity = new Float32Array(count * 3);
      for (let i = 0; i < count; i += 1) {
        positions[i * 3] = x; positions[i * 3 + 1] = y; positions[i * 3 + 2] = z;
        const theta = Math.random() * Math.PI * 2;
        const phi = Math.acos(2 * Math.random() - 1);
        const v = speed * (0.4 + Math.random() * 0.6);
        velocity[i * 3] = Math.sin(phi) * Math.cos(theta) * v;
        velocity[i * 3 + 1] = Math.cos(phi) * v;
        velocity[i * 3 + 2] = Math.sin(phi) * Math.sin(theta) * v;
      }
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
      const material = new THREE.PointsMaterial({ color, size, transparent: true, opacity: 1, depthWrite: false });
      const points = new THREE.Points(geometry, material);
      scene.add(points);
      bursts.push({ points, velocity, life: Math.max(0.01, life), maxLife: Math.max(0.01, life), gravity });
    },
    /** Adds camera trauma (0–1). Read the offset with getShake() and apply to the camera each frame. */
    shake(amount = 0.3) {
      trauma = Math.min(1, trauma + amount);
    },
    /** Rotational camera offset from the current trauma (decays quadratically). */
    getShake() {
      const t = trauma * trauma;
      return { yaw: (Math.random() * 2 - 1) * t * 0.06, pitch: (Math.random() * 2 - 1) * t * 0.06, roll: (Math.random() * 2 - 1) * t * 0.04 };
    },
    /** Brief world freeze after a kill/hit. Multiply dt by fx.timeScale() inside the loop. */
    hitStop(seconds = 0.06) {
      hitStopUntil = Math.max(hitStopUntil, performance.now() + seconds * 1000);
    },
    timeScale() {
      return performance.now() < hitStopUntil ? 0.05 : 1;
    },
    /** Persistent screen-edge vignette (0–1): sharp combat feedback, never blur/chromatic split. */
    vignette(level = 0, color = "rgba(140,10,10,1)") {
      if (typeof document === "undefined") return;
      let el = vignetteEl;
      if (!el) {
        el = document.createElement("div");
        el.style.cssText = "position:fixed;inset:0;pointer-events:none;z-index:9996;transition:box-shadow 0.25s ease-out;";
        document.body.appendChild(el);
        vignetteEl = el;
      }
      el.style.boxShadow = level > 0 ? `inset 0 0 ${Math.round(60 + level * 120)}px ${Math.round(level * 70)}px ${color}` : "none";
    },
    /** Full-screen color flash (damage vignette, pickup glow). Pure DOM, no WebGL cost. */
    flash(color = "rgba(255,60,40,0.22)", ms = 110) {
      if (typeof document === "undefined") return;
      const el = document.createElement("div");
      el.style.cssText = `position:fixed;inset:0;pointer-events:none;z-index:9999;background:${color};opacity:1;transition:opacity ${ms}ms ease-out;`;
      document.body.appendChild(el);
      requestAnimationFrame(() => { el.style.opacity = "0"; });
      window.setTimeout(() => el.remove(), ms + 80);
    },
    /** Call at the end of useGameLoop: advances particles and decays trauma. */
    /** Phase 66: removes the vignette overlay and frees live bursts — call on unmount/restart. */
    dispose() {
      vignetteEl?.remove();
      vignetteEl = null;
      for (const burst of bursts.splice(0)) {
        scene.remove(burst.points);
        burst.points.geometry.dispose();
        burst.points.material.dispose();
      }
    },
    update(dt: number) {
      trauma = Math.max(0, trauma - dt * 1.6);
      for (let i = bursts.length - 1; i >= 0; i -= 1) {
        const burst = bursts[i];
        burst.life -= dt;
        const attr = burst.points.geometry.attributes.position as { array: Float32Array; count: number; needsUpdate: boolean };
        for (let j = 0; j < attr.count; j += 1) {
          burst.velocity[j * 3 + 1] += burst.gravity * dt;
          attr.array[j * 3] += burst.velocity[j * 3] * dt;
          attr.array[j * 3 + 1] += burst.velocity[j * 3 + 1] * dt;
          attr.array[j * 3 + 2] += burst.velocity[j * 3 + 2] * dt;
        }
        attr.needsUpdate = true;
        burst.points.material.opacity = Math.max(burst.life / burst.maxLife, 0);
        if (burst.life <= 0) {
          scene.remove(burst.points);
          burst.points.geometry.dispose();
          burst.points.material.dispose();
          bursts.splice(i, 1);
        }
      }
    },
  };
}
export type GameFX = ReturnType<typeof createFX>;

/** Phase 46 — tiny object pool for bullets/enemies/particles: no per-frame allocation spikes. */
export function createPool<T>(create: () => T, reset: (item: T) => void, size = 32) {
  const free: T[] = [];
  return {
    take(): T {
      return free.pop() ?? create();
    },
    release(item: T) {
      reset(item);
      if (free.length < size) free.push(item);
    },
    get freeCount() {
      return free.length;
    },
  };
}

/** Phase 46 — gamepad snapshot for the current frame; call inside useGameLoop (not a hook). */
export type GamepadSnapshot = { connected: boolean; axes: number[]; buttons: boolean[] };
export function getGamepad(): GamepadSnapshot {
  if (typeof navigator === "undefined" || typeof navigator.getGamepads !== "function") return { connected: false, axes: [], buttons: [] };
  const pad = navigator.getGamepads().find(candidate => candidate && candidate.connected);
  if (!pad) return { connected: false, axes: [], buttons: [] };
  return { connected: true, axes: Array.from(pad.axes), buttons: pad.buttons.map(button => button.pressed) };
}

/** Phase 48 — animation state machine for rigged GLB models. The game builds the mixer
 * (`new AnimationMixer(gltf.scene)` — it owns THREE), then hands it here with gltf.animations.
 * `anim.play("Run", 0.2)` crossfades; `anim.update(dt)` at the end of useGameLoop. */
type MixerLike = { clipAction(clip: unknown): { reset(): { fadeIn(s: number): { play(): void }; play(): void }; fadeOut(s: number): void; play(): void }; update(dt: number): void };
export function createAnimator(mixer: MixerLike, clips: ReadonlyArray<{ name: string }>) {
  const byName = new Map(clips.map(clip => [clip.name, clip]));
  let currentName: string | null = null;
  let currentAction: ReturnType<MixerLike["clipAction"]> | null = null;
  return {
    /** Crossfade to a clip (no-op for unknown names — never crashes the game). Returns success. */
    play(name: string, fadeSeconds = 0.2): boolean {
      if (name === currentName) return true;
      const clip = byName.get(name);
      if (!clip) return false;
      const next = mixer.clipAction(clip) as { reset(): { fadeIn(s: number): { play(): void } }; fadeOut(s: number): void };
      const restarted = next.reset();
      restarted.fadeIn(fadeSeconds).play();
      if (currentAction) currentAction.fadeOut(fadeSeconds);
      currentAction = next as ReturnType<MixerLike["clipAction"]>;
      currentName = name;
      return true;
    },
    /** Advance the mixer — call every frame inside useGameLoop. */
    update(dt: number) {
      mixer.update(dt);
    },
    get current(): string | null {
      return currentName;
    },
    get clipNames(): string[] {
      return [...byName.keys()];
    },
  };
}
export type Animator = ReturnType<typeof createAnimator>;

/** Best score of the session (the sandboxed frame cannot persist anything). */
export function useBestScore(): [number, (score: number) => void] {
  const [best, setBest] = React.useState(0);
  const save = React.useCallback((score: number) => {
    submitScore(score); // reported to the web leaderboard when published (self-reported, debounced, no-op elsewhere)
    setBest(current => (score > current ? score : current));
  }, []);
  return [best, save];
}

export * from "./systems";
export { submitScore };
export const game = { submitScore, useGameLoop, useKeys, usePointer, sfx, music, useBestScore, createFX, createPool, getGamepad, createAnimator, createPlayerStats, createWeaponRig, createWaveManager, createStyleMeter, createAugmentDeck, createOverdrive, createBossPhases, createTouchControls, createDamageNumbers };
