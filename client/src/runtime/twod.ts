/**
 * Phase 79: `@amplify/game/2d` — the 2D graphics core for generated games (no dependencies).
 *
 * Immediate-mode Canvas 2D on a fixed *virtual* resolution (height is fixed, width follows the
 * screen aspect), so a game is written once in "virtual pixels" and stays sharp on any screen.
 * Pixel-art mode renders into a low-res buffer and scales it up with nearest-neighbour filtering.
 *
 *   const stage = createStage2D({ canvas, height: 360, pixelArt: true });
 *   stage.begin();
 *   drawParallax(stage, sky, { factor: 0.1 });
 *   stage.world(ctx => { drawTilemap(ctx, map, stage); hero.draw(ctx, body.x, body.y); });
 *   lighting.draw();
 *   stage.screen(ctx => drawText(ctx, "NIGHT 01 / 09", 16, 24, { size: 14 }));
 *   stage.end();
 */

export type Vec2 = { x: number; y: number };
type Ctx = CanvasRenderingContext2D;

// --- small math helpers -------------------------------------------------------------------------
export const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
/** Frame-rate independent smoothing: `damp(current, target, 10, dt)`. */
export const damp = (current: number, target: number, rate: number, dt: number) => lerp(current, target, 1 - Math.exp(-rate * dt));

function hexToRgb(color: string): [number, number, number] {
  const hex = color.replace("#", "");
  const full = hex.length === 3 ? hex.split("").map(c => c + c).join("") : hex.padEnd(6, "0").slice(0, 6);
  const value = Number.parseInt(full, 16);
  return Number.isFinite(value) ? [(value >> 16) & 255, (value >> 8) & 255, value & 255] : [255, 255, 255];
}
function rgba(color: string, alpha: number) {
  const [r, g, b] = hexToRgb(color);
  return `rgba(${r},${g},${b},${clamp(alpha, 0, 1)})`;
}
function makeCanvas(width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  return canvas;
}

// --- images -------------------------------------------------------------------------------------
const imageCache = new Map<string, Promise<HTMLImageElement>>();
/**
 * Loads an image once (cached). CORS-enabled first so the canvas stays readable (screenshots,
 * hit-flash silhouettes); falls back to a plain load when the host sends no CORS headers.
 */

/**
 * Phase 97b: generated code sometimes calls a method the runtime does not have (`fx.flash()`,
 * `stage.shake()`). Instead of crashing the whole game, unknown methods become no-ops and log
 * one warning that lists the real API — the playtest bot reports it so the repair round fixes it.
 */
const FORGIVING_SKIP = new Set(["then", "toJSON", "constructor", "$$typeof", "asymmetricMatch", "nodeType", "tagName", "prototype", "length", "valueOf", "toString"]);
/**
 * Phase 103: canvas safety net. Generated games often compute a radius or gradient stop that
 * goes slightly negative/out of range for one frame (shrinking explosions, fades) — the browser
 * then throws IndexSizeError and the whole game dies. Clamp instead and warn once.
 */
const canvasWarned = new Set<string>();
function canvasWarn(what: string) {
  if (canvasWarned.has(what)) return;
  canvasWarned.add(what);
  console.warn(`[amplify/2d] ${what} – clamped instead of crashing. Fix the value in game code.`);
}
const fin = (v: number) => (Number.isFinite(v) ? v : 0);
function installCanvasGuard(proto: any) {
  if (!proto || proto.__amplifyGuard) return;
  Object.defineProperty(proto, "__amplifyGuard", { value: true });
  const wrap = (name: string, fix: (args: any[]) => boolean | void) => {
    const orig = proto[name];
    if (typeof orig !== "function") return;
    proto[name] = function (this: any, ...args: any[]) {
      if (fix(args) === false) return undefined;
      return orig.apply(this, args);
    };
  };
  const radius = (label: string, ...idx: number[]) => (args: any[]) => {
    for (const i of idx) {
      if (args.length > i && !(args[i] >= 0)) {
        canvasWarn(`${label}: negative or invalid radius (${args[i]})`);
        args[i] = Math.max(0, fin(args[i]));
      }
    }
  };
  wrap("arc", radius("arc", 2));
  wrap("arcTo", radius("arcTo", 4));
  wrap("ellipse", radius("ellipse", 2, 3));
  wrap("createRadialGradient", radius("createRadialGradient", 2, 5));
  wrap("roundRect", args => {
    const r = args[4];
    if (typeof r === "number" && !(r >= 0)) { canvasWarn(`roundRect: negative radius (${r})`); args[4] = Math.max(0, fin(r)); }
    else if (Array.isArray(r) && r.some(v => !(typeof v === "number" ? v >= 0 : true))) { canvasWarn("roundRect: negative radius"); args[4] = r.map(v => (typeof v === "number" ? Math.max(0, fin(v)) : v)); }
    if (!(Math.abs(args[2]) >= 0) || !(Math.abs(args[3]) >= 0)) return false;
  });
  wrap("drawImage", args => {
    const img = args[0];
    if (!img) { canvasWarn("drawImage: image is null/undefined"); return false; }
    const w = img.naturalWidth ?? img.videoWidth ?? img.width;
    const h = img.naturalHeight ?? img.videoHeight ?? img.height;
    if (w === 0 || h === 0) return false;   // not loaded yet / zero-size canvas: skip silently
  });
}
if (typeof window !== "undefined") {
  installCanvasGuard((window as any).CanvasRenderingContext2D?.prototype);
  installCanvasGuard((window as any).OffscreenCanvasRenderingContext2D?.prototype);
  const grad = (window as any).CanvasGradient?.prototype;
  if (grad && !grad.__amplifyGuard) {
    Object.defineProperty(grad, "__amplifyGuard", { value: true });
    const add = grad.addColorStop;
    grad.addColorStop = function (this: any, offset: number, color: string) {
      let o = offset;
      if (!(o >= 0 && o <= 1)) { canvasWarn(`addColorStop: offset ${offset} outside 0..1`); o = Math.min(1, Math.max(0, fin(o))); }
      try { return add.call(this, o, color); } catch { canvasWarn(`addColorStop: invalid colour ${String(color).slice(0, 40)}`); return add.call(this, o, "rgba(0,0,0,0)"); }
    };
  }
}
export function forgiving<T extends object>(name: string, target: T): T {
  const warned = new Set<string>();
  return new Proxy(target, {
    get(obj, key, receiver) {
      if (typeof key !== "string" || key in obj || FORGIVING_SKIP.has(key) || !/^[a-z][A-Za-z0-9]*$/.test(key)) return Reflect.get(obj, key, receiver);
      if (!warned.has(key)) {
        warned.add(key);
        const api = Object.keys(obj).filter(k => typeof (obj as Record<string, unknown>)[k] === "function").join(", ");
        console.warn(`[amplify/2d] ${name}.${key}() does not exist and was ignored. Available: ${api}`);
      }
      return () => undefined;
    },
  });
}
if (typeof window !== "undefined") (window as unknown as { __AMPLIFY_GAME__?: boolean }).__AMPLIFY_GAME__ = true;

export function loadImage(src: string): Promise<HTMLImageElement> {
  const hit = imageCache.get(src);
  if (hit) return hit;
  const attempt = (cors: boolean) => new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    if (cors) image.crossOrigin = "anonymous";
    image.decoding = "async";
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(`Image failed to load: ${src}`));
    image.src = src;
  });
  const promise = attempt(true).catch(() => attempt(false));
  imageCache.set(src, promise);
  promise.catch(() => imageCache.delete(src));
  return promise;
}
/** Loads a record of images in parallel; a failed image becomes `null` instead of rejecting all. */
export async function loadImages<K extends string>(sources: Record<K, string>): Promise<Record<K, HTMLImageElement | null>> {
  const entries = await Promise.all(Object.entries(sources).map(async ([key, src]) => [key, await loadImage(src as string).catch(() => null)] as const));
  return Object.fromEntries(entries) as Record<K, HTMLImageElement | null>;
}

// --- camera -------------------------------------------------------------------------------------
export type Camera2D = {
  x: number;
  y: number;
  zoom: number;
  /** World rectangle the camera centre is kept inside (optional). */
  bounds: { minX: number; maxX: number; minY: number; maxY: number } | null;
  /** Smoothly follows a target with optional look-ahead (pass the target's velocity). */
  follow(target: Vec2, dt: number, options?: { rate?: number; lookAhead?: number; velocityX?: number; offsetY?: number }): void;
  /** Screen shake: intensity in virtual pixels, decays over `duration` seconds. */
  shake(intensity: number, duration?: number): void;
  /** Brief zoom punch (e.g. 0.06 on a heavy hit). */
  punch(amount: number): void;
  update(dt: number): void;
  readonly shakeOffset: Vec2;
};
export function createCamera2D(): Camera2D {
  let trauma = 0;
  let shakeDuration = 0.3;
  let shakeIntensity = 0;
  let punchAmount = 0;
  let lookX = 0;
  let time = 0;
  const offset = { x: 0, y: 0 };
  const camera: Camera2D = {
    x: 0,
    y: 0,
    zoom: 1,
    bounds: null,
    follow(target, dt, options = {}) {
      const rate = options.rate ?? 6;
      lookX = damp(lookX, (options.velocityX ?? 0) * (options.lookAhead ?? 0), 3, dt);
      camera.x = damp(camera.x, target.x + lookX, rate, dt);
      camera.y = damp(camera.y, target.y + (options.offsetY ?? 0), rate, dt);
    },
    shake(intensity, duration = 0.3) {
      shakeIntensity = Math.max(shakeIntensity * trauma, intensity);
      shakeDuration = Math.max(0.05, duration);
      trauma = 1;
    },
    punch(amount) {
      punchAmount = Math.max(punchAmount, amount);
    },
    update(dt) {
      time += dt;
      trauma = Math.max(0, trauma - dt / shakeDuration);
      const power = shakeIntensity * trauma * trauma;
      offset.x = power * (Math.sin(time * 71.3) * 0.6 + Math.sin(time * 37.1) * 0.4);
      offset.y = power * (Math.cos(time * 63.7) * 0.6 + Math.sin(time * 29.9) * 0.4);
      punchAmount = damp(punchAmount, 0, 9, dt);
      if (camera.bounds) {
        camera.x = clamp(camera.x, camera.bounds.minX, camera.bounds.maxX);
        camera.y = clamp(camera.y, camera.bounds.minY, camera.bounds.maxY);
      }
    },
    get shakeOffset() {
      return { x: offset.x, y: offset.y };
    },
  };
  Object.defineProperty(camera, "effectiveZoom", { get: () => camera.zoom * (1 + punchAmount) });
  return camera;
}
function effectiveZoom(camera: Camera2D) {
  return (camera as Camera2D & { effectiveZoom?: number }).effectiveZoom ?? camera.zoom;
}

