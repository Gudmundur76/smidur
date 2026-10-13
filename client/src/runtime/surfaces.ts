/**
 * Phase 76 — real surfaces for generated games.
 *
 * `loadSurface(url)` turns ONE albedo image (the AI texture pack) into a full PBR material: it derives
 * a normal map and a roughness map from the image's luminance, so stone has depth and wet planks
 * glint instead of looking like a printed sticker. `proceduralSurface(kind)` paints the same kind of
 * material from noise when no texture exists, so nothing in a world is a flat colour.
 */
import {
  CanvasTexture,
  Color,
  MeshStandardMaterial,
  NoColorSpace,
  RepeatWrapping,
  SRGBColorSpace,
  TextureLoader,
  Vector2,
  type Texture,
} from "three";

export type SurfaceOptions = {
  /** Tiles across the mesh's UV space (e.g. 8 for a 40 m floor). */
  repeat?: number | [number, number];
  /** Base roughness (the map modulates around it). */
  roughness?: number;
  metalness?: number;
  /** Strength of the derived normal map (0 = flat, 1 = default, 2 = deep). */
  normalStrength?: number;
  /** Multiplies the albedo (use to darken/tint a generic texture to the palette). */
  tint?: number;
  /** Self-illumination for glowing veins, runes, lava cracks. */
  emissive?: number;
  emissiveIntensity?: number;
  /** Wet look: lower roughness in the dark crevices (puddles collect there). */
  wet?: boolean;
};

const DERIVED_SIZE = 512;
const cache = new Map<string, { albedo: Texture; normal: Texture | null; rough: Texture | null; waiting: Array<() => void> | null }>();

function repeatOf(options: SurfaceOptions) {
  const r = options.repeat ?? 4;
  return Array.isArray(r) ? new Vector2(r[0], r[1]) : new Vector2(r, r);
}
function configure(texture: Texture, repeat: Vector2, color: boolean) {
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  texture.repeat.copy(repeat);
  texture.anisotropy = 8;
  texture.colorSpace = color ? SRGBColorSpace : NoColorSpace;
  texture.needsUpdate = true;
  return texture;
}

/** Luminance → height → Sobel normal map + roughness map (both wrap seamlessly). */
export function deriveMaps(source: CanvasImageSource, options: { normalStrength?: number; wet?: boolean; roughness?: number } = {}) {
  const size = DERIVED_SIZE;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(source, 0, 0, size, size);
  let pixels: ImageData;
  try {
    pixels = ctx.getImageData(0, 0, size, size);
  } catch {
    return null; // cross-origin image without CORS: keep the albedo only
  }
  const height = new Float32Array(size * size);
  let min = 1;
  let max = 0;
  for (let i = 0; i < size * size; i++) {
    const r = pixels.data[i * 4];
    const g = pixels.data[i * 4 + 1];
    const b = pixels.data[i * 4 + 2];
    const v = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
    height[i] = v;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  const span = Math.max(0.05, max - min);
  const strength = 2.6 * (options.normalStrength ?? 1);
  const at = (x: number, y: number) => height[((y + size) % size) * size + ((x + size) % size)];
  const normal = ctx.createImageData(size, size);
  const rough = ctx.createImageData(size, size);
  const base = options.roughness ?? 0.85;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1) - at(x - 1, y - 1) - 2 * at(x - 1, y) - at(x - 1, y + 1)) / span;
      const dy = (at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1) - at(x - 1, y - 1) - 2 * at(x, y - 1) - at(x + 1, y - 1)) / span;
      let nx = -dx * strength * 0.25;
      let ny = -dy * strength * 0.25;
      let nz = 1;
      const len = Math.hypot(nx, ny, nz);
      nx /= len; ny /= len; nz /= len;
      const o = (y * size + x) * 4;
      normal.data[o] = (nx * 0.5 + 0.5) * 255;
      normal.data[o + 1] = (ny * 0.5 + 0.5) * 255;
      normal.data[o + 2] = (nz * 0.5 + 0.5) * 255;
      normal.data[o + 3] = 255;
      const h = (height[y * size + x] - min) / span;
      // Raised, lighter areas are worn smooth; crevices are rough — or glossy when wet.
      const local = options.wet ? base * (0.35 + 0.65 * h) : base * (1.08 - 0.3 * h);
      const value = Math.max(0.04, Math.min(1, local)) * 255;
      rough.data[o] = value;
      rough.data[o + 1] = value;
      rough.data[o + 2] = value;
      rough.data[o + 3] = 255;
    }
  }
  const normalCanvas = document.createElement("canvas");
  normalCanvas.width = size;
  normalCanvas.height = size;
  normalCanvas.getContext("2d")!.putImageData(normal, 0, 0);
  const roughCanvas = document.createElement("canvas");
  roughCanvas.width = size;
  roughCanvas.height = size;
  roughCanvas.getContext("2d")!.putImageData(rough, 0, 0);
  return { normal: new CanvasTexture(normalCanvas), rough: new CanvasTexture(roughCanvas) };
}

