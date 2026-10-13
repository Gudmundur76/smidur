/**
 * Phase 77 — CC0 game asset library builder.
 *
 * Packs Quaternius, KayKit and Poly Haven assets into single optimised GLB files (meshopt geometry,
 * 1k WebP textures), measures them (bounds, triangles, animation clips, skinning), uploads each one
 * to project storage once and writes the compact catalogue `shared/gameAssetCatalog.json` that the
 * build pipeline selects from and `/api/game-assets/*` serves.
 *
 * Run (needs storage env):  npx tsx scripts/build-game-assets.ts [--limit N] [--only q|kk|ph|hdri|tex]
 * Sources must be cloned under /tmp/assets (see plan.md Phase 77). Results are cached in
 * .bench-tmp/p77/asset-cache.json so reruns only process new items.
 */
import { Logger, NodeIO, type Document } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { dedup, getBounds, meshopt, prune, resample, textureCompress } from "@gltf-transform/functions";
import { MeshoptDecoder, MeshoptEncoder } from "meshoptimizer";
import sharp from "sharp";
import draco3d from "draco3d";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import { storagePut } from "../server/storage";
import type { GameAsset, GameAssetCatalog } from "../shared/gameAssets";

const ROOT = "/tmp/assets";
const CACHE_PATH = join(process.cwd(), ".bench-tmp/p77/asset-cache.json");
const OUT_PATH = join(process.cwd(), "shared/gameAssetCatalog.json");
const args = process.argv.slice(2);
const limit = Number(args[args.indexOf("--limit") + 1]) || Infinity;
const only = args.includes("--only") ? args[args.indexOf("--only") + 1] : null;

type Job = { id: string; run: () => Promise<GameAsset | null> };

const cache: Record<string, GameAsset> = existsSync(CACHE_PATH) ? JSON.parse(readFileSync(CACHE_PATH, "utf8")) : {};
let dirty = 0;
function saveCache() {
  mkdirSync(dirname(CACHE_PATH), { recursive: true });
  writeFileSync(CACHE_PATH, JSON.stringify(cache));
  dirty = 0;
}

function slug(value: string) {
  return value
    .replace(/\.gltf\.glb$|\.glb$|\.gltf$/i, "")
    .replace(/([a-z])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}
function words(value: string) {
  return slug(value)
    .split("_")
    .filter(word => word.length > 1 && !/^\d+$/.test(word) && !["pack", "gltf", "glb", "kaykit", "bits"].includes(word));
}
const round = (n: number, d = 2) => Math.round(n * 10 ** d) / 10 ** d;

let io: NodeIO;
async function getIo() {
  if (!io) {
    await MeshoptEncoder.ready;
    await MeshoptDecoder.ready;
    io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
      "meshopt.encoder": MeshoptEncoder,
      "meshopt.decoder": MeshoptDecoder,
      "draco3d.decoder": await draco3d.createDecoderModule(),
    });
  }
  return io;
}

/** Optimise, measure and pack a glTF document into GLB bytes plus metadata. */
async function packDocument(doc: Document) {
  doc.setLogger(new Logger(Logger.Verbosity.WARN));
  // Decoded Draco geometry is re-packed with meshopt; drop the source extension so writing needs no encoder.
  for (const extension of doc.getRoot().listExtensionsUsed()) {
    if (extension.extensionName === "KHR_draco_mesh_compression") extension.dispose();
  }
  const root = doc.getRoot();
  const animations = root.listAnimations().map(animation => {
    let duration = 0;
    for (const sampler of animation.listSamplers()) {
      const input = sampler.getInput();
      if (input) duration = Math.max(duration, input.getMax([0])[0] ?? 0);
    }
    return { name: animation.getName() || "clip", duration: round(duration) };
  });
  const skinned = root.listSkins().length > 0;
  let triangles = 0;
  for (const mesh of root.listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      const indices = prim.getIndices();
      const position = prim.getAttribute("POSITION");
      triangles += Math.round((indices ? indices.getCount() : position?.getCount() ?? 0) / 3);
    }
  }
  const scene = root.getDefaultScene() ?? root.listScenes()[0];
  const bounds = scene ? getBounds(scene) : { min: [0, 0, 0], max: [0, 0, 0] };
  const size = [0, 1, 2].map(i => round(bounds.max[i] - bounds.min[i])) as [number, number, number];
  const minY = round(bounds.min[1]);
  await doc.transform(
    dedup(),
    prune(),
    resample(),
    textureCompress({ encoder: sharp, targetFormat: "webp", resize: [1024, 1024], quality: 82 }),
    meshopt({ encoder: MeshoptEncoder, level: "medium" }),
  );
  const glb = await (await getIo()).writeBinary(doc);
  return { glb, meta: { size, minY, triangles, animations, skinned } };
}

