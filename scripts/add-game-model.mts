/**
 * Phase 44 — uploads a GLB 3D model to project storage and registers it in the project's
 * Visual Kit so game builds get it in the „3D-MÓDEL TIL ÞÁTTA“ prompt block.
 *
 *   pnpm tsx scripts/add-game-model.mts <projectId> <local-file.glb> "<label>" ["alt text"]
 *
 * Example: pnpm tsx scripts/add-game-model.mts 42 /tmp/geimskip.glb "Geimskip" "Lápólý geimskip, grænt"
 */
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { eq } from "drizzle-orm";
import { getDb } from "../server/_core/env";
import { projects } from "../drizzle/schema";
import { storagePut } from "../server/storage";
import { persistVisualAssets } from "../server/db";
import { visualAssetSchema } from "../shared/visualKit";
import { parseGlbClips } from "../shared/glbClips";

const [projectIdRaw, filePath, label, alt] = process.argv.slice(2);
const projectId = Number(projectIdRaw);
if (!Number.isInteger(projectId) || projectId <= 0 || !filePath?.endsWith(".glb") || !label) {
  console.error('Notkun: pnpm tsx scripts/add-game-model.mts <projectId> <skrá.glb> "<label>" ["alt text"]');
  process.exit(1);
}

const id = basename(filePath, ".glb").toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "") || "model";
const buffer = readFileSync(filePath);

// Phase 48: rigged models get createAnimator guidance in the prompt (clips parsed from the GLB).
const clips = parseGlbClips(buffer);
if (buffer.length > 20 * 1024 * 1024) {
  console.error("GLB er of stór (>20 MB). Keyrðu smart_low_poly / lægra face_limit við gerð.");
  process.exit(1);
}

const db = await getDb();
if (!db) throw new Error("Database is not available");
const [project] = await db.select().from(projects).where(eq(projects.id, projectId)).limit(1);
if (!project) throw new Error(`Verkefni ${projectId} fannst ekki.`);

const stored = await storagePut(`visual-kit/${id}.glb`, buffer, "model/gltf-binary");
const asset = visualAssetSchema.parse({
  id: id.slice(0, 48),
  role: "product",
  templateId: "game-3d-model",
  label: label.slice(0, 80),
  prompt: label.slice(0, 1200),
  alt: (alt ?? label).slice(0, 240),
  crop: { desktop: "center", mobile: "center", textSafe: "center" },
  variationBudget: "eitt líkan",
  status: "generated",
  src: `/manus-storage/${stored.key}`,
  kind: "model",
  ...(clips.length ? { clips } : {}),
});

const updated = await persistVisualAssets({ ownerOpenId: project.ownerOpenId, projectId, assets: [asset] });
console.log(updated ? `Skráð: „${asset.label}" (${asset.src}, ${(buffer.length / 1024).toFixed(0)} KB${clips.length ? `, klippur: ${clips.join(", ")}` : ""}) í verkefni ${projectId} — „${project.name}"` : "Ekkert breytt.");
process.exit(0);
