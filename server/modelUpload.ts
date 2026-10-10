/**
 * Phase 56 — in-app GLB model upload. Until now the only way to register a 3D model in a
 * project's Visual Kit was the operator script scripts/add-game-model.mts; the game pipeline
 * already consumes kind:"model" assets (Phase 44) with rigged-clip guidance (Phase 48), so this
 * route makes ingestion self-service: upload a .glb, it is validated, clip-parsed, stored and
 * registered — free (no generation cost), rate-limited like other visual assets.
 *
 * Raw body route (express.raw) because GLBs do not fit the 100 KB tRPC JSON limit.
 * Must be registered BEFORE the JSON parser in server/_core/index.ts.
 */
import type { Express, Request, Response } from "express";
import { authenticateNeonRequest } from "./_core/neonAuth";
import { sdk } from "./_core/sdk";
import { enforceVisualAssetRateLimit } from "./visualKit";
import { storagePut } from "./storage";
import { persistVisualAssets } from "./db";
import { visualAssetSchema } from "../shared/visualKit";
import { parseGlbClips } from "../shared/glbClips";

const MAX_GLB_BYTES = 10 * 1024 * 1024;
const GLB_MAGIC = 0x46546c67; // "glTF" little-endian

function cleanLabel(value: unknown, max: number): string {
  return String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
}

function assetIdFromLabel(label: string): string {
  const id = label.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
  return id || `likan-${Date.now().toString(36)}`;
}

async function authenticate(req: Request) {
  const neonUser = await authenticateNeonRequest(req);
  if (neonUser) return neonUser;
  try {
    return await sdk.authenticateRequest(req);
  } catch {
    return null;
  }
}

export function registerModelUpload(app: Express) {
  app.post("/api/visual-model-upload", async (req: Request, res: Response) => {
    try {
      const user = await authenticate(req);
      if (!user) {
        res.status(401).json({ ok: false, error: "Þú þarft að skrá þig inn til að hlaða upp líkönum." });
        return;
      }
      const projectId = Number(req.query.projectId);
      if (!Number.isInteger(projectId) || projectId <= 0) {
        res.status(400).json({ ok: false, error: "projectId vantar eða er ógilt." });
        return;
      }
      const label = cleanLabel(req.query.label, 80);
      if (!label) {
        res.status(400).json({ ok: false, error: "label vantar (heiti líkansins)." });
        return;
      }
      const body = req.body;
      if (!Buffer.isBuffer(body) || body.length === 0) {
        res.status(400).json({ ok: false, error: "GLB-gögn vantar í beiðni." });
        return;
      }
      if (body.length > MAX_GLB_BYTES) {
        res.status(413).json({ ok: false, error: "GLB er of stór (>10 MB). Lágpólýaðu líkanið eða minnkaðu áferðir." });
        return;
      }
      if (body.length < 12 || body.readUInt32LE(0) !== GLB_MAGIC) {
        res.status(400).json({ ok: false, error: "Skráin er ekki gild GLB (vantar glTF-magic). Bæðar .glb (binary glTF) eru studdar." });
        return;
      }
      enforceVisualAssetRateLimit(`model-upload:${user.openId}`);

      const id = assetIdFromLabel(label);
      const clips = parseGlbClips(body);
      const stored = await storagePut(`visual-kit/${id}.glb`, body, "model/gltf-binary");
      const alt = cleanLabel(req.query.alt, 240) || label;
      const asset = visualAssetSchema.parse({
        id: id.slice(0, 48),
        role: "product",
        templateId: "game-3d-model",
        label,
        prompt: label.slice(0, 1200),
        alt,
        crop: { desktop: "center", mobile: "center", textSafe: "center" },
        variationBudget: "eitt líkan",
        status: "generated",
        src: `/manus-storage/${stored.key}`,
        kind: "model",
        ...(clips.length ? { clips } : {}),
      });
      const updated = await persistVisualAssets({ ownerOpenId: user.openId, projectId, assets: [asset] });
      if (!updated) {
        res.status(404).json({ ok: false, error: "Verkefnið fannst ekki eða þú hefur ekki aðgang." });
        return;
      }
      res.json({ ok: true as const, asset: { id: asset.id, label: asset.label, src: asset.src, clips } });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Upphleðsla mistókst.";
      const limited = /hámark|rate|oft/i.test(message);
      const missing = /fannst ekki|aðgang|not found|access/i.test(message);
      res.status(limited ? 429 : missing ? 404 : 500).json({ ok: false, error: message.slice(0, 200) });
    }
  });
}
