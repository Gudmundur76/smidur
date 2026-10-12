/**
 * `@amplify/motion` — cinematic motion primitives for generated Amplify apps (sandbox runtime).
 *
 * Every primitive animates transform/opacity (Reveal "curtain" uses clip-path), pauses work offscreen,
 * shares one passive scroll/resize loop and honours `prefers-reduced-motion` with a calm, fully readable
 * state. No dependencies beyond React; images come from the Visual Kit paths the app is given.
 */
import * as React from "react";
import {
  clamp,
  easeOutCubic,
  formatTimecode,
  kenBurnsPoint,
  mix,
  parallaxOffset,
  pinnedProgress,
  progressThrough,
  range,
  snapProgress,
  splitWords,
} from "../../../shared/motionMath";

export { clamp, mix, range };

type AnyProps = Record<string, unknown>;
const isBrowser = typeof window !== "undefined" && typeof document !== "undefined";
const EASE = "cubic-bezier(0.22, 1, 0.36, 1)";

/* ---------------------------------------------------------------- shared styles */

const MOTION_CSS = `
@keyframes amp-kenburns { from { transform: translate3d(var(--amp-kb-x0), var(--amp-kb-y0), 0) scale(var(--amp-kb-s0)); } to { transform: translate3d(var(--amp-kb-x1), var(--amp-kb-y1), 0) scale(var(--amp-kb-s1)); } }
@keyframes amp-grain { 0% { transform: translate3d(0,0,0); } 20% { transform: translate3d(-4%,3%,0); } 40% { transform: translate3d(3%,-5%,0); } 60% { transform: translate3d(-6%,-2%,0); } 80% { transform: translate3d(5%,4%,0); } 100% { transform: translate3d(0,0,0); } }
@keyframes amp-marquee { from { transform: translate3d(0,0,0); } to { transform: translate3d(-50%,0,0); } }
.amp-sticky { position: sticky; top: 0; height: 100vh; height: 100svh; overflow: hidden; }
.amp-marquee:hover .amp-marquee-track[data-pause="true"] { animation-play-state: paused; }
@media (prefers-reduced-motion: reduce) {
  .amp-kenburns-img, .amp-grain-layer, .amp-marquee-track { animation: none !important; }
}
`;
let stylesInjected = false;
function ensureStyles() {
  if (stylesInjected || !isBrowser) return;
  stylesInjected = true;
  const style = document.createElement("style");
  style.setAttribute("data-amplify-motion", "");
  style.textContent = MOTION_CSS;
  document.head.appendChild(style);
}

const VISUALLY_HIDDEN: React.CSSProperties = {
  position: "absolute",
  width: 1,
  height: 1,
  padding: 0,
  margin: -1,
  overflow: "hidden",
  clip: "rect(0 0 0 0)",
  whiteSpace: "nowrap",
  border: 0,
};

/* ---------------------------------------------------------------- reduced motion */

const REDUCED_QUERY = "(prefers-reduced-motion: reduce)";
function readReduced() {
  return isBrowser && typeof window.matchMedia === "function" && window.matchMedia(REDUCED_QUERY).matches;
}
function subscribeReduced(listener: () => void) {
  if (!isBrowser || typeof window.matchMedia !== "function") return () => undefined;
  const query = window.matchMedia(REDUCED_QUERY);
  query.addEventListener?.("change", listener);
  return () => query.removeEventListener?.("change", listener);
}
/** True when the visitor asked the system for reduced motion (live). */
export function useReducedMotion(): boolean {
  return React.useSyncExternalStore(subscribeReduced, readReduced, () => false);
}

/* ---------------------------------------------------------------- frame loop */