// --- stage --------------------------------------------------------------------------------------
export type Stage2DOptions = {
  canvas: HTMLCanvasElement;
  /** Virtual height in pixels (default 360 for pixel art, 720 otherwise). Width follows the aspect. */
  height?: number;
  /** Nearest-neighbour upscaling of a low-res buffer and integer camera snapping. */
  pixelArt?: boolean;
  /** Clear colour (default near-black). */
  background?: string;
  /** Device pixel ratio cap for smooth mode (default 2). */
  maxDpr?: number;
  /**
   * "auto" (default) switches to "low" on phones/tablets and weak CPUs: DPR capped at 1 and
   * expensive effects (shadowBlur rims) replaced with cheap equivalents. Read `stage.lowPower`
   * to thin out your own effects (fewer particles, no shadowBlur, fewer light rays).
   */
  quality?: "auto" | "high" | "low";
  /** DPR cap used in low-power mode (default 1). */
  maxDprLow?: number;
  /**
   * Adaptive resolution (default true unless quality is "high"): when frames run slower than
   * ~45 fps the internal canvas resolution steps down (to 60 % at most) and lowPower switches on;
   * it steps back up when there is headroom. Not used in pixel-art mode.
   */
  adaptive?: boolean;
};
let lowPowerMode = false;
/** True on touch-first or weak devices (coarse pointer, mobile UA, ≤4 cores). */
export function isLowPowerDevice(): boolean {
  if (typeof window === "undefined" || typeof navigator === "undefined") return false;
  const coarse = typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;
  const mobileUa = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || "");
  const cores = navigator.hardwareConcurrency || 8;
  return coarse || mobileUa || cores <= 4;
}
export type Stage2D = {
  readonly canvas: HTMLCanvasElement;
  /** The context everything is drawn into (the low-res buffer in pixel-art mode). */
  readonly ctx: Ctx;
  /** Virtual size. */
  readonly width: number;
  readonly height: number;
  readonly pixelArt: boolean;
  /** True when the stage runs in low-power mode (phones, weak CPUs, or adaptive downgrade): keep effects cheap. Read it every frame. */
  readonly lowPower: boolean;
  /** Current adaptive render scale (1 = full resolution). */
  readonly renderScale: number;
  readonly camera: Camera2D;
  /** Clears the frame. Call once per frame before drawing. */
  begin(): void;
  /** Draws with the camera transform (world coordinates). */
  world(draw: (ctx: Ctx) => void): void;
  /** Draws in virtual screen coordinates (HUD, parallax, overlays). */
  screen(draw: (ctx: Ctx) => void): void;
  /** Presents the frame (upscales the pixel-art buffer). */
  end(): void;
  worldToScreen(x: number, y: number): Vec2;
  screenToWorld(x: number, y: number): Vec2;
  /** Converts a pointer event's client position to virtual screen coordinates. */
  clientToScreen(clientX: number, clientY: number): Vec2;
  /** Visible world rectangle (for culling). */
  view(): { left: number; top: number; right: number; bottom: number };
  onResize(listener: (width: number, height: number) => void): () => void;
  dispose(): void;
};
export function createStage2D(options: Stage2DOptions): Stage2D {
  const canvas = options.canvas;
  const pixelArt = options.pixelArt === true;
  const virtualHeight = Math.round(options.height ?? (pixelArt ? 360 : 720));
  const background = options.background ?? "#07090b";
  let lowPower = options.quality === "low" || (options.quality !== "high" && isLowPowerDevice());
  if (lowPower) lowPowerMode = true;
  // Phase 102: adaptive resolution — measured frame pacing drives the internal resolution.
  let adaptive = !pixelArt && options.adaptive !== false && options.quality !== "high";
  let renderScale = 1;
  let lastFrame = 0, frameAcc = 0, frameCount = 0, warmup = 45, fastWindows = 0;
  const mainCtx = canvas.getContext("2d", { alpha: false }) as Ctx;
  const buffer = pixelArt ? makeCanvas(16, 16) : null;
  const bufferCtx = buffer ? (buffer.getContext("2d") as Ctx) : null;
  const camera = createCamera2D();
  // Phase 97b: an untouched camera is screen-anchored — until the game sets camera.x/y (or calls
  // follow), it sits at the screen centre, so stage.world() draws in the same coordinates as
  // stage.screen(). Generated puzzle/board games often draw screen-space layouts inside world().
  {
    let cx = 0;
    let cy = 0;
    let touched = false;
    Object.defineProperty(camera, "x", { enumerable: true, configurable: true, get: () => (touched ? cx : width / 2), set: (v: number) => { touched = true; cx = v; } });
    Object.defineProperty(camera, "y", { enumerable: true, configurable: true, get: () => (touched ? cy : virtualHeight / 2), set: (v: number) => { touched = true; cy = v; } });
  }
  const listeners = new Set<(width: number, height: number) => void>();
  let width = Math.round(virtualHeight * 16 / 9);
  let scale = 1;
  const resize = () => {
    const rect = canvas.getBoundingClientRect();
    const cssW = Math.max(1, rect.width || canvas.clientWidth || window.innerWidth);
    const cssH = Math.max(1, rect.height || canvas.clientHeight || window.innerHeight);
    const dpr = Math.min(window.devicePixelRatio || 1, lowPower ? options.maxDprLow ?? 1 : options.maxDpr ?? 2) * renderScale;
    canvas.width = Math.max(1, Math.round(cssW * dpr));
    canvas.height = Math.max(1, Math.round(cssH * dpr));
    width = Math.max(1, Math.round(virtualHeight * (cssW / cssH)));
    scale = canvas.height / virtualHeight;
    if (buffer) {
      buffer.width = width;
      buffer.height = virtualHeight;
    }
    for (const listener of listeners) listener(width, virtualHeight);
  };
  resize();
  const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(resize) : null;
  observer?.observe(canvas);
  if (!observer) window.addEventListener("resize", resize);
  const ctx = () => (bufferCtx ?? mainCtx);
  const setRenderScale = (next: number) => {
    const before = canvas.getBoundingClientRect();
    renderScale = next;
    resize();
    const after = canvas.getBoundingClientRect();
    // A canvas without CSS sizing would change layout size with its pixel size — undo and stop adapting.
    if (Math.abs(after.width - before.width) > 2 || Math.abs(after.height - before.height) > 2) {
      renderScale = 1;
      adaptive = false;
      resize();
    }
  };
  const adaptFrame = () => {
    const now = typeof performance !== "undefined" ? performance.now() : Date.now();
    const dt = lastFrame ? now - lastFrame : 0;
    lastFrame = now;
    if (dt <= 0 || dt > 250) return;            // tab switch / pause: ignore
    if (warmup > 0) { warmup--; return; }       // loading hitches on the first frames
    frameAcc += dt; frameCount++;
    if (frameCount < 40) return;
    const avg = frameAcc / frameCount;
    frameAcc = 0; frameCount = 0;
    if (avg > 22 && renderScale > 0.6) {
      fastWindows = 0;
      lowPower = true; lowPowerMode = true;
      setRenderScale(Math.max(0.6, Math.round((renderScale - (avg > 30 ? 0.25 : 0.15)) * 100) / 100));
      warmup = 12;
    } else if (avg < 13 && renderScale < 1) {
      if (++fastWindows >= 4) { fastWindows = 0; setRenderScale(Math.min(1, Math.round((renderScale + 0.1) * 100) / 100)); warmup = 20; }
    } else fastWindows = 0;
  };
  const baseTransform = (target: Ctx) => {
    if (bufferCtx) target.setTransform(1, 0, 0, 1, 0, 0);
    else target.setTransform(scale, 0, 0, scale, 0, 0);
    target.imageSmoothingEnabled = !pixelArt;
  };
  const cameraTransform = (target: Ctx) => {
    baseTransform(target);
    const zoom = effectiveZoom(camera);
    const shake = camera.shakeOffset;
    let cx = camera.x - shake.x / zoom;
    let cy = camera.y - shake.y / zoom;
    if (pixelArt) {
      cx = Math.round(cx * zoom) / zoom;
      cy = Math.round(cy * zoom) / zoom;
    }
    target.translate(width / 2, virtualHeight / 2);
    target.scale(zoom, zoom);
    target.translate(-cx, -cy);
  };
  const stage: Stage2D = {
    canvas,
    get ctx() {
      return ctx();
    },
    get width() {
      return width;
    },
    get height() {
      return virtualHeight;
    },
    pixelArt,
    get lowPower() {
      return lowPower;
    },
    get renderScale() {
      return renderScale;
    },
    camera,
    begin() {
      if (adaptive) adaptFrame();
      const target = ctx();
      target.save();
      target.setTransform(1, 0, 0, 1, 0, 0);
      target.globalAlpha = 1;
      target.globalCompositeOperation = "source-over";
      target.fillStyle = background;
      target.fillRect(0, 0, (buffer ?? canvas).width, (buffer ?? canvas).height);
      target.restore();
      // Phase 97b: leave the context in screen space (virtual pixels) so code that draws straight
      // on stage.ctx after begin() lines up with stage.width/height on every DPR/aspect.
      baseTransform(target);
    },
    world(draw) {
      const target = ctx();
      target.save();
      cameraTransform(target);
      draw(target);
      target.restore();
    },
    screen(draw) {
      const target = ctx();
      target.save();
      baseTransform(target);
      draw(target);
      target.restore();
    },
    end() {
      if (!buffer) return;
      mainCtx.save();
      mainCtx.setTransform(1, 0, 0, 1, 0, 0);
      mainCtx.imageSmoothingEnabled = false;
      mainCtx.drawImage(buffer, 0, 0, canvas.width, canvas.height);
      mainCtx.restore();
    },
    worldToScreen(x, y) {
      const zoom = effectiveZoom(camera);
      return { x: (x - camera.x) * zoom + width / 2, y: (y - camera.y) * zoom + virtualHeight / 2 };
    },
    screenToWorld(x, y) {
      const zoom = effectiveZoom(camera);
      return { x: (x - width / 2) / zoom + camera.x, y: (y - virtualHeight / 2) / zoom + camera.y };
    },
    clientToScreen(clientX, clientY) {
      const rect = canvas.getBoundingClientRect();
      return { x: ((clientX - rect.left) / Math.max(1, rect.width)) * width, y: ((clientY - rect.top) / Math.max(1, rect.height)) * virtualHeight };
    },
    view() {
      const zoom = effectiveZoom(camera);
      const halfW = width / 2 / zoom;
      const halfH = virtualHeight / 2 / zoom;
      return { left: camera.x - halfW, top: camera.y - halfH, right: camera.x + halfW, bottom: camera.y + halfH };
    },
    onResize(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    dispose() {
      observer?.disconnect();
      if (!observer) window.removeEventListener("resize", resize);
      listeners.clear();
    },
  };
  return forgiving("stage", stage);
}

// --- sprites ------------------------------------------------------------------------------------
export type SpriteFrame = { sx: number; sy: number; sw: number; sh: number };
export type DrawSpriteOptions = {
  /** Draw size in world pixels; defaults to the frame size × scale. Give one to keep aspect. */
  width?: number;
  height?: number;
  scale?: number;
  /** 0..1 anchor inside the sprite (default 0.5, 1 = feet on the ground). */
  anchorX?: number;
  anchorY?: number;
  flipX?: boolean;
  rotation?: number;
  alpha?: number;
  frame?: SpriteFrame;
  /** 0..1 white hit flash. */
  flash?: number;
  flashColor?: string;
  /** Tint overlay colour and strength 0..1 (e.g. frozen = glacier blue). */
  tint?: string;
  tintAmount?: number;
  /** Additive blend (glows, magic). */
  additive?: boolean;
};
type Drawable = HTMLImageElement | HTMLCanvasElement;
const silhouettes = new WeakMap<Drawable, Map<string, HTMLCanvasElement>>();
/** A solid-colour copy of the sprite's alpha shape (cached per image + colour). */
function silhouette(image: Drawable, color: string) {
  let byColor = silhouettes.get(image);
  if (!byColor) silhouettes.set(image, (byColor = new Map()));
  const hit = byColor.get(color);
  if (hit) return hit;
  const canvas = makeCanvas(image.width, image.height);
  const c = canvas.getContext("2d") as Ctx;
  c.drawImage(image, 0, 0);
  c.globalCompositeOperation = "source-in";
  c.fillStyle = color;
  c.fillRect(0, 0, canvas.width, canvas.height);
  byColor.set(color, canvas);
  return canvas;
}
function imageSize(image: Drawable) {
  return { w: (image as HTMLImageElement).naturalWidth || image.width, h: (image as HTMLImageElement).naturalHeight || image.height };
}
export function drawSprite(ctx: Ctx, image: Drawable | null | undefined, x: number, y: number, options: DrawSpriteOptions = {}) {
  if (!image) return;
  const size = imageSize(image);
  if (!size.w || !size.h) return;
  const frame = options.frame ?? { sx: 0, sy: 0, sw: size.w, sh: size.h };
  const scale = options.scale ?? 1;
  let w = options.width ?? frame.sw * scale;
  let h = options.height ?? frame.sh * scale;
  if (options.width !== undefined && options.height === undefined) h = (frame.sh / frame.sw) * w;
  if (options.height !== undefined && options.width === undefined) w = (frame.sw / frame.sh) * h;
  const ax = options.anchorX ?? 0.5;
  const ay = options.anchorY ?? 1;
  ctx.save();
  ctx.translate(x, y);
  if (options.rotation) ctx.rotate(options.rotation);
  if (options.flipX) ctx.scale(-1, 1);
  ctx.globalAlpha *= options.alpha ?? 1;
  if (options.additive) ctx.globalCompositeOperation = "lighter";
  ctx.drawImage(image, frame.sx, frame.sy, frame.sw, frame.sh, -w * ax, -h * ay, w, h);
  const overlay = (color: string, amount: number) => {
    if (amount <= 0.01) return;
    const shape = silhouette(image, color);
    ctx.globalAlpha = (options.alpha ?? 1) * clamp(amount, 0, 1);
    ctx.drawImage(shape, frame.sx, frame.sy, frame.sw, frame.sh, -w * ax, -h * ay, w, h);
  };
  if (options.tint) overlay(options.tint, options.tintAmount ?? 0.4);
  if (options.flash) overlay(options.flashColor ?? "#ffffff", options.flash);
  ctx.restore();
}
/** Soft contact shadow under a character. */
export function drawShadow(ctx: Ctx, x: number, y: number, width: number, alpha = 0.35) {
  ctx.save();
  ctx.globalAlpha *= alpha;
  const gradient = ctx.createRadialGradient(x, y, 0, x, y, width / 2);
  gradient.addColorStop(0, "rgba(0,0,0,0.9)");
  gradient.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = gradient;
  ctx.scale(1, 0.28);
  ctx.beginPath();
  ctx.arc(x, y / 0.28, width / 2, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

// --- sprite sheets ------------------------------------------------------------------------------
export type SpriteSheet = { image: Drawable; frameWidth: number; frameHeight: number; count: number; frame(index: number): SpriteFrame };
export function createSpriteSheet(image: Drawable, frameWidth: number, frameHeight: number = frameWidth, options: { margin?: number; spacing?: number } = {}): SpriteSheet {
  const margin = options.margin ?? 0;
  const spacing = options.spacing ?? 0;
  const size = imageSize(image);
  const cols = Math.max(1, Math.floor((size.w - margin * 2 + spacing) / (frameWidth + spacing)));
  const rows = Math.max(1, Math.floor((size.h - margin * 2 + spacing) / (frameHeight + spacing)));
  return {
    image,
    frameWidth,
    frameHeight,
    count: cols * rows,
    frame(index) {
      const i = ((Math.floor(index) % (cols * rows)) + cols * rows) % (cols * rows);
      return { sx: margin + (i % cols) * (frameWidth + spacing), sy: margin + Math.floor(i / cols) * (frameHeight + spacing), sw: frameWidth, sh: frameHeight };
    },
  };
}
export type AnimationClip2D = { frames: number[]; fps?: number; loop?: boolean };
export function createAnimator2D<K extends string>(clips: Record<K, AnimationClip2D>, initial: K) {
  let current: K = initial;
  let time = 0;
  return {
    get clip() {
      return current;
    },
    /** True once a non-looping clip has played its last frame. */
    get finished() {
      const clip = clips[current];
      return clip.loop === false && time * (clip.fps ?? 10) >= clip.frames.length;
    },
    play(name: K, restart = false) {
      if (name !== current || restart) {
        current = name;
        time = 0;
      }
    },
    update(dt: number) {
      time += dt;
    },
    get frame() {
      const clip = clips[current];
      const step = Math.floor(time * (clip.fps ?? 10));
      return clip.frames[clip.loop === false ? Math.min(step, clip.frames.length - 1) : step % clip.frames.length];
    },
  };
}

// --- puppets: one consistent character image, animated procedurally -----------------------------
export type PuppetState = "idle" | "run" | "jump" | "fall" | "attack" | "heavy" | "dodge" | "hurt" | "die" | "cast";
export type PuppetOptions = {
  /** Height on screen in world pixels (the image keeps its aspect). */
  height: number;
  /** Which way the source image faces (default 1 = right). */
  facing?: 1 | -1;
  /** Fraction of the image (from the top) that is the upper body; the rest strides (default 0.55). */
  waist?: number;
  /** How springy squash and stretch is (default 1). */
  bounce?: number;
  /** Heavy/large creatures move slower and with more weight (default 1, giants ~1.6). */
  weight?: number;
  /** Quadrupeds/serpents: the whole body undulates instead of striding legs. */
  gait?: "biped" | "quadruped" | "serpent" | "float";
  /**
   * Pre-rendered animation atlas (from Amplify's 3D sprite pipeline). When set, `image` is the
   * atlas sheet and every state plays real frame-by-frame animation instead of cut-out motion.
   */
  atlas?: PuppetAtlas | null;
};
/** Atlas metadata as produced by the sprite pipeline (`<id>.atlas.json`). */
export type PuppetAtlas = {
  frameWidth: number;
  frameHeight: number;
  columns: number;
  count: number;
  /** Feet anchor inside a frame (0..1). */
  anchorX: number;
  anchorY: number;
  /** Which way the rendered character faces (1 = right). */
  facing?: 1 | -1;
  /** Standing body height as a fraction of the frame height (default anchorY * 0.9). */
  bodyHeight?: number;
  clips: Record<string, { frames: number[]; fps: number; loop?: boolean }>;
};
/** Loads an atlas JSON next to its sheet; resolves null when missing (puppet falls back to cut-out). */
export async function loadPuppetAtlas(url: string): Promise<PuppetAtlas | null> {
  try {
    const response = await fetch(url);
    if (!response.ok) return null;
    const data = (await response.json()) as PuppetAtlas;
    return data && data.clips && data.frameWidth ? data : null;
  } catch {
    return null;
  }
}
export type Puppet = {
  state: PuppetState;
  /** 1 = facing right, -1 = facing left. */
  facing: 1 | -1;
  /** Seconds since the current state started. */
  readonly stateTime: number;
  /** 0..1 progress through the current attack/heavy/cast/dodge (for hit windows). */
  readonly actionProgress: number;
  /** Sets the state (restarts timing when it changes or when `restart`). */
  set(state: PuppetState, restart?: boolean): void;
  /** Landing squash / hit jolt. */
  impact(strength?: number): void;
  /** White hit flash (0..1), fades by itself. */
  flash(amount?: number): void;
  update(dt: number, motion?: { speed?: number; vy?: number; actionDuration?: number }): void;
  draw(ctx: Ctx, x: number, y: number, options?: { alpha?: number; tint?: string; tintAmount?: number; shadow?: boolean; afterimages?: boolean; rim?: string | false; rimBlur?: number; rimAlpha?: number; outline?: string | false; outlineAlpha?: number }): void;
};
export function createPuppet(image: Drawable | null | undefined, options: PuppetOptions): Puppet {
  const weight = options.weight ?? 1;
  const bounce = options.bounce ?? 1;
  const waist = clamp(options.waist ?? 0.55, 0.2, 0.85);
  const gait = options.gait ?? "biped";
  const sourceFacing = options.facing ?? 1;
  let state: PuppetState = "idle";
  let stateTime = 0;
  let phase = Math.random() * 10;
  let squash = 0;
  let squashVel = 0;
  let flashAmount = 0;
  let speed = 0;
  let vy = 0;
  let actionDuration = 0.35;
  const trail: Array<{ x: number; y: number; life: number; facing: 1 | -1 }> = [];
  let lastDraw: Vec2 | null = null;
  const atlas = options.atlas && options.atlas.clips ? options.atlas : null;
  let attackCount = 0;
  const atlasClip = (): { frames: number[]; fps: number; loop?: boolean } | null => {
    if (!atlas) return null;
    const c = atlas.clips;
    const pick = (...names: string[]) => names.map((n) => c[n]).find((clip) => clip && clip.frames.length) ?? null;
    switch (state) {
      case "run": return pick("run", "walk", "idle");
      case "jump": return pick("jump", "fall", "idle");
      case "fall": return pick("fall", "jump", "idle");
      case "attack": return attackCount % 2 ? pick("attack2", "attack", "heavy") : pick("attack", "attack2", "heavy");
      case "heavy": return pick("heavy", "attack2", "attack");
      case "dodge": return pick("dodge", "run");
      case "hurt": return pick("hurt", "idle");
      case "die": return pick("die", "hurt");
      case "cast": return pick("cast", "attack2", "attack");
      default: return pick("idle", "run");
    }
  };
  const atlasFrame = (): number => {
    const clip = atlasClip();
    if (!clip) return 0;
    const n = clip.frames.length;
    const timed = state === "attack" || state === "heavy" || state === "dodge" || state === "cast";
    let i: number;
    if (timed) i = Math.min(n - 1, Math.floor(clamp(stateTime / actionDuration, 0, 0.999) * n));
    else if (clip.loop === false) i = Math.min(n - 1, Math.floor(stateTime * clip.fps));
    else i = Math.floor(stateTime * clip.fps * (state === "run" ? clamp(speed || 1, 0.6, 1.4) : 1)) % n;
    return clip.frames[Math.max(0, i)] ?? 0;
  };
  const drawAtlasFrame = (ctx: Ctx, x: number, y: number, drawOptions: { alpha?: number; tint?: string; tintAmount?: number; shadow?: boolean; afterimages?: boolean; rim?: string | false; rimBlur?: number; rimAlpha?: number; outline?: string | false; outlineAlpha?: number }) => {
    if (!atlas || !image) return;
    const scale = options.height / (atlas.frameHeight * (atlas.bodyHeight ?? atlas.anchorY * 0.9));
    const fw = atlas.frameWidth;
    const fh = atlas.frameHeight;
    const w = fw * scale;
    const h = fh * scale;
    const flip = puppet.facing !== (atlas.facing ?? 1);
    let alpha = drawOptions.alpha ?? 1;
    if (state === "die") alpha *= 1 - clamp((stateTime - 1.6) / 0.8, 0, 1);
    const frameAt = (index: number) => ({ sx: (index % atlas.columns) * fw, sy: Math.floor(index / atlas.columns) * fh });
    const index = atlasFrame();
    const sxq = 1 - squash * 0.05;
    const syq = 1 + squash * 0.05;
    const blit = (source: Drawable, i: number, px: number, a: number) => {
      const { sx, sy } = frameAt(i);
      ctx.save();
      ctx.translate(px, y);
      ctx.scale(sxq * (flip ? -1 : 1), syq);
      ctx.globalAlpha *= a;
      ctx.drawImage(source, sx, sy, fw, fh, -w * atlas.anchorX, -h * atlas.anchorY, w, h);
      ctx.restore();
    };
    if (drawOptions.shadow !== false && state !== "die") drawShadow(ctx, x, y, options.height * 0.42, 0.35 * alpha);
    if (drawOptions.afterimages !== false) {
      for (const ghost of trail) blit(image, index, ghost.x, ghost.life * 0.22 * alpha);
    }
    // Contrast pass (default on): a thin dark outline plus a faint light halo so characters read
    // against any backdrop. Four offset blits of cached silhouettes — cheap on phones too.
    if (drawOptions.outline !== false && state !== "die") {
      const o = Math.max(1, options.height * 0.011);
      const dark = silhouette(image, drawOptions.outline || "#06080b");
      const oa = (drawOptions.outlineAlpha ?? 0.8) * alpha;
      if (drawOptions.rim === undefined) {
        const halo = silhouette(image, "#efe6d2");
        for (const [dx] of [[-2.2 * o], [2.2 * o]]) blit(halo, index, x + dx, 0.18 * alpha);
      }
      blit(dark, index, x - o, oa);
      blit(dark, index, x + o, oa);
      ctx.save(); ctx.translate(0, -o); blit(dark, index, x, oa); ctx.restore();
      ctx.save(); ctx.translate(0, o); blit(dark, index, x, oa * 0.6); ctx.restore();
    }
    if (drawOptions.rim) {
      // Outer glow in the scene's light colour so dark sprites separate from dark backdrops.
      const rimSheet = silhouette(image, drawOptions.rim);
      const rimA = (drawOptions.rimAlpha ?? 0.6) * alpha;
      if (lowPowerMode) {
        // Cheap rim for phones: two offset silhouettes instead of a per-frame Gaussian blur.
        const o = Math.max(1.5, (drawOptions.rimBlur ?? 12) * 0.2);
        blit(rimSheet, index, x - o, rimA * 0.7);
        blit(rimSheet, index, x + o, rimA * 0.7);
      } else {
        ctx.save();
        ctx.shadowColor = drawOptions.rim;
        ctx.shadowBlur = drawOptions.rimBlur ?? 12;
        blit(rimSheet, index, x, rimA);
        ctx.restore();
      }
    }
    blit(image, index, x, alpha);
    if (drawOptions.tint && (drawOptions.tintAmount ?? 0.4) > 0.01) blit(silhouette(image, drawOptions.tint), index, x, (drawOptions.tintAmount ?? 0.4) * alpha);
    if (flashAmount > 0.01) blit(silhouette(image, "#ffffff"), index, x, flashAmount * alpha);
  };
  const puppet: Puppet = {
    state,
    facing: 1,
    get stateTime() {
      return stateTime;
    },
    get actionProgress() {
      return clamp(stateTime / actionDuration, 0, 1);
    },
    set(next, restart = false) {
      if (next !== state || restart) {
        if (next === "attack") attackCount++;
        state = next;
        puppet.state = next;
        stateTime = 0;
        if (next === "jump") squashVel -= 7 * bounce;
      }
    },
    impact(strength = 1) {
      squashVel += 9 * strength * bounce;
    },
    flash(amount = 1) {
      flashAmount = Math.max(flashAmount, amount);
    },
    update(dt, motion = {}) {
      if (puppet.state !== state) puppet.set(puppet.state, true);
      stateTime += dt;
      speed = clamp(Math.abs(motion.speed ?? (state === "run" ? 1 : 0)), 0, 2);
      vy = motion.vy ?? 0;
      if (motion.actionDuration) actionDuration = motion.actionDuration;
      phase += dt * (state === "run" ? 9 + speed * 4 : 2.2) / weight;
      // Damped spring for squash/stretch.
      squashVel += (-squash * 120 - squashVel * 14) * dt;
      squash += squashVel * dt;
      flashAmount = Math.max(0, flashAmount - dt * 6);
      for (const ghost of trail) ghost.life -= dt * 4;
      while (trail.length && trail[0].life <= 0) trail.shift();
      if ((state === "dodge" || state === "attack") && lastDraw && trail.length < 6 && Math.random() < 0.6) trail.push({ ...lastDraw, life: 1, facing: puppet.facing });
    },
    draw(ctx, x, y, drawOptions = {}) {
      lastDraw = { x, y };
      if (!image) return;
      const size = imageSize(image);
      if (!size.w || !size.h) return;
      if (atlas) {
        drawAtlasFrame(ctx, x, y, drawOptions);
        return;
      }
      const h = options.height;
      const w = (size.w / size.h) * h;
      const flip = puppet.facing !== sourceFacing;
      const t = stateTime;
      let sx = 1 - squash * 0.12;
      let sy = 1 + squash * 0.12;
      let rot = 0;
      let ox = 0;
      let oy = 0;
      let stride = 0;
      let alpha = drawOptions.alpha ?? 1;
      const lunge = (peak: number, reach: number) => {
        const p = clamp(t / actionDuration, 0, 1);
        // Anticipation (pull back) → strike → recover.
        const curve = p < 0.25 ? -0.35 * (p / 0.25) : p < 0.5 ? -0.35 + 1.35 * ((p - 0.25) / 0.25) : 1 - (p - 0.5) / 0.5;
        ox = curve * reach;
        rot = curve * peak;
      };
      switch (state) {
        case "idle":
          sy *= 1 + Math.sin(phase) * 0.018;
          sx *= 1 - Math.sin(phase) * 0.012;
          rot = gait === "float" ? Math.sin(phase * 0.8) * 0.04 : 0;
          oy = gait === "float" ? Math.sin(phase) * h * 0.04 : 0;
          break;
        case "run": {
          const step = Math.sin(phase);
          oy = gait === "biped" ? -Math.abs(step) * h * 0.05 * speed : -Math.abs(step) * h * 0.03;
          rot = 0.07 * Math.min(1, speed) + (gait === "quadruped" ? step * 0.05 : 0);
          stride = gait === "biped" ? step * 0.32 * Math.min(1.2, speed) : 0;
          sy *= 1 - Math.abs(Math.cos(phase)) * 0.03;
          break;
        }
        case "jump":
          sy *= 1.08;
          sx *= 0.94;
          rot = 0.05;
          stride = 0.18;
          break;
        case "fall":
          sy *= vy > 0 ? 1.04 : 1;
          rot = -0.03;
          stride = -0.12;
          break;
        case "attack":
          lunge(0.22, h * 0.18);
          break;
        case "heavy":
          lunge(0.38, h * 0.3);
          sy *= 1 + Math.max(0, Math.sin(clamp(t / actionDuration, 0, 1) * Math.PI)) * 0.06;
          break;
        case "cast":
          rot = -Math.sin(clamp(t / actionDuration, 0, 1) * Math.PI) * 0.12;
          oy = -Math.sin(clamp(t / actionDuration, 0, 1) * Math.PI) * h * 0.04;
          break;
        case "dodge": {
          const p = clamp(t / actionDuration, 0, 1);
          rot = Math.sin(p * Math.PI) * 0.5;
          sy *= 1 - Math.sin(p * Math.PI) * 0.35;
          sx *= 1 + Math.sin(p * Math.PI) * 0.15;
          alpha *= 0.85;
          break;
        }
        case "hurt":
          rot = -0.22 * Math.exp(-t * 8);
          ox = -h * 0.08 * Math.exp(-t * 10);
          break;
        case "die": {
          const p = clamp(t / 0.6, 0, 1);
          rot = -p * (Math.PI / 2) * 0.95;
          oy = p * h * 0.05;
          alpha *= 1 - clamp((t - 1.2) / 0.8, 0, 1);
          break;
        }
      }
      if (gait === "serpent") {
        // A serpent's body waves; drawn in vertical slices.
        drawSlices(ctx, image, x, y, w, h, flip, alpha, phase, drawOptions);
        return;
      }
      const dir = puppet.facing;
      if (drawOptions.shadow !== false && state !== "die") drawShadow(ctx, x, y, w * 0.8, 0.35 * alpha);
      if (drawOptions.afterimages !== false) {
        for (const ghost of trail) {
          drawSprite(ctx, image, ghost.x, ghost.y, { height: h, flipX: ghost.facing !== sourceFacing, alpha: ghost.life * 0.25 * alpha, flash: 1, flashColor: drawOptions.tint ?? "#9fd7ff" });
        }
      }
      ctx.save();
      ctx.translate(x + ox * dir, y + oy);
      ctx.rotate(rot * dir);
      ctx.scale(sx * (flip ? -1 : 1), sy);
      ctx.globalAlpha *= alpha;
      const split = size.h * waist;
      const drawPart = (source: Drawable, sy0: number, sh0: number, dy: number, dh: number, skew: number) => {
        ctx.save();
        if (skew) ctx.transform(1, 0, skew, 1, 0, 0);
        ctx.drawImage(source, 0, sy0, size.w, sh0, -w / 2, dy, w, dh);
        ctx.restore();
      };
      const upperH = h * waist;
      const lowerH = h - upperH;
      const layers: Array<[Drawable, number]> = [[image, 1]];
      if (drawOptions.tint) layers.push([silhouette(image, drawOptions.tint), drawOptions.tintAmount ?? 0.4]);
      if (flashAmount > 0.01) layers.push([silhouette(image, "#ffffff"), flashAmount]);
      const renderLayer = (source: Drawable, layerAlpha: number) => {
        ctx.save();
        ctx.globalAlpha *= layerAlpha;
        if (stride && gait === "biped") {
          // Lower body strides (skew around the hips), upper body counter-sways slightly.
          ctx.save();
          ctx.translate(0, -lowerH);
          drawPart(source, split, size.h - split, 0, lowerH + 0.5, -stride * 0.5);
          ctx.restore();
          ctx.save();
          ctx.translate(0, -lowerH);
          ctx.rotate(stride * 0.04);
          drawPart(source, 0, split, -upperH, upperH + 0.5, 0);
          ctx.restore();
        } else {
          ctx.drawImage(source, 0, 0, size.w, size.h, -w / 2, -h, w, h);
        }
        ctx.restore();
      };
      // Phase 103: same contrast pass as atlas puppets (default on) — thin dark outline plus a
      // faint light halo, so single-image characters read against busy or same-coloured backdrops.
      if (drawOptions.outline !== false && state !== "die") {
        const o = Math.max(1, h * 0.011);
        const dark = silhouette(image, drawOptions.outline || "#06080b");
        const oa = drawOptions.outlineAlpha ?? 0.8;
        if (drawOptions.rim === undefined) {
          const halo = silhouette(image, "#efe6d2");
          for (const dx of [-2.2 * o, 2.2 * o]) { ctx.save(); ctx.translate(dx, 0); renderLayer(halo, 0.18); ctx.restore(); }
        }
        for (const [dx, dy, k] of [[-o, 0, 1], [o, 0, 1], [0, -o, 1], [0, o, 0.6]] as const) {
          ctx.save(); ctx.translate(dx, dy); renderLayer(dark, oa * k); ctx.restore();
        }
      }
      if (drawOptions.rim) {
        const rimSheet = silhouette(image, drawOptions.rim);
        const ro = Math.max(1.5, (drawOptions.rimBlur ?? 12) * 0.2);
        for (const dx of [-ro, ro]) { ctx.save(); ctx.translate(dx, 0); renderLayer(rimSheet, (drawOptions.rimAlpha ?? 0.6) * 0.7); ctx.restore(); }
      }
      for (const [source, layerAlpha] of layers) renderLayer(source, layerAlpha);
      ctx.restore();
    },
  };
  function drawSlices(ctx: Ctx, source: Drawable, x: number, y: number, w: number, h: number, flip: boolean, alpha: number, wave: number, drawOptions: { tint?: string; tintAmount?: number }) {
    const size = imageSize(source);
    const slices = 16;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(flip ? -1 : 1, 1);
    ctx.globalAlpha *= alpha;
    for (let i = 0; i < slices; i += 1) {
      const u = i / slices;
      const offset = Math.sin(wave * 1.4 - u * 6) * h * 0.06 * (0.3 + u);
      ctx.drawImage(source, size.w * u, 0, size.w / slices + 1, size.h, -w / 2 + w * u, -h + offset, w / slices + 0.6, h);
      if (flashAmount > 0.01) {
        ctx.save();
        ctx.globalAlpha *= flashAmount;
        ctx.drawImage(silhouette(source, "#ffffff"), size.w * u, 0, size.w / slices + 1, size.h, -w / 2 + w * u, -h + offset, w / slices + 0.6, h);
        ctx.restore();
      }
      if (drawOptions.tint) {
        ctx.save();
        ctx.globalAlpha *= drawOptions.tintAmount ?? 0.4;
        ctx.drawImage(silhouette(source, drawOptions.tint), size.w * u, 0, size.w / slices + 1, size.h, -w / 2 + w * u, -h + offset, w / slices + 0.6, h);
        ctx.restore();
      }
    }
    ctx.restore();
  }
  return puppet;
}

// --- parallax -----------------------------------------------------------------------------------
export type ParallaxOptions = {
  /** 0 = fixed to the screen (sky), 1 = moves with the world. */
  factor?: number;
  /** Vertical parallax factor (default factor * 0.3). */
  factorY?: number;
  /** Draw height in virtual pixels (default: the screen height). */
  height?: number;
  /** Screen y of the layer's bottom edge (default: screen bottom). */
  bottom?: number;
  alpha?: number;
  /** Repeat horizontally (default true). */
  repeat?: boolean;
  /** Slow automatic drift in px/s (clouds, mist). */
  drift?: number;
  time?: number;
  additive?: boolean;
  /** Mirror every other tile so the repeat has no visible seam (default true). */
  mirror?: boolean;
  /** Soft-fade the top edge, as a fraction of the layer height (default 0.16 when the layer is shorter than the screen). */
  feather?: number;
};
const seamlessCache = new WeakMap<object, Map<string, Drawable>>();
/**
 * Bake a seamless strip: the image followed by its mirror along `axis` (so the period has no seam),
 * optionally with a faded top edge (`feather`, fraction of height). Cached per image.
 */
export function seamlessStrip(image: Drawable, axis: "x" | "y" = "x", feather = 0, mirrored = true): Drawable {
  const { w, h } = imageSize(image);
  if (!w || !h) return image;
  const key = axis + ":" + feather.toFixed(3) + ":" + (mirrored ? 1 : 0);
  let byKey = seamlessCache.get(image);
  if (!byKey) seamlessCache.set(image, (byKey = new Map()));
  const hit = byKey.get(key);
  if (hit) return hit;
  const mirror = mirrored && w * h * 2 <= 16_000_000;
  const cw = axis === "x" && mirror ? w * 2 : w;
  const ch = axis === "y" && mirror ? h * 2 : h;
  const canvas = makeCanvas(cw, ch);
  const c = canvas.getContext("2d") as Ctx;
  c.drawImage(image, 0, 0, w, h);
  if (mirror) {
    c.save();
    if (axis === "x") { c.translate(w * 2, 0); c.scale(-1, 1); }
    else { c.translate(0, h * 2); c.scale(1, -1); }
    c.drawImage(image, 0, 0, w, h);
    c.restore();
  }
  if (feather > 0) {
    const g = c.createLinearGradient(0, 0, 0, ch * feather);
    g.addColorStop(0, "rgba(0,0,0,1)");
    g.addColorStop(1, "rgba(0,0,0,0)");
    c.globalCompositeOperation = "destination-out";
    c.fillStyle = g;
    c.fillRect(0, 0, cw, ch * feather);
  }
  byKey.set(key, canvas);
  return canvas;
}
export function drawParallax(stage: Stage2D, image: Drawable | null | undefined, options: ParallaxOptions = {}) {
  if (!image) return;
  const size = imageSize(image);
  if (!size.w || !size.h) return;
  const factor = options.factor ?? 0.3;
  const factorY = options.factorY ?? factor * 0.3;
  const h = options.height ?? stage.height;
  const feather = options.feather ?? (h < stage.height * 0.95 ? 0.16 : 0);
  const mirrored = options.mirror !== false && options.repeat !== false;
  if (mirrored || feather > 0) image = seamlessStrip(image, "x", feather, mirrored);
  const bs = imageSize(image);
  const w = (bs.w / bs.h) * h;
  const bottom = options.bottom ?? stage.height;
  // Vertical parallax: a small counter-shift when the camera climbs/falls (clamped to a quarter screen).
  const shiftY = clamp(-stage.camera.y * factorY * 0.2, -stage.height / 4, stage.height / 4);
  let offset = -(stage.camera.x * factor + (options.drift ?? 0) * (options.time ?? 0));
  offset = ((offset % w) + w) % w - w;
  stage.screen(ctx => {
    ctx.globalAlpha = options.alpha ?? 1;
    if (options.additive) ctx.globalCompositeOperation = "lighter";
    const top = bottom - h + shiftY;
    if (options.repeat === false) {
      ctx.drawImage(image, (stage.width - w) / 2 + offset + w, top, w, h);
      return;
    }
    for (let x = offset; x < stage.width; x += w) ctx.drawImage(image, x, top, w + 0.5, h);
  });
}
export type ParallaxVOptions = {
  /** Scroll distance in virtual px (grows over time; the layer moves down the screen). */
  scroll: number;
  /** Speed multiplier for this layer (default 1). */
  factor?: number;
  alpha?: number;
  /** Mirror every other tile vertically so the loop has no seam (default true). */
  mirror?: boolean;
  /** Draw width (default: stage width, cover). */
  width?: number;
  additive?: boolean;
};
/** Vertical scrolling background for top-down shmups / runners: seamless, cover-scaled, screen space. */
export function drawParallaxV(stage: Stage2D, image: Drawable | null | undefined, options: ParallaxVOptions) {
  if (!image) return;
  const src = options.mirror === false ? image : seamlessStrip(image, "y");
  const size = imageSize(src);
  if (!size.w || !size.h) return;
  const w = options.width ?? stage.width;
  const h = (size.h / size.w) * w;
  let offset = (options.scroll * (options.factor ?? 1)) % h;
  if (offset < 0) offset += h;
  stage.screen(ctx => {
    ctx.globalAlpha = options.alpha ?? 1;
    if (options.additive) ctx.globalCompositeOperation = "lighter";
    const x = (stage.width - w) / 2;
    for (let y = offset - h; y < stage.height; y += h) ctx.drawImage(src, x, y, w, h + 0.5);
  });
}
/** Full-screen vertical gradient (sky) in screen space. */
export function drawSkyGradient(stage: Stage2D, stops: Array<[number, string]>) {
  stage.screen(ctx => {
    const gradient = ctx.createLinearGradient(0, 0, 0, stage.height);
    for (const [at, color] of stops) gradient.addColorStop(clamp(at, 0, 1), color);
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, stage.width, stage.height);
  });
}

// --- tilemaps -----------------------------------------------------------------------------------
export type Tilemap = {
  readonly cols: number;
  readonly rows: number;
  readonly tileSize: number;
  readonly width: number;
  readonly height: number;
  get(col: number, row: number): string;
  set(col: number, row: number, char: string): void;
  isSolid(col: number, row: number): boolean;
  isOneWay(col: number, row: number): boolean;
  /** Tile char at a world position. */
  at(x: number, y: number): string;
  /** World positions of every tile with this char (spawns, pickups). */
  find(char: string): Vec2[];
  /** Bumps when tiles change (invalidates the render cache). */
  readonly version: number;
};
export type TilemapOptions = {
  /** Text rows; every row is padded to the longest. "." or " " is empty. */
  rows: string[];
  tileSize: number;
  /** Solid tile characters (default "#"). */
  solid?: string;
  /** One-way platforms you can jump through from below (default "-"). */
  oneWay?: string;
};
export function createTilemap(options: TilemapOptions): Tilemap {
  const width = Math.max(1, ...options.rows.map(row => row.length));
  const grid = options.rows.map(row => row.padEnd(width, ".").split(""));
  const solid = new Set((options.solid ?? "#").split(""));
  const oneWay = new Set((options.oneWay ?? "-").split(""));
  const size = options.tileSize;
  let version = 0;
  const map: Tilemap = {
    cols: width,
    rows: grid.length,
    tileSize: size,
    width: width * size,
    height: grid.length * size,
    get(col, row) {
      return grid[row]?.[col] ?? (row >= grid.length ? "#" : ".");
    },
    set(col, row, char) {
      if (grid[row] && col >= 0 && col < width) {
        grid[row][col] = char.slice(0, 1) || ".";
        version += 1;
      }
    },
    isSolid(col, row) {
      if (col < 0 || col >= width) return true;
      return solid.has(map.get(col, row));
    },
    isOneWay(col, row) {
      return oneWay.has(map.get(col, row));
    },
    at(x, y) {
      return map.get(Math.floor(x / size), Math.floor(y / size));
    },
    find(char) {
      const found: Vec2[] = [];
      grid.forEach((row, r) => row.forEach((c, col) => {
        if (c === char) found.push({ x: col * size + size / 2, y: r * size + size });
      }));
      return found;
    },
    get version() {
      return version;
    },
  };
  return map;
}
export type TileStyle = {
  /** Base fill (or a gradient top → bottom). */
  fill: string;
  fillBottom?: string;
  /** Lip colour drawn on exposed top edges (moss, snow, frost). */
  top?: string;
  topThickness?: number;
  /** Dark edge line on exposed sides/bottoms. */
  edge?: string;
  /** Random speckles for texture. */
  speckle?: string;
  /** Image tile drawn instead of the fill (tileset frame or full image). */
  image?: Drawable | null;
  frame?: SpriteFrame;
  /** Seamless texture repeated in WORLD space across all tiles of this style (no per-tile grid). */
  texture?: Drawable | null;
  /** World pixels per texture pixel (default 1). */
  textureScale?: number;
  /** 0–1: how strongly `fillBottom` darkens the texture with depth below the surface (default 0.8). */
  depthShade?: number;
  /** Horizontal strip (root beam, snow crust, grass) drawn continuously along exposed top edges. */
  cap?: Drawable | null;
  /** Cap height in world pixels (default tileSize × 0.75). */
  capHeight?: number;
  /** Vertical offset of the cap top from the tile top (default −capHeight × 0.3, i.e. overhangs). */
  capOffset?: number;
  /**
   * Phase 103: colour-only tiles get a cached procedural surface (stone/earth grain + soft bevel on
   * exposed edges) so walls and platforms never look like flat rectangles. `false` = flat fill.
   */
  procedural?: boolean;
};
let grainCanvas: HTMLCanvasElement | null = null;
/** 128² seamless grey grain (blotches + strata + cracks), blended with soft-light over the fill. */
function tileGrain() {
  if (grainCanvas) return grainCanvas;
  const n = 128;
  const canvas = makeCanvas(n, n);
  const c = canvas.getContext("2d") as Ctx;
  c.fillStyle = "#808080";
  c.fillRect(0, 0, n, n);
  let seed = 1337;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const wrapDraw = (fn: (ox: number, oy: number) => void) => { for (const ox of [-n, 0, n]) for (const oy of [-n, 0, n]) fn(ox, oy); };
  for (let i = 0; i < 70; i += 1) {
    const x = rnd() * n, y = rnd() * n, r = 4 + rnd() * 18, v = rnd() < 0.5 ? 0 : 255;
    const a = 0.05 + rnd() * 0.1;
    wrapDraw((ox, oy) => {
      const g = c.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, r);
      g.addColorStop(0, `rgba(${v},${v},${v},${a})`);
      g.addColorStop(1, `rgba(${v},${v},${v},0)`);
      c.fillStyle = g;
      c.fillRect(x + ox - r, y + oy - r, r * 2, r * 2);
    });
  }
  for (let y = 0; y < n; y += 1) {
    const v = Math.sin(y * 0.35) * 0.5 + Math.sin(y * 0.11 + 1) * 0.5;
    c.fillStyle = v > 0 ? `rgba(255,255,255,${v * 0.035})` : `rgba(0,0,0,${-v * 0.05})`;
    c.fillRect(0, y, n, 1);
  }
  c.strokeStyle = "rgba(0,0,0,0.28)";
  c.lineWidth = 1;
  for (let i = 0; i < 6; i += 1) {
    let x = rnd() * n, y = rnd() * n;
    c.beginPath(); c.moveTo(x, y);
    for (let k = 0; k < 5; k += 1) { x += (rnd() - 0.5) * 16; y += rnd() * 9; c.lineTo(x, y); }
    c.stroke();
  }
  for (let i = 0; i < 420; i += 1) {
    const v = rnd() < 0.5 ? 0 : 255;
    c.fillStyle = `rgba(${v},${v},${v},${0.06 + rnd() * 0.1})`;
    c.fillRect(Math.floor(rnd() * n), Math.floor(rnd() * n), 1, 1);
  }
  grainCanvas = canvas;
  return canvas;
}
const tileCaches = new WeakMap<Tilemap, { version: number; chunks: Map<string, HTMLCanvasElement>; styleKey: string }>();
const CHUNK = 512;
function hash(col: number, row: number) {
  let h = (col * 374761393 + row * 668265263) | 0;
  h = (h ^ (h >>> 13)) * 1274126177;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}
/**
 * Draws a tilemap (inside `stage.world`). Tiles are pre-rendered in 512px chunks with exposed-edge
 * lips, edge shading and speckles, so even a pure-code map looks crafted.
 */
export function drawTilemap(ctx: Ctx, map: Tilemap, stage: Stage2D, styles: Record<string, TileStyle>) {
  // Images may finish loading after the first frame; include readiness so chunks re-bake.
  const ready = (d?: Drawable | null) => (d && imageSize(d).w > 0 ? "1" : "0");
  const styleKey = Object.entries(styles).map(([k, st]) => k + ready(st.image) + ready(st.texture) + ready(st.cap)).join("");
  let cache = tileCaches.get(map);
  if (!cache || cache.version !== map.version || cache.styleKey !== styleKey) {
    cache = { version: map.version, chunks: new Map(), styleKey };
    tileCaches.set(map, cache);
  }
  const view = stage.view();
  const size = map.tileSize;
  const c0 = Math.floor(Math.max(0, view.left) / CHUNK);
  const c1 = Math.floor(Math.min(map.width, view.right) / CHUNK);
  const r0 = Math.floor(Math.max(0, view.top) / CHUNK);
  const r1 = Math.floor(Math.min(map.height, view.bottom) / CHUNK);
  for (let cy = r0; cy <= r1; cy += 1) {
    for (let cx = c0; cx <= c1; cx += 1) {
      const key = `${cx},${cy}`;
      let chunk = cache.chunks.get(key);
      if (!chunk) {
        chunk = makeCanvas(CHUNK, CHUNK);
        const c = chunk.getContext("2d") as Ctx;
        c.imageSmoothingEnabled = !stage.pixelArt;
        const colStart = Math.floor((cx * CHUNK) / size);
        const rowStart = Math.floor((cy * CHUNK) / size);
        const patterns = new Map<string, CanvasPattern | null>();
        for (let row = rowStart; row < rowStart + CHUNK / size + 1; row += 1) {
          for (let col = colStart; col < colStart + CHUNK / size + 1; col += 1) {
            const char = map.get(col, row);
            const style = styles[char];
            if (!style || row >= map.rows) continue;
            const x = col * size - cx * CHUNK;
            const y = row * size - cy * CHUNK;
            const thin = map.isOneWay(col, row);
            const tileH = thin ? Math.max(4, size * 0.3) : size;
            if (style.image) {
              const s = style.frame ?? { sx: 0, sy: 0, sw: imageSize(style.image).w, sh: imageSize(style.image).h };
              c.drawImage(style.image, s.sx, s.sy, s.sw, s.sh, x, y, size, tileH);
            } else if (style.texture && imageSize(style.texture).w > 0) {
              let pattern = patterns.get(char);
              if (!pattern) {
                pattern = c.createPattern(style.texture as CanvasImageSource, "repeat");
                const k = style.textureScale ?? 1;
                // Anchor to world space so the texture flows across tiles and chunk borders.
                pattern?.setTransform(new DOMMatrix().translate(-cx * CHUNK, -cy * CHUNK).scale(k, k));
                patterns.set(char, pattern);
              }
              if (pattern) {
                c.fillStyle = pattern;
                c.fillRect(x, y, size, tileH);
              }
              if (style.fillBottom) {
                let depth = 0;
                while (depth < 5 && styles[map.get(col, row - depth - 1)] && !map.isOneWay(col, row - depth - 1)) depth += 1;
                c.globalAlpha = Math.min(1, (depth + 0.6) / 5) * (style.depthShade ?? 0.8);
                c.fillStyle = style.fillBottom;
                c.fillRect(x, y, size, tileH);
                c.globalAlpha = 1;
              }
            } else {
              if (style.fillBottom) {
                // One gradient over the top 4 tiles of a column (surface → depth), not per tile,
                // so solid ground darkens smoothly instead of banding.
                let depth = 0;
                while (depth < 4 && styles[map.get(col, row - depth - 1)] && !map.isOneWay(col, row - depth - 1)) depth += 1;
                const span = thin ? tileH : size * 4;
                const top = thin ? y : y - depth * size;
                const gradient = c.createLinearGradient(0, top, 0, top + span);
                gradient.addColorStop(0, style.fill);
                gradient.addColorStop(1, style.fillBottom);
                c.fillStyle = gradient;
              } else c.fillStyle = style.fill;
              c.fillRect(x, y, size, tileH);
              if (style.procedural !== false) {
                let grain = patterns.get("__grain");
                if (!grain) {
                  grain = c.createPattern(tileGrain(), "repeat") ?? undefined;
                  const k = Math.max(0.5, size / 32);
                  grain?.setTransform(new DOMMatrix().translate(-cx * CHUNK, -cy * CHUNK).scale(k, k));
                  if (grain) patterns.set("__grain", grain);
                }
                if (grain) {
                  c.save();
                  c.globalCompositeOperation = "soft-light";
                  c.globalAlpha = 0.9;
                  c.fillStyle = grain;
                  c.fillRect(x, y, size, tileH);
                  c.restore();
                }
              }
            }
            if (style.speckle) {
              c.fillStyle = style.speckle;
              for (let i = 0; i < 5; i += 1) {
                const r = hash(col * 7 + i, row * 13 - i);
                if (r < 0.45) continue;
                const px = x + hash(col + i * 31, row) * size;
                const py = y + hash(col, row + i * 17) * tileH;
                const s = 1 + r * Math.max(1, size / 12);
                c.globalAlpha = 0.25 + r * 0.35;
                c.fillRect(px, py, s, s);
              }
              c.globalAlpha = 1;
            }
            const same = (dc: number, dr: number) => {
              const other = map.get(col + dc, row + dr);
              return Boolean(styles[other]) && !map.isOneWay(col + dc, row + dr);
            };
            if (style.edge) {
              c.fillStyle = style.edge;
              const e = Math.max(1, Math.round(size / 16));
              if (!same(-1, 0)) c.fillRect(x, y, e, tileH);
              if (!same(1, 0)) c.fillRect(x + size - e, y, e, tileH);
              if (!same(0, 1) || thin) c.fillRect(x, y + tileH - e * 2, size, e * 2);
            }
            if (style.procedural !== false && !style.image && !style.texture) {
              // Soft bevel: light on exposed tops, shade on exposed sides/bottoms.
              const b = Math.max(2, size * 0.22);
              if (!same(0, -1) || thin) {
                const g = c.createLinearGradient(0, y, 0, y + b);
                g.addColorStop(0, "rgba(255,255,255,0.22)");
                g.addColorStop(1, "rgba(255,255,255,0)");
                c.fillStyle = g; c.fillRect(x, y, size, Math.min(b, tileH));
              }
              if (!same(0, 1) && !thin) {
                const g = c.createLinearGradient(0, y + tileH - b, 0, y + tileH);
                g.addColorStop(0, "rgba(0,0,0,0)");
                g.addColorStop(1, "rgba(0,0,0,0.35)");
                c.fillStyle = g; c.fillRect(x, y + tileH - b, size, b);
              }
              if (!same(-1, 0)) {
                const g = c.createLinearGradient(x, 0, x + b, 0);
                g.addColorStop(0, "rgba(255,255,255,0.1)"); g.addColorStop(1, "rgba(255,255,255,0)");
                c.fillStyle = g; c.fillRect(x, y, b, tileH);
              }
              if (!same(1, 0)) {
                const g = c.createLinearGradient(x + size - b, 0, x + size, 0);
                g.addColorStop(0, "rgba(0,0,0,0)"); g.addColorStop(1, "rgba(0,0,0,0.28)");
                c.fillStyle = g; c.fillRect(x + size - b, y, b, tileH);
              }
            }
            if (style.top && (!same(0, -1) || thin)) {
              const t = style.topThickness ?? Math.max(2, Math.round(size / 5));
              c.fillStyle = style.top;
              c.fillRect(x, y, size, t);
              // Ragged lip drips (moss/snow) below the edge.
              for (let i = 0; i < 4; i += 1) {
                const r = hash(col * 3 + i, row * 5);
                if (r < 0.5) continue;
                c.fillRect(x + (i / 4) * size + r * 2, y + t, Math.max(1, size / 10), Math.round(r * t * 1.4));
              }
            }
          }
        }
        drawTileCaps(c, map, styles, size, colStart, rowStart, cx, cy);
        cache.chunks.set(key, chunk);
      }
      ctx.drawImage(chunk, cx * CHUNK, cy * CHUNK);
    }
  }
}

/** Continuous cap strips along exposed tile tops (world-anchored, wraps across tiles and chunks). */
function drawTileCaps(c: Ctx, map: Tilemap, styles: Record<string, TileStyle>, size: number, colStart: number, rowStart: number, cx: number, cy: number) {
  const span = CHUNK / size + 1;
  // Caps overhang upward, so also visit rows just below this chunk.
  for (let row = rowStart; row < rowStart + span + 3; row += 1) {
    if (row >= map.rows) break;
    for (let col = colStart; col < colStart + span; col += 1) {
      const style = styles[map.get(col, row)];
      const cap = style?.cap;
      if (!style || !cap) continue;
      const { w: iw, h: ih } = imageSize(cap);
      if (!iw || !ih) continue;
      const thin = map.isOneWay(col, row);
      const above = map.get(col, row - 1);
      if (!thin && styles[above] && !map.isOneWay(col, row - 1)) continue;
      const dh = style.capHeight ?? size * 0.75;
      const k = dh / ih;
      const dw = iw * k;
      const worldX = col * size;
      const u = ((worldX % dw) + dw) % dw;
      const x = worldX - cx * CHUNK;
      const y = row * size - cy * CHUNK + (style.capOffset ?? -dh * 0.3);
      const first = Math.min(size, dw - u);
      c.drawImage(cap, u / k, 0, first / k, ih, x, y, first, dh);
      if (first < size) c.drawImage(cap, 0, 0, (size - first) / k, ih, x + first, y, size - first, dh);
    }
  }
}
// --- physics ------------------------------------------------------------------------------------
export type Body2D = {
  /** Centre-bottom (feet) position. */
  x: number;
  y: number;
  w: number;
  h: number;
  vx: number;
  vy: number;
  onGround: boolean;
  /** -1 touching a wall on the left, 1 on the right, 0 none. */
  wall: -1 | 0 | 1;
  hitCeiling: boolean;
};
export function createBody2D(x: number, y: number, w: number, h: number): Body2D {
  return { x, y, w, h, vx: 0, vy: 0, onGround: false, wall: 0, hitCeiling: false };
}
export function bodyRect(body: Pick<Body2D, "x" | "y" | "w" | "h">) {
  return { left: body.x - body.w / 2, right: body.x + body.w / 2, top: body.y - body.h, bottom: body.y };
}
export function overlaps(a: Pick<Body2D, "x" | "y" | "w" | "h">, b: Pick<Body2D, "x" | "y" | "w" | "h">) {
  const ra = bodyRect(a);
  const rb = bodyRect(b);
  return ra.left < rb.right && ra.right > rb.left && ra.top < rb.bottom && ra.bottom > rb.top;
}
/**
 * Axis-separated movement against solid tiles (and one-way platforms when falling). Sub-steps
 * fast bodies so they never tunnel. Set `dropThrough` to fall through one-way platforms.
 */
export function moveAndCollide(body: Body2D, map: Tilemap | null, dt: number, options: { gravity?: number; maxFall?: number; dropThrough?: boolean } = {}) {
  const gravity = options.gravity ?? 0;
  body.vy = Math.min(body.vy + gravity * dt, options.maxFall ?? 1400);
  body.wall = 0;
  body.hitCeiling = false;
  const wasGround = body.onGround;
  body.onGround = false;
  if (!map) {
    body.x += body.vx * dt;
    body.y += body.vy * dt;
    return;
  }
  const size = map.tileSize;
  const steps = Math.max(1, Math.ceil((Math.max(Math.abs(body.vx), Math.abs(body.vy)) * dt) / (size * 0.45)));
  const sdt = dt / steps;
  for (let i = 0; i < steps; i += 1) {
    // Horizontal.
    body.x += body.vx * sdt;
    let r = bodyRect(body);
    const rowTop = Math.floor((r.top + 0.01) / size);
    const rowBottom = Math.floor((r.bottom - 0.01) / size);
    if (body.vx > 0) {
      const col = Math.floor(r.right / size);
      for (let row = rowTop; row <= rowBottom; row += 1) {
        if (map.isSolid(col, row)) {
          body.x = col * size - body.w / 2 - 0.001;
          body.vx = 0;
          body.wall = 1;
          break;
        }
      }
    } else if (body.vx < 0) {
      const col = Math.floor(r.left / size);
      for (let row = rowTop; row <= rowBottom; row += 1) {
        if (map.isSolid(col, row)) {
          body.x = (col + 1) * size + body.w / 2 + 0.001;
          body.vx = 0;
          body.wall = -1;
          break;
        }
      }
    }
    // Vertical.
    const previousBottom = body.y;
    body.y += body.vy * sdt;
    r = bodyRect(body);
    const colLeft = Math.floor((r.left + 0.01) / size);
    const colRight = Math.floor((r.right - 0.01) / size);
    if (body.vy > 0) {
      const row = Math.floor(r.bottom / size);
      for (let col = colLeft; col <= colRight; col += 1) {
        const top = row * size;
        const oneWayHit = !options.dropThrough && map.isOneWay(col, row) && previousBottom <= top + 0.5;
        if (map.isSolid(col, row) || oneWayHit) {
          body.y = top;
          body.vy = 0;
          body.onGround = true;
          break;
        }
      }
    } else if (body.vy < 0) {
      const row = Math.floor(r.top / size);
      for (let col = colLeft; col <= colRight; col += 1) {
        if (map.isSolid(col, row)) {
          body.y = (row + 1) * size + body.h + 0.001;
          body.vy = 0;
          body.hitCeiling = true;
          break;
        }
      }
    }
  }
  // Stay grounded on flat floors between frames (no 1-frame air flicker).
  if (!body.onGround && wasGround && body.vy >= 0) {
    const r = bodyRect(body);
    const row = Math.floor((r.bottom + 1) / map.tileSize);
    for (let col = Math.floor((r.left + 0.01) / size); col <= Math.floor((r.right - 0.01) / size); col += 1) {
      if (map.isSolid(col, row) || map.isOneWay(col, row)) {
        body.onGround = true;
        break;
      }
    }
  }
}
export type PlatformerInput = { left: boolean; right: boolean; jump: boolean; down?: boolean };
export type PlatformerOptions = {
  speed?: number;
  acceleration?: number;
  deceleration?: number;
  airControl?: number;
  jumpSpeed?: number;
  gravity?: number;
  /** Extra gravity when the jump key is released early (variable jump height). */
  shortHopGravity?: number;
  maxFall?: number;
  coyoteTime?: number;
  jumpBuffer?: number;
  /** Extra mid-air jumps (default 0). */
  airJumps?: number;
};
/**
 * Tight platformer movement: acceleration curves, coyote time, jump buffering, variable jump height,
 * optional double jump, and one-way drop-through (down + jump).
 */
export function createPlatformerController(options: PlatformerOptions = {}) {
  const o = {
    speed: 260, acceleration: 2400, deceleration: 2800, airControl: 0.75, jumpSpeed: 620, gravity: 1800,
    shortHopGravity: 2.2, maxFall: 1100, coyoteTime: 0.1, jumpBuffer: 0.12, airJumps: 0, ...options,
  };
  let coyote = 0;
  let buffer = 0;
  let jumpHeld = false;
  let airJumpsLeft = o.airJumps;
  let dropTimer = 0;
  return {
    options: o,
    /** Returns events for this frame (play sounds, puffs, squash). */
    update(body: Body2D, map: Tilemap | null, input: PlatformerInput, dt: number) {
      const events = { jumped: false, landed: false, airJumped: false };
      const pressed = input.jump && !jumpHeld;
      jumpHeld = input.jump;
      if (pressed) buffer = o.jumpBuffer;
      else buffer = Math.max(0, buffer - dt);
      coyote = body.onGround ? o.coyoteTime : Math.max(0, coyote - dt);
      if (body.onGround) airJumpsLeft = o.airJumps;
      const dir = (input.right ? 1 : 0) - (input.left ? 1 : 0);
      const control = body.onGround ? 1 : o.airControl;
      const target = dir * o.speed;
      const rate = (dir !== 0 ? o.acceleration : o.deceleration) * control;
      if (body.vx < target) body.vx = Math.min(target, body.vx + rate * dt);
      else if (body.vx > target) body.vx = Math.max(target, body.vx - rate * dt);
      if (buffer > 0 && input.down && body.onGround && map) {
        // Drop through a one-way platform.
        const r = bodyRect(body);
        const row = Math.floor((r.bottom + 1) / map.tileSize);
        if (map.isOneWay(Math.floor(body.x / map.tileSize), row)) {
          dropTimer = 0.25;
          buffer = 0;
        }
      }
      if (buffer > 0 && coyote > 0) {
        body.vy = -o.jumpSpeed;
        buffer = 0;
        coyote = 0;
        events.jumped = true;
      } else if (buffer > 0 && airJumpsLeft > 0 && !body.onGround) {
        body.vy = -o.jumpSpeed * 0.9;
        buffer = 0;
        airJumpsLeft -= 1;
        events.airJumped = true;
      }
      const wasGround = body.onGround;
      const gravity = o.gravity * (body.vy < 0 && !input.jump ? o.shortHopGravity : 1);
      dropTimer = Math.max(0, dropTimer - dt);
      moveAndCollide(body, map, dt, { gravity, maxFall: o.maxFall, dropThrough: dropTimer > 0 });
      if (!wasGround && body.onGround) events.landed = true;
      return events;
    },
  };
}
/** Top-down movement with acceleration (8-way), colliding with solid tiles. */
export function moveTopDown(body: Body2D, map: Tilemap | null, input: Vec2, dt: number, options: { speed?: number; acceleration?: number } = {}) {
  const speed = options.speed ?? 220;
  const acceleration = options.acceleration ?? 12;
  const length = Math.hypot(input.x, input.y) || 1;
  const nx = length > 1 ? input.x / length : input.x;
  const ny = length > 1 ? input.y / length : input.y;
  body.vx = damp(body.vx, nx * speed, acceleration, dt);
  body.vy = damp(body.vy, ny * speed, acceleration, dt);
  moveAndCollide(body, map, dt, { gravity: 0 });
}

// --- effects: particles, slashes, rings, floating text ------------------------------------------
export type BurstOptions = {
  count?: number;
  color?: string | string[];
  speed?: number;
  /** Direction in radians and cone width (default: full circle). */
  angle?: number;
  spread?: number;
  life?: number;
  size?: number;
  gravity?: number;
  drag?: number;
  /** Additive glow (sparks, embers, magic). */
  glow?: boolean;
  shape?: "dot" | "spark" | "square" | "smoke";
};
type Particle = { x: number; y: number; vx: number; vy: number; life: number; max: number; size: number; color: string; gravity: number; drag: number; glow: boolean; shape: NonNullable<BurstOptions["shape"]> };
type Slash = { x: number; y: number; radius: number; from: number; to: number; width: number; color: string; life: number; max: number };
type Ring = { x: number; y: number; radius: number; to: number; width: number; color: string; life: number; max: number };
type FloatText = { x: number; y: number; text: string; color: string; size: number; life: number; max: number; vy: number };
export function createFx2D(maxParticles = 1200) {
  const particles: Particle[] = [];
  const slashes: Slash[] = [];
  const rings: Ring[] = [];
  const texts: FloatText[] = [];
  const flashes: { color: string; life: number; max: number; alpha: number }[] = [];
  const pick = (color: string | string[] | undefined, fallback: string) => Array.isArray(color) ? color[Math.floor(Math.random() * color.length)] ?? fallback : color ?? fallback;
  return forgiving("fx", {
    /** Full-screen flash (hit, explosion, level-up); drawn by fx.draw in any transform. */
    flash(color = "#ffffff", options: { life?: number; alpha?: number } = {}) {
      if (flashes.length < 4) flashes.push({ color, life: options.life ?? 0.18, max: options.life ?? 0.18, alpha: options.alpha ?? 0.45 });
    },
    burst(x: number, y: number, options: BurstOptions = {}) {
      const count = options.count ?? 14;
      for (let i = 0; i < count; i += 1) {
        if (particles.length >= maxParticles) particles.shift();
        const angle = (options.angle ?? 0) + (Math.random() - 0.5) * (options.spread ?? Math.PI * 2);
        const speed = (options.speed ?? 220) * (0.35 + Math.random() * 0.65);
        const life = (options.life ?? 0.6) * (0.6 + Math.random() * 0.4);
        particles.push({
          x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed, life, max: life,
          size: (options.size ?? 3) * (0.6 + Math.random() * 0.7), color: pick(options.color, "#ffd28a"),
          gravity: options.gravity ?? 600, drag: options.drag ?? 2, glow: options.glow ?? false, shape: options.shape ?? "dot",
        });
      }
    },
    /** Weapon arc (radians, 0 = right). Draws a tapered crescent that fades. */
    slash(x: number, y: number, options: { radius?: number; from?: number; to?: number; width?: number; color?: string; life?: number } = {}) {
      const life = options.life ?? 0.18;
      slashes.push({ x, y, radius: options.radius ?? 60, from: options.from ?? -1.2, to: options.to ?? 1.0, width: options.width ?? 14, color: options.color ?? "#fff1d6", life, max: life });
    },
    /** Expanding shockwave ring. */
    ring(x: number, y: number, options: { radius?: number; to?: number; width?: number; color?: string; life?: number } = {}) {
      const life = options.life ?? 0.4;
      rings.push({ x, y, radius: options.radius ?? 8, to: options.to ?? 120, width: options.width ?? 6, color: options.color ?? "#ffffff", life, max: life });
    },
    /** Floating damage number / pickup text. */
    text(x: number, y: number, text: string, options: { color?: string; size?: number; life?: number } = {}) {
      const life = options.life ?? 0.8;
      texts.push({ x: x + (Math.random() - 0.5) * 10, y, text, color: options.color ?? "#ffffff", size: options.size ?? 18, life, max: life, vy: -90 });
    },
    update(dt: number) {
      for (let i = particles.length - 1; i >= 0; i -= 1) {
        const p = particles[i];
        p.life -= dt;
        if (p.life <= 0) {
          particles.splice(i, 1);
          continue;
        }
        p.vx *= Math.exp(-p.drag * dt);
        p.vy = p.vy * Math.exp(-p.drag * dt) + p.gravity * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
      }
      for (const list of [slashes, rings, texts, flashes] as Array<Array<{ life: number }>>) {
        for (let i = list.length - 1; i >= 0; i -= 1) {
          list[i].life -= dt;
          if (list[i].life <= 0) list.splice(i, 1);
        }
      }
      for (const t of texts) {
        t.y += t.vy * dt;
        t.vy *= Math.exp(-3 * dt);
      }
    },
    /** Draw inside `stage.world`. */
    draw(ctx: Ctx) {
      ctx.save();
      for (const p of particles) {
        const k = p.life / p.max;
        ctx.globalCompositeOperation = p.glow ? "lighter" : "source-over";
        ctx.globalAlpha = p.shape === "smoke" ? k * 0.35 : Math.min(1, k * 1.5);
        ctx.fillStyle = p.color;
        if (p.shape === "spark") {
          ctx.strokeStyle = p.color;
          ctx.lineWidth = p.size * 0.6;
          ctx.beginPath();
          ctx.moveTo(p.x, p.y);
          ctx.lineTo(p.x - p.vx * 0.03, p.y - p.vy * 0.03);
          ctx.stroke();
        } else if (p.shape === "square") {
          ctx.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
        } else {
          const radius = p.shape === "smoke" ? p.size * (2 - k) * 2 : p.size * (0.5 + k * 0.5);
          ctx.beginPath();
          ctx.arc(p.x, p.y, radius, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.globalCompositeOperation = "lighter";
      for (const s of slashes) {
        const k = s.life / s.max;
        const sweep = 1 - k;
        const end = s.from + (s.to - s.from) * Math.min(1, sweep * 2.2);
        ctx.globalAlpha = Math.min(1, k * 1.6);
        ctx.fillStyle = s.color;
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.radius, s.from, end, s.to < s.from);
        ctx.arc(s.x, s.y, s.radius - s.width * k, end, s.from, s.to >= s.from);
        ctx.closePath();
        ctx.fill();
      }
      for (const r of rings) {
        const k = r.life / r.max;
        ctx.globalAlpha = k;
        ctx.strokeStyle = r.color;
        ctx.lineWidth = r.width * k + 1;
        ctx.beginPath();
        ctx.arc(r.x, r.y, lerp(r.to, r.radius, k * k), 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.globalCompositeOperation = "source-over";
      for (const f of flashes) {
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.globalAlpha = f.alpha * (f.life / f.max);
        ctx.fillStyle = f.color;
        ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
        ctx.restore();
      }
      for (const t of texts) {
        const k = t.life / t.max;
        ctx.globalAlpha = Math.min(1, k * 2);
        drawText(ctx, t.text, t.x, t.y, { size: t.size * (1 + (1 - k) * 0.15), color: t.color, align: "center", weight: 800 });
      }
      ctx.restore();
    },
    get count() {
      return particles.length;
    },
    clear() {
      particles.length = 0;
      slashes.length = 0;
      rings.length = 0;
      texts.length = 0;
      flashes.length = 0;
    },
  });
}

// --- 2D lighting --------------------------------------------------------------------------------
export type Light2D = { x: number; y: number; radius: number; color?: string; intensity?: number; flicker?: number };
/**
 * Darkness with light holes plus coloured glow. Call `light()` for each light every frame (world
 * coordinates), then `draw()` after the world and before the HUD.
 */
export function createLighting2D(stage: Stage2D, options: { ambient?: string; darkness?: number; resolution?: number } = {}) {
  const resolution = clamp(options.resolution ?? 0.5, 0.2, 1);
  const shade = makeCanvas(16, 16);
  const sctx = shade.getContext("2d") as Ctx;
  let lights: Light2D[] = [];
  let time = 0;
  const state = { ambient: options.ambient ?? "#05070c", darkness: options.darkness ?? 0.72 };
  return {
    state,
    light(light: Light2D) {
      lights.push(light);
    },
    draw(dt = 1 / 60) {
      time += dt;
      const w = Math.max(1, Math.round(stage.width * resolution));
      const h = Math.max(1, Math.round(stage.height * resolution));
      if (shade.width !== w || shade.height !== h) {
        shade.width = w;
        shade.height = h;
      }
      sctx.globalCompositeOperation = "source-over";
      sctx.clearRect(0, 0, w, h);
      sctx.fillStyle = rgba(state.ambient, state.darkness);
      sctx.fillRect(0, 0, w, h);
      sctx.globalCompositeOperation = "destination-out";
      const zoom = effectiveZoom(stage.camera);
      const prepared = lights.map(light => {
        const p = stage.worldToScreen(light.x, light.y);
        const flicker = light.flicker ? 1 + Math.sin(time * 13 + light.x) * light.flicker * 0.5 + Math.sin(time * 29 + light.y) * light.flicker * 0.3 : 1;
        return { ...light, sx: p.x, sy: p.y, r: light.radius * zoom * flicker };
      });
      for (const l of prepared) {
        const g = sctx.createRadialGradient(l.sx * resolution, l.sy * resolution, 0, l.sx * resolution, l.sy * resolution, l.r * resolution);
        g.addColorStop(0, `rgba(0,0,0,${clamp(l.intensity ?? 1, 0, 1)})`);
        g.addColorStop(0.55, `rgba(0,0,0,${clamp((l.intensity ?? 1) * 0.55, 0, 1)})`);
        g.addColorStop(1, "rgba(0,0,0,0)");
        sctx.fillStyle = g;
        sctx.fillRect(l.sx * resolution - l.r * resolution, l.sy * resolution - l.r * resolution, l.r * 2 * resolution, l.r * 2 * resolution);
      }
      stage.screen(ctx => {
        ctx.imageSmoothingEnabled = true;
        ctx.drawImage(shade, 0, 0, stage.width, stage.height);
        ctx.globalCompositeOperation = "lighter";
        for (const l of prepared) {
          if (!l.color) continue;
          const g = ctx.createRadialGradient(l.sx, l.sy, 0, l.sx, l.sy, l.r);
          g.addColorStop(0, rgba(l.color, 0.35 * (l.intensity ?? 1)));
          g.addColorStop(1, rgba(l.color, 0));
          ctx.fillStyle = g;
          ctx.fillRect(l.sx - l.r, l.sy - l.r, l.r * 2, l.r * 2);
        }
      });
      lights = [];
    },
  };
}

// --- weather & post -----------------------------------------------------------------------------
export type WeatherKind = "rain" | "snow" | "embers" | "spores" | "ash" | "none";
/** Screen-space weather that drifts against camera movement (parallax depth per drop). */
export function createWeather2D(stage: Stage2D, kind: WeatherKind, options: { count?: number; color?: string; wind?: number } = {}) {
  const count = kind === "none" ? 0 : options.count ?? (kind === "rain" ? 180 : 90);
  const drops = Array.from({ length: count }, () => ({ x: Math.random(), y: Math.random(), z: 0.4 + Math.random() * 0.6, phase: Math.random() * 10 }));
  let lastCamX = stage.camera.x;
  let lastCamY = stage.camera.y;
  const color = options.color ?? (kind === "rain" ? "#a9c2d6" : kind === "snow" ? "#eef4f8" : kind === "embers" ? "#ff8a3c" : kind === "spores" ? "#9dffb0" : "#8d8a86");
  return {
    kind,
    update(dt: number) {
      const dx = (stage.camera.x - lastCamX) / stage.width;
      const dy = (stage.camera.y - lastCamY) / stage.height;
      lastCamX = stage.camera.x;
      lastCamY = stage.camera.y;
      const wind = options.wind ?? (kind === "rain" ? 0.15 : 0.05);
      for (const d of drops) {
        const fall = kind === "rain" ? 1.6 : kind === "snow" ? 0.12 : kind === "embers" ? -0.1 : kind === "spores" ? -0.03 : 0.06;
        d.phase += dt;
        d.y += fall * d.z * dt - dy * d.z;
        d.x += (wind + Math.sin(d.phase * (kind === "rain" ? 0 : 1.3)) * (kind === "rain" ? 0 : 0.03)) * d.z * dt - dx * d.z;
        if (d.y > 1.05) d.y -= 1.1;
        if (d.y < -0.05) d.y += 1.1;
        if (d.x > 1.05) d.x -= 1.1;
        if (d.x < -0.05) d.x += 1.1;
      }
    },
    draw() {
      if (!count) return;
      stage.screen(ctx => {
        ctx.fillStyle = color;
        ctx.strokeStyle = color;
        const glow = kind === "embers" || kind === "spores";
        if (glow) ctx.globalCompositeOperation = "lighter";
        for (const d of drops) {
          const x = d.x * stage.width;
          const y = d.y * stage.height;
          ctx.globalAlpha = (kind === "rain" ? 0.35 : glow ? 0.5 + Math.sin(d.phase * 4) * 0.3 : 0.7) * d.z;
          if (kind === "rain") {
            ctx.lineWidth = Math.max(1, d.z * 1.4);
            ctx.beginPath();
            ctx.moveTo(x, y);
            ctx.lineTo(x - 3 * d.z, y + 14 * d.z);
            ctx.stroke();
          } else {
            const s = (kind === "snow" ? 2.6 : 1.8) * d.z * (stage.height / 360);
            ctx.beginPath();
            ctx.arc(x, y, s, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      });
    },
  };
}
/** Screen-edge vignette; pass `color: "#8a0000"` and a higher strength for low-health feedback. */
export function drawVignette(stage: Stage2D, options: { strength?: number; color?: string; inner?: number } = {}) {
  stage.screen(ctx => {
    const cx = stage.width / 2;
    const cy = stage.height / 2;
    const outer = Math.hypot(cx, cy);
    const g = ctx.createRadialGradient(cx, cy, outer * (options.inner ?? 0.45), cx, cy, outer);
    g.addColorStop(0, rgba(options.color ?? "#000000", 0));
    g.addColorStop(1, rgba(options.color ?? "#000000", options.strength ?? 0.55));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, stage.width, stage.height);
  });
}
/** Horizontal fog band (screen space) for depth between parallax layers. */
export function drawFog(stage: Stage2D, options: { color?: string; top?: number; bottom?: number; alpha?: number } = {}) {
  stage.screen(ctx => {
    const top = options.top ?? stage.height * 0.45;
    const bottom = options.bottom ?? stage.height;
    const g = ctx.createLinearGradient(0, top, 0, bottom);
    g.addColorStop(0, rgba(options.color ?? "#9fb3c0", 0));
    g.addColorStop(1, rgba(options.color ?? "#9fb3c0", options.alpha ?? 0.35));
    ctx.fillStyle = g;
    ctx.fillRect(0, top, stage.width, bottom - top);
  });
}

// --- text ---------------------------------------------------------------------------------------
export function drawText(ctx: Ctx, text: string, x: number, y: number, options: { size?: number; font?: string; color?: string; outline?: string; outlineWidth?: number; align?: CanvasTextAlign; weight?: number | string; glow?: string; letterSpacing?: number } = {}) {
  const size = options.size ?? 16;
  ctx.save();
  ctx.font = `${options.weight ?? 700} ${size}px ${options.font ?? "Inter, system-ui, sans-serif"}`;
  ctx.textAlign = options.align ?? "left";
  ctx.textBaseline = "middle";
  if (options.letterSpacing !== undefined && "letterSpacing" in ctx) (ctx as Ctx & { letterSpacing: string }).letterSpacing = `${options.letterSpacing}px`;
  if (options.glow) {
    ctx.shadowColor = options.glow;
    ctx.shadowBlur = size * 0.6;
  }
  if (options.outline !== "none") {
    ctx.lineJoin = "round";
    ctx.lineWidth = options.outlineWidth ?? Math.max(2, size / 6);
    ctx.strokeStyle = options.outline ?? "rgba(0,0,0,0.85)";
    ctx.strokeText(text, x, y);
  }
  ctx.fillStyle = options.color ?? "#ffffff";
  ctx.fillText(text, x, y);
  ctx.restore();
}
/** Rounded HUD bar (health, ÓÐR, boss). */
export function drawBar(ctx: Ctx, x: number, y: number, width: number, height: number, value: number, options: { color?: string; back?: string; border?: string; ghost?: number } = {}) {
  const v = clamp(value, 0, 1);
  const r = Math.min(height / 2, 6);
  const rect = (w: number) => {
    ctx.beginPath();
    ctx.roundRect(x, y, Math.max(0, w), height, r);
  };
  ctx.save();
  ctx.fillStyle = options.back ?? "rgba(0,0,0,0.55)";
  rect(width);
  ctx.fill();
  if (options.ghost !== undefined && options.ghost > v) {
    ctx.fillStyle = "rgba(255,255,255,0.35)";
    rect(width * clamp(options.ghost, 0, 1));
    ctx.fill();
  }
  ctx.fillStyle = options.color ?? "#e0622a";
  rect(width * v);
  ctx.fill();
  if (options.border !== "none") {
    ctx.strokeStyle = options.border ?? "rgba(255,255,255,0.25)";
    ctx.lineWidth = 1;
    rect(width);
    ctx.stroke();
  }
  ctx.restore();
}

// ─── Touch buttons (robust on iOS Safari / Android Chrome) ─────────────────
export type TouchButtonsOptions = {
  /** Called when an action starts (down=true) or ends (down=false). Hold actions get both; taps too. */
  onAction: (name: string, down: boolean) => void;
  /** Toggle a CSS class on the pressed element (default "down"). */
  pressedClass?: string;
};
/**
 * Binds every descendant of `root` with `data-touch="actionName"` as a touch button.
 * Native, non-passive touch listeners track each finger by identifier; the element under each finger
 * is re-resolved on touchmove, so sliding a thumb from ◀ to ▶ switches direction without lifting.
 * preventDefault stops scroll, zoom, long-press callouts and edge gestures from cancelling a hold
 * (the usual reason pointer-capture buttons stop working on real phones). Mouse/pen use pointer events.
 * Returns { releaseAll, dispose }.
 */
export function bindTouchButtons(root: HTMLElement, opts: TouchButtonsOptions) {
  const pressedClass = opts.pressedClass ?? "down";
  const fingers = new Map<number, HTMLElement>();
  const counts = new Map<string, number>();
  const nameOf = (el: HTMLElement) => el.dataset.touch ?? "";
  const press = (el: HTMLElement) => {
    const n = nameOf(el);
    const c = counts.get(n) ?? 0;
    counts.set(n, c + 1);
    el.classList.add(pressedClass);
    if (c === 0) opts.onAction(n, true);
  };
  const release = (el: HTMLElement) => {
    const n = nameOf(el);
    const c = (counts.get(n) ?? 1) - 1;
    if (c <= 0) {
      counts.delete(n);
      el.classList.remove(pressedClass);
      opts.onAction(n, false);
    } else counts.set(n, c);
  };
  const buttonAt = (x: number, y: number): HTMLElement | null => {
    const hit = document.elementFromPoint(x, y) as HTMLElement | null;
    const btn = hit?.closest?.("[data-touch]") as HTMLElement | null;
    return btn && root.contains(btn) ? btn : null;
  };
  const onStart = (e: TouchEvent) => {
    let handled = false;
    for (const t of Array.from(e.changedTouches)) {
      const btn = (t.target as HTMLElement)?.closest?.("[data-touch]") as HTMLElement | null;
      if (!btn || !root.contains(btn)) continue;
      handled = true;
      fingers.set(t.identifier, btn);
      press(btn);
    }
    if (handled && e.cancelable) e.preventDefault();
  };
  const onMove = (e: TouchEvent) => {
    let handled = false;
    for (const t of Array.from(e.changedTouches)) {
      const prev = fingers.get(t.identifier);
      if (!prev) continue;
      handled = true;
      const next = buttonAt(t.clientX, t.clientY);
      // Only slide between hold-style buttons that share a cluster (e.g. ◀ ▶); otherwise keep the press.
      if (next && next !== prev && next.parentElement === prev.parentElement) {
        release(prev);
        press(next);
        fingers.set(t.identifier, next);
      }
    }
    if (handled && e.cancelable) e.preventDefault();
  };
  const onEnd = (e: TouchEvent) => {
    let handled = false;
    for (const t of Array.from(e.changedTouches)) {
      const el = fingers.get(t.identifier);
      if (!el) continue;
      handled = true;
      fingers.delete(t.identifier);
      release(el);
    }
    if (handled && e.cancelable) e.preventDefault();
  };
  // Mouse / pen fallback (desktop testing, Surface pens). Touch pointers are handled above.
  const pointerEls = new Map<number, HTMLElement>();
  const onPDown = (e: PointerEvent) => {
    if (e.pointerType === "touch") return;
    const btn = (e.target as HTMLElement)?.closest?.("[data-touch]") as HTMLElement | null;
    if (!btn || !root.contains(btn)) return;
    e.preventDefault();
    pointerEls.set(e.pointerId, btn);
    press(btn);
  };
  const onPUp = (e: PointerEvent) => {
    const el = pointerEls.get(e.pointerId);
    if (!el) return;
    pointerEls.delete(e.pointerId);
    release(el);
  };
  const stopMenu = (e: Event) => {
    if ((e.target as HTMLElement)?.closest?.("[data-touch]")) e.preventDefault();
  };
  const releaseAll = () => {
    for (const el of fingers.values()) release(el);
    for (const el of pointerEls.values()) release(el);
    fingers.clear();
    pointerEls.clear();
  };
  const onVis = () => { if (document.hidden) releaseAll(); };
  for (const el of Array.from(root.querySelectorAll<HTMLElement>("[data-touch]"))) {
    el.style.touchAction = "none";
    el.style.setProperty("-webkit-touch-callout", "none");
    el.style.setProperty("-webkit-user-select", "none");
    el.style.userSelect = "none";
  }
  root.addEventListener("touchstart", onStart, { passive: false });
  window.addEventListener("touchmove", onMove, { passive: false });
  window.addEventListener("touchend", onEnd, { passive: false });
  window.addEventListener("touchcancel", onEnd, { passive: false });
  root.addEventListener("pointerdown", onPDown);
  window.addEventListener("pointerup", onPUp);
  window.addEventListener("pointercancel", onPUp);
  root.addEventListener("contextmenu", stopMenu);
  window.addEventListener("blur", releaseAll);
  document.addEventListener("visibilitychange", onVis);
  return {
    releaseAll,
    dispose() {
      releaseAll();
      root.removeEventListener("touchstart", onStart);
      window.removeEventListener("touchmove", onMove);
      window.removeEventListener("touchend", onEnd);
      window.removeEventListener("touchcancel", onEnd);
      root.removeEventListener("pointerdown", onPDown);
      window.removeEventListener("pointerup", onPUp);
      window.removeEventListener("pointercancel", onPUp);
      root.removeEventListener("contextmenu", stopMenu);
      window.removeEventListener("blur", releaseAll);
      document.removeEventListener("visibilitychange", onVis);
    },
  };
}
export type TouchButtons = ReturnType<typeof bindTouchButtons>;

// =================================================================================================
// Phase 90 — more 2D genres (top-down, shmup, puzzle) and 3D elements inside 2D scenes.
// =================================================================================================

// --- easing + tweens (puzzle moves, UI pops, pickups) --------------------------------------------
export const ease = {
  linear: (t: number) => t,
  inQuad: (t: number) => t * t,
  outQuad: (t: number) => 1 - (1 - t) * (1 - t),
  inOutQuad: (t: number) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2),
  outCubic: (t: number) => 1 - Math.pow(1 - t, 3),
  outBack: (t: number) => 1 + 2.70158 * Math.pow(t - 1, 3) + 1.70158 * Math.pow(t - 1, 2),
  outElastic: (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : Math.pow(2, -10 * t) * Math.sin((t * 10 - 0.75) * ((2 * Math.PI) / 3)) + 1),
  outBounce: (t: number) => {
    const n = 7.5625, d = 2.75;
    if (t < 1 / d) return n * t * t;
    if (t < 2 / d) return n * (t -= 1.5 / d) * t + 0.75;
    if (t < 2.5 / d) return n * (t -= 2.25 / d) * t + 0.9375;
    return n * (t -= 2.625 / d) * t + 0.984375;
  },
};
export type EaseFn = (t: number) => number;
export type TweenOptions = {
  duration: number;
  delay?: number;
  ease?: EaseFn;
  /** Called every frame with the eased progress 0..1. */
  onUpdate: (k: number) => void;
  onDone?: () => void;
};
/** Small tween runner: tweens.add({ duration: 0.2, ease: ease.outBack, onUpdate: k => (cell.scale = k) }); tweens.update(dt). */
export function createTweens() {
  type Item = TweenOptions & { t: number; cancelled: boolean };
  const items: Item[] = [];
  return forgiving("tweens", {
    add(options: TweenOptions) {
      const item: Item = { ...options, t: -(options.delay ?? 0), cancelled: false };
      items.push(item);
      return { cancel: () => { item.cancelled = true; } };
    },
    /** Tween one numeric property of an object. */
    to<T extends Record<string, any>>(target: T, key: keyof T, to: number, duration: number, options: { ease?: EaseFn; delay?: number; onDone?: () => void } = {}) {
      const from = Number(target[key]) || 0;
      return this.add({ duration, delay: options.delay, ease: options.ease, onDone: options.onDone, onUpdate: k => { (target as any)[key] = lerp(from, to, k); } });
    },
    update(dt: number) {
      for (let i = items.length - 1; i >= 0; i--) {
        const item = items[i];
        if (item.cancelled) { items.splice(i, 1); continue; }
        item.t += dt;
        if (item.t < 0) continue;
        const raw = item.duration <= 0 ? 1 : clamp(item.t / item.duration, 0, 1);
        item.onUpdate((item.ease ?? ease.outQuad)(raw));
        if (raw >= 1) { items.splice(i, 1); item.onDone?.(); }
      }
    },
    get busy() { return items.length > 0; },
    clear() { items.length = 0; },
  });
}
export type Tweens = ReturnType<typeof createTweens>;

/** Timed script for waves, boss patterns and cutscenes: createTimeline([{ at: 2, run: spawnWave }]).update(dt). */
export function createTimeline(steps: Array<{ at: number; run: () => void }>, options: { loop?: number } = {}) {
  const sorted = [...steps].sort((a, b) => a.at - b.at);
  let time = 0;
  let index = 0;
  return {
    get time() { return time; },
    get done() { return !options.loop && index >= sorted.length; },
    update(dt: number) {
      time += dt;
      while (index < sorted.length && sorted[index].at <= time) sorted[index++].run();
      if (options.loop && index >= sorted.length && time >= options.loop) { time -= options.loop; index = 0; }
    },
    reset() { time = 0; index = 0; },
  };
}

// --- depth sorting + pathfinding (top-down) ------------------------------------------------------
/** Sorts drawables by their foot y (in place) so lower sprites overlap higher ones in top-down views. */
export function sortByY<T>(items: T[], y: (item: T) => number = (item: any) => item.y): T[] {
  return items.sort((a, b) => y(a) - y(b));
}

/**
 * A* on a tilemap. Returns world-space waypoints (tile centres) from `from` to `to`, or [] when
 * unreachable. Use for a few smart enemies; use createFlowField for hordes.
 */
export function findPath(map: Tilemap, from: Vec2, to: Vec2, options: { diagonal?: boolean; maxNodes?: number } = {}): Vec2[] {
  const size = map.tileSize;
  const sc = Math.floor(from.x / size), sr = Math.floor(from.y / size);
  const tc = Math.floor(to.x / size), tr = Math.floor(to.y / size);
  if (map.isSolid(tc, tr)) return [];
  const key = (c: number, r: number) => r * map.cols + c;
  const open: Array<{ c: number; r: number; f: number }> = [{ c: sc, r: sr, f: 0 }];
  const g = new Map<number, number>([[key(sc, sr), 0]]);
  const came = new Map<number, number>();
  const dirs = options.diagonal
    ? [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]
    : [[1, 0], [-1, 0], [0, 1], [0, -1]];
  const limit = options.maxNodes ?? 4000;
  let visited = 0;
  while (open.length && visited++ < limit) {
    let best = 0;
    for (let i = 1; i < open.length; i++) if (open[i].f < open[best].f) best = i;
    const cur = open.splice(best, 1)[0];
    if (cur.c === tc && cur.r === tr) {
      const out: Vec2[] = [];
      let k: number | undefined = key(tc, tr);
      while (k !== undefined) {
        out.push({ x: (k % map.cols) * size + size / 2, y: Math.floor(k / map.cols) * size + size / 2 });
        k = came.get(k);
      }
      return out.reverse().slice(1);
    }
    for (const [dc, dr] of dirs) {
      const c = cur.c + dc, r = cur.r + dr;
      if (r < 0 || r >= map.rows || map.isSolid(c, r)) continue;
      if (dc && dr && (map.isSolid(cur.c + dc, cur.r) || map.isSolid(cur.c, cur.r + dr))) continue; // no corner cutting
      const cost = (g.get(key(cur.c, cur.r)) ?? 0) + (dc && dr ? 1.4142 : 1);
      const k = key(c, r);
      if (cost < (g.get(k) ?? Infinity)) {
        g.set(k, cost);
        came.set(k, key(cur.c, cur.r));
        open.push({ c, r, f: cost + Math.hypot(tc - c, tr - r) });
      }
    }
  }
  return [];
}

/**
 * Flow field toward one target (the player) — every enemy reads a direction in O(1).
 * field.update(player.x, player.y) a few times per second; field.dir(e.x, e.y) → unit Vec2.
 */
export function createFlowField(map: Tilemap) {
  const size = map.tileSize;
  const dist = new Float32Array(map.cols * map.rows);
  let tc = -1, tr = -1;
  const field = {
    update(x: number, y: number) {
      const c = Math.floor(x / size), r = Math.floor(y / size);
      if (c === tc && r === tr) return;
      tc = c; tr = r;
      dist.fill(Infinity);
      if (r < 0 || r >= map.rows || c < 0 || c >= map.cols) return;
      const queue = new Int32Array(map.cols * map.rows);
      let head = 0, tail = 0;
      dist[r * map.cols + c] = 0;
      queue[tail++] = r * map.cols + c;
      while (head < tail) {
        const k = queue[head++];
        const kc = k % map.cols, kr = (k / map.cols) | 0;
        for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nc = kc + dc, nr = kr + dr;
          if (nr < 0 || nr >= map.rows || nc < 0 || nc >= map.cols || map.isSolid(nc, nr)) continue;
          const n = nr * map.cols + nc;
          if (dist[n] !== Infinity) continue;
          dist[n] = dist[k] + 1;
          queue[tail++] = n;
        }
      }
    },
    /** Distance in tiles to the target (Infinity when unreachable). */
    distance(x: number, y: number) {
      const c = Math.floor(x / size), r = Math.floor(y / size);
      return r < 0 || r >= map.rows || c < 0 || c >= map.cols ? Infinity : dist[r * map.cols + c];
    },
    /** Unit direction to walk from this world position (zero when at the target or stuck). */
    dir(x: number, y: number): Vec2 {
      const here = field.distance(x, y);
      let best: Vec2 = { x: 0, y: 0 };
      let bestD = here;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
        const d = field.distance(x + dx * size, y + dy * size);
        if (d < bestD) {
          if (dx && dy && (field.distance(x + dx * size, y) === Infinity || field.distance(x, y + dy * size) === Infinity)) continue;
          bestD = d; best = { x: dx, y: dy };
        }
      }
      if (here === 0) return { x: 0, y: 0 };
      const len = Math.hypot(best.x, best.y) || 1;
      return { x: best.x / len, y: best.y / len };
    },
  };
  return field;
}
export type FlowField = ReturnType<typeof createFlowField>;

// --- shmup: bullet pool, patterns, starfield ------------------------------------------------------
export type Bullet = {
  x: number; y: number; vx: number; vy: number;
  r: number; life: number; damage: number;
  owner: "player" | "enemy";
  color: string; glow: boolean; alive: boolean;
  /** Acceleration along velocity (px/s²), turn rate (rad/s) for curving/homing patterns. */
  accel: number; turn: number;
  shape: "orb" | "bolt";
  data?: any;
};
export type BulletSpawn = Partial<Omit<Bullet, "alive">> & { x: number; y: number };
/**
 * Pooled bullets for shmups / bullet-hell / twin-stick shooters (no allocations per shot).
 * bullets.spawn({ x, y, vx: 0, vy: -900, owner: "player" }); bullets.update(dt, stage.view());
 * bullets.hit(enemy.x, enemy.y, enemy.radius, "player", b => { enemy.hp -= b.damage; }); bullets.draw(ctx);
 */
const bulletSprites = new Map<string, { canvas: HTMLCanvasElement | OffscreenCanvas; w: number; h: number; cx: number; cy: number }>();
/** Cached bullet sprite (pass 0 = soft additive glow, 1 = solid core with a hot centre). Radius in 0.5 px buckets. */
function bulletSprite(shape: "orb" | "bolt", color: string, radius: number, pass: 0 | 1) {
  const rq = Math.max(0.5, Math.round(radius * 2) / 2);
  const key = shape + "|" + color + "|" + rq + "|" + pass;
  const hit = bulletSprites.get(key);
  if (hit) return hit;
  const r = pass === 0 ? rq * 2.6 : rq;
  const ss = 2; // supersample so scaled-up stages stay crisp
  const rx = shape === "bolt" ? r * 2.4 : r, ry = shape === "bolt" ? r * 0.8 : r;
  const w = Math.ceil(rx * 2 + 2), h = Math.ceil(ry * 2 + 2);
  const canvas = makeCanvas(w * ss, h * ss);
  const c = canvas.getContext("2d") as Ctx;
  c.scale(ss, ss);
  c.translate(w / 2, h / 2);
  if (pass === 0) {
    const g = c.createRadialGradient(0, 0, 0, 0, 0, Math.max(rx, ry));
    g.addColorStop(0, rgba(color, 0.5)); g.addColorStop(0.55, rgba(color, 0.3)); g.addColorStop(1, rgba(color, 0));
    c.fillStyle = g;
    c.scale(rx / Math.max(rx, ry), ry / Math.max(rx, ry));
    c.beginPath(); c.arc(0, 0, Math.max(rx, ry), 0, Math.PI * 2); c.fill();
  } else {
    c.fillStyle = color;
    c.beginPath(); c.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2); c.fill();
    c.fillStyle = "rgba(255,255,255,0.85)";
    c.beginPath(); c.ellipse(0, 0, rx * 0.45, ry * 0.45, 0, 0, Math.PI * 2); c.fill();
  }
  const out = { canvas, w, h, cx: w / 2, cy: h / 2 };
  if (bulletSprites.size > 512) bulletSprites.clear();
  bulletSprites.set(key, out);
  return out;
}
export function createBulletPool(max = 800) {
  const pool: Bullet[] = Array.from({ length: max }, () => ({
    x: 0, y: 0, vx: 0, vy: 0, r: 4, life: 0, damage: 1, owner: "enemy" as const, color: "#ffd28a",
    glow: true, alive: false, accel: 0, turn: 0, shape: "orb" as const,
  }));
  let cursor = 0;
  let count = 0;
  return forgiving("bullets", {
    get count() { return count; },
    spawn(s: BulletSpawn): Bullet | null {
      for (let i = 0; i < max; i++) {
        const b = pool[(cursor + i) % max];
        if (b.alive) continue;
        cursor = (cursor + i + 1) % max;
        Object.assign(b, { vx: 0, vy: 0, r: 4, life: 4, damage: 1, owner: "enemy", color: "#ffd28a", glow: true, accel: 0, turn: 0, shape: "orb", data: undefined }, s, { alive: true });
        count += 1;
        return b;
      }
      return null;
    },
    /** Fires a pattern (see bulletPatterns) from x,y. */
    fire(x: number, y: number, velocities: Vec2[], base: Partial<BulletSpawn> = {}) {
      for (const v of velocities) this.spawn({ ...base, x, y, vx: v.x, vy: v.y });
    },
    update(dt: number, bounds?: { left: number; top: number; right: number; bottom: number }, margin = 64) {
      for (const b of pool) {
        if (!b.alive) continue;
        if (b.turn) {
          const a = Math.atan2(b.vy, b.vx) + b.turn * dt, sp = Math.hypot(b.vx, b.vy);
          b.vx = Math.cos(a) * sp; b.vy = Math.sin(a) * sp;
        }
        if (b.accel) {
          const sp = Math.hypot(b.vx, b.vy) || 1, ns = Math.max(0, sp + b.accel * dt);
          b.vx *= ns / sp; b.vy *= ns / sp;
        }
        b.x += b.vx * dt; b.y += b.vy * dt; b.life -= dt;
        const out = bounds && (b.x < bounds.left - margin || b.x > bounds.right + margin || b.y < bounds.top - margin || b.y > bounds.bottom + margin);
        if (b.life <= 0 || out) { b.alive = false; count -= 1; }
      }
    },
    /** Circle test against live bullets of one owner; calls onHit and removes them. Returns hits. */
    hit(x: number, y: number, radius: number, owner: Bullet["owner"], onHit?: (b: Bullet) => void) {
      let hits = 0;
      for (const b of pool) {
        if (!b.alive || b.owner !== owner) continue;
        const dx = b.x - x, dy = b.y - y, rr = radius + b.r;
        if (dx * dx + dy * dy <= rr * rr) { b.alive = false; count -= 1; hits += 1; onHit?.(b); }
      }
      return hits;
    },
    each(fn: (b: Bullet) => void) { for (const b of pool) if (b.alive) fn(b); },
    clear(owner?: Bullet["owner"]) {
      for (const b of pool) if (b.alive && (!owner || b.owner === owner)) { b.alive = false; count -= 1; }
    },
    draw(ctx: Ctx) {
      // Phase 102: pre-baked glow/core sprites per (shape, colour, radius) — one drawImage per
      // bullet instead of path building + colour-string parsing (2–3× faster with hundreds alive).
      ctx.save();
      for (const pass of [0, 1] as const) {
        ctx.globalCompositeOperation = pass === 0 ? "lighter" : "source-over";
        for (const b of pool) {
          if (!b.alive || (pass === 0 && !b.glow)) continue;
          const spr = bulletSprite(b.shape === "bolt" ? "bolt" : "orb", b.color, b.r, pass);
          if (b.shape === "bolt") {
            const a = Math.atan2(b.vy, b.vx), c = Math.cos(a), sn = Math.sin(a);
            ctx.save(); ctx.transform(c, sn, -sn, c, b.x, b.y);
            ctx.drawImage(spr.canvas, -spr.cx, -spr.cy, spr.w, spr.h);
            ctx.restore();
          } else ctx.drawImage(spr.canvas, b.x - spr.cx, b.y - spr.cy, spr.w, spr.h);
        }
      }
      ctx.restore();
    },
  });
}
export type BulletPool = ReturnType<typeof createBulletPool>;

/** Velocity sets for bulletPool.fire(). Angles are radians (0 = right, Math.PI/2 = down). */
export const bulletPatterns = {
  /** One bullet toward a target. */
  aimed(from: Vec2, to: Vec2, speed: number): Vec2[] {
    const a = Math.atan2(to.y - from.y, to.x - from.x);
    return [{ x: Math.cos(a) * speed, y: Math.sin(a) * speed }];
  },
  /** n bullets fanned over `arc` radians around `angle`. */
  spread(angle: number, n: number, arc: number, speed: number): Vec2[] {
    const out: Vec2[] = [];
    for (let i = 0; i < n; i++) {
      const a = n === 1 ? angle : angle - arc / 2 + (arc * i) / (n - 1);
      out.push({ x: Math.cos(a) * speed, y: Math.sin(a) * speed });
    }
    return out;
  },
  /** n bullets evenly around a circle, rotated by `offset`. */
  ring(n: number, speed: number, offset = 0): Vec2[] {
    return Array.from({ length: n }, (_, i) => {
      const a = offset + (i / n) * Math.PI * 2;
      return { x: Math.cos(a) * speed, y: Math.sin(a) * speed };
    });
  },
  /** Rotating spiral arms: call every ~0.08 s with the running time. */
  spiral(time: number, arms: number, speed: number, spin = 2.4): Vec2[] {
    return bulletPatterns.ring(arms, speed, time * spin);
  },
};

/** Scrolling multi-layer starfield / dust for space shooters. direction: "down" (vertical shmup) or "left" (horizontal). */
export function createStarfield(stage: Stage2D, options: { count?: number; layers?: number; color?: string; direction?: "down" | "left"; speed?: number } = {}) {
  const layers = options.layers ?? 3;
  const color = options.color ?? "#cfe6ff";
  const stars = Array.from({ length: options.count ?? 160 }, () => ({ x: Math.random(), y: Math.random(), z: 1 + Math.floor(Math.random() * layers), tw: Math.random() * 6 }));
  let t = 0;
  return {
    update(dt: number, boost = 1) {
      t += dt;
      const speed = (options.speed ?? 0.12) * boost;
      for (const s of stars) {
        const v = (speed * s.z) / layers;
        if (options.direction === "left") { s.x -= v * dt * (stage.height / stage.width); if (s.x < 0) { s.x += 1; s.y = Math.random(); } }
        else { s.y += v * dt; if (s.y > 1) { s.y -= 1; s.x = Math.random(); } }
      }
    },
    draw(boost = 1) {
      stage.screen(ctx => {
        for (const s of stars) {
          const a = (0.35 + (0.65 * s.z) / layers) * (0.75 + 0.25 * Math.sin(t * 3 + s.tw));
          ctx.fillStyle = rgba(color, a);
          const len = boost > 1.2 ? s.z * boost * 2 : 0;
          const size = s.z * 0.8;
          if (options.direction === "left") ctx.fillRect(s.x * stage.width, s.y * stage.height, size + len, size);
          else ctx.fillRect(s.x * stage.width, s.y * stage.height, size, size + len);
        }
      });
    },
  };
}

// --- puzzle: grids, layout, match detection -------------------------------------------------------
/** Generic 2D grid for puzzle boards (match-3, sliding, sokoban, minesweeper, 2048 ...). */
export function createGrid<T>(cols: number, rows: number, fill: T | ((c: number, r: number) => T)) {
  const cells: T[] = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) cells.push(typeof fill === "function" ? (fill as (c: number, r: number) => T)(c, r) : fill);
  const grid = {
    cols, rows, cells,
    inBounds: (c: number, r: number) => c >= 0 && r >= 0 && c < cols && r < rows,
    get: (c: number, r: number): T | undefined => (grid.inBounds(c, r) ? cells[r * cols + c] : undefined),
    set(c: number, r: number, value: T) { if (grid.inBounds(c, r)) cells[r * cols + c] = value; },
    swap(a: { c: number; r: number }, b: { c: number; r: number }) {
      const t = grid.get(a.c, a.r) as T; grid.set(a.c, a.r, grid.get(b.c, b.r) as T); grid.set(b.c, b.r, t);
    },
    neighbors(c: number, r: number, diagonal = false) {
      const d = diagonal ? [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]] : [[1, 0], [-1, 0], [0, 1], [0, -1]];
      return d.map(([dc, dr]) => ({ c: c + dc, r: r + dr })).filter(p => grid.inBounds(p.c, p.r));
    },
    forEach(fn: (value: T, c: number, r: number) => void) { for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) fn(cells[r * cols + c], c, r); },
    clone() { return createGrid<T>(cols, rows, (c, r) => cells[r * cols + c]); },
  };
  return grid;
}
export type Grid<T> = ReturnType<typeof createGrid<T>>;

