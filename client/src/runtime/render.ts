/**
 * Phase 67 — `@amplify/game/render`: the graphics core for generated three.js games.
 *
 * Bundled PER APP by server/codegen/compile.ts (never in vendor.js) so it shares the game's single
 * three instance and only games pay the bytes. The model picks a lighting preset and calls
 * `kit.render()`; tone mapping, colour management, sky + image-based lighting, shadows that follow
 * the player, restrained bloom, ambient occlusion, anti-aliasing and adaptive quality are done here
 * instead of being re-invented (badly) in every generated game.
 */
import {
  ACESFilmicToneMapping,
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry as Geometry,
  CircleGeometry,
  CylinderGeometry,
  BoxGeometry,
  DoubleSide,
  Group,
  TorusGeometry,
  LineBasicMaterial,
  LineSegments,
  Points,
  PointsMaterial,
  Color,
  DirectionalLight,
  FogExp2,
  HemisphereLight,
  InstancedMesh,
  LOD,
  MathUtils,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  Object3D,
  PCFShadowMap,
  PMREMGenerator,
  Quaternion,
  SRGBColorSpace,
  Scene,
  Vector2,
  Vector3,
  WebGLRenderer,
  type BufferGeometry,
  type Material,
  type PerspectiveCamera,
  type Texture,
  type WebGLRenderTarget,
} from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { GTAOPass } from "three/examples/jsm/postprocessing/GTAOPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { FXAAPass } from "three/examples/jsm/postprocessing/FXAAPass.js";
import { SMAAPass } from "three/examples/jsm/postprocessing/SMAAPass.js";
import { Sky } from "three/examples/jsm/objects/Sky.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { GLTFLoader, type GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import { DRACOLoader } from "three/examples/jsm/loaders/DRACOLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import {
  PBR_PRESETS,
  createAdaptiveQuality,
  detectInitialTier,
  resolveLightingPreset,
  settingsFor,
  type LightingPreset,
  type LightingPresetName,
  type PbrPresetName,
  type QualitySettings,
  type QualityTier,
} from "../../../shared/renderQuality";

import { WEATHER_SETTINGS, weatherCount, type ViewmodelPose, type WeatherKind } from "../../../shared/motionRig";

export { LIGHTING_PRESET_NAMES, PBR_PRESET_NAMES, QUALITY_TIERS } from "../../../shared/renderQuality";
export { createLocomotion, createSpring, createViewmodelRig } from "../../../shared/motionRig";
export type { Locomotion, ViewmodelPose, ViewmodelRig, WeatherKind } from "../../../shared/motionRig";
export type { LightingPresetName, PbrPresetName, QualityTier } from "../../../shared/renderQuality";
// Phase 76: real surfaces (derived normal/roughness maps, procedural materials) and procedural characters.
export { loadSurface, proceduralSurface, deriveMaps, PROCEDURAL_SURFACES } from "./surfaces";
export type { SurfaceOptions, ProceduralSurface } from "./surfaces";
export { createHumanoid, createQuadruped, createSerpent, createWeapon, humanoidCollider } from "./characters";
export type { CharacterPalette, CharacterState, Humanoid, HumanoidOptions, Quadruped, QuadrupedOptions, Serpent, SerpentOptions, WeaponKind } from "./characters";

export type RenderKitOptions = {
  canvas: HTMLCanvasElement;
  scene: Scene;
  camera: PerspectiveCamera;
  /** Lighting/sky/fog/exposure preset, or overrides on top of one (`{ base: "night", fogDensity: 0.04 }`). */
  preset?: LightingPresetName | (Partial<LightingPreset> & { base?: LightingPresetName });
  /** "auto" (default) starts from the device and adapts to the measured frame time. */
  quality?: QualityTier | "auto";
  /** Half-size (world units) of the shadow box that follows `followShadow()`; default 40. */
  shadowExtent?: number;
  fog?: boolean;
  bloom?: boolean;
  ao?: boolean;
  /** Called after an automatic or manual tier change (e.g. to update a Graphics menu label). */
  onQualityChange?: (tier: QualityTier) => void;
};