type FrameTask = () => void;
const tasks = new Set<FrameTask>();
let frameScheduled = false;
let frameId = 0;
const reportedTasks = new WeakSet<object>();
let listening = false;
let resizeObserver: ResizeObserver | null = null;
function runFrame() {
  frameScheduled = false;
  frameId = 0;
  tasks.forEach(task => {
    try {
      task();
    } catch (error) {
      // One broken subscriber must not stop the others — but surface it (once per task)
      // through the window error handler so the host's amplify:error / auto-fix sees it.
      if (!reportedTasks.has(task)) {
        reportedTasks.add(task);
        setTimeout(() => { throw error; });
      }
    }
  });
}
function scheduleFrame() {
  if (frameScheduled || !isBrowser) return;
  frameScheduled = true;
  frameId = window.requestAnimationFrame(runFrame);
}
function ensureListening() {
  if (listening || !isBrowser) return;
  listening = true;
  window.addEventListener("scroll", scheduleFrame, { passive: true });
  window.addEventListener("resize", scheduleFrame, { passive: true });
  if (typeof ResizeObserver === "function") {
    resizeObserver = new ResizeObserver(scheduleFrame);
    resizeObserver.observe(document.documentElement);
  }
}
/** Tears the shared loop down when the last subscriber leaves: no listeners, observer or frame remain. */
function stopListening() {
  if (!listening || !isBrowser) return;
  listening = false;
  window.removeEventListener("scroll", scheduleFrame);
  window.removeEventListener("resize", scheduleFrame);
  resizeObserver?.disconnect();
  resizeObserver = null;
  if (frameScheduled) window.cancelAnimationFrame(frameId);
  frameScheduled = false;
  frameId = 0;
}
function useFrameTask(task: FrameTask, active = true) {
  const latest = React.useRef(task);
  React.useLayoutEffect(() => {
    latest.current = task;
  });
  React.useEffect(() => {
    if (!active || !isBrowser) return;
    const run = () => latest.current();
    tasks.add(run);
    ensureListening();
    scheduleFrame();
    return () => {
      tasks.delete(run);
      if (tasks.size === 0) stopListening();
    };
  }, [active]);
}
function viewportHeight() {
  return isBrowser ? window.innerHeight || document.documentElement.clientHeight || 1 : 1;
}

/* ---------------------------------------------------------------- hooks */

type InViewOptions = { once?: boolean; margin?: string; amount?: number };
/** True once the element enters the viewport (or while it is in view with `once: false`). */
export function useInView<T extends Element>(ref: React.RefObject<T | null>, options: InViewOptions = {}): boolean {
  const { once = true, margin = "0px 0px -12% 0px", amount = 0 } = options;
  const [inView, setInView] = React.useState(false);
  React.useEffect(() => {
    const element = ref.current;
    if (!element) return;
    if (typeof IntersectionObserver !== "function") {
      setInView(true);
      return;
    }
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          setInView(true);
          if (once) observer.disconnect();
        } else if (!once) {
          setInView(false);
        }
      }
    }, { rootMargin: margin, threshold: clamp(amount) });
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref, once, margin, amount]);
  return inView;
}

type ProgressMode = "through" | "pinned";
function measure(element: Element, mode: ProgressMode) {
  const rect = element.getBoundingClientRect();
  const viewport = viewportHeight();
  return mode === "pinned" ? pinnedProgress(rect, viewport) : progressThrough(rect, viewport);
}

/**
 * Calls `effect(progress, element)` every frame the page scrolls, without re-rendering React —
 * the fastest way to drive styles from scroll. progress: "through" = 0→1 as the element crosses the
 * viewport; "pinned" = 0→1 while a tall section is scrolled past.
 */
export function useScrollEffect<T extends HTMLElement>(
  ref: React.RefObject<T | null>,
  effect: (progress: number, element: T) => void,
  mode: ProgressMode = "through",
) {
  const reduced = useReducedMotion();
  const last = React.useRef(-1);
  useFrameTask(() => {
    const element = ref.current;
    if (!element) return;
    // Reduced motion: the effect still runs, but only in four calm steps (no continuous animation).
    const raw = measure(element, mode);
    const next = reduced ? snapProgress(raw, 4) : raw;
    if (reduced && next === last.current) return;
    last.current = next;
    effect(next, element);
  });
}

/** Scroll progress (0–1) of an element as React state (re-renders on change; prefer useScrollEffect for heavy scenes). */
export function useScrollProgress<T extends HTMLElement>(ref: React.RefObject<T | null>, mode: ProgressMode = "through"): number {
  const [progress, setProgress] = React.useState(0);
  const last = React.useRef(-1);
  const reduced = useReducedMotion();
  useFrameTask(() => {
    const element = ref.current;
    if (!element) return;
    const raw = measure(element, mode);
    const next = reduced ? snapProgress(raw, 4) : raw;
    if (next === last.current) return;
    if (Math.abs(next - last.current) < 0.002 && next !== 0 && next !== 1) return;
    last.current = next;
    setProgress(next);
  });
  return progress;
}

