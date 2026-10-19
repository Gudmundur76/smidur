/**
 * Phase 81 — packs Blender-rendered sprite frames (scripts/blender/render_sprites.py) into one atlas
 * PNG + clip JSON that @amplify/game/2d consumes directly:
 *
 *   const sheet = createSpriteSheet(img, meta.frameWidth, meta.frameHeight);
 *   const anim = createAnimator2D(meta.clips, "idle");
 *   drawSprite(ctx, sheet.image, sheet.frame(anim.frame), x, y, { anchorX: meta.anchorX, anchorY: meta.anchorY, ... })
 *
 * Every frame shares one crop (the union of all frames' opaque bounds) so the feet stay on the same
 * pixel row and nothing jitters when clips switch.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import type { OverlayOptions as SharpOverlayOptions } from "sharp";

export type BakeManifest = {
  cell: number;
  baseline: number;
  states: Record<string, { frames: string[]; fps: number; loop: boolean; action: string }>;
};

export type SpriteGrade = {
  /** 1 = unchanged. */
  saturation?: number;
  brightness?: number;
  /** Multiply tint (hex) blended by `tintAmount` 0..1. */
  tint?: string;
  tintAmount?: number;
  /** Dark outline thickness in output pixels (0 = none). */
  outline?: number;
  outlineColor?: string;
};

export type SpriteAtlasMeta = {
  version: 1;
  frameWidth: number;
  frameHeight: number;
  columns: number;
  count: number;
  /** Anchor of the feet inside a frame (0..1). */
  anchorX: number;
  anchorY: number;
  /** Faces right in the source frames. */
  facing: 1 | -1;
  bodyHeight?: number;
  clips: Record<string, { frames: number[]; fps: number; loop: boolean }>;
};

function hexRgb(hex: string): [number, number, number] {
  const value = hex.replace("#", "");
  return [0, 2, 4].map(i => parseInt(value.slice(i, i + 2), 16)) as [number, number, number];
}

type Raw = { data: Buffer; width: number; height: number };

async function loadRaw(file: string): Promise<Raw> {
  const { data, info } = await sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}

function opaqueBounds(raw: Raw, threshold = 8) {
  let x0 = raw.width, y0 = raw.height, x1 = -1, y1 = -1;
  for (let y = 0; y < raw.height; y++) {
    for (let x = 0; x < raw.width; x++) {
      if (raw.data[(y * raw.width + x) * 4 + 3] > threshold) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  return x1 < 0 ? null : { x0, y0, x1, y1 };
}

/** Straight-alpha colour grade + optional outline, in place on an RGBA buffer. */
export function gradeRgba(data: Buffer, width: number, height: number, grade: SpriteGrade): Buffer {
  const sat = grade.saturation ?? 1;
  const bright = grade.brightness ?? 1;
  const tint = grade.tint ? hexRgb(grade.tint) : null;
  const tintAmount = grade.tintAmount ?? 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    let r = data[i], g = data[i + 1], b = data[i + 2];
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    r = lum + (r - lum) * sat;
    g = lum + (g - lum) * sat;
    b = lum + (b - lum) * sat;
    if (tint && tintAmount > 0) {
      r = r * (1 - tintAmount) + (r * tint[0]) / 255 * tintAmount;
      g = g * (1 - tintAmount) + (g * tint[1]) / 255 * tintAmount;
      b = b * (1 - tintAmount) + (b * tint[2]) / 255 * tintAmount;
    }
    data[i] = Math.max(0, Math.min(255, r * bright));
    data[i + 1] = Math.max(0, Math.min(255, g * bright));
    data[i + 2] = Math.max(0, Math.min(255, b * bright));
  }
  const thickness = Math.round(grade.outline ?? 0);
  if (thickness <= 0) return data;
  const [or, og, ob] = hexRgb(grade.outlineColor ?? "#0B0D0A");
  const alpha = new Uint8Array(width * height);
  for (let p = 0; p < width * height; p++) alpha[p] = data[p * 4 + 3];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = y * width + x;
      if (alpha[p] > 128) continue;
      let near = 0;
      for (let dy = -thickness; dy <= thickness && !near; dy++) {
        for (let dx = -thickness; dx <= thickness; dx++) {
          if (dx * dx + dy * dy > thickness * thickness + 0.5) continue;
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          if (alpha[ny * width + nx] > 128) { near = 1; break; }
        }
      }
      if (!near) continue;
      // Composite the outline under any existing soft edge.
      const a = alpha[p] / 255;
      data[p * 4] = data[p * 4] * a + or * (1 - a);
      data[p * 4 + 1] = data[p * 4 + 1] * a + og * (1 - a);
      data[p * 4 + 2] = data[p * 4 + 2] * a + ob * (1 - a);
      data[p * 4 + 3] = 255;
    }
  }
  return data;
}