function deviceHints() {
  const nav = typeof navigator === "undefined" ? undefined : (navigator as Navigator & { deviceMemory?: number });
  return {
    touch: typeof window !== "undefined" && ("ontouchstart" in window || (nav?.maxTouchPoints ?? 0) > 0),
    width: typeof window === "undefined" ? 1280 : window.innerWidth,
    cores: nav?.hardwareConcurrency,
    memoryGb: nav?.deviceMemory,
  };
}

function sunDirection(preset: LightingPreset) {
  const phi = MathUtils.degToRad(90 - preset.sunElevation);
  const theta = MathUtils.degToRad(preset.sunAzimuth);
  return new Vector3().setFromSphericalCoords(1, phi, theta);
}

/**
 * Creates the renderer + lighting rig + post chain for an existing scene/camera. Call
 * `kit.render()` once per frame (instead of renderer.render) and `kit.dispose()` on unmount.
 */
export function createRenderKit(options: RenderKitOptions) {
  const { canvas, scene, camera } = options;
  const device = deviceHints();
  let preset = resolveLightingPreset(options.preset);
  const extent = options.shadowExtent ?? 40;
  const wantFog = options.fog ?? true;
  const wantBloom = options.bloom ?? true;
  const wantAo = options.ao ?? true;

  const renderer = new WebGLRenderer({ canvas, antialias: false, powerPreference: "high-performance", stencil: false });
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;

  // --- lighting rig -------------------------------------------------------------------------
  const sun = new DirectionalLight(preset.sunColor, preset.sunIntensity);
  sun.castShadow = true;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.03;
  const shadowCam = sun.shadow.camera;
  shadowCam.left = -extent;
  shadowCam.right = extent;
  shadowCam.top = extent;
  shadowCam.bottom = -extent;
  shadowCam.near = 0.5;
  shadowCam.far = extent * 6;
  scene.add(sun, sun.target);
  const hemi = new HemisphereLight(preset.hemiSky, preset.hemiGround, preset.hemiIntensity);
  scene.add(hemi);

  const sky = new Sky();
  sky.name = "amplify-sky";
  sky.frustumCulled = false;
  const pmrem = new PMREMGenerator(renderer);
  let envTarget: WebGLRenderTarget | null = null;
  const sunDir = new Vector3();
  const followPoint = new Vector3();

  const applyPreset = () => {
    sunDir.copy(sunDirection(preset));
    sun.color.setHex(preset.sunColor);
    sun.intensity = preset.sunIntensity;
    hemi.color.setHex(preset.hemiSky);
    hemi.groundColor.setHex(preset.hemiGround);
    hemi.intensity = preset.hemiIntensity;
    renderer.toneMappingExposure = preset.exposure;
    scene.fog = wantFog && preset.fogDensity > 0 ? new FogExp2(preset.fogColor, preset.fogDensity) : null;
    envTarget?.dispose();
    if (preset.sky) {
      const u = sky.material.uniforms;
      u.turbidity.value = preset.turbidity;
      u.rayleigh.value = preset.rayleigh;
      u.mieCoefficient.value = 0.005;
      u.mieDirectionalG.value = 0.8;
      u.sunPosition.value.copy(sunDir);
      if (u.cloudCoverage) u.cloudCoverage.value = preset.cloudCoverage;
      sky.scale.setScalar(Math.max(100, camera.far * 0.9));
      if (!sky.parent) scene.add(sky);
      // Reflections/ambient from the same sky the player sees.
      const envScene = new Scene();
      const envSky = new Sky();
      envSky.material.uniforms = sky.material.uniforms;
      envSky.scale.setScalar(100);
      envScene.add(envSky);
      envTarget = pmrem.fromScene(envScene, 0, 0.1, 1000);
      envSky.geometry.dispose();
      envSky.material.dispose();
      scene.background = null;
    } else {
      if (sky.parent) scene.remove(sky);
      const room = new RoomEnvironment();
      envTarget = pmrem.fromScene(room, 0.04);
      room.traverse(object => {
        const mesh = object as Mesh;
        mesh.geometry?.dispose?.();
        (mesh.material as Material | undefined)?.dispose?.();
      });
      scene.background = new Color(preset.background);
    }
    scene.environment = envTarget.texture;
    scene.environmentIntensity = preset.envIntensity;
    if (bloomPass) {
      bloomPass.strength = preset.bloomStrength;
      bloomPass.radius = preset.bloomRadius;
      bloomPass.threshold = preset.bloomThreshold;
    }
    placeSun();
  };

  const placeSun = () => {
    sun.target.position.copy(followPoint);
    sun.position.copy(followPoint).addScaledVector(sunDir.y > 0.05 ? sunDir : new Vector3(sunDir.x, 0.3, sunDir.z).normalize(), extent * 3);
    sun.target.updateMatrixWorld();
  };

  // --- post chain ---------------------------------------------------------------------------
  const size = new Vector2(1, 1);
  const composer = new EffectComposer(renderer);
  const renderPass = new RenderPass(scene, camera);
  composer.addPass(renderPass);
  const aoPass = new GTAOPass(scene, camera, 1, 1);
  composer.addPass(aoPass);
  let bloomPass: UnrealBloomPass | null = new UnrealBloomPass(new Vector2(1, 1), preset.bloomStrength, preset.bloomRadius, preset.bloomThreshold);
  composer.addPass(bloomPass);
  composer.addPass(new OutputPass());
  const fxaaPass = new FXAAPass();
  composer.addPass(fxaaPass);
  const smaaPass = new SMAAPass();
  composer.addPass(smaaPass);

  let settings: QualitySettings = settingsFor("high", device);
  const applyQuality = (tier: QualityTier) => {
    settings = settingsFor(tier, device);
    const ratio = Math.min(typeof window === "undefined" ? 1 : window.devicePixelRatio || 1, settings.pixelRatioCap);
    renderer.setPixelRatio(ratio);
    composer.setPixelRatio(ratio);
    renderer.shadowMap.enabled = settings.shadows;
    sun.castShadow = settings.shadows;
    if (sun.shadow.mapSize.x !== settings.shadowMapSize) {
      sun.shadow.mapSize.set(settings.shadowMapSize, settings.shadowMapSize);
      sun.shadow.map?.dispose();
      sun.shadow.map = null;
    }
    aoPass.enabled = settings.ao && wantAo;
    if (bloomPass) bloomPass.enabled = settings.bloom && wantBloom;
    fxaaPass.enabled = settings.antialias === "fxaa";
    smaaPass.enabled = settings.antialias === "smaa";
    resize();
  };

  const quality = createAdaptiveQuality({
    initial: options.quality && options.quality !== "auto" ? options.quality : detectInitialTier(device),
    onChange: tier => {
      applyQuality(tier);
      options.onQualityChange?.(tier);
    },
  });
  if (options.quality && options.quality !== "auto") quality.setTier(options.quality);

  const resize = () => {
    const parent = canvas.parentElement;
    const width = Math.max(1, Math.floor(parent?.clientWidth || canvas.clientWidth || window.innerWidth));
    const height = Math.max(1, Math.floor(parent?.clientHeight || canvas.clientHeight || window.innerHeight));
    size.set(width, height);
    renderer.setSize(width, height, false);
    composer.setSize(width, height);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  };
  const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => resize());
  if (observer && canvas.parentElement) observer.observe(canvas.parentElement);
  const onWindowResize = () => resize();
  window.addEventListener("resize", onWindowResize);

  applyPreset();
  applyQuality(quality.tier);

  let lastFrame = 0;
  let disposed = false;

  const kit = {
    renderer,
    composer,
    scene,
    camera,
    sun,
    hemi,
    sky,
    get quality(): QualityTier {
      return quality.tier;
    },
    /** Measured frames per second (updated every ~90 frames). */
    get fps() {
      return quality.fps;
    },
    get preset(): LightingPreset {
      return preset;
    },
    /** Draw one frame. Call last in useGameLoop instead of renderer.render(scene, camera). */
    render() {
      if (disposed) return;
      const now = performance.now();
      if (lastFrame) quality.sample(now - lastFrame);
      lastFrame = now;
      if (sky.parent) sky.position.copy(camera.position);
      if (settings.post) composer.render();
      else renderer.render(scene, camera);
    },
    /** Keep the high-resolution shadow box centred on the player (call each frame with its position). */
    followShadow(position: { x: number; y: number; z: number }) {
      // Snap to shadow texels so moving shadows do not shimmer.
      const texel = (extent * 2) / settings.shadowMapSize;
      followPoint.set(Math.round(position.x / texel) * texel, position.y, Math.round(position.z / texel) * texel);
      placeSun();
    },
    /** "auto" resumes adaptive quality; a tier fixes it (Graphics menu: Auto / Low / Medium / High). */
    setQuality(tier: QualityTier | "auto") {
      quality.setTier(tier);
      if (tier !== "auto") applyQuality(tier);
    },
    /** Switch the lighting mood at runtime (e.g. "night" for a boss phase). */
    setPreset(next: LightingPresetName | (Partial<LightingPreset> & { base?: LightingPresetName })) {
      preset = resolveLightingPreset(next);
      applyPreset();
    },
    /** Marks every mesh under `root` as a shadow caster/receiver (call after building or loading). */
    enableShadows(root: Object3D, cast = true, receive = true) {
      root.traverse(object => {
        const mesh = object as Mesh;
        if (!mesh.isMesh) return;
        mesh.castShadow = cast;
        mesh.receiveShadow = receive;
      });
    },
    /** Applies the tier's anisotropic filtering to a ground/wall texture (sharper at grazing angles). */
    sharpen(texture: Texture) {
      texture.anisotropy = Math.min(settings.anisotropy, renderer.capabilities.getMaxAnisotropy());
      texture.needsUpdate = true;
      return texture;
    },
    resize,
    dispose() {
      if (disposed) return;
      disposed = true;
      observer?.disconnect();
      window.removeEventListener("resize", onWindowResize);
      scene.remove(sun, sun.target, hemi, sky);
      sky.geometry.dispose();
      sky.material.dispose();
      envTarget?.dispose();
      pmrem.dispose();
      aoPass.dispose();
      bloomPass?.dispose();
      bloomPass = null;
      fxaaPass.dispose();
      smaaPass.dispose();
      composer.dispose();
      sun.shadow.map?.dispose();
      renderer.dispose();
    },
  };
  return kit;
}
export type RenderKit = ReturnType<typeof createRenderKit>;

