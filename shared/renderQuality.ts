/**
 * Phase 67 — graphics core: quality tiers, lighting presets and the adaptive quality controller.
 *
 * Pure data + logic (no three.js) so it is unit-testable and shared by the per-app render kit
 * (`@amplify/game/render`, client/src/runtime/render.ts) and the codegen prompt.
 */

export const QUALITY_TIERS = ["low", "medium", "high"] as const;
export type QualityTier = (typeof QUALITY_TIERS)[number];

export type QualitySettings = {
  /** Upper bound for renderer pixel ratio (multiplied by nothing; min(devicePixelRatio, cap)). */
  pixelRatioCap: number;
  shadows: boolean;
  shadowMapSize: number;
  /** Post-processing composer (bloom/AO/AA). Low renders straight to screen with tone mapping. */
  post: boolean;
  bloom: boolean;
  ao: boolean;
  antialias: "none" | "fxaa" | "smaa";
  anisotropy: number;
};

export const QUALITY_SETTINGS: Record<QualityTier, QualitySettings> = {
  low: { pixelRatioCap: 1, shadows: true, shadowMapSize: 1024, post: false, bloom: false, ao: false, antialias: "none", anisotropy: 1 },
  medium: { pixelRatioCap: 1.25, shadows: true, shadowMapSize: 2048, post: true, bloom: true, ao: false, antialias: "fxaa", anisotropy: 4 },
  high: { pixelRatioCap: 1.75, shadows: true, shadowMapSize: 2048, post: true, bloom: true, ao: true, antialias: "smaa", anisotropy: 8 },
};

export type DeviceHints = { touch: boolean; width: number; cores?: number; memoryGb?: number };

/** Starting tier before any frame is measured: phones start medium/low, desktops high. */
export function detectInitialTier(device: DeviceHints): QualityTier {
  const cores = device.cores ?? 4;
  const mobile = device.touch && device.width < 1100;
  if (mobile) return cores >= 6 && (device.memoryGb ?? 4) >= 4 ? "medium" : "low";
  if (cores <= 2 || (device.memoryGb ?? 8) < 4) return "medium";
  return "high";
}

/** Mobile GPUs never get screen-space AO, whatever the tier (it costs more than it shows). */
export function settingsFor(tier: QualityTier, device: Pick<DeviceHints, "touch">): QualitySettings {
  const base = QUALITY_SETTINGS[tier];
  return device.touch ? { ...base, ao: false } : base;
}

export type AdaptiveQualityOptions = {
  initial: QualityTier;
  min?: QualityTier;
  max?: QualityTier;
  /** Average frame time (ms) above which the tier drops. Default 24 ms (~42 fps). */
  downMs?: number;
  /** Average frame time (ms) below which the tier may rise. Default 12.5 ms (~80 fps). */
  upMs?: number;
  /** Frames per measurement window. */
  windowFrames?: number;
  onChange?: (tier: QualityTier, previous: QualityTier) => void;
};

/**
 * Frame-time driven tier controller. Drops quickly (one slow window), rises slowly (three fast
 * windows) and never rises within 10 s of a drop, so it settles instead of oscillating.
 * Samples over 250 ms (tab switches, GC hitches, asset uploads) are ignored.
 */
export function createAdaptiveQuality(options: AdaptiveQualityOptions) {
  const min = QUALITY_TIERS.indexOf(options.min ?? "low");
  const max = QUALITY_TIERS.indexOf(options.max ?? "high");
  const downMs = options.downMs ?? 24;
  const upMs = options.upMs ?? 12.5;
  const windowFrames = options.windowFrames ?? 90;
  let index = Math.min(max, Math.max(min, QUALITY_TIERS.indexOf(options.initial)));
  let sum = 0;
  let count = 0;
  let fastWindows = 0;
  let elapsedMs = 0;
  let lastDropAt = -Infinity;
  let enabled = true;
  let lastAverage = 0;

  const set = (next: number) => {
    if (next === index) return;
    const previous = QUALITY_TIERS[index];
    index = next;
    options.onChange?.(QUALITY_TIERS[index], previous);
  };

  return {
    get tier(): QualityTier {
      return QUALITY_TIERS[index];
    },
    /** Average frame time of the last completed window (ms); 0 before the first window. */
    get averageMs() {
      return lastAverage;
    },
    get fps() {
      return lastAverage > 0 ? Math.round(1000 / lastAverage) : 0;
    },
    get enabled() {
      return enabled;
    },
    /** Manual choice from a Graphics menu: fixes the tier and stops adapting ("auto" resumes). */
    setTier(tier: QualityTier | "auto") {
      if (tier === "auto") {
        enabled = true;
        return;
      }
      enabled = false;
      set(QUALITY_TIERS.indexOf(tier));
    },
    sample(frameMs: number) {
      if (!Number.isFinite(frameMs) || frameMs <= 0 || frameMs > 250) return;
      elapsedMs += frameMs;
      sum += frameMs;
      count += 1;
      if (count < windowFrames) return;
      lastAverage = sum / count;
      sum = 0;
      count = 0;
      if (!enabled) return;
      if (lastAverage > downMs && index > min) {
        fastWindows = 0;
        lastDropAt = elapsedMs;
        set(index - 1);
      } else if (lastAverage < upMs && index < max) {
        fastWindows += 1;
        if (fastWindows >= 3 && elapsedMs - lastDropAt > 10_000) {
          fastWindows = 0;
          set(index + 1);
        }
      } else {
        fastWindows = 0;
      }
    },
  };
}
export type AdaptiveQuality = ReturnType<typeof createAdaptiveQuality>;