/* ---------------------------------------------------------------- Reveal */

type RevealVariant = "rise" | "fade" | "scale" | "left" | "right" | "curtain";
type RevealProps = {
  as?: React.ElementType;
  variant?: RevealVariant;
  delay?: number;
  duration?: number;
  distance?: number;
  once?: boolean;
  className?: string;
  style?: React.CSSProperties;
  children?: React.ReactNode;
} & AnyProps;
function hiddenStyle(variant: RevealVariant, distance: number): React.CSSProperties {
  switch (variant) {
    case "fade":
      return { opacity: 0 };
    case "scale":
      return { opacity: 0, transform: "scale(0.94)" };
    case "left":
      return { opacity: 0, transform: `translate3d(${-distance}px,0,0)` };
    case "right":
      return { opacity: 0, transform: `translate3d(${distance}px,0,0)` };
    case "curtain":
      return { clipPath: "inset(0 0 100% 0)", transform: "scale(1.04)" };
    default:
      return { opacity: 0, transform: `translate3d(0,${distance}px,0)` };
  }
}
/** Fades/slides its content in when it enters the viewport. */
export function Reveal({ as = "div", variant = "rise", delay = 0, duration = 900, distance = 28, once = true, className, style, children, ...rest }: RevealProps) {
  const ref = React.useRef<HTMLElement | null>(null);
  const reduced = useReducedMotion();
  const inView = useInView(ref, { once });
  const shown = reduced || inView;
  const transitionProps = variant === "curtain" ? ["clip-path", "transform"] : ["opacity", "transform"];
  const motionStyle: React.CSSProperties = reduced
    ? {}
    : {
        ...(shown ? { opacity: 1, transform: "none", clipPath: variant === "curtain" ? "inset(0 0 0% 0)" : undefined } : hiddenStyle(variant, distance)),
        transition: transitionProps.map(prop => `${prop} ${duration}ms ${EASE} ${delay}ms`).join(", "),
        willChange: shown ? undefined : transitionProps.join(", "),
      };
  return React.createElement(as, { ...rest, ref, className, style: { ...motionStyle, ...style } }, children);
}

/* ---------------------------------------------------------------- RevealText */

type RevealTextProps = {
  text: string;
  as?: React.ElementType;
  className?: string;
  style?: React.CSSProperties;
  delay?: number;
  stagger?: number;
  duration?: number;
  once?: boolean;
} & AnyProps;
/** Display text revealed word by word from behind a mask ("\n" = line break). Screen readers get the plain text. */
export function RevealText({ text, as = "h2", className, style, delay = 0, stagger = 70, duration = 1000, once = true, ...rest }: RevealTextProps) {
  const ref = React.useRef<HTMLElement | null>(null);
  const reduced = useReducedMotion();
  const inView = useInView(ref, { once });
  const shown = reduced || inView;
  const lines = splitWords(text);
  let index = 0;
  const content = lines.map((words, lineIndex) =>
    React.createElement(
      "span",
      { key: lineIndex, "aria-hidden": true, style: { display: "block" } },
      words.map((word, wordIndex) => {
        const order = index++;
        return React.createElement(
          React.Fragment,
          { key: wordIndex },
          React.createElement(
            "span",
            // Padding keeps Icelandic accents (Á, Ó, Ý) and descenders (þ, g, ý) inside the mask.
            { style: { display: "inline-block", overflow: "hidden", verticalAlign: "top", padding: "0.14em 0.04em 0.16em", margin: "-0.14em -0.04em -0.16em" } },
            React.createElement(
              "span",
              {
                style: reduced
                  ? { display: "inline-block" }
                  : {
                      display: "inline-block",
                      transform: shown ? "translate3d(0,0,0)" : "translate3d(0,112%,0)",
                      opacity: shown ? 1 : 0,
                      transition: `transform ${duration}ms ${EASE} ${delay + order * stagger}ms, opacity ${Math.round(duration * 0.6)}ms ease-out ${delay + order * stagger}ms`,
                    },
              },
              word,
            ),
          ),
          wordIndex < words.length - 1 ? " " : null,
        );
      }),
    ),
  );
  return React.createElement(
    as,
    { ...rest, ref, className, style },
    React.createElement("span", { style: VISUALLY_HIDDEN }, lines.map(words => words.join(" ")).join(" ")),
    content,
  );
}