/** Runs of ≥ min equal cells in rows and columns (match-3). Empty cells (null/undefined/"") never match. */
export function findMatches<T>(grid: Grid<T>, min = 3, same: (a: T, b: T) => boolean = (a, b) => a === b) {
  const hit = new Set<number>();
  const runs: Array<Array<{ c: number; r: number }>> = [];
  const empty = (v: T | undefined) => v === null || v === undefined || (v as any) === "";
  for (const horizontal of [true, false]) {
    const outer = horizontal ? grid.rows : grid.cols, inner = horizontal ? grid.cols : grid.rows;
    for (let o = 0; o < outer; o++) {
      let start = 0;
      for (let i = 1; i <= inner; i++) {
        const at = (k: number) => (horizontal ? grid.get(k, o) : grid.get(o, k));
        const a = at(start), b = i < inner ? at(i) : undefined;
        if (i < inner && !empty(a) && !empty(b) && same(a as T, b as T)) continue;
        if (i - start >= min && !empty(a)) {
          const run = Array.from({ length: i - start }, (_, j) => (horizontal ? { c: start + j, r: o } : { c: o, r: start + j }));
          runs.push(run);
          for (const p of run) hit.add(p.r * grid.cols + p.c);
        }
        start = i;
      }
    }
  }
  return { runs, cells: [...hit].map(k => ({ c: k % grid.cols, r: Math.floor(k / grid.cols) })) };
}

