/**
 * Pure helpers behind `@amplify/motion` (the cinematic motion runtime of generated apps).
 * Kept dependency-free so they are unit-tested on the server and re-exported to generated code.
 */

/** Public API of `@amplify/motion`; the codegen prompt, the runtime and tests must agree on it. */
export const MOTION_EXPORTS = [
  "Reveal",
  "RevealText",
  "KenBurns",
  "Parallax",
  "ScrollScene",
  "HorizontalScroll",
  "Letterbox",
  "FilmGrain",
  "Vignette",
  "CountUp",
  "Marquee",
  "ScrollProgress",
  "Timecode",
  "useReducedMotion",
  "useInView",
  "useScrollProgress",
  "useScrollEffect",
  "clamp",
  "mix",
  "range",
] as const;

export function clamp(value: number, min = 0, max = 1) {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

/** Linear interpolation between `from` and `to` at `t` (clamped to 0–1). */
export function mix(from: number, to: number, t: number) {
  return from + (to - from) * clamp(t);
}

/** Remaps `t` from the window [start, end] to 0–1 (clamped): stages within one scroll scene. */
export function range(t: number, start: number, end: number) {
  if (end === start) return t >= end ? 1 : 0;
  return clamp((t - start) / (end - start));
}

type Rect = { top: number; height: number };

/** 0 when the element's top enters at the bottom of the viewport, 1 when its bottom leaves at the top. */
export function progressThrough(rect: Rect, viewport: number) {
  const total = rect.height + viewport;
  if (total <= 0) return 0;
  return clamp((viewport - rect.top) / total);
}

/** Progress of a pinned (sticky) scene: 0 when its top reaches the viewport top, 1 when it is about to unpin. */
export function pinnedProgress(rect: Rect, viewport: number) {
  const total = rect.height - viewport;
  if (total <= 0) return rect.top <= 0 ? 1 : 0;
  return clamp(-rect.top / total);
}

/** Reduced motion: scroll-linked scenes move in calm discrete steps instead of continuously. */
export function snapProgress(progress: number, steps = 4) {
  const count = Math.max(1, Math.round(steps));
  return Math.round(clamp(progress) * count) / count;
}

/** Vertical parallax offset (px) for an element; positive speed drifts slower than the page. */
export function parallaxOffset(rect: Rect, viewport: number, speed: number) {
  const centre = rect.top + rect.height / 2 - viewport / 2;
  const limit = viewport * 0.6;
  return Math.max(-limit, Math.min(limit, -centre * speed));
}

/** Film timecode HH:MM:SS:FF for a position in seconds (24 fps by default). */
export function formatTimecode(seconds: number, fps = 24) {
  const rate = Math.max(1, Math.round(fps));
  const totalFrames = Math.max(0, Math.floor(clamp(seconds, 0, 359_999) * rate));
  const frames = totalFrames % rate;
  const totalSeconds = Math.floor(totalFrames / rate);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${pad(Math.floor(totalSeconds / 3600))}:${pad(Math.floor(totalSeconds / 60) % 60)}:${pad(totalSeconds % 60)}:${pad(frames)}`;
}

/** Ease-out cubic for count-ups and short tweens. */
export function easeOutCubic(t: number) {
  const x = 1 - clamp(t);
  return 1 - x * x * x;
}

/** Splits display text into lines (explicit "\n") and words, keeping Icelandic characters intact. */
export function splitWords(text: string) {
  return String(text ?? "")
    .split(/\r?\n/)
    .map(line => line.split(/\s+/).filter(Boolean))
    .filter(line => line.length > 0);
}

/** Ken Burns focal points → translate (% of the frame) used at the start/end of the slow camera move. */
export const KEN_BURNS_FOCUS = {
  center: [0, 0],
  top: [0, 3],
  bottom: [0, -3],
  left: [3, 0],
  right: [-3, 0],
  "top-left": [3, 3],
  "top-right": [-3, 3],
  "bottom-left": [3, -3],
  "bottom-right": [-3, -3],
} as const satisfies Record<string, readonly [number, number]>;
export type KenBurnsFocus = keyof typeof KEN_BURNS_FOCUS;
export function kenBurnsPoint(focus: string | undefined, fallback: KenBurnsFocus = "center") {
  const key = (focus && Object.prototype.hasOwnProperty.call(KEN_BURNS_FOCUS, focus) ? focus : fallback) as KenBurnsFocus;
  return KEN_BURNS_FOCUS[key];
}