export const LIGHTING_PRESET_NAMES = ["sunset", "noon", "overcast", "night", "studio", "mist", "aurora", "ember"] as const;
export type LightingPresetName = (typeof LIGHTING_PRESET_NAMES)[number];

export type LightingPreset = {
  /** Physical sky dome (three Sky shader) — false uses `background` + RoomEnvironment reflections. */
  sky: boolean;
  /** Degrees above the horizon / compass degrees. */
  sunElevation: number;
  sunAzimuth: number;
  sunColor: number;
  sunIntensity: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  background: number;
  fogColor: number;
  fogDensity: number;
  exposure: number;
  /** Image-based lighting strength (scene.environmentIntensity). */
  envIntensity: number;
  turbidity: number;
  rayleigh: number;
  cloudCoverage: number;
  /** Restrained by default: only genuinely bright pixels (muzzle flash, emissives) bloom. */
  bloomStrength: number;
  bloomRadius: number;
  bloomThreshold: number;
};

export const LIGHTING_PRESETS: Record<LightingPresetName, LightingPreset> = {
  sunset: {
    sky: true, sunElevation: 4, sunAzimuth: 250, sunColor: 0xffb47a, sunIntensity: 2.6,
    hemiSky: 0xffc9a0, hemiGround: 0x2a2230, hemiIntensity: 0.55, background: 0x3a2c3a,
    fogColor: 0x7a6170, fogDensity: 0.011, exposure: 0.85, envIntensity: 0.7,
    turbidity: 8, rayleigh: 2.6, cloudCoverage: 0.45, bloomStrength: 0.32, bloomRadius: 0.4, bloomThreshold: 0.88,
  },
  noon: {
    sky: true, sunElevation: 58, sunAzimuth: 160, sunColor: 0xfff6ea, sunIntensity: 3.0,
    hemiSky: 0xbfd8ff, hemiGround: 0x3a3a30, hemiIntensity: 0.6, background: 0x9cc0e6,
    fogColor: 0xa9c3dd, fogDensity: 0.006, exposure: 1.0, envIntensity: 0.9,
    turbidity: 2.5, rayleigh: 1, cloudCoverage: 0.3, bloomStrength: 0.18, bloomRadius: 0.35, bloomThreshold: 0.93,
  },
  overcast: {
    sky: true, sunElevation: 35, sunAzimuth: 200, sunColor: 0xdfe6ee, sunIntensity: 1.2,
    hemiSky: 0xc8d0d8, hemiGround: 0x404448, hemiIntensity: 1.0, background: 0x8e979f,
    fogColor: 0x9aa3ab, fogDensity: 0.02, exposure: 1.05, envIntensity: 1.0,
    turbidity: 12, rayleigh: 0.4, cloudCoverage: 0.85, bloomStrength: 0.14, bloomRadius: 0.3, bloomThreshold: 0.94,
  },
  night: {
    sky: false, sunElevation: 38, sunAzimuth: 120, sunColor: 0x8fa8ff, sunIntensity: 0.6,
    hemiSky: 0x223355, hemiGround: 0x0a0a12, hemiIntensity: 0.35, background: 0x070a14,
    fogColor: 0x0b1020, fogDensity: 0.024, exposure: 1.1, envIntensity: 0.22,
    turbidity: 0, rayleigh: 0, cloudCoverage: 0, bloomStrength: 0.55, bloomRadius: 0.5, bloomThreshold: 0.72,
  },
  studio: {
    sky: false, sunElevation: 50, sunAzimuth: 135, sunColor: 0xffffff, sunIntensity: 2.0,
    hemiSky: 0xffffff, hemiGround: 0x202024, hemiIntensity: 0.4, background: 0x0d0f12,
    fogColor: 0x0d0f12, fogDensity: 0, exposure: 1.0, envIntensity: 0.8,
    turbidity: 0, rayleigh: 0, cloudCoverage: 0, bloomStrength: 0.22, bloomRadius: 0.35, bloomThreshold: 0.9,
  },
  /** Phase 76: dark swamp/underworld — dense low fog, cold moonlight, glowing emissives carry the scene. */
  mist: {
    sky: false, sunElevation: 30, sunAzimuth: 210, sunColor: 0xb4d0d8, sunIntensity: 1.3,
    hemiSky: 0x5a7e70, hemiGround: 0x0e1410, hemiIntensity: 0.85, background: 0x1c2e28,
    fogColor: 0x24382f, fogDensity: 0.032, exposure: 1.25, envIntensity: 0.45,
    turbidity: 0, rayleigh: 0, cloudCoverage: 0, bloomStrength: 0.6, bloomRadius: 0.55, bloomThreshold: 0.7,
  },
  /** Phase 76: polar night — teal/green sky glow, crisp blue moonlight on snow. */
  aurora: {
    sky: false, sunElevation: 25, sunAzimuth: 140, sunColor: 0xc4dcff, sunIntensity: 1.4,
    hemiSky: 0x4a8a84, hemiGround: 0x141c26, hemiIntensity: 0.8, background: 0x0f2a36,
    fogColor: 0x1c3a48, fogDensity: 0.016, exposure: 1.2, envIntensity: 0.5,
    turbidity: 0, rayleigh: 0, cloudCoverage: 0, bloomStrength: 0.5, bloomRadius: 0.5, bloomThreshold: 0.74,
  },
  /** Phase 76: burning world — low warm key light, smoky orange fog, embers bloom. */
  ember: {
    sky: false, sunElevation: 14, sunAzimuth: 260, sunColor: 0xff9a5a, sunIntensity: 2.2,
    hemiSky: 0x8a4428, hemiGround: 0x180a06, hemiIntensity: 0.7, background: 0x2e130a,
    fogColor: 0x44200f, fogDensity: 0.022, exposure: 1.1, envIntensity: 0.5,
    turbidity: 0, rayleigh: 0, cloudCoverage: 0, bloomStrength: 0.55, bloomRadius: 0.5, bloomThreshold: 0.72,
  },
};