/** Drops cells down into empty slots column by column; returns the moves (for fall tweens) and the emptied top slots to refill. */
export function collapseGrid<T>(grid: Grid<T>, isEmpty: (v: T | undefined) => boolean = v => v === null || v === undefined) {
  const moves: Array<{ c: number; from: number; to: number }> = [];
  const holes: Array<{ c: number; r: number }> = [];
  for (let c = 0; c < grid.cols; c++) {
    let write = grid.rows - 1;
    for (let r = grid.rows - 1; r >= 0; r--) {
      const v = grid.get(c, r);
      if (isEmpty(v)) continue;
      if (write !== r) { grid.set(c, write, v as T); grid.set(c, r, null as any); moves.push({ c, from: r, to: write }); }
      write -= 1;
    }
    for (let r = write; r >= 0; r--) holes.push({ c, r });
  }
  return { moves, holes };
}

/** Fits a cols×rows board into the stage (virtual screen) with padding; maps pointer ↔ cells. */
/**
 * Virtual-px insets covered by HTML overlays (HUD bars, touch buttons) so play areas can avoid them.
 * Elements in the top/bottom third reserve top/bottom space; tall side elements reserve left/right.
 */
export function hudInsets(stage: Stage2D, elements: Array<Element | null | undefined>, gap = 8) {
  const out = { top: 0, bottom: 0, left: 0, right: 0 };
  for (const el of elements) {
    if (!el || typeof (el as HTMLElement).getBoundingClientRect !== "function") continue;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) continue;
    const a = stage.clientToScreen(r.left, r.top), b = stage.clientToScreen(r.right, r.bottom);
    const W = stage.width, H = stage.height;
    if (b.x <= 0 || a.x >= W || b.y <= 0 || a.y >= H) continue;
    const wide = b.x - a.x > W * 0.45, tall = b.y - a.y > H * 0.45;
    if (tall && !wide) {
      if ((a.x + b.x) / 2 < W / 2) out.left = Math.max(out.left, b.x + gap);
      else out.right = Math.max(out.right, W - a.x + gap);
    } else if ((a.y + b.y) / 2 < H / 2) out.top = Math.max(out.top, b.y + gap);
    else out.bottom = Math.max(out.bottom, H - a.y + gap);
  }
  return out;
}
/** Fits a cols×rows board into the stage (virtual screen) with padding; maps pointer ↔ cells.
 *  `avoid: [hudRef.current, ...]` measures HTML overlays each call so the board never sits under the HUD. */