/* ---------------------------------------------------------------- KenBurns */

type KenBurnsProps = {
  src: string;
  alt: string;
  className?: string;
  imgClassName?: string;
  style?: React.CSSProperties;
  /** Start and end focus of the slow camera move. */
  from?: string;
  to?: string;
  zoom?: number;
  /** Seconds for one pass (the move then plays back). */
  duration?: number;
  eager?: boolean;
  children?: React.ReactNode;
};
/** A still image with a slow cinematic camera move (zoom + drift); pauses offscreen. */
export function KenBurns({ src, alt, className, imgClassName, style, from = "center", to = "top-right", zoom = 1.14, duration = 22, eager = false, children }: KenBurnsProps) {
  ensureStyles();
  const ref = React.useRef<HTMLDivElement | null>(null);
  const reduced = useReducedMotion();
  const inView = useInView(ref, { once: false, margin: "10% 0px 10% 0px" });
  const [x0, y0] = kenBurnsPoint(from, "center");
  const [x1, y1] = kenBurnsPoint(to, "top-right");
  const scale = clamp(zoom, 1, 1.4);
  const vars = {
    "--amp-kb-x0": `${x0}%`,
    "--amp-kb-y0": `${y0}%`,
    "--amp-kb-x1": `${x1}%`,
    "--amp-kb-y1": `${y1}%`,
    "--amp-kb-s0": String(Math.min(scale, 1 + (scale - 1) * 0.35)),
    "--amp-kb-s1": String(scale),
  } as React.CSSProperties;
  const imgStyle: React.CSSProperties = {
    position: "absolute",
    inset: 0,
    width: "100%",
    height: "100%",
    objectFit: "cover",
    ...(reduced
      ? {}
      : {
          animation: `amp-kenburns ${clamp(duration, 4, 120)}s ease-in-out infinite alternate both`,
          animationPlayState: inView ? "running" : "paused",
          willChange: "transform",
        }),
  };
  return React.createElement(
    "div",
    { ref, className, style: { position: "relative", overflow: "hidden", ...vars, ...style } },
    React.createElement("img", { src, alt, className: ["amp-kenburns-img", imgClassName].filter(Boolean).join(" "), style: imgStyle, loading: eager ? "eager" : "lazy", decoding: "async", draggable: false }),
    children,
  );
}

/* ---------------------------------------------------------------- Parallax */

type ParallaxProps = {
  speed?: number;
  /** Extra scale so moving images never reveal their edges (e.g. 0.12). */
  overscan?: number;
  className?: string;
  innerClassName?: string;
  style?: React.CSSProperties;
  children?: React.ReactNode;
};
/** Content drifts slower (speed > 0) or faster (speed < 0) than the page for depth. Measures the outer box. */
export function Parallax({ speed = 0.2, overscan = 0, className, innerClassName, style, children }: ParallaxProps) {
  const outer = React.useRef<HTMLDivElement | null>(null);
  const inner = React.useRef<HTMLDivElement | null>(null);
  const reduced = useReducedMotion();
  const scale = 1 + clamp(overscan, 0, 0.5);
  useFrameTask(() => {
    const box = outer.current;
    const layer = inner.current;
    if (!box || !layer) return;
    const rect = box.getBoundingClientRect();
    const viewport = viewportHeight();
    if (rect.bottom < -viewport || rect.top > viewport * 2) return;
    const offset = parallaxOffset(rect, viewport, clamp(speed, -1, 1));
    layer.style.transform = `translate3d(0, ${offset.toFixed(1)}px, 0) scale(${scale})`;
  }, !reduced);
  return React.createElement(
    "div",
    { ref: outer, className, style },
    React.createElement(
      "div",
      { ref: inner, className: innerClassName, style: { height: "100%", width: "100%", transform: scale !== 1 ? `scale(${scale})` : undefined, willChange: reduced ? undefined : "transform" } },
      children,
    ),
  );
}

/* ---------------------------------------------------------------- ScrollScene */

type SceneRender = (progress: number, state: { reduced: boolean }) => React.ReactNode;
type ScrollSceneProps = {
  /** Scene length in viewport heights (1.5–4). */
  length?: number;
  className?: string;
  stickyClassName?: string;
  style?: React.CSSProperties;
  id?: string;
  "aria-label"?: string;
  children?: React.ReactNode | SceneRender;
};
/**
 * A pinned scene: the inner frame sticks to the viewport while the section is scrolled through.
 * Children may be a function of progress (0–1); the frame also gets the CSS variable --progress.
 * Reduced motion: progress advances in calm steps (0, .25, .5, .75, 1).
 */
