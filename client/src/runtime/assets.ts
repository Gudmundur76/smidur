/**
 * Phase 77 — `@amplify/game/assets`: load CC0 library assets (Quaternius, KayKit, Poly Haven) that
 * the build pipeline selected for this game. Every asset is one optimised file (GLB with meshopt
 * geometry + WebP textures, Radiance HDR, or WebP PBR maps) served same-origin by
 * `/api/game-assets/<id>`, which the code frame CSP already allows.
 *
 * All loaders cache per id, auto-scale/ground models and never throw past the returned promise.
 */
import {
  AnimationMixer,
  Box3,
  EquirectangularReflectionMapping,
  Group,
  LoopOnce,
  LoopRepeat,
  MeshStandardMaterial,
  PMREMGenerator,
  Raycaster,
  RepeatWrapping,
  SRGBColorSpace,
  TextureLoader,
  Vector3,
  type AnimationAction,
  type AnimationClip,
  type Mesh,
  type Object3D,
  type Scene,
  type Texture,
  type WebGLRenderer,
} from "three";
import { GLTFLoader, type GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import { DRACOLoader } from "three/examples/jsm/loaders/DRACOLoader.js";
import { HDRLoader } from "three/examples/jsm/loaders/HDRLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { clone as cloneSkinned } from "three/examples/jsm/utils/SkeletonUtils.js";

function hostBase() {
  try {
    return new URL("/", document.baseURI).href;
  } catch {
    return "/";
  }
}

/**
 * Kept as one literal so a static export can point it at Amplify (server/exportStatic.ts rewrites
 * "/api/game-assets/" to "<amplify origin>/api/game-assets/").
 */
const ASSET_ROUTE = "/api/game-assets/";

/** Absolute URL for a library asset (optionally one PBR slot of a texture set). */
export function assetUrl(id: string, slot?: string) {
  const path = `${ASSET_ROUTE}${id}${slot ? `/${slot}` : ""}`;
  try {
    return new URL(path, document.baseURI).href;
  } catch {
    return path;
  }
}

let gltfLoader: GLTFLoader | null = null;
function loader() {
  if (!gltfLoader) {
    const draco = new DRACOLoader();
    draco.setDecoderPath(`${hostBase()}runtime/draco/`);
    draco.setWorkerLimit(2);
    gltfLoader = new GLTFLoader();
    gltfLoader.setDRACOLoader(draco);
    gltfLoader.setMeshoptDecoder(MeshoptDecoder);
  }
  return gltfLoader;
}

const gltfCache = new Map<string, Promise<GLTF>>();
function loadGltf(id: string) {
  let pending = gltfCache.get(id);
  if (!pending) {
    pending = fetch(assetUrl(id), { credentials: "omit" })
      .then(response => {
        if (!response.ok) throw new Error(`asset ${id}: ${response.status}`);
        return response.arrayBuffer();
      })
      .then(buffer => new Promise<GLTF>((resolve, reject) => loader().parse(buffer, "", resolve, reject)));
    pending.catch(() => gltfCache.delete(id));
    gltfCache.set(id, pending);
  }
  return pending;
}

export type AssetOptions = {
  /** Target height in metres (default: keep the authored size). */
  height?: number;
  /** Alternatively scale so the longest side equals this many metres. */
  maxSize?: number;
  castShadow?: boolean;
  receiveShadow?: boolean;
  /** Put the lowest point on y = 0 (default true). */
  ground?: boolean;
};

const box = new Box3();
const size = new Vector3();

/** Scales and grounds an object in place; returns the final size in metres. */
export function fitObject(root: Object3D, options: AssetOptions = {}) {
  root.updateMatrixWorld(true);
  box.setFromObject(root, true);
  box.getSize(size);
  let scale = 1;
  if (options.height && size.y > 1e-4) scale = options.height / size.y;
  else if (options.maxSize) {
    const longest = Math.max(size.x, size.y, size.z);
    if (longest > 1e-4) scale = options.maxSize / longest;
  }
  root.scale.multiplyScalar(scale);
  if (options.ground !== false) {
    root.updateMatrixWorld(true);
    box.setFromObject(root, true);
    root.position.y -= box.min.y;
  }
  return size.clone().multiplyScalar(scale);
}

function applyShadows(root: Object3D, cast: boolean, receive: boolean) {
  root.traverse(object => {
    const mesh = object as Mesh;
    if (!mesh.isMesh) return;
    mesh.castShadow = cast;
    mesh.receiveShadow = receive;
    // Skinned/animated meshes move outside their bind-pose bounds.
    if ((mesh as Mesh & { isSkinnedMesh?: boolean }).isSkinnedMesh) mesh.frustumCulled = false;
  });
}

/**
 * A static library model as a fresh Group (safe to add many times: each call clones the cached
 * source). Wrapped in a pivot group so `position`/`rotation` on the result behave intuitively.
 */
export async function loadAsset(id: string, options: AssetOptions = {}): Promise<Group> {
  const gltf = await loadGltf(id);
  const source = gltf.scene;
  const copy = cloneSkinned(source) as Group;
  applyShadows(copy, options.castShadow ?? true, options.receiveShadow ?? true);
  fitObject(copy, options);
  const pivot = new Group();
  pivot.name = id;
  pivot.add(copy);
  return pivot;
}

/** Strips armature prefixes ("CharacterArmature|Run" → "Run") for friendlier clip names. */
export function clipName(name: string) {
  return name.includes("|") ? name.slice(name.lastIndexOf("|") + 1) : name;
}

export type LoadedCharacter = {
  root: Group;
  mixer: AnimationMixer;
  clips: string[];
  /** Cross-fades to a clip (matched case-insensitively, prefix-free; partial names like "run" work). */
  play(name: string, options?: { fade?: number; loop?: boolean; timeScale?: number }): AnimationAction | null;
  /** Current clip name, or null. */
  current(): string | null;
  update(dt: number): void;
  dispose(): void;
};

function findClip(clips: AnimationClip[], wanted: string) {
  const w = wanted.toLowerCase();
  return (
    clips.find(clip => clipName(clip.name).toLowerCase() === w) ??
    clips.find(clip => clipName(clip.name).toLowerCase().startsWith(w)) ??
    clips.find(clip => clipName(clip.name).toLowerCase().includes(w)) ??
    null
  );
}

/** A rigged, animated library character with a mixer and cross-fading `play()`. */
export async function loadCharacter(id: string, options: AssetOptions = {}): Promise<LoadedCharacter> {
  const gltf = await loadGltf(id);
  const root = await loadAsset(id, { height: 1.8, ...options });
  const mixer = new AnimationMixer(root);
  const clips = gltf.animations;
  let active: AnimationAction | null = null;
  let activeName: string | null = null;
  const character: LoadedCharacter = {
    root,
    mixer,
    clips: clips.map(clip => clipName(clip.name)),
    play(name, playOptions = {}) {
      const clip = findClip(clips, name);
      if (!clip) return null;
      const action = mixer.clipAction(clip);
      const loop = playOptions.loop ?? !/death|die|dead|hit|attack|jump|punch|shoot|throw|cast|roll|slash|swing|kick/i.test(clip.name);
      action.setLoop(loop ? LoopRepeat : LoopOnce, loop ? Infinity : 1);
      action.clampWhenFinished = !loop;
      action.timeScale = playOptions.timeScale ?? 1;
      if (action === active && action.isRunning()) return action;
      action.reset().play();
      if (active && active !== action) active.crossFadeTo(action, playOptions.fade ?? 0.18, false);
      active = action;
      activeName = clipName(clip.name);
      return action;
    },
    current: () => activeName,
    update(dt) {
      mixer.update(Math.min(dt, 0.1));
    },
    dispose() {
      mixer.stopAllAction();
      mixer.uncacheRoot(root);
    },
  };
  const idle = findClip(clips, "idle");
  if (idle) character.play(clipName(idle.name));
  return character;
}

/** Image-based lighting (and optionally the visible sky) from a library HDRI. Call after setPreset(). */
export async function loadEnvironment(
  kit: { renderer: WebGLRenderer; scene: Scene },
  id: string,
  options: { background?: boolean; intensity?: number; backgroundBlurriness?: number; backgroundIntensity?: number } = {},
) {
  const texture = await new HDRLoader().loadAsync(assetUrl(id));
  texture.mapping = EquirectangularReflectionMapping;
  const pmrem = new PMREMGenerator(kit.renderer);
  const target = pmrem.fromEquirectangular(texture);
  pmrem.dispose();
  kit.scene.environment = target.texture;
  if (options.intensity !== undefined) kit.scene.environmentIntensity = options.intensity;
  if (options.background) {
    kit.scene.background = texture;
    kit.scene.backgroundBlurriness = options.backgroundBlurriness ?? 0;
    // Raw Poly Haven skies carry the real sun (HDR values in the thousands); shown at full strength
    // they blow out behind a lit scene, so match the backdrop to the image-based lighting level.
    kit.scene.backgroundIntensity = options.backgroundIntensity ?? Math.min(1, (options.intensity ?? kit.scene.environmentIntensity ?? 1) * 1.2);
  } else {
    texture.dispose();
  }
  return target.texture;
}

const textureLoader = new TextureLoader();
const surfaceCache = new Map<string, Promise<{ map: Texture; normal: Texture; arm: Texture | null }>>();

/** A tiling PBR material (albedo + normal + AO/roughness/metal) from a Poly Haven texture set. */
export async function loadSurfaceSet(
  id: string,
  options: { repeat?: [number, number]; color?: number; normalScale?: number; anisotropy?: number } = {},
) {
  let pending = surfaceCache.get(id);
  if (!pending) {
    pending = Promise.all([
      textureLoader.loadAsync(assetUrl(id, "map")),
      textureLoader.loadAsync(assetUrl(id, "normal")),
      textureLoader.loadAsync(assetUrl(id, "arm")).catch(() => null),
    ]).then(([map, normal, arm]) => {
      map.colorSpace = SRGBColorSpace;
      return { map, normal, arm };
    });
    pending.catch(() => surfaceCache.delete(id));
    surfaceCache.set(id, pending);
  }
  const set = await pending;
  const [rx, ry] = options.repeat ?? [4, 4];
  const prep = (texture: Texture | null) => {
    if (!texture) return null;
    const copy = texture.clone();
    copy.wrapS = copy.wrapT = RepeatWrapping;
    copy.repeat.set(rx, ry);
    copy.anisotropy = options.anisotropy ?? 8;
    copy.needsUpdate = true;
    return copy;
  };
  const arm = prep(set.arm);
  const material = new MeshStandardMaterial({
    map: prep(set.map),
    normalMap: prep(set.normal),
    aoMap: arm,
    roughnessMap: arm,
    metalnessMap: arm,
    roughness: 1,
    metalness: arm ? 1 : 0,
    color: options.color ?? 0xffffff,
  });
  material.normalScale.setScalar(options.normalScale ?? 1);
  return material;
}

/** Drops an object onto the highest hit below it among `targets` (e.g. terrain meshes). */
export async function placeOnGround(object: Object3D, targets: Object3D[], fallbackY = 0) {
  const ray = new Raycaster(new Vector3(object.position.x, 1000, object.position.z), new Vector3(0, -1, 0));
  const hit = ray.intersectObjects(targets, true)[0];
  object.position.y = hit ? hit.point.y : fallbackY;
  return object;
}

/** Loads many assets in parallel with progress (for loading screens); failures resolve to null. */
export async function preloadAssets(ids: string[], onProgress?: (done: number, total: number) => void) {
  let done = 0;
  return Promise.all(
    ids.map(id =>
      loadGltf(id)
        .catch(() => null)
        .finally(() => onProgress?.(++done, ids.length)),
    ),
  );
}
