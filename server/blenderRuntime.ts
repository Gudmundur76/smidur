/**
 * Phase 82: headless Blender for the animated 2D sprite pipeline.
 *
 * The trimmed Blender build (≈340 MB gz, ≈940 MB unpacked) is not baked into the container image:
 * it is fetched from project storage the first time a build needs it and unpacked under /tmp.
 * Only one Blender process runs at a time per instance (renders use every core), and the
 * pipeline is refused on hosts with too little memory so it can never starve the web server.
 */
import { spawn } from "node:child_process";
import { createWriteStream, existsSync } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { hostCapacity } from "./hostCapacity";
import { storageGetSignedUrl } from "./storage";

/** Storage keys written once by the Phase 82 setup (hash-suffixed by storagePut). */
export const BLENDER_RUNTIME_KEY = "runtime/blender-amplify-4.2.3.tar_6961aece.gz";
export const BLENDER_DIR_NAME = "blender-amplify-4.2.3";
export const DONOR_KEYS = {
  rogue: "runtime/donors/rogue_hooded_d778526f.glb",
  skeleton: "runtime/donors/skeleton_warrior_c4079bf2.glb",
  axe: "runtime/donors/axe_1handed_8c49dd16.glb",
} as const;
export type DonorName = keyof typeof DONOR_KEYS;

/** Minimum effective memory (MiB) before Blender may run next to the web server. */
export const BLENDER_MIN_MEMORY_MB = 3500;

const ROOT = process.env.AMPLIFY_BLENDER_ROOT || "/tmp/amplify-blender";

export function blenderScriptsDir(): string {
  return path.resolve(process.cwd(), "scripts", "blender");
}

async function download(key: string, file: string, timeoutMs: number) {
  const url = await storageGetSignedUrl(key);
  const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok || !response.body) throw new Error(`runtime download failed (${key}: HTTP ${response.status})`);
  await mkdir(path.dirname(file), { recursive: true });
  const partial = `${file}.part`;
  await pipeline(Readable.fromWeb(response.body as never), createWriteStream(partial));
  await run("mv", [partial, file], { timeoutMs: 30_000 });
}

type RunResult = { code: number; log: string };
function run(command: string, args: string[], options: { timeoutMs: number; cwd?: string; signal?: AbortSignal }): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: options.cwd, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, PYTHONUNBUFFERED: "1" } });
    let log = "";
    const keep = (chunk: Buffer) => {
      log = (log + chunk.toString("utf8")).slice(-12_000);
    };
    child.stdout.on("data", keep);
    child.stderr.on("data", keep);
    const kill = () => child.kill("SIGKILL");
    const timer = setTimeout(kill, options.timeoutMs);
    options.signal?.addEventListener("abort", kill, { once: true });
    child.on("error", error => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", code => {
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", kill);
      resolve({ code: code ?? -1, log });
    });
  });
}

let installing: Promise<string> | null = null;

/** Resolves the Blender binary, downloading and unpacking the runtime on first use. */
export function ensureBlender(): Promise<string> {
  const configured = process.env.BLENDER_BIN?.trim();
  if (configured) return Promise.resolve(configured);
  const binary = path.join(ROOT, BLENDER_DIR_NAME, "blender");
  if (existsSync(binary)) return Promise.resolve(binary);
  if (!installing) {
    installing = (async () => {
      const archive = path.join(ROOT, "blender.tar.gz");
      await mkdir(ROOT, { recursive: true });
      await download(BLENDER_RUNTIME_KEY, archive, 10 * 60_000);
      const result = await run("tar", ["-xzf", archive, "-C", ROOT], { timeoutMs: 5 * 60_000 });
      await rm(archive, { force: true });
      if (result.code !== 0 || !existsSync(binary)) throw new Error(`Blender unpack failed: ${result.log.slice(-300)}`);
      return binary;
    })().catch(error => {
      installing = null;
      throw error;
    });
  }
  return installing;
}

/** Local path of a donor rig / weapon GLB (downloaded once per instance). */
export async function ensureDonor(name: DonorName): Promise<string> {
  const file = path.join(ROOT, "donors", `${name}.glb`);
  if (!existsSync(file)) await download(DONOR_KEYS[name], file, 2 * 60_000);
  return file;
}

export type BlenderAvailability = { ok: true } | { ok: false; reason: string };

export async function blenderAvailability(): Promise<BlenderAvailability> {
  if (process.env.AMPLIFY_BLENDER_DISABLED === "1") return { ok: false, reason: "disabled" };
  if (!existsSync(path.join(blenderScriptsDir(), "render_sprites.py"))) return { ok: false, reason: "scripts missing" };
  const capacity = await hostCapacity();
  if (capacity.memoryMb < BLENDER_MIN_MEMORY_MB) return { ok: false, reason: `host memory ${capacity.memoryMb} MiB < ${BLENDER_MIN_MEMORY_MB} MiB` };
  return { ok: true };
}

// One Blender job at a time per instance.
let queue: Promise<unknown> = Promise.resolve();
export function withBlenderSlot<T>(task: () => Promise<T>): Promise<T> {
  const next = queue.then(task, task);
  queue = next.catch(() => undefined);
  return next;
}

/** Runs a Blender Python script in background mode. Throws with the log tail on failure. */
export async function runBlenderScript(script: string, args: string[], options: { timeoutMs: number; signal?: AbortSignal }): Promise<string> {
  const binary = await ensureBlender();
  const scriptPath = path.join(blenderScriptsDir(), script);
  const result = await run(binary, ["-b", "--factory-startup", "-noaudio", "-P", scriptPath, "--", ...args], options);
  if (result.code !== 0) throw new Error(`Blender ${script} exited ${result.code}: ${result.log.slice(-600)}`);
  return result.log;
}