export function ScrollScene({ length = 2.5, className, stickyClassName, style, id, children, ...rest }: ScrollSceneProps) {
  ensureStyles();
  const outer = React.useRef<HTMLElement | null>(null);
  const frame = React.useRef<HTMLDivElement | null>(null);
  const reduced = useReducedMotion();
  const renderProp = typeof children === "function";
  const [progress, setProgress] = React.useState(0);
  const last = React.useRef(-1);
  useFrameTask(() => {
    const section = outer.current;
    if (!section) return;
    const raw = measure(section, "pinned");
    const next = reduced ? snapProgress(raw, 4) : raw;
    if (Math.abs(next - last.current) < 0.0015 && next !== 0 && next !== 1) return;
    last.current = next;
    frame.current?.style.setProperty("--progress", next.toFixed(4));
    if (renderProp) setProgress(next);
  });
  const height = `${clamp(length, 1, 6) * 100}vh`;
  return React.createElement(
    "section",
    { ...rest, ref: outer, id, className, style: { position: "relative", height, ...style } },
    React.createElement(
      "div",
      { ref: frame, className: ["amp-sticky", stickyClassName].filter(Boolean).join(" "), style: { ["--progress" as string]: "0" } },
      renderProp ? (children as SceneRender)(progress, { reduced }) : children,
    ),
  );
}

/* ---------------------------------------------------------------- HorizontalScroll */