// --- performance helpers ----------------------------------------------------------------------

export type InstanceTransform = { x: number; y: number; z: number; rotationY?: number; scale?: number | { x: number; y: number; z: number } };

/**
 * Many copies of one mesh (crates, containers, rocks, trees, debris) in ONE draw call.
 * 500 separate meshes ≈ 500 draw calls; one InstancedMesh ≈ 1.
 */
export function scatterInstances(geometry: BufferGeometry, material: Material, transforms: InstanceTransform[], options: { castShadow?: boolean; receiveShadow?: boolean } = {}) {
  const mesh = new InstancedMesh(geometry, material, Math.max(1, transforms.length));
  const matrix = new Matrix4();
  const position = new Vector3();
  const rotation = new Quaternion();
  const scale = new Vector3();
  const up = new Vector3(0, 1, 0);
  transforms.forEach((t, index) => {
    position.set(t.x, t.y, t.z);
    rotation.setFromAxisAngle(up, t.rotationY ?? 0);
    if (typeof t.scale === "number") scale.setScalar(t.scale);
    else if (t.scale) scale.set(t.scale.x, t.scale.y, t.scale.z);
    else scale.setScalar(1);
    matrix.compose(position, rotation, scale);
    mesh.setMatrixAt(index, matrix);
  });
  mesh.count = transforms.length;
  mesh.instanceMatrix.needsUpdate = true;
  mesh.computeBoundingSphere();
  mesh.castShadow = options.castShadow ?? true;
  mesh.receiveShadow = options.receiveShadow ?? true;
  return mesh;
}