export function resolveLightingPreset(preset: LightingPresetName | (Partial<LightingPreset> & { base?: LightingPresetName }) | undefined): LightingPreset {
  if (!preset) return LIGHTING_PRESETS.sunset;
  if (typeof preset === "string") return LIGHTING_PRESETS[preset] ?? LIGHTING_PRESETS.sunset;
  const { base, ...overrides } = preset;
  return { ...LIGHTING_PRESETS[base ?? "sunset"], ...overrides };
}

/** Physically plausible PBR starting points; games tint/override per mesh. */
export const PBR_PRESET_NAMES = ["concrete", "wet-concrete", "asphalt", "metal", "painted-metal", "rust", "rubber", "plastic", "wood", "glass", "fabric"] as const;
export type PbrPresetName = (typeof PBR_PRESET_NAMES)[number];
export const PBR_PRESETS: Record<PbrPresetName, { color: number; roughness: number; metalness: number; envMapIntensity?: number; transparent?: boolean; opacity?: number }> = {
  concrete: { color: 0x8a8782, roughness: 0.92, metalness: 0 },
  "wet-concrete": { color: 0x5d5b58, roughness: 0.28, metalness: 0, envMapIntensity: 1.3 },
  asphalt: { color: 0x2c2d2f, roughness: 0.85, metalness: 0 },
  metal: { color: 0xb8bcc2, roughness: 0.32, metalness: 1 },
  "painted-metal": { color: 0x9c3b2e, roughness: 0.55, metalness: 0.35 },
  rust: { color: 0x7a3f22, roughness: 0.9, metalness: 0.45 },
  rubber: { color: 0x1c1c1e, roughness: 0.95, metalness: 0 },
  plastic: { color: 0xd9d9d6, roughness: 0.45, metalness: 0 },
  wood: { color: 0x7b5634, roughness: 0.78, metalness: 0 },
  glass: { color: 0xcfe3ee, roughness: 0.05, metalness: 0, transparent: true, opacity: 0.35, envMapIntensity: 1.5 },
  fabric: { color: 0x4a5040, roughness: 1, metalness: 0 },
};