async function uploadModel(id: string, glb: Uint8Array) {
  const { key } = await storagePut(`game-assets/${id.replace(/\//g, "__")}.glb`, Buffer.from(glb), "model/gltf-binary");
  return key;
}

// --- Quaternius (CC0, via trebeljahr/quaternius-showcase single-GLB mirror) ---------------------
const CHARACTER_PACKS = new Set(["modular_men", "modular_women", "single_knight_pack", "easy_enemies_pack", "animals_pack", "dinosaurs_pack", "mech_pack", "cute_fish_pack", "fish_pack"]);
function quaterniusJobs(): Job[] {
  const base = join(ROOT, "q/public/glb");
  if (!existsSync(base)) return [];
  const jobs: Job[] = [];
  for (const pack of readdirSync(base)) {
    const dir = join(base, pack);
    if (!statSync(dir).isDirectory()) continue;
    for (const file of readdirSync(dir).filter(f => f.endsWith(".glb"))) {
      const id = `q/${slug(pack)}/${slug(file)}`;
      jobs.push({
        id,
        run: async () => {
          const doc = await (await getIo()).read(join(dir, file));
          const { glb, meta } = await packDocument(doc);
          const key = await uploadModel(id, glb);
          return {
            id, key, bytes: glb.byteLength, source: "quaternius", license: "CC0", style: "stylized",
            kind: meta.skinned && meta.animations.length ? "character" : "model",
            pack: slug(pack), name: slug(file).replace(/_/g, " "),
            tags: [...new Set([...words(pack), ...words(file), ...(CHARACTER_PACKS.has(pack) ? ["creature"] : [])])],
            ...meta,
          };
        },
      });
    }
  }
  return jobs;
}

// --- KayKit (CC0) ---------------------------------------------------------------------------------
function walk(dir: string, out: string[] = []) {
  for (const entry of readdirSync(dir)) {
    const p = join(dir, entry);
    const s = statSync(p);
    if (s.isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}
function kaykitJobs(): Job[] {
  const jobs: Job[] = [];
  for (const repo of readdirSync(ROOT).filter(d => d.startsWith("kk-"))) {
    const pack = slug(repo.replace(/^kk-/, "").replace(/-1\.0$/, ""));
    const files = walk(join(ROOT, repo)).filter(p => /\/(Assets|Characters)\/gltf\/[^/]+\.(glb|gltf)$/.test(p));
    for (const file of files) {
      const id = `kk/${pack}/${slug(basename(file))}`;
      jobs.push({
        id,
        run: async () => {
          const doc = await (await getIo()).read(file);
          const { glb, meta } = await packDocument(doc);
          const key = await uploadModel(id, glb);
          return {
            id, key, bytes: glb.byteLength, source: "kaykit", license: "CC0", style: "stylized",
            kind: meta.skinned ? "character" : "model",
            pack, name: slug(basename(file)).replace(/_/g, " "),
            tags: [...new Set([...words(pack), ...words(basename(file)), ...(file.includes("/Characters/") ? ["character"] : [])])],
            ...meta,
          };
        },
      });
    }
  }
  return jobs;
}

// --- Poly Haven (CC0): realistic models, HDRIs, PBR texture sets ----------------------------------
type PhAsset = { name: string; categories: string[]; tags: string[]; download_count: number; polycount?: number };
async function phList(type: "models" | "hdris" | "textures") {
  const r = await fetch(`https://api.polyhaven.com/assets?t=${type}`);
  return Object.entries((await r.json()) as Record<string, PhAsset>);
}
async function phFiles(id: string) {
  return (await (await fetch(`https://api.polyhaven.com/files/${id}`)).json()) as Record<string, any>;
}
async function download(url: string) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`download ${r.status} ${url}`);
  return Buffer.from(await r.arrayBuffer());
}
const PH_SKIP = new Set(["food", "dishes", "office", "electronics", "appliances", "bed", "books", "vases", "potted plants", "flowers", "instrument", "wall decoration", "seating", "table", "shelves"]);