/** Distance-based detail: `makeLOD([[detailed, 0], [simple, 30], [boxProxy, 80]])`. */
export function makeLOD(levels: Array<[Object3D, number]>) {
  const lod = new LOD();
  for (const [object, distance] of levels) lod.addLevel(object, distance);
  return lod;
}

/** PBR material from a physically plausible preset, with optional overrides (`{ color: 0x335577 }`). */
export function pbr(kind: PbrPresetName, overrides: ConstructorParameters<typeof MeshStandardMaterial>[0] = {}) {
  const base = PBR_PRESETS[kind] ?? PBR_PRESETS.concrete;
  return new MeshStandardMaterial({ ...base, ...overrides });
}

// --- compressed model loading -----------------------------------------------------------------

let dracoLoader: DRACOLoader | null = null;
function runtimeBase() {
  try {
    return new URL("/runtime/", document.baseURI).href;
  } catch {
    return "/runtime/";
  }
}

/**
 * GLB loader with Draco + Meshopt decompression (AI-generated and gltfpack'd models are usually
 * compressed). Fetches without credentials — the sandboxed frame rejects credentialed requests —
 * and caches per URL; clone the returned scene (SkeletonUtils.clone for rigged models).
 */
export function createModelLoader() {
  if (!dracoLoader) {
    dracoLoader = new DRACOLoader();
    dracoLoader.setDecoderPath(`${runtimeBase()}draco/`);
    dracoLoader.setWorkerLimit(2);
  }
  const loader = new GLTFLoader();
  loader.setDRACOLoader(dracoLoader);
  loader.setMeshoptDecoder(MeshoptDecoder);
  const cache = new Map<string, Promise<GLTF>>();
  return {
    load(url: string): Promise<GLTF> {
      let pending = cache.get(url);
      if (!pending) {
        pending = fetch(url, { credentials: "omit" })
          .then(response => {
            if (!response.ok) throw new Error(`model ${response.status}`);
            return response.arrayBuffer();
          })
          .then(buffer => new Promise<GLTF>((resolve, reject) => loader.parse(buffer, "", resolve, reject)));
        pending.catch(() => cache.delete(url));
        cache.set(url, pending);
      }
      return pending;
    },
  };
}

