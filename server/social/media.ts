import { createHash } from "node:crypto";
import sharp from "sharp";

/**
 * Phase 35 — images sent to Postiz. Bluesky rejects images over 1 MB and X over 5 MB, so
 * every shared image is a JPEG under 950 KB. Instagram feed posts must be between 4:5 and
 * 1.91:1, and stories are 9:16, so raw Visual Kit images are centre-cropped when needed.
 */
export const MAX_SHARE_IMAGE_BYTES = 950_000;
const MAX_EDGE = 2048;
const QUALITIES = [88, 80, 72, 64, 56];

export type ShareImageTarget = "default" | "instagram-post" | "story";

export type PreparedImage = { buffer: Buffer; width: number; height: number; hash: string };

/** Target aspect (width / height) when the source falls outside what the channel accepts. */
export function cropAspectFor(width: number, height: number, target: ShareImageTarget): number | null {
  if (!width || !height) return null;
  const ratio = width / height;
  if (target === "story") return Math.abs(ratio - 9 / 16) < 0.01 ? null : 9 / 16;
  if (target === "instagram-post") {
    if (ratio < 0.8) return 0.8;
    if (ratio > 1.91) return 1.91;
  }
  return null;
}

export async function prepareShareImage(input: Buffer, target: ShareImageTarget = "default"): Promise<PreparedImage> {
  const base = sharp(input, { limitInputPixels: 60_000_000 }).rotate();
  const meta = await base.metadata();
  let width = meta.autoOrient?.width ?? meta.width ?? 0;
  let height = meta.autoOrient?.height ?? meta.height ?? 0;
  if (!width || !height) throw new Error("Myndin er ekki læsileg.");
  let pipeline = base;
  const aspect = cropAspectFor(width, height, target);
  if (aspect) {
    const cropWidth = aspect >= width / height ? width : Math.round(height * aspect);
    const cropHeight = aspect >= width / height ? Math.round(width / aspect) : height;
    pipeline = pipeline.resize(cropWidth, cropHeight, { fit: "cover", position: "centre" });
    width = cropWidth;
    height = cropHeight;
  }
  const encoded = await pipeline.flatten({ background: "#ffffff" }).toBuffer();
  let scale = Math.min(1, MAX_EDGE / Math.max(width, height));
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const w = Math.max(1, Math.round(width * scale));
    const h = Math.max(1, Math.round(height * scale));
    for (const quality of QUALITIES) {
      const buffer = await sharp(encoded).resize(w, h, { fit: "fill" }).jpeg({ quality, mozjpeg: true }).toBuffer();
      if (buffer.length <= MAX_SHARE_IMAGE_BYTES) {
        return { buffer, width: w, height: h, hash: createHash("sha256").update(buffer).digest("hex") };
      }
    }
    scale *= 0.8;
  }
  throw new Error("Ekki tókst að minnka myndina nægilega fyrir samfélagsmiðla.");
}