export async function bakeSpriteAtlas(dir: string, options: { grade?: SpriteGrade; maxColumns?: number; padding?: number; scale?: number; facing?: 1 | -1 } = {}) {
  const manifest = JSON.parse(readFileSync(path.join(dir, "manifest.json"), "utf8")) as BakeManifest;
  const order: { state: string; file: string }[] = [];
  for (const [state, clip] of Object.entries(manifest.states)) for (const file of clip.frames) order.push({ state, file });
  const raws = await Promise.all(order.map(item => loadRaw(path.join(dir, "frames", item.file))));
  const cell = raws[0].width;
  let union = { x0: cell, y0: cell, x1: 0, y1: 0 };
  for (const raw of raws) {
    const b = opaqueBounds(raw);
    if (!b) continue;
    union = { x0: Math.min(union.x0, b.x0), y0: Math.min(union.y0, b.y0), x1: Math.max(union.x1, b.x1), y1: Math.max(union.y1, b.y1) };
  }
  const pad = options.padding ?? 3;
  const scale = options.scale ?? 1;
  const x0 = Math.max(0, union.x0 - pad), y0 = Math.max(0, union.y0 - pad);
  const x1 = Math.min(cell - 1, union.x1 + pad), y1 = Math.min(cell - 1, union.y1 + pad);
  const cropW = x1 - x0 + 1, cropH = y1 - y0 + 1;
  const frameWidth = Math.round(cropW * scale), frameHeight = Math.round(cropH * scale);
  const columns = Math.min(options.maxColumns ?? 10, order.length);
  const rows = Math.ceil(order.length / columns);
  const composites: SharpOverlayOptions[] = [];
  for (let index = 0; index < raws.length; index++) {
    const raw = raws[index];
    const crop = Buffer.alloc(cropW * cropH * 4);
    for (let y = 0; y < cropH; y++) raw.data.copy(crop, y * cropW * 4, ((y + y0) * raw.width + x0) * 4, ((y + y0) * raw.width + x0 + cropW) * 4);
    let frame = sharp(crop, { raw: { width: cropW, height: cropH, channels: 4 } });
    if (scale !== 1) frame = frame.resize(frameWidth, frameHeight, { kernel: scale < 1 ? "lanczos3" : "nearest" });
    const { data } = await frame.raw().toBuffer({ resolveWithObject: true });
    const graded = options.grade ? gradeRgba(data, frameWidth, frameHeight, options.grade) : data;
    composites.push({ input: graded, raw: { width: frameWidth, height: frameHeight, channels: 4 }, left: (index % columns) * frameWidth, top: Math.floor(index / columns) * frameHeight });
  }
  const png = await sharp({ create: { width: columns * frameWidth, height: rows * frameHeight, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite(composites)
    .png({ compressionLevel: 9, palette: false })
    .toBuffer();
  // Feet: lowest opaque row of the idle/first clip, measured on the source cell.
  const firstState = Object.keys(manifest.states)[0];
  const footRaws = raws.filter((_, i) => order[i].state === firstState);
  let footY = 0, footX = 0, footCount = 0, topY = cell;
  for (const raw of footRaws) {
    const b = opaqueBounds(raw);
    if (!b) continue;
    footY = Math.max(footY, b.y1);
    topY = Math.min(topY, b.y0);
    footX += (b.x0 + b.x1) / 2;
    footCount++;
  }
  footX = footCount ? footX / footCount : cell / 2;
  const clips: SpriteAtlasMeta["clips"] = {};
  let cursor = 0;
  for (const [state, clip] of Object.entries(manifest.states)) {
    clips[state] = { frames: clip.frames.map((_, i) => cursor + i), fps: clip.fps, loop: clip.loop };
    cursor += clip.frames.length;
  }
  const meta: SpriteAtlasMeta = {
    version: 1,
    frameWidth,
    frameHeight,
    columns,
    count: order.length,
    anchorX: Number(((footX - x0) / cropW).toFixed(4)),
    anchorY: Number(((footY - y0 + 1) / cropH).toFixed(4)),
    facing: options.facing ?? 1,
    bodyHeight: Number(Math.min(1, (footY - topY + 1) / cropH).toFixed(4)),
    clips,
  };
  // WebP keeps alpha at a fraction of the PNG size (atlases are 70+ painted frames).
  const webp = await sharp(png).webp({ quality: 84, alphaQuality: 90, effort: 5 }).toBuffer();
  return { png, webp, meta };
}