// --- Phase 68: first-person viewmodel, weather and puddles -------------------------------------

type Vec3Like = { x: number; y: number; z: number };

/**
 * Applies a createViewmodelRig() pose to the weapon group (a child of the camera):
 * position blends hip → aim (sights centred on screen), plus bob/sway/recoil offsets; the camera
 * FOV follows the aim zoom. Call every frame after rig.update().
 */
export function applyViewmodel(weapon: Object3D, pose: ViewmodelPose, offsets: { hip: Vec3Like; aim: Vec3Like }, camera?: PerspectiveCamera) {
  const t = pose.aim;
  weapon.position.set(
    offsets.hip.x + (offsets.aim.x - offsets.hip.x) * t + pose.x,
    offsets.hip.y + (offsets.aim.y - offsets.hip.y) * t + pose.y,
    offsets.hip.z + (offsets.aim.z - offsets.hip.z) * t + pose.z
  );
  weapon.rotation.set(pose.pitch, pose.yaw, pose.roll);
  if (camera && Math.abs(camera.fov - pose.fov) > 0.01) {
    camera.fov = pose.fov;
    camera.updateProjectionMatrix();
  }
}

export type WeatherOptions = {
  kind?: WeatherKind;
  /** 0–1.5 multiplier on the particle budget. */
  intensity?: number;
  /** Horizontal wind in m/s. */
  wind?: { x: number; z: number };
  /** Half-size of the particle box around the camera (metres). */
  radius?: number;
};

