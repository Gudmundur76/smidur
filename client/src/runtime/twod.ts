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
};
export type Stage2D = {
  readonly canvas: HTMLCanvasElement;
  /** The context everything is drawn into (the low-res buffer in pixel-art mode). */
  readonly ctx: Ctx;
  /** Virtual size. */
  readonly width: number;
  readonly height: number;
  readonly pixelArt: boolean;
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
  const mainCtx = canvas.getContext("2d", { alpha: false }) as Ctx;
  const buffer = pixelArt ? makeCanvas(16, 16) : null;
  const bufferCtx = buffer ? (buffer.getContext("2d") as Ctx) : null;
  const camera = createCamera2D();
  const listeners = new Set<(width: number, height: number) => void>();
  let width = Math.round(virtualHeight * 16 / 9);
  let scale = 1;
  const resize = () => {
    const rect = canvas.getBoundingClientRect();
    const cssW = Math.max(1, rect.width || canvas.clientWidth || window.innerWidth);
    const cssH = Math.max(1, rect.height || canvas.clientHeight || window.innerHeight);
    const dpr = Math.min(window.devicePixelRatio || 1, options.maxDpr ?? 2);
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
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
    camera,
    begin() {
      const target = ctx();
      target.save();
      target.setTransform(1, 0, 0, 1, 0, 0);
      target.globalAlpha = 1;
      target.globalCompositeOperation = "source-over";
      target.fillStyle = background;
      target.fillRect(0, 0, (buffer ?? canvas).width, (buffer ?? canvas).height);
      target.restore();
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
  return stage;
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
  draw(ctx: Ctx, x: number, y: number, options?: { alpha?: number; tint?: string; tintAmount?: number; shadow?: boolean; afterimages?: boolean }): void;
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
  const drawAtlasFrame = (ctx: Ctx, x: number, y: number, drawOptions: { alpha?: number; tint?: string; tintAmount?: number; shadow?: boolean; afterimages?: boolean }) => {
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
    blit(image, index, x, alpha);
    if (drawOptions.tint) blit(silhouette(image, drawOptions.tint), index, x, (drawOptions.tintAmount ?? 0.4) * alpha);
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
      for (const [source, layerAlpha] of layers) {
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
      }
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
};
export function drawParallax(stage: Stage2D, image: Drawable | null | undefined, options: ParallaxOptions = {}) {
  if (!image) return;
  const size = imageSize(image);
  if (!size.w || !size.h) return;
  const factor = options.factor ?? 0.3;
  const factorY = options.factorY ?? factor * 0.3;
  const h = options.height ?? stage.height;
  const w = (size.w / size.h) * h;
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
};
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
  const styleKey = Object.keys(styles).join("");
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
        cache.chunks.set(key, chunk);
      }
      ctx.drawImage(chunk, cx * CHUNK, cy * CHUNK);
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
  const pick = (color: string | string[] | undefined, fallback: string) => Array.isArray(color) ? color[Math.floor(Math.random() * color.length)] ?? fallback : color ?? fallback;
  return {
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
      for (const list of [slashes, rings, texts] as Array<Array<{ life: number }>>) {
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
    },
  };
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