function applyMaps(material: MeshStandardMaterial, entry: { albedo: Texture; normal: Texture | null; rough: Texture | null }, options: SurfaceOptions) {
  const repeat = repeatOf(options);
  material.map = configure(entry.albedo.clone(), repeat, true);
  if (entry.normal) {
    material.normalMap = configure(entry.normal.clone(), repeat, false);
    material.normalScale.set(1, 1);
  }
  if (entry.rough) {
    material.roughnessMap = configure(entry.rough.clone(), repeat, false);
    material.roughness = 1;
  }
  material.color.set(options.tint ?? 0xffffff);
  material.needsUpdate = true;
}

/**
 * A PBR material from one albedo image URL (Visual Kit textures are served from storage). Returns
 * immediately with a neutral colour and fills in albedo + derived normal/roughness when loaded.
 */
export function loadSurface(url: string, options: SurfaceOptions = {}): MeshStandardMaterial {
  const material = new MeshStandardMaterial({
    color: options.tint ?? 0x777777,
    roughness: options.roughness ?? 0.85,
    metalness: options.metalness ?? 0,
    ...(options.emissive !== undefined ? { emissive: new Color(options.emissive), emissiveIntensity: options.emissiveIntensity ?? 1 } : {}),
  });
  const key = `${url}|${options.normalStrength ?? 1}|${options.wet ? 1 : 0}|${options.roughness ?? 0.85}`;
  const hit = cache.get(key);
  if (hit && !hit.waiting) {
    applyMaps(material, hit, options);
    return material;
  }
  if (hit?.waiting) {
    hit.waiting.push(() => applyMaps(material, hit, options));
    return material;
  }
  const entry = { albedo: null as unknown as Texture, normal: null as Texture | null, rough: null as Texture | null, waiting: [] as Array<() => void> | null };
  cache.set(key, entry);
  entry.waiting!.push(() => applyMaps(material, entry, options));
  const finish = (texture: Texture, derive: boolean) => {
    entry.albedo = texture;
    const image = texture.image as CanvasImageSource | undefined;
    const maps = derive && image ? deriveMaps(image, options) : null;
    entry.normal = maps?.normal ?? null;
    entry.rough = maps?.rough ?? null;
    const waiting = entry.waiting ?? [];
    entry.waiting = null;
    for (const done of waiting) done();
  };
  const loader = new TextureLoader();
  loader.setCrossOrigin("anonymous");
  loader.load(url, texture => finish(texture, true), undefined, () => {
    // No CORS on the image host: load it plainly (albedo only, no derived maps).
    new TextureLoader().load(url, texture => finish(texture, false), undefined, () => {
      cache.delete(key);
      entry.waiting = null;
    });
  });
  return material;
}

// --- procedural surfaces ------------------------------------------------------------------------

export const PROCEDURAL_SURFACES = ["stone", "wet-stone", "bark", "wood", "moss", "snow", "ice", "metal", "rust", "lava", "sand", "fabric", "leather"] as const;
export type ProceduralSurface = (typeof PROCEDURAL_SURFACES)[number];