async function polyhavenModelJobs(): Promise<Job[]> {
  const list = (await phList("models"))
    .filter(([, a]) => (a.polycount ?? 0) > 0 && (a.polycount ?? 0) <= 120_000)
    .filter(([, a]) => !a.categories.some(c => PH_SKIP.has(c)))
    .sort((a, b) => b[1].download_count - a[1].download_count)
    .slice(0, 180);
  return list.map(([phId, a]) => {
    const id = `ph/${slug(phId)}`;
    return {
      id,
      run: async () => {
        const files = await phFiles(phId);
        const g = files.gltf?.["1k"]?.gltf;
        if (!g) return null;
        const dir = join("/tmp/assets/ph", phId);
        mkdirSync(dir, { recursive: true });
        const main = join(dir, basename(g.url));
        writeFileSync(main, await download(g.url));
        for (const [rel, info] of Object.entries(g.include as Record<string, { url: string }>)) {
          const target = join(dir, rel);
          mkdirSync(dirname(target), { recursive: true });
          if (!existsSync(target)) writeFileSync(target, await download(info.url));
        }
        const doc = await (await getIo()).read(main);
        const { glb, meta } = await packDocument(doc);
        const key = await uploadModel(id, glb);
        const cats = a.categories.filter(c => !c.startsWith("collection:"));
        return {
          id, key, bytes: glb.byteLength, source: "polyhaven", license: "CC0", style: "realistic",
          kind: meta.skinned ? "character" : "model",
          pack: slug(cats[0] ?? "props"), name: a.name.toLowerCase(),
          tags: [...new Set([...cats.flatMap(words), ...a.tags.flatMap(words)])].slice(0, 24),
          ...meta,
        };
      },
    };
  });
}

const HDRI_WANT = ["night", "sunrise-sunset", "overcast", "skies", "outdoor", "indoor", "nature", "urban", "low contrast", "high contrast"];
async function hdriJobs(): Promise<Job[]> {
  const all = (await phList("hdris")).sort((a, b) => b[1].download_count - a[1].download_count);
  const picked = new Map<string, PhAsset>();
  for (const cat of HDRI_WANT) {
    for (const [id, a] of all.filter(([, a]) => a.categories.includes(cat)).slice(0, 8)) picked.set(id, a);
  }
  return [...picked].slice(0, 64).map(([phId, a]) => {
    const id = `hdri/${slug(phId)}`;
    return {
      id,
      run: async () => {
        const files = await phFiles(phId);
        const url = files.hdri?.["1k"]?.hdr?.url;
        if (!url) return null;
        const bytes = await download(url);
        const { key } = await storagePut(`game-assets/${id.replace(/\//g, "__")}.hdr`, bytes, "image/vnd.radiance");
        return {
          id, key, bytes: bytes.byteLength, source: "polyhaven", license: "CC0", style: "realistic", kind: "hdri",
          pack: "hdri", name: a.name.toLowerCase(), tags: [...new Set([...a.categories.flatMap(words), ...a.tags.flatMap(words)])].slice(0, 20),
        };
      },
    };
  });
}

