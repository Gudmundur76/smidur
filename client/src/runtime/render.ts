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

export { LIGHTING_PRESET_NAMES, PBR_PRESET_NAMES, QUALITY_TIERS } from "../../../shared/renderQuality";
export type { LightingPresetName, PbrPresetName, QualityTier } from "../../../shared/renderQuality";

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