export function fitGrid(stage: Stage2D, cols: number, rows: number, options: { padding?: number; top?: number; bottom?: number; left?: number; right?: number; maxCell?: number; avoid?: Array<Element | null | undefined> } = {}) {
  const pad = options.padding ?? 24;
  const ins = options.avoid ? hudInsets(stage, options.avoid) : { top: 0, bottom: 0, left: 0, right: 0 };
  const top = Math.max(options.top ?? 56, ins.top), bottom = Math.max(options.bottom ?? 24, ins.bottom);
  const left = Math.max(options.left ?? pad, ins.left), right = Math.max(options.right ?? pad, ins.right);
  const cell = Math.max(4, Math.floor(Math.min((stage.width - left - right) / cols, (stage.height - top - bottom) / rows, options.maxCell ?? 120)));
  const ox = Math.round(left + (stage.width - left - right - cell * cols) / 2);
  const oy = Math.round(top + (stage.height - top - bottom - cell * rows) / 2);
  return {
    cell, ox, oy, width: cell * cols, height: cell * rows,
    /** Top-left of a cell in virtual screen px. */
    pos: (c: number, r: number) => ({ x: ox + c * cell, y: oy + r * cell }),
    center: (c: number, r: number) => ({ x: ox + c * cell + cell / 2, y: oy + r * cell + cell / 2 }),
    /** Cell under a virtual-screen point (use stage.clientToScreen first), or null. */
    cellAt(x: number, y: number) {
      const c = Math.floor((x - ox) / cell), r = Math.floor((y - oy) / cell);
      return c >= 0 && r >= 0 && c < cols && r < rows ? { c, r } : null;
    },
  };
}

