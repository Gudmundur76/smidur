/**
 * Phase 82: minimal Tripo V3 client (image → textured GLB). Used by the animated 2D sprite
 * pipeline: the AI mesh is rigged with a KayKit donor skeleton and rendered to frames in Blender.
 * Docs: https://developers.tripo3d.ai/en/docs/generation-image-to-model and /task-query.
 */
const TRIPO_BASE = "https://openapi.tripo3d.ai/v3";
/** Newest first; an unknown-model error falls through to the next. */
const TRIPO_MODELS = ["v3.1-20260211", "v3.0-20250812"] as const;

export class TripoError extends Error {
  constructor(message: string, readonly code?: number) {
    super(message);
    this.name = "TripoError";
  }
}

/** Phase 114: Tripo API list price (developers.tripo3d.ai/en/pricing): 1 credit = 0.01 USD. */
export const TRIPO_USD_PER_CREDIT = 0.01;
/** Credits for one image-to-model task: 30 with standard texture; HD texture +10, 8K +20, HD geometry +20. */
export function tripoImageToModelCredits(options: Pick<ImageToModelOptions, "textureQuality" | "geometryQuality"> = {}): number {
  const texture = options.textureQuality === "detailed" ? 10 : options.textureQuality === "extreme" ? 20 : 0;
  const geometry = options.geometryQuality === "detailed" ? 20 : 0;
  return 30 + texture + geometry;
}
export function tripoImageToModelUsd(options: Pick<ImageToModelOptions, "textureQuality" | "geometryQuality"> = {}): number {
  return Math.round(tripoImageToModelCredits(options) * TRIPO_USD_PER_CREDIT * 100) / 100;
}
export function tripoConfigured(): boolean {
  return Boolean(process.env.TRIPO_API_KEY?.trim());
}

type TripoEnvelope<T> = { code: number; data?: T; message?: string; suggestion?: string };
type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

async function call<T>(fetchImpl: FetchLike, path: string, init: RequestInit = {}): Promise<T> {
  const key = process.env.TRIPO_API_KEY?.trim();
  if (!key) throw new TripoError("TRIPO_API_KEY is not configured");
  const response = await fetchImpl(`${TRIPO_BASE}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", ...(init.headers ?? {}) },
  });
  let body: TripoEnvelope<T> | null = null;
  try {
    body = (await response.json()) as TripoEnvelope<T>;
  } catch {
    body = null;
  }
  if (!response.ok || !body || body.code !== 0 || !body.data) {
    const message = body?.message ?? `HTTP ${response.status}`;
    throw new TripoError(`Tripo ${path}: ${message}`.slice(0, 300), body?.code);
  }
  return body.data;
}

export type TripoTask = {
  task_id: string;
  status: "queued" | "running" | "success" | "failed" | "cancelled" | string;
  progress?: number;
  output?: { model_url?: string; pbr_model_url?: string; rendered_image_url?: string };
  error_message?: string;
};

export type ImageToModelOptions = {
  faceLimit?: number;
  /** Texture fidelity: standard (30 cr), detailed (+10 cr), extreme (8K, +20 cr). */
  textureQuality?: "standard" | "detailed" | "extreme";
  /** Geometry fidelity: standard or detailed (Ultra, +20 cr). */
  geometryQuality?: "standard" | "detailed";
  timeoutMs?: number;
  pollMs?: number;
  signal?: AbortSignal;
  fetchImpl?: FetchLike;
  onProgress?: (progress: number) => void;
};

/** Submits an image-to-model task and resolves with the downloaded GLB. */
export async function tripoImageToModel(imageUrl: string, options: ImageToModelOptions = {}): Promise<{ glb: Buffer; taskId: string; model: string; costUsd: number }> {
  const fetchImpl = options.fetchImpl ?? fetch;
  let taskId = "";
  let model = "";
  let lastError: unknown = null;
  for (const candidate of TRIPO_MODELS) {
    try {
      const created = await call<{ task_id: string }>(fetchImpl, "/generation/image-to-model", {
        method: "POST",
        body: JSON.stringify({
          input: imageUrl,
          model: candidate,
          texture: true,
          pbr: true,
          texture_quality: options.textureQuality ?? "standard",
          ...(options.geometryQuality && options.geometryQuality !== "standard" ? { geometry_quality: options.geometryQuality } : {}),
          face_limit: options.faceLimit ?? 30000,
          enable_image_autofix: true,
        }),
        ...(options.signal ? { signal: options.signal } : {}),
      });
      taskId = created.task_id;
      model = candidate;
      break;
    } catch (error) {
      lastError = error;
      // Only an unknown/invalid model is worth retrying with the older version.
      if (!(error instanceof TripoError) || !/model|version|param/i.test(error.message)) throw error;
    }
  }
  if (!taskId) throw lastError instanceof Error ? lastError : new TripoError("Tripo task was not created");
  const deadline = Date.now() + (options.timeoutMs ?? 6 * 60_000);
  const pollMs = options.pollMs ?? 4000;
  for (;;) {
    if (options.signal?.aborted) throw new TripoError("aborted");
    const task = await call<TripoTask>(fetchImpl, `/tasks/${encodeURIComponent(taskId)}`, options.signal ? { signal: options.signal } : {});
    if (typeof task.progress === "number") options.onProgress?.(task.progress);
    if (task.status === "success") {
      const url = task.output?.pbr_model_url ?? task.output?.model_url;
      if (!url) throw new TripoError("Tripo task succeeded without a model URL");
      const download = await fetchImpl(url, options.signal ? { signal: options.signal } : {});
      if (!download.ok) throw new TripoError(`Tripo model download failed (HTTP ${download.status})`);
      const glb = Buffer.from(await download.arrayBuffer());
      if (glb.length < 1024 || glb.subarray(0, 4).toString("latin1") !== "glTF") throw new TripoError("Tripo model is not a GLB");
      return { glb, taskId, model, costUsd: tripoImageToModelUsd(options) };
    }
    if (task.status === "failed" || task.status === "cancelled" || task.status === "banned" || task.status === "expired") {
      throw new TripoError(`Tripo task ${task.status}${task.error_message ? `: ${task.error_message}` : ""}`.slice(0, 300));
    }
    if (Date.now() > deadline) throw new TripoError("Tripo task timed out");
    await new Promise(resolve => setTimeout(resolve, pollMs));
  }
}