/**
 * Rain / drizzle / snow that follows the camera (one draw call, budget scaled by the kit's
 * quality tier) plus optional lightning flashes. Call weather.update(dt) every frame.
 */
export function createWeather(kit: RenderKit, options: WeatherOptions = {}) {
  let kind: WeatherKind = options.kind ?? "drizzle";
  const radius = options.radius ?? 22;
  const height = radius;
  const wind = { x: options.wind?.x ?? 0.6, z: options.wind?.z ?? 0.2 };
  const intensity = options.intensity ?? 1;
  const maxDrops = Math.max(...(["rain", "drizzle", "snow"] as const).map(k => weatherCount(k, "high", 1.5)));
  const drops = new Float32Array(maxDrops * 3);
  const linePositions = new Float32Array(maxDrops * 6);
  const pointPositions = new Float32Array(maxDrops * 3);
  const seed = (i: number, center: Vec3Like) => {
    drops[i * 3] = center.x + (Math.random() * 2 - 1) * radius;
    drops[i * 3 + 1] = center.y + Math.random() * height;
    drops[i * 3 + 2] = center.z + (Math.random() * 2 - 1) * radius;
  };
  for (let i = 0; i < maxDrops; i += 1) seed(i, kit.camera.position);

  const lineGeometry = new Geometry();
  lineGeometry.setAttribute("position", new BufferAttribute(linePositions, 3));
  const lineMaterial = new LineBasicMaterial({ color: 0xc9d6e2, transparent: true, opacity: 0.3, depthWrite: false, fog: true });
  const lines = new LineSegments(lineGeometry, lineMaterial);
  const pointGeometry = new Geometry();
  pointGeometry.setAttribute("position", new BufferAttribute(pointPositions, 3));
  const pointMaterial = new PointsMaterial({ color: 0xffffff, size: 0.07, transparent: true, opacity: 0.8, depthWrite: false, fog: true });
  const points = new Points(pointGeometry, pointMaterial);
  for (const object of [lines, points]) {
    object.frustumCulled = false;
    object.renderOrder = 10;
    kit.scene.add(object);
  }
  let flash = 0;
  const baseHemi = () => kit.preset.hemiIntensity;

  const weather = {
    get kind() {
      return kind;
    },
    set(next: WeatherKind) {
      kind = next;
    },
    /** Lightning: a short sky-light spike (pair it with a thunder sfx a beat later). */
    lightning(strength = 1) {
      flash = Math.max(flash, 1.2 * strength);
    },
    update(dt: number) {
      const step = Math.max(0, Math.min(dt, 0.1));
      if (flash > 0) {
        flash = Math.max(0, flash - step * 4);
        kit.hemi.intensity = baseHemi() + flash * 3 * Math.abs(Math.sin(flash * 18));
      } else if (kit.hemi.intensity !== baseHemi()) {
        kit.hemi.intensity = baseHemi();
      }
      lines.visible = kind === "rain" || kind === "drizzle";
      points.visible = kind === "snow";
      if (kind === "none") return;
      const settings = WEATHER_SETTINGS[kind];
      const count = Math.min(maxDrops, weatherCount(kind, kit.quality, intensity));
      const cam = kit.camera.position;
      const fall = settings.fallSpeed * step;
      const t = performance.now() / 1000;
      for (let i = 0; i < count; i += 1) {
        const o = i * 3;
        const sway = kind === "snow" ? Math.sin(t * 1.3 + i) * settings.drift : 0;
        drops[o] += (wind.x + sway) * step;
        drops[o + 1] -= fall;
        drops[o + 2] += (wind.z + (kind === "snow" ? Math.cos(t + i * 0.7) * settings.drift : 0)) * step;
        if (drops[o + 1] < cam.y - 2 || Math.abs(drops[o] - cam.x) > radius || Math.abs(drops[o + 2] - cam.z) > radius) {
          seed(i, cam);
          drops[o + 1] = cam.y + height * (0.4 + Math.random() * 0.6);
        }
      }
      if (lines.visible) {
        const len = settings.length;
        const k = len / settings.fallSpeed;
        for (let i = 0; i < count; i += 1) {
          const o = i * 3;
          const l = i * 6;
          linePositions[l] = drops[o];
          linePositions[l + 1] = drops[o + 1];
          linePositions[l + 2] = drops[o + 2];
          linePositions[l + 3] = drops[o] - wind.x * k;
          linePositions[l + 4] = drops[o + 1] + len;
          linePositions[l + 5] = drops[o + 2] - wind.z * k;
        }
        lineMaterial.opacity = settings.opacity;
        lineGeometry.setDrawRange(0, count * 2);
        lineGeometry.attributes.position.needsUpdate = true;
      } else {
        pointPositions.set(drops.subarray(0, count * 3));
        pointMaterial.size = settings.width * 1.4;
        pointGeometry.setDrawRange(0, count);
        pointGeometry.attributes.position.needsUpdate = true;
      }
    },
    dispose() {
      kit.scene.remove(lines, points);
      lineGeometry.dispose();
      lineMaterial.dispose();
      pointGeometry.dispose();
      pointMaterial.dispose();
      kit.hemi.intensity = baseHemi();
    },
  };
  return weather;
}
export type Weather = ReturnType<typeof createWeather>;