// --- 3D elements inside 2D: mode-7 floor + live three.js layer ------------------------------------
export type Mode7Camera = { x: number; y: number; angle: number };
export type Mode7Options = {
  /** Screen row of the horizon (default 40 % of the stage height). */
  horizon?: number;
  /** Camera height above the floor in world units (default 60). Higher = flatter. */
  height?: number;
  /** Focal length in virtual px (default stage.width * 0.8). */
  focal?: number;
  /** Fog colour blended toward the horizon. */
  fog?: string;
  fogAmount?: number;
  /** Row step in virtual px (2 = half the draw calls; default 1 in pixel-art, 2 otherwise). */
  step?: number;
  /** Repeat the texture forever (default true). */
  repeat?: boolean;
  /** Horizontal buffer resolution of the fast path (default 400, 256 in low-power mode). */
  resolution?: number;
  /** false = force the slower pattern path (default: fast pixel buffer when the texture is readable). */
  fast?: boolean;
  /** Soft haze band across the horizon so the floor melts into the sky (default 0.06 × height; 0 = off). */
  horizonBlend?: number;
  /** Haze colour (default: fog, else the texture's average colour). */
  horizonColor?: string;
};
const mode7AvgCache = new WeakMap<object, string>();
function mode7Average(image: Drawable, texels: { data: Uint32Array } | null): string {
  const key = image as unknown as object;
  const hit = mode7AvgCache.get(key);
  if (hit) return hit;
  let out = "#1a2228";
  if (texels && texels.data.length) {
    let r = 0, g = 0, b = 0, n = 0;
    const d = texels.data, stride = Math.max(1, Math.floor(d.length / 2048));
    for (let i = 0; i < d.length; i += stride) { const v = d[i]; r += v & 255; g += (v >>> 8) & 255; b += (v >>> 16) & 255; n++; }
    const hex = (x: number) => Math.round((x / n) * 0.8).toString(16).padStart(2, "0");
    out = "#" + hex(r) + hex(g) + hex(b);
  }
  mode7AvgCache.set(key, out);
  return out;
}
const mode7TexCache = new WeakMap<object, { data: Uint32Array; w: number; h: number; k: number } | null>();
function mode7Texels(image: Drawable) {
  const key = image as unknown as object;
  if (mode7TexCache.has(key)) return mode7TexCache.get(key) ?? null;
  let res: { data: Uint32Array; w: number; h: number; k: number } | null = null;
  try {
    const w0 = (image as any).naturalWidth || (image as any).width || 0, h0 = (image as any).naturalHeight || (image as any).height || 0;
    const k = Math.min(1, 1024 / Math.max(w0, h0));            // cap texel memory; sampling scales world → texel by k
    const w = Math.max(1, Math.round(w0 * k)), h = Math.max(1, Math.round(h0 * k));
    const c = makeCanvas(w, h); const g = c.getContext("2d") as CanvasRenderingContext2D;
    g.imageSmoothingEnabled = true;
    g.drawImage(image as CanvasImageSource, 0, 0, w, h);
    const px = g.getImageData(0, 0, w, h);                       // throws on a tainted (cross-origin) image
    res = { data: new Uint32Array(px.data.buffer), w, h, k: w / w0 };
  } catch {
    res = null;
    console.warn("[amplify/2d] drawMode7: floor texture is not readable (cross-origin without CORS) – using the slow path. Load it with loadImages().");
  }
  mode7TexCache.set(key, res);
  return res;
}
let mode7Buf: { canvas: any; ctx: CanvasRenderingContext2D; img: ImageData; data32: Uint32Array; w: number; h: number } | null = null;
function mode7Buffer(w: number, h: number) {
  if (!mode7Buf || mode7Buf.w !== w || mode7Buf.h !== h) {
    const canvas = makeCanvas(w, h); const ctx = canvas.getContext("2d") as CanvasRenderingContext2D;
    const img = ctx.createImageData(w, h);
    mode7Buf = { canvas, ctx, img, data32: new Uint32Array(img.data.buffer), w, h };
  }
  return mode7Buf;
}
/**
 * Sky for a mode-7 scene: a wide panorama that scrolls with the camera angle and always fills
 * 0..horizon with no seam (drawn slightly past the horizon so the floor covers the join).
 *   drawMode7Sky(stage, art.sky, cam, { horizon: 120 }); drawMode7(stage, art.track, cam, { horizon: 120 });
 */
const skyBottomCache = new WeakMap<object, string>();
const stageSkyColor = new WeakMap<object, string>();
/** Average colour of the bottom 6 % of a sky panorama (what the floor must fade into). */
function skyBottomColor(image: Drawable, iw: number, ih: number): string | null {
  const hit = skyBottomCache.get(image);
  if (hit) return hit;
  try {
    const c = makeCanvas(32, 4).getContext("2d") as Ctx;
    const sh = Math.max(1, Math.round(ih * 0.06));
    c.drawImage(image as CanvasImageSource, 0, ih - sh, iw, sh, 0, 0, 32, 4);
    const d = c.getImageData(0, 0, 32, 4).data;
    let r = 0, g = 0, b = 0;
    for (let i = 0; i < d.length; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2]; }
    const n = d.length / 4;
    const out = `#${[r, g, b].map(v => Math.round(v / n).toString(16).padStart(2, "0")).join("")}`;
    skyBottomCache.set(image, out);
    return out;
  } catch { return null; }   // cross-origin without CORS
}
export function drawMode7Sky(stage: Stage2D, image: Drawable | null | undefined, cam: Mode7Camera, options: { horizon?: number; color?: string; turns?: number; mirror?: boolean } = {}) {
  const W = stage.width, H = stage.height, ctx = stage.ctx;
  const horizon = options.horizon ?? Math.round(H * 0.4);
  ctx.save();
  ctx.fillStyle = options.color ?? "#0d1b24"; ctx.fillRect(0, 0, W, horizon + 2);
  const iw = image ? ((image as any).naturalWidth || (image as any).width || 0) : 0;
  const ih = image ? ((image as any).naturalHeight || (image as any).height || 0) : 0;
  if (image && iw && ih) {
    const bottom = skyBottomColor(image, iw, ih);
    if (bottom) stageSkyColor.set(stage, bottom);
    const hgt = horizon + 2, scale = hgt / ih, tile = iw * scale;
    const span = tile * (options.turns ?? 1);                 // px scrolled per full 360° turn
    // Phase 101b: AI panoramas are rarely seamless, so by default every other copy is mirrored —
    // edges then always meet their own reflection and the hard seams the reviewer flagged disappear.
    const mirror = options.mirror !== false;
    const period = mirror ? tile * 2 : tile;
    const off = ((((cam.angle / (Math.PI * 2)) * span) % period) + period) % period;
    let x = -off, i = 0;
    for (; x < W; x += tile, i++) {
      if (mirror && i % 2 === 1) {
        ctx.save(); ctx.translate(x + tile, 0); ctx.scale(-1, 1);
        ctx.drawImage(image as CanvasImageSource, -0.5, 0, tile + 1, hgt);
        ctx.restore();
      } else ctx.drawImage(image as CanvasImageSource, x, 0, tile + 1, hgt);
    }
  }
  ctx.restore();
}
/**
 * Pseudo-3D perspective floor (SNES "mode 7") from one top-down texture: kart racers, flying
 * over a map, top-down arenas with depth. Returns a projector for billboards on the floor.
 *   const floor = drawMode7(stage, art.track, cam, { horizon: 120, height: 48, fog: "#0d1b24" });
 *   const p = floor.project(kart.x, kart.y); if (p) drawSprite(ctx, art.kart, p.x, p.y, { scale: p.scale });
 */
export function drawMode7(stage: Stage2D, image: Drawable | null | undefined, cam: Mode7Camera, options: Mode7Options = {}) {
  const W = stage.width, H = stage.height;
  const horizon = options.horizon ?? Math.round(H * 0.4);
  const camH = options.height ?? 60;
  const focal = options.focal ?? W * 0.8;
  const step = options.step ?? (stage.pixelArt ? 1 : 2);
  const fx = Math.cos(cam.angle), fy = Math.sin(cam.angle);      // forward
  const rx = -fy, ry = fx;                                        // right
  const ctx = stage.ctx;
  const iw = image ? ((image as any).naturalWidth || (image as any).width || 0) : 0;
  const ih = image ? ((image as any).naturalHeight || (image as any).height || 0) : 0;
  const fast = image && iw && ih && options.fast !== false ? mode7Texels(image) : null;
  if (fast) {
    // Phase 100: software floor into a small pixel buffer (SNES-style), then one scaled blit.
    // ~1–3 ms per frame instead of hundreds of clipped pattern fills (13 fps → 60 fps in the racer bench).
    const rows = H - horizon;
    const ow = Math.max(64, Math.min(Math.round(W), options.resolution ?? (stage.lowPower ? 256 : 400)));
    const oh = Math.max(16, Math.round(rows * ow / W));
    const buf = mode7Buffer(ow, oh);
    const out = buf.data32, tex = fast.data, tw = fast.w, th = fast.h, tk = fast.k;
    const wrap = options.repeat !== false;
    const colW = W / ow;
    for (let j = 0; j < oh; j++) {
      const d = (j + 0.5) * rows / oh;
      const z = (camH * focal) / d;
      const inv = z / focal;                       // world units per screen px on this row
      const cx = cam.x + fx * z, cy = cam.y + fy * z;
      const stepX = rx * inv * colW, stepY = ry * inv * colW;
      let wx = cx + rx * inv * (colW * 0.5 - W / 2), wy = cy + ry * inv * (colW * 0.5 - W / 2);
      let o = j * ow;
      for (let i = 0; i < ow; i++, o++, wx += stepX, wy += stepY) {
        let u = Math.floor(wx * tk), v = Math.floor(wy * tk);
        if (wrap) { u %= tw; if (u < 0) u += tw; v %= th; if (v < 0) v += th; }
        else if (u < 0 || v < 0 || u >= tw || v >= th) { out[o] = 0; continue; }
        out[o] = tex[v * tw + u];
      }
    }
    buf.ctx.putImageData(buf.img, 0, 0);
    ctx.save();
    ctx.imageSmoothingEnabled = !stage.pixelArt;
    ctx.drawImage(buf.canvas, 0, horizon, W, rows + 0.5);
    ctx.restore();
  } else if (image && iw && ih) {
    const pattern = options.repeat === false ? null : ctx.createPattern(image as CanvasImageSource, "repeat");
    ctx.save();
    const base = ctx.getTransform();                 // the stage's own DPR / pixel-art scale
    for (let sy = horizon + 1; sy < H; sy += step) {
      const d = sy - horizon;
      const z = (camH * focal) / d;                    // forward distance of this row
      const s = focal / z;                             // screen px per world unit on this row
      const cx = cam.x + fx * z, cy = cam.y + fy * z; // world point at screen centre of the row
      ctx.save();
      ctx.beginPath(); ctx.rect(0, sy, W, step + 0.5); ctx.clip();
      // world → screen: x' = s·(right·(w−c)) + W/2 ; y' = sy + s·(forward·(w−c))  (any y works: one row is visible)
      ctx.setTransform(base.multiply(new DOMMatrix([s * rx, s * fx, s * ry, s * fy, W / 2 - s * (rx * cx + ry * cy), sy - s * (fx * cx + fy * cy)])));
      const half = (W / s) * 0.75 + 8;
      if (pattern) { ctx.fillStyle = pattern; ctx.fillRect(cx - half, cy - half, half * 2, half * 2); }
      else ctx.drawImage(image as CanvasImageSource, 0, 0);
      ctx.restore();
    }
    ctx.restore();
  }
  if (options.fog) {
    const g = ctx.createLinearGradient(0, horizon, 0, H);
    g.addColorStop(0, rgba(options.fog, options.fogAmount ?? 0.9));
    g.addColorStop(0.45, rgba(options.fog, 0));
    ctx.save(); ctx.fillStyle = g; ctx.fillRect(0, horizon, W, H - horizon); ctx.restore();
  }
  const band = options.horizonBlend ?? H * 0.08;
  if (band > 0) {
    // Phase 103: fade the far floor into the sky's own bottom colour (set by drawMode7Sky) so
    // the join reads as distance haze, not a cut line between two unrelated images.
    const color = options.horizonColor ?? stageSkyColor.get(stage) ?? options.fog ?? (image ? mode7Average(image, fast) : "#1a2228");
    const g = ctx.createLinearGradient(0, horizon - band, 0, horizon + band * 1.6);
    g.addColorStop(0, rgba(color, 0));
    g.addColorStop(0.38, rgba(color, 0.85));
    g.addColorStop(0.5, rgba(color, 0.7));
    g.addColorStop(1, rgba(color, 0));
    ctx.save(); ctx.fillStyle = g; ctx.fillRect(0, horizon - band, W, band * 2.6); ctx.restore();
  }
  return {
    horizon,
    /** Screen position + scale of a point on the floor, or null when behind the camera. */
    project(wx: number, wy: number) {
      const dx = wx - cam.x, dy = wy - cam.y;
      const z = dx * fx + dy * fy;
      if (z <= 1) return null;
      const s = focal / z;
      return { x: W / 2 + (dx * rx + dy * ry) * s, y: horizon + (camH * focal) / z, scale: s, depth: z };
    },
  };
}

export type Mode7Billboard = {
  x: number;
  y: number;
  image: Drawable | null | undefined;
  /** Height in world units (default 40). Width follows the image aspect ratio. */
  size?: number;
  /** Lift above the floor in world units (floating pickups, signs on poles). */
  lift?: number;
  flip?: boolean;
  alpha?: number;
};
type Mode7Projector = { horizon: number; project(wx: number, wy: number): { x: number; y: number; scale: number; depth: number } | null };
/**
 * Phase 101: scenery and sprites standing ON a mode-7 floor — trees, rocks, signs, rivals, pickups.
 * Projects every item with floor.project(), culls off-screen ones, sorts far → near and draws each
 * one bottom-anchored and scaled by distance, fading out toward maxDepth (no per-item filters).
 * Call right after drawMode7 with the object it returned. Returns how many items were drawn.
 */
export function drawMode7Billboards(stage: Stage2D, floor: Mode7Projector | null | undefined, items: readonly Mode7Billboard[], options: { maxDepth?: number; fadeFrom?: number; minPx?: number } = {}) {
  if (!floor || !items.length) return 0;
  const ctx = stage.ctx, W = stage.width, H = stage.height;
  const maxDepth = options.maxDepth ?? 1600;
  const fadeFrom = options.fadeFrom ?? maxDepth * 0.65;
  const minPx = options.minPx ?? 1.5;
  const list: Array<{ it: Mode7Billboard; x: number; y: number; w: number; h: number; d: number }> = [];
  for (const it of items) {
    const img = it.image as any;
    if (!img) continue;
    const p = floor.project(it.x, it.y);
    if (!p || p.depth > maxDepth) continue;
    const iw = Number(img.naturalWidth || img.videoWidth || img.width) || 1;
    const ih = Number(img.naturalHeight || img.videoHeight || img.height) || 1;
    const h = (it.size ?? 40) * p.scale;
    if (h < minPx) continue;
    const w = h * (iw / ih);
    const y = p.y - (it.lift ?? 0) * p.scale;
    if (p.x + w / 2 < 0 || p.x - w / 2 > W || y - h > H || y < floor.horizon - 2) continue;
    list.push({ it, x: p.x, y, w, h, d: p.depth });
  }
  list.sort((a, b) => b.d - a.d);
  const base = ctx.globalAlpha;
  for (const b of list) {
    const fade = b.d > fadeFrom ? 1 - (b.d - fadeFrom) / Math.max(1, maxDepth - fadeFrom) : 1;
    ctx.globalAlpha = base * Math.max(0, Math.min(1, fade)) * (b.it.alpha ?? 1);
    if (b.it.flip) {
      ctx.save(); ctx.translate(b.x, 0); ctx.scale(-1, 1);
      ctx.drawImage(b.it.image as CanvasImageSource, -b.w / 2, b.y - b.h, b.w, b.h);
      ctx.restore();
    } else ctx.drawImage(b.it.image as CanvasImageSource, b.x - b.w / 2, b.y - b.h, b.w, b.h);
  }
  ctx.globalAlpha = base;
  return list.length;
}
/**
 * Phase 101: dress a track. Walks a closed (or open) polyline of world points and places scenery on
 * both sides at a fixed spacing, offset from the centre line, with seeded variety. Build ONCE (not
 * per frame) and pass the result to drawMode7Billboards every frame.
 */