type Recipe = { dark: number; light: number; scale: number; octaves: number; streak?: number; cracks?: boolean; roughness: number; metalness?: number; wet?: boolean; emissive?: number; spots?: number };
const RECIPES: Record<ProceduralSurface, Recipe> = {
  stone: { dark: 0x2c2d2b, light: 0x6f6d66, scale: 6, octaves: 5, cracks: true, roughness: 0.9 },
  "wet-stone": { dark: 0x262826, light: 0x62645e, scale: 6, octaves: 5, cracks: true, roughness: 0.62, wet: true },
  bark: { dark: 0x1f1610, light: 0x5a4330, scale: 3, octaves: 4, streak: 9, roughness: 0.95 },
  wood: { dark: 0x3a2617, light: 0x8a6440, scale: 2, octaves: 3, streak: 22, roughness: 0.75 },
  moss: { dark: 0x15200f, light: 0x4d6a2c, scale: 10, octaves: 5, roughness: 1, spots: 0.4 },
  snow: { dark: 0x7f8c99, light: 0xcfd9e2, scale: 5, octaves: 5, roughness: 0.82 },
  ice: { dark: 0x3e6f86, light: 0xbfe3f0, scale: 4, octaves: 4, cracks: true, roughness: 0.12, wet: true },
  metal: { dark: 0x4a4d52, light: 0x9aa0a6, scale: 12, octaves: 3, streak: 40, roughness: 0.38, metalness: 1 },
  rust: { dark: 0x3a1a0c, light: 0x9a5a2a, scale: 8, octaves: 5, roughness: 0.92, metalness: 0.4, spots: 0.5 },
  lava: { dark: 0x0d0605, light: 0x2a1410, scale: 5, octaves: 5, cracks: true, roughness: 0.85, emissive: 0xff5a1a },
  sand: { dark: 0x8a6e48, light: 0xd8bf8a, scale: 14, octaves: 3, streak: 6, roughness: 0.95 },
  fabric: { dark: 0x23241f, light: 0x4a4a3e, scale: 40, octaves: 2, streak: 60, roughness: 1 },
  leather: { dark: 0x24160e, light: 0x5c3d26, scale: 18, octaves: 4, roughness: 0.7, spots: 0.25 },
};

function hash(x: number, y: number, seed: number) {
  const s = Math.sin(x * 127.1 + y * 311.7 + seed * 74.7) * 43758.5453;
  return s - Math.floor(s);
}
function valueNoise(x: number, y: number, period: number, seed: number, periodY = period) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const w = (n: number) => ((n % period) + period) % period;
  const h = (n: number) => ((n % periodY) + periodY) % periodY;
  const a = hash(w(xi), h(yi), seed);
  const b = hash(w(xi + 1), h(yi), seed);
  const c = hash(w(xi), h(yi + 1), seed);
  const d = hash(w(xi + 1), h(yi + 1), seed);
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