/**
 * Reflective puddles on flat ground (one draw call). Irregular ovals that mirror the sky/IBL —
 * pair with pbr("wet-concrete") ground for the wet-night look without screen-space reflections.
 */
export function createPuddles(spots: Array<{ x: number; z: number; radius?: number }>, options: { y?: number; color?: number } = {}) {
  const geometry = new CircleGeometry(1, 28);
  geometry.rotateX(-Math.PI / 2);
  const material = new MeshStandardMaterial({
    color: options.color ?? 0x15171a,
    roughness: 0.04,
    metalness: 0,
    envMapIntensity: 1.7,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const mesh = scatterInstances(
    geometry,
    material,
    spots.map((spot, index) => {
      const r = spot.radius ?? 1.5;
      const stretch = 0.6 + ((index * 0.618) % 1) * 0.8;
      return { x: spot.x, y: options.y ?? 0.012, z: spot.z, rotationY: index * 1.7, scale: { x: r * stretch, y: 1, z: r / stretch } };
    }),
    { castShadow: false, receiveShadow: true }
  );
  mesh.renderOrder = 1;
  return mesh;
}

/** Soft additive glow sprite-like disc for lamps / muzzle flashes (bloom does the rest). */
export function glowMaterial(color = 0xffb066, opacity = 0.9) {
  return new MeshStandardMaterial({ color: 0x000000, emissive: color, emissiveIntensity: 4, transparent: true, opacity, blending: AdditiveBlending, depthWrite: false });
}

// --- Phase 68: real optics -----------------------------------------------------------------------

export type Sight = {
  /** Mount this on the weapon (weapon.add(sight.group); sight.group.position.set(...)). */
  group: Group;
  /** Height of the sight line above the sight's own origin. */
  sightHeight: number;
  /** Distance the eye sits behind the rear of the sight when aimed. */
  eyeRelief: number;
  /** Sight-local z of its rear end (the eye side, +z towards the camera). */
  rear: number;
};

/**
 * See-through red-dot optic: an open tube (no solid caps), a faint tinted lens and an emissive dot
 * on the bore axis. Looking down the tube (ADS) puts the dot exactly on screen centre.
 */
export function createRedDotSight(options: { radius?: number; length?: number; color?: number; dotColor?: number } = {}): Sight {
  const radius = options.radius ?? 0.022;
  const length = options.length ?? 0.075;
  const group = new Group();
  const body = pbr("metal", { color: options.color ?? 0x1b1d20, roughness: 0.45 });
  const tube = new Mesh(new CylinderGeometry(radius, radius, length, 24, 1, true), body);
  (tube.material as MeshStandardMaterial).side = DoubleSide;
  tube.rotation.x = Math.PI / 2;
  tube.position.y = radius + 0.012;
  const rim = new Mesh(new TorusGeometry(radius, 0.003, 8, 24), body);
  rim.position.set(0, tube.position.y, -length / 2);
  const rimBack = rim.clone();
  rimBack.position.z = length / 2;
  const base = new Mesh(new BoxGeometry(radius * 1.4, 0.012, length * 0.8), body);
  base.position.y = 0.006;
  const lens = new Mesh(
    new CircleGeometry(radius * 0.96, 24),
    new MeshStandardMaterial({ color: 0x6fa8ff, transparent: true, opacity: 0.12, roughness: 0.05, metalness: 0.2, depthWrite: false, side: DoubleSide })
  );
  lens.position.set(0, tube.position.y, -length / 2 + 0.002);
  const dot = new Mesh(new CircleGeometry(0.0013, 12), new MeshStandardMaterial({ color: 0x000000, emissive: options.dotColor ?? 0xff1a1a, emissiveIntensity: 8, side: DoubleSide }));
  dot.position.set(0, tube.position.y, -length / 2 + 0.001);
  group.add(tube, rim, rimBack, base, lens, dot);
  group.name = "red-dot-sight";
  return { group, sightHeight: tube.position.y, eyeRelief: 0.16, rear: length / 2 };
}

/** Aligned iron sights (rear notch + front post) separated by `sightRadius` along the barrel. */
export function createIronSights(options: { sightRadius?: number; height?: number; color?: number; beadColor?: number } = {}): Sight {
  const sightRadius = options.sightRadius ?? 0.32;
  const height = options.height ?? 0.022;
  const group = new Group();
  const steel = pbr("metal", { color: options.color ?? 0x202326, roughness: 0.5 });
  const notchGap = 0.008;
  for (const side of [-1, 1]) {
    const ear = new Mesh(new BoxGeometry(0.008, height, 0.008), steel);
    ear.position.set(side * (notchGap / 2 + 0.004), height / 2, sightRadius / 2);
    group.add(ear);
  }
  const rearBase = new Mesh(new BoxGeometry(notchGap + 0.016, height * 0.45, 0.008), steel);
  rearBase.position.set(0, height * 0.225, sightRadius / 2);
  const post = new Mesh(new BoxGeometry(0.004, height * 0.9, 0.004), steel);
  post.position.set(0, height * 0.45, -sightRadius / 2);
  const bead = new Mesh(new CylinderGeometry(0.0025, 0.0025, 0.003, 10), new MeshStandardMaterial({ color: 0x000000, emissive: options.beadColor ?? 0x9dff6a, emissiveIntensity: 3 }));
  bead.rotation.x = Math.PI / 2;
  bead.position.set(0, height * 0.9, -sightRadius / 2);
  group.add(rearBase, post, bead);
  group.name = "iron-sights";
  // The sight line runs over the rear-notch floor to the bead top.
  return { group, sightHeight: height * 0.9, eyeRelief: 0.14, rear: sightRadius / 2 };
}

/**
 * The `aim` offset for applyViewmodel(): places the weapon so the sight line of a sight mounted at
 * `mount` (weapon-local position) lies on the camera axis — the dot/bead lands on screen centre.
 */
export function aimOffsetFor(sight: Sight, mount: Vec3Like, extraRelief = 0): Vec3Like {
  return { x: -mount.x, y: -(mount.y + sight.sightHeight), z: -(sight.eyeRelief + extraRelief) - (mount.z + sight.rear) };
}
// Phase 77: CC0 asset library loaders (also importable as "@amplify/game/assets").
export { assetUrl, clipName, fitObject, loadAsset, loadCharacter, loadEnvironment, loadSurfaceSet, placeOnGround, preloadAssets } from "./assets";
export type { AssetOptions, LoadedCharacter } from "./assets";