export function mode7Scatter(path: ReadonlyArray<{ x: number; y: number }>, images: ReadonlyArray<Drawable | null | undefined>, options: { spacing?: number; offset?: number; jitter?: number; size?: [number, number]; sides?: "both" | "left" | "right"; closed?: boolean; seed?: number } = {}): Mode7Billboard[] {
  const out: Mode7Billboard[] = [];
  const imgs = images.filter(Boolean);
  if (path.length < 2 || !imgs.length) return out;
  const spacing = Math.max(4, options.spacing ?? 90);
  const offset = options.offset ?? 70;
  const jitter = options.jitter ?? 25;
  const [smin, smax] = options.size ?? [30, 60];
  const sides = options.sides ?? "both";
  let seed = (options.seed ?? 7) >>> 0;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  const n = path.length, segs = options.closed === false ? n - 1 : n;
  let carry = 0;
  for (let i = 0; i < segs; i += 1) {
    const a = path[i], b = path[(i + 1) % n];
    const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy);
    if (len < 1e-6) continue;
    const ux = dx / len, uy = dy / len, nx = -uy, ny = ux;
    for (let t = carry; t < len; t += spacing) {
      const cx = a.x + ux * t, cy = a.y + uy * t;
      for (const side of sides === "both" ? [-1, 1] : sides === "left" ? [-1] : [1]) {
        const o = offset + rnd() * jitter;
        out.push({
          x: cx + nx * o * side + (rnd() - 0.5) * jitter,
          y: cy + ny * o * side + (rnd() - 0.5) * jitter,
          image: imgs[Math.floor(rnd() * imgs.length)],
          size: smin + rnd() * (smax - smin),
          flip: rnd() < 0.5,
        });
      }
    }
    carry = (carry + spacing - (len % spacing)) % spacing;
  }
  return out;
}
/**
 * A live three.js scene rendered into its own transparent canvas and drawn into the 2D stage like
 * a sprite: a rotating 3D boss, coins, dice, a ship model from the asset library, a 3D title.
 * Pass the three module so this runtime stays dependency-free:
 *   import * as THREE from "three";
 *   const layer = createThreeLayer(THREE, { width: 256, height: 256 });
 *   layer.scene.add(model); layer.camera.position.set(0, 1.2, 3);
 *   (frame) model.rotation.y += dt; layer.render(); stage.world(ctx => layer.draw(ctx, boss.x, boss.y, { anchorY: 1 }));
 */
export function createThreeLayer(THREE: any, options: { width?: number; height?: number; fov?: number; pixelRatio?: number; lights?: boolean; exposure?: number } = {}) {
  const width = options.width ?? 256, height = options.height ?? 256;
  const canvas = makeCanvas(width, height);
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, premultipliedAlpha: false, preserveDrawingBuffer: true });
  renderer.setPixelRatio(options.pixelRatio ?? 1);
  renderer.setSize(width, height, false);
  renderer.setClearColor(0x000000, 0);
  if ("outputColorSpace" in renderer && THREE.SRGBColorSpace) renderer.outputColorSpace = THREE.SRGBColorSpace;
  if (THREE.ACESFilmicToneMapping) { renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = options.exposure ?? 1.1; }
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(options.fov ?? 35, width / height, 0.05, 200);
  camera.position.set(0, 1, 4);
  camera.lookAt(0, 0.6, 0);
  if (options.lights !== false) {
    scene.add(new THREE.HemisphereLight(0xdfe9ff, 0x1a1410, 1.1));
    const key = new THREE.DirectionalLight(0xffffff, 2.2); key.position.set(2, 4, 3); scene.add(key);
    const rim = new THREE.DirectionalLight(0x88b8ff, 1.2); rim.position.set(-3, 2, -2); scene.add(rim);
  }
  return {
    THREE, renderer, scene, camera, canvas, width, height,
    render() { renderer.render(scene, camera); return canvas; },
    /** Draws the last render centred on x,y (anchorY 1 = feet at y). size defaults to the layer size. */
    draw(ctx: Ctx, x: number, y: number, o: { width?: number; height?: number; anchorX?: number; anchorY?: number; alpha?: number; flipX?: boolean } = {}) {
      const w = o.width ?? width, h = o.height ?? (o.width ? (o.width * height) / width : height);
      ctx.save();
      if (o.alpha !== undefined) ctx.globalAlpha *= o.alpha;
      ctx.translate(x, y);
      if (o.flipX) ctx.scale(-1, 1);
      ctx.drawImage(canvas, -w * (o.anchorX ?? 0.5), -h * (o.anchorY ?? 0.5), w, h);
      ctx.restore();
    },
    resize(w: number, h: number) { canvas.width = w; canvas.height = h; renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); },
    dispose() { renderer.dispose(); scene.traverse((o: any) => { o.geometry?.dispose?.(); const m = o.material; (Array.isArray(m) ? m : m ? [m] : []).forEach((x: any) => x.dispose?.()); }); },
  };
}
export type ThreeLayer = ReturnType<typeof createThreeLayer>;
// --- 3D backdrops behind 2D gameplay (Phase 104) ----------------------------------------------------
export type BackdropPreset = "mountains" | "forest" | "ocean" | "cave" | "space" | "aurora";
export type BackdropPalette = { sky?: string; horizon?: string; fog?: string; ground?: string; accent?: string; glow?: string };
export type ThreeBackdropOptions = {
  preset?: BackdropPreset;
  palette?: BackdropPalette;
  /** "side" (default): camera looks into the scene and pans with stage.camera.x. "up": top-down flight over the scene (vertical shmups). */
  view?: "side" | "up";
  /** World units the 3D camera moves per virtual px of stage.camera movement (default 0.02). */
  parallax?: number;
  /** Automatic forward motion in world units/s (runners, shmups, title screens). */
  speed?: number;
  /** Render resolution relative to the stage (default 0.5; 0.35 on low-power devices). */
  resolution?: number;
  /** Darkens the backdrop so gameplay stays readable (0..1, default 0.18). */
  dim?: number;
  /** Fraction of the screen height covered, measured from the top (default 1). Mode-7 games pass the horizon fraction. */
  coverage?: number;
  /** Camera source (default stage.camera). Mode-7 racers pass () => ({ x: heading / (2 * Math.PI) * 12000, y: 0 }) so the skyline turns with the car. */
  follow?: () => { x: number; y: number };
  seed?: number;
};
const BACKDROP_PALETTES: Record<BackdropPreset, Required<BackdropPalette>> = {
  mountains: { sky: "#1b2a44", horizon: "#e9a46a", fog: "#7d8aa0", ground: "#1d2a24", accent: "#e8eef5", glow: "#ffd2a0" },
  forest: { sky: "#16241f", horizon: "#9fc29a", fog: "#4f6d5e", ground: "#14201a", accent: "#2f5a3c", glow: "#f3e2b0" },
  ocean: { sky: "#0f1d33", horizon: "#f08a5d", fog: "#55708f", ground: "#123049", accent: "#cfe7ff", glow: "#ffc48a" },
  cave: { sky: "#07090c", horizon: "#1a1f26", fog: "#0d1116", ground: "#1b1e22", accent: "#5fe3c4", glow: "#ff8a3d" },
  space: { sky: "#03040a", horizon: "#120c26", fog: "#05060d", ground: "#3a3a46", accent: "#7b5cff", glow: "#ff5c9e" },
  aurora: { sky: "#050b18", horizon: "#16304a", fog: "#0e1a2b", ground: "#0b141c", accent: "#52f2a6", glow: "#8f7bff" },
};
function backdropRng(seed: number) {
  let a = seed >>> 0 || 1;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
/** Periodic 1-D ridge profile in 0..1 (period P) so layers wrap seamlessly while panning forever. */
function ridgeProfile(rand: () => number, P: number, octaves = 10, sharp = 1.35) {
  const terms = Array.from({ length: octaves }, (_, i) => ({ k: i + 1, a: 1 / Math.pow(i + 1, 0.95), p: rand() * Math.PI * 2 }));
  const raw = (x: number) => terms.reduce((s, t) => s + t.a * Math.sin((2 * Math.PI * t.k * x) / P + t.p), 0);
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < 256; i++) { const v = raw((i / 256) * P); lo = Math.min(lo, v); hi = Math.max(hi, v); }
  return (x: number) => Math.pow(clamp((raw(x) - lo) / (hi - lo || 1), 0, 1), sharp);
}
function gradientCanvas(stops: [number, string][], w = 2, h = 256, vertical = true) {
  const c = makeCanvas(w, h);
  const g = c.getContext("2d") as Ctx;
  const grad = vertical ? g.createLinearGradient(0, 0, 0, h) : g.createLinearGradient(0, 0, w, 0);
  for (const [o, col] of stops) grad.addColorStop(o, col);
  g.fillStyle = grad;
  g.fillRect(0, 0, w, h);
  return c;
}
function glowCanvas(color: string, size = 128) {
  const c = makeCanvas(size, size);
  const g = c.getContext("2d") as Ctx;
  const r = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  r.addColorStop(0, rgba(color, 1));
  r.addColorStop(0.25, rgba(color, 0.55));
  r.addColorStop(1, rgba(color, 0));
  g.fillStyle = r;
  g.fillRect(0, 0, size, size);
  return c;
}
/**
 * A real three.js scene rendered at low resolution and drawn full-screen BEHIND the 2D game: low-poly mountain ridges,
 * forests, animated ocean, glowing caves, asteroid fields or aurora skies with true depth parallax. Gameplay stays 2D.
 * Call `backdrop.draw(dt)` first thing every frame (before tilemaps/sprites). Falls back to a gradient without WebGL.
 */
export function createThreeBackdrop(THREE: any, stage: Stage2D, options: ThreeBackdropOptions = {}) {
  const preset: BackdropPreset = options.preset ?? "mountains";
  const pal = { ...BACKDROP_PALETTES[preset], ...(options.palette ?? {}) } as Required<BackdropPalette>;
  const view = options.view ?? "side";
  const parallax = options.parallax ?? 0.02;
  const dim = clamp(options.dim ?? 0.18, 0, 0.9);
  const coverage = clamp(options.coverage ?? 1, 0.05, 1);
  const rand = backdropRng(options.seed ?? 7);
  const res = () => options.resolution ?? (stage.lowPower ? 0.35 : view === "up" ? 0.65 : 0.5);
  const size = () => ({ w: Math.max(64, Math.round(stage.width * res())), h: Math.max(48, Math.round(stage.height * coverage * res())) });
  let time = 0, travel = 0, frame = 0;
  const fallback = gradientCanvas([[0, pal.sky], [0.62, pal.horizon], [1, pal.ground]]);
  const drawFallback = () => stage.screen(ctx => {
    ctx.drawImage(fallback, 0, 0, stage.width, stage.height * coverage);
    if (dim > 0) { ctx.fillStyle = `rgba(0,0,0,${dim})`; ctx.fillRect(0, 0, stage.width, stage.height * coverage); }
  });
  let layer: ThreeLayer | null = null;
  try {
    const s0 = size();
    layer = createThreeLayer(THREE, { width: s0.w, height: s0.h, fov: view === "up" ? 55 : 48, lights: false, exposure: 1.0 });
  } catch (err) {
    console.warn("[amplify/2d] createThreeBackdrop: WebGL unavailable – using a gradient backdrop.", err);
  }
  if (!layer) return { draw(dt = 1 / 60) { time += dt; drawFallback(); }, get canvas() { return fallback as HTMLCanvasElement | null; }, scene: null as any, camera: null as any, dispose() {} };
  const L = layer;
  const { scene, camera } = L;
  const col = (c: string) => new THREE.Color(c);
  const sky = new THREE.CanvasTexture(gradientCanvas([[0, pal.sky], [0.55, rgba(pal.sky, 1)], [0.8, pal.horizon], [1, pal.fog]]));
  if (THREE.SRGBColorSpace) sky.colorSpace = THREE.SRGBColorSpace;
  scene.background = sky;
  const far = preset === "cave" ? 60 : preset === "space" ? 260 : 170;
  scene.fog = new THREE.Fog(col(pal.fog), preset === "cave" ? 6 : 18, far);
  // Lights are mostly neutral so the palette (not the light) sets the mood; space gets a cool fill + coloured rim.
  const hemiSky = preset === "space" ? col("#9aa3c8") : col(pal.horizon).lerp(col("#ffffff"), 0.6);
  scene.add(new THREE.HemisphereLight(hemiSky, col(pal.ground), preset === "cave" ? 0.55 : preset === "space" ? 1.1 : 0.95));
  const sun = new THREE.DirectionalLight(col(pal.glow).lerp(col("#ffffff"), 0.45), preset === "cave" ? 0.4 : 1.35);
  if (preset === "space") {
    const rim = new THREE.DirectionalLight(col(pal.accent), 1.2);
    rim.position.set(60, -10, -40);
    scene.add(rim);
  }
  sun.position.set(-40, 50, -60);
  scene.add(sun);
  const disposables: any[] = [sky];
  const updaters: ((t: number, camX: number, camZ: number) => void)[] = [];
  const P = 240; // horizontal period of every wrapping layer (world units)
  const wrapX = (x: number) => ((((x + P / 2) % P) + P) % P) - P / 2;
  const glowSprite = (color: string, scale: number, x: number, y: number, z: number, opacity = 1) => {
    const tex = new THREE.CanvasTexture(glowCanvas(color));
    const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, opacity, depthWrite: false, fog: false, blending: THREE.AdditiveBlending });
    const sp = new THREE.Sprite(mat);
    sp.scale.set(scale, scale, 1);
    sp.position.set(x, y, z);
    disposables.push(tex);
    scene.add(sp);
    return sp;
  };
  /** Low-poly ridge band at depth z: three rows (base, shoulder, crest) give lit facets; snow on high crests. */
  const ridge = (z: number, height: number, color: string, snow: string | null, opts: { base?: number; invert?: boolean; seg?: number } = {}) => {
    const prof = ridgeProfile(rand, P, 10, 1.4);
    const seg = opts.seg ?? 96, base = opts.base ?? -2, depth = height * 0.9;
    const pos: number[] = [], colors: number[] = [], idx: number[] = [];
    const c0 = col(color), cs = snow ? col(snow) : c0, cd = c0.clone().multiplyScalar(0.55);
    const sgn = opts.invert ? -1 : 1;
    for (let i = 0; i <= seg * 2; i++) {
      const x = -P + (i / seg) * P;
      const h = prof(x);
      const top = base + sgn * h * height;
      const jitter = (rand() - 0.5) * 2;
      pos.push(x, base - sgn * 40, z + depth, x + jitter, base + sgn * h * height * 0.45, z + depth * 0.55 + jitter, x, top, z + (rand() - 0.5) * 3);
      const capped = snow && h > 0.62 ? cs : c0;
      colors.push(cd.r, cd.g, cd.b, c0.r, c0.g, c0.b, capped.r, capped.g, capped.b);
    }
    for (let i = 0; i < seg * 2; i++) {
      for (let r = 0; r < 2; r++) {
        const a = i * 3 + r, b = (i + 1) * 3 + r;
        if (opts.invert) idx.push(a, b + 1, b, a, a + 1, b + 1);
        else idx.push(a, b, b + 1, a, b + 1, a + 1);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo.toNonIndexed(), new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, side: THREE.DoubleSide }));
    mesh.geometry.computeVertexNormals();
    scene.add(mesh);
    return mesh;
  };
  /** Instanced low-poly trees/crystals/rocks spread over [-P, P] so they wrap with the ridges. */
  const scatter = (geo: any, mat: any, count: number, place: (i: number, o: any) => void) => {
    const mesh = new THREE.InstancedMesh(geo, mat, count);
    const o = new THREE.Object3D();
    for (let i = 0; i < count; i++) { o.position.set(0, 0, 0); o.rotation.set(0, 0, 0); o.scale.set(1, 1, 1); place(i, o); o.updateMatrix(); mesh.setMatrixAt(i, o.matrix); }
    mesh.instanceMatrix.needsUpdate = true;
    scene.add(mesh);
    return mesh;
  };
  const stars = (count: number, radius: number, size: number) => {
    const p: number[] = [];
    for (let i = 0; i < count; i++) {
      const th = rand() * Math.PI * 2, ph = Math.acos(rand() * 1.6 - 0.6);
      p.push(radius * Math.sin(ph) * Math.cos(th), radius * Math.cos(ph) * 0.8 + 10, -Math.abs(radius * Math.sin(ph) * Math.sin(th)) - 20);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(p, 3));
    const pts = new THREE.Points(g, new THREE.PointsMaterial({ color: col("#ffffff"), size, sizeAttenuation: false, transparent: true, opacity: 0.85, fog: false, depthWrite: false }));
    scene.add(pts);
    return pts;
  };
  /** Heightfield that follows the camera; heights come from world coordinates (seamless motion), colours from height. */
  const heightfield = (w: number, d: number, sx: number, sz: number, tint: (h: number, out: any) => void, height: (wx: number, wz: number, t: number) => number, shiny = false) => {
    const geo = new THREE.PlaneGeometry(w, d, sx, sz);
    geo.rotateX(-Math.PI / 2);
    const count = geo.attributes.position.count;
    geo.setAttribute("color", new THREE.Float32BufferAttribute(new Float32Array(count * 3), 3));
    const mat = shiny
      ? new THREE.MeshPhongMaterial({ vertexColors: true, flatShading: true, shininess: 28, specular: col(pal.glow).multiplyScalar(0.28) })
      : new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
    const mesh = new THREE.Mesh(geo, mat);
    scene.add(mesh);
    const base = (geo.attributes.position.array as Float32Array).slice();
    const arr = geo.attributes.position.array as Float32Array;
    const carr = geo.attributes.color.array as Float32Array;
    const tmp = new THREE.Color();
    updaters.push((t, camX, camZ) => {
      const ox = Math.round(camX / (w / sx)) * (w / sx), oz = Math.round(camZ / (d / sz)) * (d / sz);
      mesh.position.set(ox, 0, oz);
      for (let i = 0; i < arr.length; i += 3) {
        const h = height(base[i] + ox, base[i + 2] + oz, t);
        arr[i + 1] = h;
        tint(h, tmp);
        carr[i] = tmp.r; carr[i + 1] = tmp.g; carr[i + 2] = tmp.b;
      }
      geo.attributes.position.needsUpdate = true;
      geo.attributes.color.needsUpdate = true;
      geo.computeVertexNormals();
    });
    return mesh;
  };
  /** Colour ramp helper: stops of [height, colour]. */
  const ramp = (stops: [number, string][]) => {
    const cs = stops.map(([h, c]) => [h, col(c)] as [number, any]);
    return (h: number, out: any) => {
      if (h <= cs[0][0]) return out.copy(cs[0][1]);
      for (let k = 1; k < cs.length; k++) if (h <= cs[k][0]) return out.copy(cs[k - 1][1]).lerp(cs[k][1], (h - cs[k - 1][0]) / (cs[k][0] - cs[k - 1][0]));
      return out.copy(cs[cs.length - 1][1]);
    };
  };
  const hex = (c: any) => "#" + c.getHexString();
  const waterDeep = hex(col(pal.ground).lerp(col(pal.fog), 0.15)), waterMid = hex(col(pal.ground).lerp(col(pal.fog), 0.55));
  const waterTint = ramp([[-0.6, waterDeep], [0.25, waterMid], [0.55, hex(col(pal.fog).lerp(col(pal.accent), 0.5))], [0.8, pal.accent]]);
  const wave = (wx: number, wz: number, t: number) => Math.sin(wx * 0.18 + t * 1.3) * 0.35 + Math.sin(wz * 0.23 - t * 1.1) * 0.3 + Math.sin((wx + wz) * 0.41 + t * 2.1) * 0.12;
  const terrain = (wx: number, wz: number) => {
    const v = Math.sin(wx * 0.09) * Math.cos(wz * 0.077) * 5 + Math.sin(wx * 0.21 + wz * 0.17) * 2.6 + Math.sin(wx * 0.47 - wz * 0.39) * 0.9 + Math.cos(wz * 0.031 + 1.7) * 2;
    return v;
  };
  // ---------- presets ----------
  const fogC = col(pal.fog), groundC = col(pal.ground);
  const mix = (t: number) => "#" + groundC.clone().lerp(fogC, t).getHexString();
  if (view === "up") {
    camera.position.set(0, 34, 0);
    camera.rotation.set(-1.15, 0, 0);
    if (preset === "ocean") {
      heightfield(140, 160, 96, 110, (h, out) => waterTint(h * 0.55, out), (x, z, t) => wave(x, z, t) * 1.2, true);
    } else if (preset === "space") {
      stars(1400, 140, 1.4);
      const rocks = scatter(new THREE.IcosahedronGeometry(1, 0), new THREE.MeshLambertMaterial({ color: col(pal.ground), flatShading: true }), 90, (_i, o) => {
        o.position.set((rand() - 0.5) * 120, rand() * 14 - 6, -rand() * 200);
        o.rotation.set(rand() * 6, rand() * 6, rand() * 6);
        o.scale.setScalar(0.6 + rand() * 3);
      });
      updaters.push((t, _x, camZ) => { rocks.position.z = ((camZ % 200) + 200) % 200 - 100; rocks.rotation.y = t * 0.02; });
      glowSprite(pal.accent, 120, -30, -10, -140, 0.5);
      glowSprite(pal.glow, 90, 40, -14, -170, 0.35);
    } else {
      const land = preset === "cave"
        ? ramp([[-2, pal.accent], [-1.2, hex(col(pal.accent).multiplyScalar(0.4))], [-0.6, "#16191d"], [3, "#2a2e33"], [7, "#4a4f55"]])
        : preset === "forest"
          ? ramp([[-1.6, "#1d3b57"], [-1, "#2f6d7a"], [-0.6, "#8a8a62"], [0, "#2f5a3c"], [3, "#1f3d2a"], [6, "#4b5a4a"], [8, "#9aa69a"]])
          : ramp([[-1.6, "#1d3b57"], [-1, "#3f7d92"], [-0.6, "#b8a77d"], [0, "#3b5a37"], [2.5, "#56604a"], [4.5, "#7b7f84"], [6.2, "#e8eef5"]]);
      heightfield(150, 170, 64, 72, land, (x, z) => Math.max(-1.2, terrain(x, z)));
    }
  } else {
    camera.position.set(0, 6, 22);
    camera.lookAt(0, 7, -40);
    if (preset === "space") {
      stars(1800, 180, 1.3);
      for (let k = 0; k < 7; k++) glowSprite(k % 2 ? pal.glow : pal.accent, 150 + rand() * 140, (rand() - 0.5) * 320, rand() * 60 - 10, -200 - rand() * 50, 0.22 + rand() * 0.18);
      glowSprite("#ffffff", 26, 30, 40, -150, 0.8);
      const rocks = scatter(new THREE.IcosahedronGeometry(1, 0), new THREE.MeshLambertMaterial({ color: col(pal.ground), flatShading: true }), 120, (_i, o) => {
        o.position.set((rand() - 0.5) * P * 2, rand() * 30 - 6, -15 - rand() * 120);
        o.rotation.set(rand() * 6, rand() * 6, rand() * 6);
        o.scale.setScalar(0.5 + rand() * 3.2);
      });
      (rocks.material as any).color = col(pal.ground).lerp(col("#9a8f86"), 0.5);
      updaters.push(t => { rocks.rotation.z = Math.sin(t * 0.05) * 0.02; });
    } else if (preset === "cave") {
      ridge(-55, 18, mix(0.6), null, { base: -6 });
      ridge(-30, 12, mix(0.35), null, { base: -4 });
      ridge(-14, 8, mix(0.1), null, { base: -3 });
      ridge(-45, 22, mix(0.5), null, { base: 30, invert: true });
      ridge(-22, 14, mix(0.2), null, { base: 24, invert: true });
      const crystal = new THREE.MeshStandardMaterial({ color: col(pal.accent), emissive: col(pal.accent), emissiveIntensity: 1.4, flatShading: true });
      scatter(new THREE.OctahedronGeometry(1, 0), crystal, 130, (_i, o) => {
        o.position.set((rand() - 0.5) * P * 2, -2 + rand() * 6, -12 - rand() * 40);
        o.scale.set(0.4 + rand() * 0.6, 1 + rand() * 2.5, 0.4 + rand() * 0.6);
        o.rotation.set(0, rand() * 3, (rand() - 0.5) * 0.6);
      });
      const torch = new THREE.PointLight(col(pal.glow), 40, 60, 2);
      torch.position.set(0, 6, -16);
      scene.add(torch);
      const glow = glowSprite(pal.glow, 30, 0, 6, -18, 0.35);
      updaters.push((t, camX) => {
        torch.position.x = camX + Math.sin(t * 0.3) * 12;
        glow.position.x = torch.position.x;
        torch.intensity = 34 + Math.sin(t * 11) * 4 + Math.sin(t * 23) * 3;
      });
    } else {
      // mountains / forest / ocean / aurora share ridge layers at increasing depth.
      if (preset === "aurora" || preset === "mountains") stars(preset === "aurora" ? 1200 : 400, 170, 1.2);
      glowSprite(pal.glow, preset === "ocean" ? 60 : 44, -30, preset === "ocean" ? 12 : 22, -165, 0.9);
      const snow = preset === "forest" ? null : pal.accent;
      ridge(-150, 46, mix(0.92), snow, { base: -4 });
      ridge(-105, 34, mix(0.75), snow, { base: -4 });
      if (preset !== "ocean") {
        ridge(-70, 22, mix(0.5), preset === "mountains" ? snow : null, { base: -3 });
        ridge(-40, 13, mix(0.25), null, { base: -2 });
      }
      if (preset === "forest" || preset === "mountains") {
        const treeMat = new THREE.MeshLambertMaterial({ color: col(preset === "forest" ? pal.accent : mix(0.15)), flatShading: true });
        const prof = ridgeProfile(rand, P, 6, 1);
        scatter(new THREE.ConeGeometry(1, 3.4, 5), treeMat, preset === "forest" ? 700 : 260, (_i, o) => {
          const z = -14 - rand() * 50, x = (rand() - 0.5) * P * 2;
          o.position.set(x, -2 + prof(x) * 2.5 + 1.2, z);
          o.scale.setScalar(0.6 + rand() * 1.1);
        });
      }
      if (preset === "ocean") {
        heightfield(260, 150, 90, 50, (h, out) => waterTint((h + 1.5) * 0.7, out), (x, z, t) => wave(x, z, t) - 1.5, true);
      }
      if (preset === "aurora") {
        const tex = new THREE.CanvasTexture(gradientCanvas([[0, rgba(pal.glow, 0)], [0.35, rgba(pal.glow, 0.5)], [0.8, rgba(pal.accent, 0.85)], [1, rgba(pal.accent, 0)]]));
        disposables.push(tex);
        for (let r = 0; r < 3; r++) {
          const g = new THREE.PlaneGeometry(P * 2, 26, 140, 1);
          const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: 0.55 - r * 0.12, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false });
          const m = new THREE.Mesh(g, mat);
          m.position.set(0, 46 + r * 9, -120 - r * 25);
          scene.add(m);
          const base = (g.attributes.position.array as Float32Array).slice();
          const arr = g.attributes.position.array as Float32Array;
          const ph = rand() * 10;
          updaters.push(t => {
            for (let i = 0; i < arr.length; i += 3) {
              const x = base[i];
              arr[i + 2] = Math.sin(x * 0.035 + t * 0.35 + ph) * 12 + Math.sin(x * 0.011 - t * 0.2) * 18;
              arr[i + 1] = base[i + 1] + Math.sin(x * 0.05 + t * 0.6 + ph) * 3;
            }
            g.attributes.position.needsUpdate = true;
          });
        }
      }
    }
  }
  const baseY = camera.position.y;
  const draw = (dt = 1 / 60) => {
    time += dt;
    travel += (options.speed ?? 0) * dt;
    const s = size();
    if (s.w !== L.canvas.width || s.h !== L.canvas.height) L.resize(s.w, s.h);
    const src = options.follow ? options.follow() : { x: stage.camera.x, y: stage.camera.y };
    const camX = view === "up" ? src.x * parallax : wrapX(src.x * parallax + travel);
    const camZ = view === "up" ? -travel - src.y * parallax : 0;
    if (view === "up") { camera.position.x = camX; camera.position.z = camZ; }
    else {
      camera.position.x = camX;
      camera.position.y = baseY + (options.follow ? 0 : clamp(-(src.y - stage.height / 2) * parallax * 0.25, -4, 6));
    }
    frame++;
    if (!(stage.lowPower && frame % 2 === 0)) {
      for (const u of updaters) u(time, camera.position.x, camera.position.z);
      L.render();
    }
    stage.screen(ctx => {
      const h = stage.height * coverage;
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(L.canvas, 0, 0, stage.width, h);
      if (dim > 0) { ctx.fillStyle = `rgba(0,0,0,${dim})`; ctx.fillRect(0, 0, stage.width, h); }
    });
  };
  return {
    draw,
    get canvas() { return L.canvas as HTMLCanvasElement | null; },
    scene,
    camera,
    dispose() { disposables.forEach(d => d.dispose?.()); L.dispose(); },
  };
}
export type ThreeBackdrop = ReturnType<typeof createThreeBackdrop>;