const proceduralCache = new Map<string, HTMLCanvasElement>();
function paintProcedural(kind: ProceduralSurface, seed: number, palette?: { dark?: number; light?: number }) {
  const key = `${kind}|${seed}|${palette?.dark ?? ""}|${palette?.light ?? ""}`;
  const cached = proceduralCache.get(key);
  if (cached) return cached;
  const recipe = RECIPES[kind];
  const size = 512;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const image = ctx.createImageData(size, size);
  const dark = new Color(palette?.dark ?? recipe.dark).convertSRGBToLinear();
  const light = new Color(palette?.light ?? recipe.light).convertSRGBToLinear();
  const out = new Color();
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let amp = 0.5;
      let freq = recipe.scale;
      let sum = 0;
      let norm = 0;
      for (let o = 0; o < recipe.octaves; o++) {
        // Streaked materials (grain, bark, brushed metal) stretch the noise along one axis.
        const fx = recipe.streak ? Math.round(freq * (recipe.streak / recipe.scale)) : freq;
        sum += valueNoise((x / size) * fx, (y / size) * freq, fx, seed + o, freq) * amp;
        norm += amp;
        amp *= 0.5;
        freq *= 2;
      }
      let v = sum / norm;
      if (recipe.cracks) {
        const ridge = 1 - Math.abs(valueNoise((x / size) * recipe.scale * 1.5, (y / size) * recipe.scale * 1.5, Math.round(recipe.scale * 1.5), seed + 9) * 2 - 1);
        if (ridge > 0.9) v *= 0.35 + (1 - ridge) * 4;
      }
      if (recipe.spots) {
        const spot = valueNoise((x / size) * 24, (y / size) * 24, 24, seed + 17);
        if (spot > 1 - recipe.spots * 0.5) v = v * 0.75 + 0.25;
      }
      out.copy(dark).lerp(light, Math.max(0, Math.min(1, v * 1.25 - 0.1))).convertLinearToSRGB();
      const o4 = (y * size + x) * 4;
      image.data[o4] = out.r * 255;
      image.data[o4 + 1] = out.g * 255;
      image.data[o4 + 2] = out.b * 255;
      image.data[o4 + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
  proceduralCache.set(key, canvas);
  return canvas;
}

/**
 * A detailed PBR material painted from noise (stone, bark, moss, snow, ice, metal, rust, lava…).
 * Use when the Visual Kit has no texture for a surface; `palette` re-colours it to the brief.
 */
export function proceduralSurface(kind: ProceduralSurface, options: SurfaceOptions & { seed?: number; palette?: { dark?: number; light?: number } } = {}): MeshStandardMaterial {
  const recipe = RECIPES[kind] ?? RECIPES.stone;
  const canvas = paintProcedural(kind, options.seed ?? 1, options.palette);
  const repeat = repeatOf(options);
  const albedo = configure(new CanvasTexture(canvas), repeat, true);
  const maps = deriveMaps(canvas, { normalStrength: options.normalStrength ?? 1, wet: options.wet ?? recipe.wet, roughness: options.roughness ?? recipe.roughness });
  const emissive = options.emissive ?? recipe.emissive;
  const material = new MeshStandardMaterial({
    map: albedo,
    color: options.tint ?? 0xffffff,
    roughness: maps ? 1 : options.roughness ?? recipe.roughness,
    metalness: options.metalness ?? recipe.metalness ?? 0,
    ...(maps ? { normalMap: configure(maps.normal, repeat, false), roughnessMap: configure(maps.rough, repeat, false) } : {}),
    ...(emissive !== undefined
      ? { emissive: new Color(emissive), emissiveIntensity: options.emissiveIntensity ?? 0.9, emissiveMap: kind === "lava" ? configure(new CanvasTexture(invertCanvas(canvas)), repeat, true) : null }
      : {}),
  });
  return material;
}

/** Lava glows in its cracks: the emissive map is the inverted albedo. */
function invertCanvas(source: HTMLCanvasElement) {
  const canvas = document.createElement("canvas");
  canvas.width = source.width;
  canvas.height = source.height;
  const ctx = canvas.getContext("2d")!;
  ctx.drawImage(source, 0, 0);
  const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
  // Normalise brightness to the texture's own range, then only the darkest ~6% (the cracks) glow.
  let min = 255;
  let max = 0;
  for (let i = 0; i < image.data.length; i += 4) {
    const l = image.data[i] + image.data[i + 1] + image.data[i + 2];
    if (l < min) min = l;
    if (l > max) max = l;
  }
  const range = Math.max(1, max - min);
  for (let i = 0; i < image.data.length; i += 4) {
    const n = (image.data[i] + image.data[i + 1] + image.data[i + 2] - min) / range;
    const glow = n < 0.3 ? Math.pow(1 - n / 0.3, 1.5) * 255 : 0;
    image.data[i] = glow;
    image.data[i + 1] = glow * 0.42;
    image.data[i + 2] = glow * 0.1;
  }
  ctx.putImageData(image, 0, 0);
  return canvas;
}