type HorizontalScrollProps = {
  className?: string;
  trackClassName?: string;
  style?: React.CSSProperties;
  id?: string;
  "aria-label"?: string;
  children?: React.ReactNode;
};
/** A pinned row that slides sideways while the page scrolls down. Reduced motion: a native swipeable row. */
export function HorizontalScroll({ className, trackClassName, style, id, children, ...rest }: HorizontalScrollProps) {
  ensureStyles();
  const outer = React.useRef<HTMLElement | null>(null);
  const track = React.useRef<HTMLDivElement | null>(null);
  const reduced = useReducedMotion();
  const [distance, setDistance] = React.useState(0);
  React.useEffect(() => {
    const element = track.current;
    if (!element || reduced) return;
    const update = () => setDistance(Math.max(0, element.scrollWidth - window.innerWidth));
    update();
    if (typeof ResizeObserver !== "function") return;
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, [reduced]);
  useFrameTask(() => {
    const section = outer.current;
    const row = track.current;
    if (!section || !row) return;
    const progress = measure(section, "pinned");
    row.style.transform = `translate3d(${(-progress * distance).toFixed(1)}px, 0, 0)`;
  }, !reduced && distance > 0);
  if (reduced || distance <= 0) {
    return React.createElement(
      "section",
      { ...rest, ref: outer, id, className, style: { position: "relative", ...style } },
      React.createElement("div", { ref: track, className: trackClassName, style: { overflowX: "auto", scrollSnapType: "x mandatory" } }, children),
    );
  }
  return React.createElement(
    "section",
    { ...rest, ref: outer, id, className, style: { position: "relative", height: `calc(100vh + ${distance}px)`, ...style } },
    React.createElement(
      "div",
      { className: "amp-sticky", style: { display: "flex", alignItems: "center" } },
      React.createElement("div", { ref: track, className: trackClassName, style: { width: "max-content", willChange: "transform" } }, children),
    ),
  );
}

/* ---------------------------------------------------------------- Letterbox, FilmGrain, Vignette */

type LetterboxProps = {
  /** Bar height at the start (CSS length). */
  size?: string;
  /** Bar height that remains after opening (CSS length, "0px" = fully open). */
  rest?: string;
  color?: string;
  delay?: number;
  duration?: number;
  className?: string;
};
/** Cinema bars that open when the scene loads. Place inside a relatively positioned hero. */
export function Letterbox({ size = "14vh", rest = "0px", color = "#000", delay = 250, duration = 1600, className }: LetterboxProps) {
  const reduced = useReducedMotion();
  const [open, setOpen] = React.useState(reduced);
  React.useEffect(() => {
    if (reduced) {
      setOpen(true);
      return;
    }
    const timer = window.setTimeout(() => setOpen(true), Math.max(0, delay));
    return () => window.clearTimeout(timer);
  }, [reduced, delay]);
  const bar = (edge: "top" | "bottom"): React.CSSProperties => ({
    position: "absolute",
    left: 0,
    right: 0,
    [edge]: 0,
    height: size,
    background: color,
    transform: open ? `translate3d(0, calc(${edge === "top" ? "-1" : "1"} * (100% - ${rest})), 0)` : "translate3d(0,0,0)",
    transition: reduced ? undefined : `transform ${duration}ms ${EASE}`,
  });
  return React.createElement(
    "div",
    { "aria-hidden": true, className, style: { position: "absolute", inset: 0, pointerEvents: "none", overflow: "hidden", zIndex: 20 } },
    React.createElement("div", { style: bar("top") }),
    React.createElement("div", { style: bar("bottom") }),
  );
}

const GRAIN_SVG =
  "data:image/svg+xml;utf8," +
  encodeURIComponent(
    "<svg xmlns='http://www.w3.org/2000/svg' width='180' height='180'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='3' stitchTiles='stitch'/><feColorMatrix values='0 0 0 0 0.5  0 0 0 0 0.5  0 0 0 0 0.5  0 0 0 0.9 0'/></filter><rect width='100%' height='100%' filter='url(#n)'/></svg>",
  );
/** Fine animated 35mm grain over the whole page (decorative, never blocks clicks). Use once in App. */
export function FilmGrain({ opacity = 0.07, className }: { opacity?: number; className?: string }) {
  ensureStyles();
  const reduced = useReducedMotion();
  return React.createElement(
    "div",
    { "aria-hidden": true, className, style: { position: "fixed", inset: 0, pointerEvents: "none", overflow: "hidden", zIndex: 60, opacity: clamp(opacity, 0, 0.2), mixBlendMode: "overlay" } },
    React.createElement("div", {
      className: "amp-grain-layer",
      style: {
        position: "absolute",
        inset: "-50%",
        backgroundImage: `url("${GRAIN_SVG}")`,
        backgroundSize: "180px 180px",
        animation: reduced ? undefined : "amp-grain 0.9s steps(6) infinite",
      },
    }),
  );
}

/** Darkened frame edges that pull the eye to the centre. Place inside a relatively positioned element. */
export function Vignette({ strength = 0.55, color = "0,0,0", className }: { strength?: number; color?: string; className?: string }) {
  const rgb = /^\d{1,3},\s*\d{1,3},\s*\d{1,3}$/.test(color) ? color : "0,0,0";
  return React.createElement("div", {
    "aria-hidden": true,
    className,
    style: { position: "absolute", inset: 0, pointerEvents: "none", background: `radial-gradient(ellipse at center, rgba(${rgb},0) 42%, rgba(${rgb},${clamp(strength)}) 100%)` },
  });
}

/* ---------------------------------------------------------------- CountUp, Marquee */

type CountUpProps = { to: number; from?: number; duration?: number; decimals?: number; prefix?: string; suffix?: string; className?: string; style?: React.CSSProperties };
/** Counts to a number (Icelandic formatting) when it scrolls into view. */
export function CountUp({ to, from = 0, duration = 1800, decimals = 0, prefix = "", suffix = "", className, style }: CountUpProps) {
  const ref = React.useRef<HTMLSpanElement | null>(null);
  const reduced = useReducedMotion();
  const inView = useInView(ref, { once: true });
  const digits = Math.max(0, Math.min(4, Math.round(decimals)));
  const format = React.useMemo(() => new Intl.NumberFormat("is-IS", { minimumFractionDigits: digits, maximumFractionDigits: digits }), [digits]);
  const [value, setValue] = React.useState(reduced ? to : from);
  React.useEffect(() => {
    if (reduced) {
      setValue(to);
      return;
    }
    if (!inView) return;
    let frame = 0;
    const started = performance.now();
    const tick = (now: number) => {
      const t = clamp((now - started) / Math.max(200, duration));
      setValue(from + (to - from) * easeOutCubic(t));
      if (t < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [inView, reduced, from, to, duration]);
  const final = `${prefix}${format.format(to)}${suffix}`;
  return React.createElement(
    "span",
    { ref, className, style: { fontVariantNumeric: "tabular-nums", ...style } },
    React.createElement("span", { style: VISUALLY_HIDDEN }, final),
    React.createElement("span", { "aria-hidden": true }, `${prefix}${format.format(value)}${suffix}`),
  );
}

type MarqueeProps = { children?: React.ReactNode; speed?: number; reverse?: boolean; pauseOnHover?: boolean; gap?: string; className?: string; trackClassName?: string };
/** An endless, slow horizontal loop (credits, clients, keywords). Reduced motion: a static row. */
export function Marquee({ children, speed = 50, reverse = false, pauseOnHover = true, gap = "3rem", className, trackClassName }: MarqueeProps) {
  ensureStyles();
  const reduced = useReducedMotion();
  const track = React.useRef<HTMLDivElement | null>(null);
  const [seconds, setSeconds] = React.useState(30);
  React.useEffect(() => {
    const element = track.current;
    if (!element || reduced) return;
    const update = () => setSeconds(Math.max(8, element.scrollWidth / 2 / Math.max(10, speed)));
    update();
    if (typeof ResizeObserver !== "function") return;
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, [reduced, speed]);
  const group = (hidden: boolean) =>
    React.createElement("div", { "aria-hidden": hidden || undefined, style: { display: "flex", flexShrink: 0, alignItems: "center", gap, paddingRight: gap } }, children);
  return React.createElement(
    "div",
    { className: ["amp-marquee", className].filter(Boolean).join(" "), style: { overflow: "hidden" } },
    React.createElement(
      "div",
      {
        ref: track,
        className: ["amp-marquee-track", trackClassName].filter(Boolean).join(" "),
        "data-pause": pauseOnHover ? "true" : "false",
        style: {
          display: "flex",
          width: "max-content",
          animation: reduced ? undefined : `amp-marquee ${seconds.toFixed(1)}s linear infinite`,
          animationDirection: reverse ? "reverse" : "normal",
        },
      },
      group(false),
      reduced ? null : group(true),
    ),
  );
}

/* ---------------------------------------------------------------- ScrollProgress, Timecode */

function pageProgress() {
  const doc = document.documentElement;
  const max = doc.scrollHeight - window.innerHeight;
  return max > 0 ? clamp(window.scrollY / max) : 0;
}
/** A thin fixed bar showing how far the visitor is through the page (like a film timeline). */
export function ScrollProgress({ color = "currentColor", height = 2, className }: { color?: string; height?: number; className?: string }) {
  const bar = React.useRef<HTMLDivElement | null>(null);
  const reduced = useReducedMotion();
  useFrameTask(() => {
    if (bar.current) bar.current.style.transform = `scaleX(${pageProgress().toFixed(4)})`;
  }, !reduced);
  // Decorative: hidden entirely for visitors who asked for reduced motion.
  if (reduced) return null;
  return React.createElement("div", {
    ref: bar,
    "aria-hidden": true,
    className,
    style: { position: "fixed", left: 0, right: 0, top: 0, height: clamp(height, 1, 8), background: color, transform: "scaleX(0)", transformOrigin: "0 50%", zIndex: 70, pointerEvents: "none" },
  });
}
/** Film timecode (HH:MM:SS:FF) that runs with the page scroll. Decorative. */
export function Timecode({ duration = 96, fps = 24, className, style }: { duration?: number; fps?: number; className?: string; style?: React.CSSProperties }) {
  const ref = React.useRef<HTMLSpanElement | null>(null);
  const reduced = useReducedMotion();
  useFrameTask(() => {
    // Reduced motion: the counter jumps between four chapter marks instead of running.
    const progress = reduced ? snapProgress(pageProgress(), 4) : pageProgress();
    if (ref.current) ref.current.textContent = formatTimecode(progress * Math.max(1, duration), fps);
  });
  return React.createElement("span", { ref, "aria-hidden": true, className, style: { fontVariantNumeric: "tabular-nums", ...style } }, formatTimecode(0, fps));
}

export const motion = {
  Reveal,
  RevealText,
  KenBurns,
  Parallax,
  ScrollScene,
  HorizontalScroll,
  Letterbox,
  FilmGrain,
  Vignette,
  CountUp,
  Marquee,
  ScrollProgress,
  Timecode,
  useReducedMotion,
  useInView,
  useScrollProgress,
  useScrollEffect,
  clamp,
  mix,
  range,
};