const TEX_WANT = ["rock", "terrain", "wood", "brick", "concrete", "metal", "snow", "sand", "cobblestone", "bark", "roofing", "asphalt", "plaster", "floor", "wall", "fabric", "road", "natural"];
async function textureJobs(): Promise<Job[]> {
  const all = (await phList("textures")).sort((a, b) => b[1].download_count - a[1].download_count);
  const picked = new Map<string, PhAsset>();
  for (const cat of TEX_WANT) {
    for (const [id, a] of all.filter(([, a]) => a.categories.includes(cat) || a.tags.includes(cat)).slice(0, 6)) picked.set(id, a);
  }
  return [...picked].slice(0, 96).map(([phId, a]) => {
    const id = `tex/${slug(phId)}`;
    return {
      id,
      run: async () => {
        const files = await phFiles(phId);
        const urls = { map: files.Diffuse?.["1k"]?.jpg?.url, normal: files.nor_gl?.["1k"]?.jpg?.url, arm: files.arm?.["1k"]?.jpg?.url };
        if (!urls.map || !urls.normal) return null;
        const maps: Record<string, string> = {};
        let bytes = 0;
        for (const [slot, url] of Object.entries(urls)) {
          if (!url) continue;
          const webp = await sharp(await download(url)).webp({ quality: slot === "normal" ? 90 : 82 }).toBuffer();
          bytes += webp.byteLength;
          const { key } = await storagePut(`game-assets/${id.replace(/\//g, "__")}__${slot}.webp`, webp, "image/webp");
          maps[slot] = key;
        }
        return {
          id, key: maps.map, maps, bytes, source: "polyhaven", license: "CC0", style: "realistic", kind: "texture",
          pack: "texture", name: a.name.toLowerCase(), tags: [...new Set([...a.categories.flatMap(words), ...a.tags.flatMap(words)])].slice(0, 20),
        };
      },
    };
  });
}

async function main() {
  const groups: Record<string, () => Promise<Job[]> | Job[]> = {
    q: quaterniusJobs, kk: kaykitJobs, ph: polyhavenModelJobs, hdri: hdriJobs, tex: textureJobs,
  };
  const jobs: Job[] = [];
  for (const [name, make] of Object.entries(groups)) {
    if (only && only !== name) continue;
    jobs.push(...(await make()).slice(0, limit));
  }
  const pending = jobs.filter(job => !cache[job.id]);
  console.log(`assets: ${jobs.length} total, ${pending.length} to process`);
  let done = 0;
  let failed = 0;
  const started = Date.now();
  const queue = [...pending];
  async function worker() {
    for (let job = queue.shift(); job; job = queue.shift()) {
      try {
        const asset = await job.run();
        if (asset) {
          cache[job.id] = asset;
          if (++dirty >= 10) saveCache();
        }
      } catch (error) {
        failed++;
        console.warn(`fail ${job.id}: ${error instanceof Error ? error.message.slice(0, 160) : error}`);
      }
      if (++done % 25 === 0) console.log(`${done}/${pending.length} done, ${failed} failed, ${Math.round((Date.now() - started) / 1000)}s`);
    }
  }
  await Promise.all(Array.from({ length: 5 }, worker));
  saveCache();
  const assets = Object.values(cache).sort((a, b) => a.id.localeCompare(b.id));
  const catalog: GameAssetCatalog = { version: 1, generatedAt: new Date().toISOString(), assets };
  writeFileSync(OUT_PATH, JSON.stringify(catalog));
  console.log(`catalog: ${assets.length} assets -> ${relative(process.cwd(), OUT_PATH)} (${failed} failed this run)`);
}

main().catch(error => {
  saveCache();
  console.error(error);
  process.exit(1);
});