// --- atmosphere & depth (Phase 95) ----------------------------------------------------------------
const rayCache = new Map<string, HTMLCanvasElement>();
function rayBeam(color: string) {
  let beam = rayCache.get(color);
  if (beam) return beam;
  beam = makeCanvas(64, 256);
  const c = beam.getContext("2d") as Ctx;
  const v = c.createLinearGradient(0, 0, 0, 256);
  v.addColorStop(0, rgba(color, 1));
  v.addColorStop(0.55, rgba(color, 0.45));
  v.addColorStop(1, rgba(color, 0));
  c.fillStyle = v;
  c.fillRect(0, 0, 64, 256);
  // Soft horizontal falloff so beams have no hard edges.
  c.globalCompositeOperation = "destination-in";
  const h = c.createLinearGradient(0, 0, 64, 0);
  h.addColorStop(0, "rgba(255,255,255,0)");
  h.addColorStop(0.5, "rgba(255,255,255,1)");
  h.addColorStop(1, "rgba(255,255,255,0)");
  c.fillStyle = h;
  c.fillRect(0, 0, 64, 256);
  rayCache.set(color, beam);
  return beam;
}
export type LightRayOptions = {
  color?: string;
  /** Number of beams across ~1.4 screen widths (default 5). */
  count?: number;
  /** Tilt in degrees (positive leans right, default 16). */
  angle?: number;
  alpha?: number;
  /** Seconds, for slow breathing. */
  time?: number;
  /** Average beam width in screen px (default 9% of width). */
  width?: number;
  /** Beam length in screen px (default 1.3 × height). */
  length?: number;
  /** Horizontal parallax vs camera (default 0.15). */
  factor?: number;
  seed?: number;
};
/** Additive god rays from above, in screen space. Call between background and world passes. */
export function drawLightRays(stage: Stage2D, options: LightRayOptions = {}) {
  const color = options.color ?? "#cfe8c0";
  const beam = rayBeam(color);
  const count = options.count ?? 5;
  const angle = ((options.angle ?? 16) * Math.PI) / 180;
  const t = options.time ?? 0;
  const len = options.length ?? stage.height * 1.3;
  const baseW = options.width ?? stage.width * 0.09;
  const span = stage.width * 1.4;
  stage.screen(ctx => {
    ctx.globalCompositeOperation = "lighter";
    for (let i = 0; i < count; i += 1) {
      const r = hash(i * 17 + (options.seed ?? 0), 3);
      let x = r * span - stage.camera.x * (options.factor ?? 0.15);
      x = ((x % span) + span) % span - stage.width * 0.2;
      const w = baseW * (0.5 + hash(i, 9));
      ctx.save();
      ctx.globalAlpha = (options.alpha ?? 0.12) * (0.55 + 0.45 * Math.sin(t * 0.5 + i * 1.7));
      ctx.translate(x, -stage.height * 0.05);
      ctx.rotate(-angle);
      ctx.drawImage(beam, -w / 2, 0, w, len);
      ctx.restore();
    }
  });
}
let mistSheet: HTMLCanvasElement | null = null;
function mistTexture() {
  if (mistSheet) return mistSheet;
  mistSheet = makeCanvas(512, 128);
  const c = mistSheet.getContext("2d") as Ctx;
  for (let i = 0; i < 46; i += 1) {
    const x = hash(i, 1) * 512;
    const y = 50 + hash(i, 2) * 60;
    const r = 26 + hash(i, 3) * 54;
    for (const ox of [-512, 0, 512]) {
      const g = c.createRadialGradient(x + ox, y, 0, x + ox, y, r);
      g.addColorStop(0, `rgba(255,255,255,${0.16 + hash(i, 4) * 0.2})`);
      g.addColorStop(1, "rgba(255,255,255,0)");
      c.fillStyle = g;
      c.fillRect(x + ox - r, y - r, r * 2, r * 2);
    }
  }
  return mistSheet;
}
export type GroundMistOptions = {
  /** World y of the ground line the mist hugs. */
  y: number;
  color?: string;
  alpha?: number;
  time?: number;
  /** Band height in world px (default 90). */
  height?: number;
  /** Drifting layers (default 2). */
  layers?: number;
  /** Drift speed in world px/s (default 14). */
  speed?: number;
};
/** Drifting low mist hugging a ground line. Call inside `stage.world(ctx => …)` after the tilemap. */
export function drawGroundMist(ctx: Ctx, stage: Stage2D, options: GroundMistOptions) {
  const tex = silhouette(mistTexture(), options.color ?? "#9fc7a8");
  const view = stage.view();
  const h = options.height ?? 90;
  const w = h * 4;
  const layers = options.layers ?? 2;
  ctx.save();
  for (let l = 0; l < layers; l += 1) {
    const off = (((options.time ?? 0) * (options.speed ?? 14) * (l % 2 ? -0.7 : 1) + l * 157) % w + w) % w;
    ctx.globalAlpha = (options.alpha ?? 0.5) * (1 - l * 0.25);
    const y = options.y - h * (0.78 - l * 0.14);
    for (let x = Math.floor((view.left - off) / w) * w + off; x < view.right; x += w) ctx.drawImage(tex, x, y, w, h);
  }
  ctx.restore();
}
export type PropItem = { image: Drawable | null | undefined; x: number; y: number; height: number; flip?: boolean; alpha?: number };
export type PropLayerOptions = {
  /** >1 = foreground (moves faster than the world), <1 = background. Default 1.35. */
  factor?: number;
  /** Silhouette tint for foreground depth (e.g. near-black), with amount 0–1. */
  tint?: string;
  tintAmount?: number;
  alpha?: number;
};
/**
 * Discrete parallax props (roots, rocks, wrecks) anchored at world x / ground y (feet), drawn in
 * screen space. Use factor ≈ 1.3–1.6 with a dark tint for blurred-looking foreground framing.
 */
export function drawPropLayer(stage: Stage2D, items: PropItem[], options: PropLayerOptions = {}) {
  const f = options.factor ?? 1.35;
  const zoom = effectiveZoom(stage.camera);
  stage.screen(ctx => {
    for (const p of items) {
      if (!p.image) continue;
      const size = imageSize(p.image);
      if (!size.w || !size.h) continue;
      const h = p.height * zoom * f;
      const w = (size.w / size.h) * h;
      const sx = stage.width / 2 + (p.x - stage.camera.x) * zoom * f;
      const sy = stage.height / 2 + (p.y - stage.camera.y) * zoom * Math.max(1, f * 0.85);
      if (sx + w / 2 < 0 || sx - w / 2 > stage.width || sy - h > stage.height || sy < 0) continue;
      ctx.save();
      ctx.globalAlpha = (options.alpha ?? 1) * (p.alpha ?? 1);
      ctx.translate(sx, sy);
      if (p.flip) ctx.scale(-1, 1);
      ctx.drawImage(p.image, -w / 2, -h, w, h);
      if (options.tint && (options.tintAmount ?? 0) > 0) {
        ctx.globalAlpha *= options.tintAmount ?? 0;
        ctx.drawImage(silhouette(p.image, options.tint), -w / 2, -h, w, h);
      }
      ctx.restore();
    }
  });
}

// ---------------------------------------------------------------------------------------------
// Phase 113 — gameplay telemetry for the automatic playtest bot.
// ---------------------------------------------------------------------------------------------

// ─── Phase 117: Survivors-like high-level helpers ────────────────────────────────────────────────
/** Player stats (HP, attack, speed, pickup range) with cap + regen + brief i-frames on damage. */
export type PlayerStatsOptions = {
  hp?: number; hpMax?: number;
  attack?: number;
  speed?: number;
  pickupRange?: number;
  regenPerSec?: number;
};
export type PlayerStats = ReturnType<typeof createPlayerStats>;
export function createPlayerStats(opts: PlayerStatsOptions = {}) {
  const hpMax = opts.hpMax ?? 100;
  const s = {
    hp: opts.hp ?? hpMax,
    hpMax,
    attack: opts.attack ?? 8,
    speed: opts.speed ?? 220,
    pickupRange: opts.pickupRange ?? 90,
    regenPerSec: opts.regenPerSec ?? 1.2,
    iFrames: 0,
  };
  return {
    state: s,
    update(dt: number) {
      if (s.hp < s.hpMax) s.hp = Math.min(s.hpMax, s.hp + s.regenPerSec * dt);
      if (s.iFrames > 0) s.iFrames = Math.max(0, s.iFrames - dt);
    },
    damage(amount: number) {
      if (s.iFrames > 0) return false;
      s.hp = Math.max(0, s.hp - amount);
      s.iFrames = 0.5;
      return true;
    },
    heal(amount: number) { s.hp = Math.min(s.hpMax, s.hp + amount); },
  };
}

/** ÓÐR style meter — ranks from Þræll to Einherji, fills with kills × multiplier + time bonus. */
export type StyleRank = "thraell" | "karl" | "drengr" | "berserkr" | "einherji";
export const STYLE_RANKS: Array<{ id: StyleRank; name: string; threshold: number }> = [
  { id: "thraell",  name: "Þræll",    threshold: 0 },
  { id: "karl",     name: "Karl",     threshold: 100 },
  { id: "drengr",   name: "Drengr",   threshold: 320 },
  { id: "berserkr", name: "Berserkr", threshold: 800 },
  { id: "einherji", name: "Einherji", threshold: 1800 },
];
export function styleRankFor(score: number) {
  let r = STYLE_RANKS[0];
  for (const cand of STYLE_RANKS) if (score >= cand.threshold) r = cand; else break;
  return r;
}
export function createStyleMeter() {
  const m = { score: 0, kills: 0, multiplier: 1, timeBonus: 0 };
  return {
    state: m,
    addKill(killScore = 25) { m.kills += 1; m.score += Math.round(killScore * m.multiplier); },
    tickTime(dt: number) { m.timeBonus += dt; m.score += Math.round(dt * 2 * m.multiplier); },
    bump(multDelta: number) { m.multiplier = Math.min(8, Math.max(1, m.multiplier + multDelta)); },
    rank: () => styleRankFor(m.score),
    nextThreshold: () => {
      const r = styleRankFor(m.score);
      const idx = STYLE_RANKS.findIndex(c => c.id === r.id);
      return STYLE_RANKS[idx + 1]?.threshold ?? null;
    },
  };
}

/** Augment deck — pick 1 of 3 between waves; reroll once per offer. */
export type Augment = { id: string; name: string; description: string; apply: (stats: PlayerStats["state"]) => void };
export const AUGMENT_DECK: Augment[] = [
  { id: "might",     name: "Might",     description: "+20% attack",            apply: s => { s.attack *= 1.2; } },
  { id: "vigor",     name: "Vigor",     description: "+30 max HP, +50% regen", apply: s => { s.hpMax += 30; s.hp = Math.min(s.hpMax, s.hp + 30); s.regenPerSec *= 1.5; } },
  { id: "haste",     name: "Haste",     description: "+15% speed",             apply: s => { s.speed *= 1.15; } },
  { id: "magnetism", name: "Magnetism", description: "+50% pickup range",      apply: s => { s.pickupRange *= 1.5; } },
];
export function createAugmentDeck(seed: () => number = Math.random) {
  let deck: Augment[] = [];
  function roll3() {
    const pool = [...AUGMENT_DECK];
    for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(seed() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
    deck = pool.slice(0, 3);
  }
  roll3();
  return {
    offer: () => deck,
    pick(id: string) { const a = deck.find(x => x.id === id); deck = []; return a ?? null; },
    reroll: () => { roll3(); return deck; },
  };
}

/** Overdrive burst — limited-time multiplier boost (F = Berserkergangr). */
export function createOverdrive(durationSec = 8, multiplier = 2) {
  const o = { active: false, t: 0, duration: durationSec, multiplier };
  return {
    state: o,
    trigger() { if (!o.active) { o.active = true; o.t = o.duration; } },
    update(dt: number) { if (o.active) { o.t -= dt; if (o.t <= 0) { o.active = false; o.t = 0; } } },
    isActive: () => o.active,
    progress: () => o.active ? 1 - o.t / o.duration : 0,
  };
}

/** Weapon rig — auto-aims at nearest enemy and fires on cooldown. */
export type WeaponRigOptions = {
  range?: number; cooldown?: number; damage?: number; pierce?: number; projectileSpeed?: number;
  projectileShape?: "bolt" | "orb" | "wave" | "spear";
  color?: string;
};
export function createWeaponRig(opts: WeaponRigOptions = {}) {
  const w = {
    range: opts.range ?? 280,
    cooldown: opts.cooldown ?? 0.45,
    t: 0,
    damage: opts.damage ?? 10,
    pierce: opts.pierce ?? 1,
    projectileSpeed: opts.projectileSpeed ?? 700,
    projectileShape: opts.projectileShape ?? "bolt" as const,
    color: opts.color ?? "#ffd28a",
  };
  return {
    state: w,
    canFire: () => w.t <= 0,
    trigger() { w.t = w.cooldown; },
    update(dt: number) { if (w.t > 0) w.t = Math.max(0, w.t - dt); },
    nearestEnemy(self: { x: number; y: number }, enemies: Array<{ x: number; y: number; alive: boolean }>) {
      let best: typeof enemies[number] | null = null; let bestD = w.range;
      for (const e of enemies) { if (!e.alive) continue; const dx = e.x - self.x; const dy = e.y - self.y; const d = Math.hypot(dx, dy); if (d < bestD) { best = e; bestD = d; } }
      return best;
    },
    aim(self: { x: number; y: number }, target: { x: number; y: number }) {
      const dx = target.x - self.x; const dy = target.y - self.y; const len = Math.hypot(dx, dy) || 1;
      return { vx: (dx / len) * w.projectileSpeed, vy: (dy / len) * w.projectileSpeed };
    },
  };
}

/** Local co-op room — Phase 117 local; Phase 130 swaps `local: false` for a server room. */
export type RoomMode = "local" | "online";
export type RoomPlayer = { id: string; x: number; y: number; hp: number; alive: boolean; score: number };
export function createRoomSession(opts: { mode?: RoomMode; maxPlayers?: number } = {}) {
  const mode = opts.mode ?? "local";
  const max = opts.maxPlayers ?? 2;
  const players: RoomPlayer[] = [];
  return {
    mode, max,
    join(id: string, x = 0, y = 0) { if (players.length >= max) return false; players.push({ id, x, y, hp: 100, alive: true, score: 0 }); return true; },
    leave(id: string) { const i = players.findIndex(p => p.id === id); if (i >= 0) players.splice(i, 1); },
    list: () => players,
    isFull: () => players.length >= max,
    isLocal: () => mode === "local",
  };
}

/** Mid-run save (LocalStorage primary, in-memory fallback). Versioned; refuses unknown schemas. */
export const SAVE_SCHEMA_VERSION = 1;
export type RunSave = { schemaVersion: number; savedAt: number; night: number; rngSeed: number; stats: any; odrScore: number; runes: string[]; cooldowns: Record<string, number>; checkpoints: string[]; };
export function createRunSave(key: string) {
  let mem: RunSave | null = null;
  function storage(): Storage | null { try { return typeof localStorage !== "undefined" ? localStorage : null; } catch { return null; } }
  function load(): RunSave | null {
    if (mem) return mem;
    const ls = storage();
    if (ls) {
      const raw = ls.getItem(key);
      if (raw) {
        try {
          const parsed = JSON.parse(raw);
          if (parsed?.schemaVersion === SAVE_SCHEMA_VERSION) { mem = parsed; return mem; }
          ls.removeItem(key);
        } catch { ls.removeItem(key); }
      }
    }
    return null;
  }
  function save(data: Omit<RunSave, "schemaVersion" | "savedAt">) {
    const payload: RunSave = { schemaVersion: SAVE_SCHEMA_VERSION, savedAt: Date.now(), ...data };
    mem = payload;
    const ls = storage();
    if (ls) { try { ls.setItem(key, JSON.stringify(payload)); } catch { /* quota exceeded; in-memory only */ } }
    return payload;
  }
  function clear() { mem = null; const ls = storage(); if (ls) ls.removeItem(key); }
  return { load, save, clear, key };
}

export type QaGameState = {
  /** Which screen the player is on. */
  state?: "menu" | "playing" | "paused" | "over" | "won";
  score?: number;
  /** Player position in world units (any consistent unit). */
  player?: { x: number; y: number };
  alive?: boolean;
  health?: number;
  /** Is the player on the track/road/path/arena it is meant to stay on? (racers, top-down, runners) */
  onPath?: boolean;
  level?: number;
};
type QaBox = { last: (QaGameState & { t: number }) | null; samples: Array<QaGameState & { t: number }>; calls: number; lastAt: number };
const qaNum = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.round(v * 100) / 100 : undefined);
/**
 * Seedable gameplay randomness. In the automatic playtest (and with ?seed=N) the sequence is fixed, so a bug found by the QA bot
 * can be replayed exactly; for players it is seeded from the clock. Use instead of Math.random() for spawns, drops, shuffles.
 * `gameRandom()` → [0,1); `gameRandom.int(n)` → 0..n-1; `gameRandom.pick(arr)`; `gameRandom.reseed(n)`.
 */
function resolveGameSeed(): number {
  if (typeof window === "undefined") return 1;
  const w = window as unknown as { __AMPLIFY_SEED__?: number };
  if (Number.isFinite(w.__AMPLIFY_SEED__)) return (w.__AMPLIFY_SEED__ as number) >>> 0 || 1;
  const q = Number(new URLSearchParams(window.location.search).get("seed"));
  if (Number.isFinite(q) && q > 0) return q >>> 0 || 1;
  return (Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0 || 1;
}
let gameRngState = 0;
function nextGameRandom() {
  if (!gameRngState) gameRngState = resolveGameSeed();
  gameRngState = (gameRngState + 0x6d2b79f5) >>> 0;
  let t = gameRngState;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
export const gameRandom = Object.assign(nextGameRandom, {
  int: (n: number) => Math.floor(nextGameRandom() * Math.max(1, Math.floor(n))),
  pick: <T,>(items: ReadonlyArray<T>): T => items[Math.floor(nextGameRandom() * items.length)],
  reseed: (seed: number) => { gameRngState = (seed >>> 0) || 1; },
});
/**
 * Call once per frame with the current game state. Costs almost nothing in production; the build's
 * playtest bot reads it to check that input moves the player, the player stays on the track, scoring
 * works and the game does not end too early.
 */
export function qaReport(state: QaGameState) {
  if (typeof window === "undefined" || !state) return;
  const w = window as unknown as { __AMPLIFY_QA_STATE__?: QaBox };
  const box = (w.__AMPLIFY_QA_STATE__ ??= { last: null, samples: [], calls: 0, lastAt: -1e9 });
  box.calls += 1;
  const now = performance.now();
  if (now - box.lastAt < 100 && box.last) {
    box.last.state = state.state ?? box.last.state;
    return;
  }
  const px = state.player ? qaNum(state.player.x) : undefined;
  const py = state.player ? qaNum(state.player.y) : undefined;
  const sample: QaGameState & { t: number } = {
    t: Math.round(now),
    state: state.state,
    score: qaNum(state.score),
    player: px !== undefined && py !== undefined ? { x: px, y: py } : undefined,
    alive: typeof state.alive === "boolean" ? state.alive : undefined,
    health: qaNum(state.health),
    onPath: typeof state.onPath === "boolean" ? state.onPath : undefined,
    level: qaNum(state.level),
  };
  box.lastAt = now;
  box.last = sample;
  box.samples.push(sample);
  if (box.samples.length > 1200) box.samples.splice(0, 400);
}
