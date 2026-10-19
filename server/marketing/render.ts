import { renderAsync } from "@resvg/resvg-js";
import sharp from "sharp";
import type { Sharp as SharpSharp, OverlayOptions as SharpOverlayOptions } from "sharp";
import {
  MIN_TEXT_CONTRAST,
  NEAR_BLACK,
  WHITE,
  contrastRatio,
  hexToRgb,
  luminance,
  mix,
  type MarketingBrand,
  type MarketingCopy,
  type MarketingFormat,
  type MarketingLayoutId,
} from "../../shared/marketing";
import { marketingFontFiles, measureText } from "./fonts";
import { layoutCreative, type CreativeLayout, type Rect, type TextBlock } from "./layout";

export type RenderInput = {
  format: MarketingFormat;
  layout: MarketingLayoutId;
  copy: Pick<MarketingCopy, "headline" | "subline" | "cta">;
  brand: MarketingBrand;
  image: { buffer: Buffer; focusY: number } | null;
  logo: Buffer | null;
  /** Lower quality for on-screen previews; exports always use the channel quality. */
  preview?: boolean;
};
export type RenderResult = { buffer: Buffer; width: number; height: number; bytes: number; quality: number; contrast: number | null; warnings: string[] };

type Rgb = [number, number, number];
const escapeXml = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const round = (value: number) => Math.round(value * 100) / 100;

/** Cover-crops the master to the target rectangle, keeping the chosen vertical focus. */
export async function coverCrop(master: Buffer, width: number, height: number, focusY: number) {
  const meta = await sharp(master).metadata();
  const sourceWidth = meta.width ?? width;
  const sourceHeight = meta.height ?? height;
  const scale = Math.max(width / sourceWidth, height / sourceHeight);
  const scaledWidth = Math.max(width, Math.ceil(sourceWidth * scale));
  const scaledHeight = Math.max(height, Math.ceil(sourceHeight * scale));
  const left = Math.round((scaledWidth - width) / 2);
  const top = Math.round((scaledHeight - height) * Math.min(1, Math.max(0, focusY)));
  return sharp(master).resize(scaledWidth, scaledHeight, { fit: "fill" }).extract({ left, top, width, height }).removeAlpha().toBuffer();
}

/** Brightest and darkest representative pixels behind the text (5th/95th luminance percentile). */
export async function sampleRegion(image: Buffer, region: Rect) {
  const meta = await sharp(image).metadata();
  const x = Math.max(0, Math.min((meta.width ?? 1) - 1, Math.round(region.x)));
  const y = Math.max(0, Math.min((meta.height ?? 1) - 1, Math.round(region.y)));
  const w = Math.max(1, Math.min((meta.width ?? 1) - x, Math.round(region.w)));
  const h = Math.max(1, Math.min((meta.height ?? 1) - y, Math.round(region.h)));
  const { data } = await sharp(image).extract({ left: x, top: y, width: w, height: h }).resize(48, 48, { fit: "fill" }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const pixels: Array<{ rgb: Rgb; l: number }> = [];
  for (let i = 0; i + 2 < data.length; i += 3) {
    const rgb: Rgb = [data[i], data[i + 1], data[i + 2]];
    pixels.push({ rgb, l: luminance(rgb) });
  }
  pixels.sort((a, b) => a.l - b.l);
  return { dark: pixels[Math.floor(pixels.length * 0.05)].rgb, light: pixels[Math.floor(pixels.length * 0.95)].rgb };
}

export function mergeSamples(a: { dark: Rgb; light: Rgb }, b: { dark: Rgb; light: Rgb }) {
  return { dark: luminance(a.dark) < luminance(b.dark) ? a.dark : b.dark, light: luminance(a.light) > luminance(b.light) ? a.light : b.light };
}

/**
 * Chooses the lightest overlay and the text colour that keep WCAG contrast ≥ 4.5:1
 * against the worst-case pixel behind the text after the overlay is applied.
 */
export function resolveOnImageText(sample: { dark: Rgb; light: Rgb }, overlayHex: string, baseAlpha: number) {
  const overlay = hexToRgb(overlayHex);
  const MAX_ALPHA = 0.92;
  const passing: Array<{ color: string; alpha: number; contrast: number }> = [];
  const fallback: Array<{ color: string; alpha: number; contrast: number }> = [];
  for (const color of [WHITE, NEAR_BLACK]) {
    const textLum = luminance(hexToRgb(color));
    // Light text is limited by the brightest pixel behind it, dark text by the darkest.
    const worstPixel = textLum > 0.5 ? sample.light : sample.dark;
    const contrastAt = (alpha: number) => contrastRatio(textLum, luminance(mix(worstPixel, overlay, alpha)));
    let found = false;
    for (let step = 0; baseAlpha + step * 0.04 <= MAX_ALPHA + 1e-9; step += 1) {
      const alpha = round(baseAlpha + step * 0.04);
      const contrast = contrastAt(alpha);
      if (contrast >= MIN_TEXT_CONTRAST) {
        passing.push({ color, alpha, contrast });
        found = true;
        break;
      }
    }
    if (!found) fallback.push({ color, alpha: MAX_ALPHA, contrast: contrastAt(MAX_ALPHA) });
  }
  if (passing.length) return passing.sort((a, b) => a.alpha - b.alpha || b.contrast - a.contrast)[0];
  return fallback.sort((a, b) => b.contrast - a.contrast)[0];
}

/** WCAG 1.4.11: graphical objects such as a logo need ≥ 3:1 against their surroundings. */
export const MIN_GRAPHIC_CONTRAST = 3;

/** Light and dark tone (85th/15th luminance percentile) of a logo's opaque pixels. */
export async function logoTone(logo: Buffer): Promise<{ light: number; dark: number } | null> {
  const { data } = await sharp(logo).ensureAlpha().resize(64, 64, { fit: "inside" }).raw().toBuffer({ resolveWithObject: true });
  const values: number[] = [];
  for (let i = 0; i + 3 < data.length; i += 4) if (data[i + 3] >= 128) values.push(luminance([data[i], data[i + 1], data[i + 2]]));
  if (values.length < 8) return null;
  values.sort((a, b) => a - b);
  return { light: values[Math.floor(values.length * 0.85)], dark: values[Math.floor(values.length * 0.15)] };
}

/**
 * Lightest scrim behind an uploaded logo: a dark scrim for a light logo or a light one for a
 * dark logo, whichever reaches 3:1 against the worst-case photo pixel with less opacity.
 */
export function resolveLogoScrim(sample: { dark: Rgb; light: Rgb }, tone: { light: number; dark: number }, darkScrimHex: string) {
  const darkScrim = luminance(hexToRgb(darkScrimHex)) < 0.2 ? hexToRgb(darkScrimHex) : hexToRgb(NEAR_BLACK);
  const options = [
    { scrim: darkScrim, logo: tone.light, worst: sample.light },
    { scrim: hexToRgb(WHITE), logo: tone.dark, worst: sample.dark },
  ].map(option => {
    const contrastAt = (alpha: number) => contrastRatio(option.logo, luminance(mix(option.worst, option.scrim, alpha)));
    for (let alpha = 0; alpha <= 0.8 + 1e-9; alpha = round(alpha + 0.04)) {
      const contrast = contrastAt(alpha);
      if (contrast >= MIN_GRAPHIC_CONTRAST) return { scrim: option.scrim, alpha, contrast, passes: true };
    }
    return { scrim: option.scrim, alpha: 0.8, contrast: contrastAt(0.8), passes: false };
  });
  const best = options.sort((a, b) => Number(b.passes) - Number(a.passes) || a.alpha - b.alpha || b.contrast - a.contrast)[0];
  const hex = `#${best.scrim.map(value => Math.round(value).toString(16).padStart(2, "0")).join("")}`;
  return { scrim: hex, alpha: best.alpha, contrast: Math.round(best.contrast * 100) / 100 };
}

function textSvg(block: TextBlock, color: string) {
  const tracking = block.tracking ? ` letter-spacing="${round(block.tracking * block.size)}"` : "";
  return block.lines
    .map(line => `<text x="${round(line.x)}" y="${round(line.y)}" font-family="${escapeXml(block.family)}" font-size="${block.size}" fill="${color}" text-anchor="${block.anchor}"${tracking}>${escapeXml(line.text)}</text>`)
    .join("");
}

function overlaySvg(layout: CreativeLayout, alpha: number) {
  const overlay = layout.overlay;
  if (!overlay) return "";
  const { color } = overlay;
  if (overlay.kind === "solid") return `<rect x="0" y="0" width="${layout.width}" height="${layout.height}" fill="${color}" fill-opacity="${alpha}"/>`;
  if (overlay.kind === "bottom") {
    const textTop = layout.textRegion?.y ?? layout.height * 0.55;
    const from = overlay.fadeFrom / layout.height;
    const full = Math.max(from + 0.01, textTop / layout.height);
    return `<defs><linearGradient id="ov" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${color}" stop-opacity="0"/><stop offset="${round(from)}" stop-color="${color}" stop-opacity="0"/><stop offset="${round(full)}" stop-color="${color}" stop-opacity="${alpha}"/><stop offset="1" stop-color="${color}" stop-opacity="${Math.min(1, alpha + 0.04)}"/></linearGradient></defs><rect x="0" y="0" width="${layout.width}" height="${layout.height}" fill="url(#ov)"/>`;
  }
  const textRight = layout.textRegion ? layout.textRegion.x + layout.textRegion.w : layout.width * 0.6;
  const full = Math.min(0.98, textRight / layout.width);
  const end = Math.min(1, full + 0.22);
  return `<defs><linearGradient id="ov" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="${color}" stop-opacity="${Math.min(1, alpha + 0.04)}"/><stop offset="${round(full)}" stop-color="${color}" stop-opacity="${alpha}"/><stop offset="${round(end)}" stop-color="${color}" stop-opacity="0"/></linearGradient></defs><rect x="0" y="0" width="${layout.width}" height="${layout.height}" fill="url(#ov)"/>`;
}

function markScrimSvg(layout: CreativeLayout, alpha: number, color: string) {
  if (!layout.markRegion || alpha <= 0) return "";
  const bottom = Math.min(layout.height, layout.markRegion.y + layout.markRegion.h);
  const end = Math.min(layout.height, bottom + layout.markRegion.h * 1.4);
  const solid = round(bottom / end);
  return `<defs><linearGradient id="mk" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${color}" stop-opacity="${alpha}"/><stop offset="${solid}" stop-color="${color}" stop-opacity="${alpha}"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></linearGradient></defs><rect x="0" y="0" width="${layout.width}" height="${round(end)}" fill="url(#mk)"/>`;
}

export function buildSvg(layout: CreativeLayout, onImage: { color: string; alpha: number }, mark: { color: string; alpha: number; scrim: string } = { color: onImage.color, alpha: 0, scrim: "#000000" }) {
  const colorOf = (block: TextBlock) => (block.color === "on-image" ? onImage.color : block.color);
  const parts = [`<svg xmlns="http://www.w3.org/2000/svg" width="${layout.width}" height="${layout.height}" viewBox="0 0 ${layout.width} ${layout.height}">`];
  for (const panel of layout.panels) parts.push(`<rect x="${panel.rect.x}" y="${panel.rect.y}" width="${panel.rect.w}" height="${panel.rect.h}" fill="${panel.color}"/>`);
  parts.push(overlaySvg(layout, onImage.alpha));
  parts.push(markScrimSvg(layout, mark.alpha, mark.scrim));
  if (layout.wordmark) parts.push(textSvg(layout.wordmark, layout.wordmark.color === "on-image" ? mark.color : layout.wordmark.color));
  parts.push(textSvg(layout.headline, colorOf(layout.headline)));
  if (layout.subline) parts.push(textSvg(layout.subline, colorOf(layout.subline)));
  if (layout.cta) {
    const { rect, radius, fill, label } = layout.cta;
    parts.push(`<rect x="${rect.x}" y="${rect.y}" width="${rect.w}" height="${rect.h}" rx="${round(radius)}" fill="${fill}"/>`);
    parts.push(textSvg(label, colorOf(label)));
  }
  parts.push("</svg>");
  return parts.join("");
}

let fontFiles: string[] | null = null;
/** Rasterizes on the libuv thread pool so a large creative never blocks the event loop. */
async function rasterize(svg: string, width: number) {
  fontFiles ??= marketingFontFiles();
  const rendered = await renderAsync(svg, { fitTo: { mode: "width", value: width }, font: { fontFiles, loadSystemFonts: false, defaultFontFamily: "Amplify Manrope 500" }, shapeRendering: 2, textRendering: 1 });
  return rendered.asPng();
}

async function encode(base: SharpSharp, maxBytes: number | undefined, preview: boolean) {
  const raw = await base.png().toBuffer();
  let quality = preview ? 78 : 90;
  let buffer = await sharp(raw).jpeg({ quality, mozjpeg: true, chromaSubsampling: "4:4:4" }).toBuffer();
  while (maxBytes && buffer.length > maxBytes && quality > 40) {
    quality -= 6;
    buffer = await sharp(raw).jpeg({ quality, mozjpeg: true, chromaSubsampling: quality >= 70 ? "4:4:4" : "4:2:0" }).toBuffer();
  }
  return { buffer, quality };
}

export async function renderCreative(input: RenderInput): Promise<RenderResult> {
  const logoMeta = input.logo ? await sharp(input.logo).metadata() : null;
  const layout = layoutCreative(
    { format: input.format, layout: input.layout, copy: input.copy, brand: input.brand, hasImage: Boolean(input.image), logo: logoMeta?.width && logoMeta.height ? { width: logoMeta.width, height: logoMeta.height } : null },
    measureText,
  );
  const composites: SharpOverlayOptions[] = [];
  let onImage = { color: WHITE, alpha: 0 };
  let mark = { color: WHITE, alpha: 0, scrim: input.brand.background };
  let contrast: number | null = null;

  if (input.image && layout.image) {
    const rect = layout.image;
    const cropped = await coverCrop(input.image.buffer, rect.w, rect.h, input.image.focusY);
    composites.push({ input: cropped, left: rect.x, top: rect.y });
    const local = (region: Rect) => ({ ...region, x: region.x - rect.x, y: region.y - rect.y });
    const markSample = layout.markRegion ? await sampleRegion(cropped, local(layout.markRegion)) : null;
    if (layout.textRegion) {
      let sample = await sampleRegion(cropped, local(layout.textRegion));
      // A solid overlay covers the mark too, so one colour and opacity must satisfy both areas.
      if (layout.overlay?.kind === "solid" && markSample) sample = mergeSamples(sample, markSample);
      const baseAlpha = layout.overlay?.kind === "solid" ? 0.3 : 0.22;
      const resolved = resolveOnImageText(sample, layout.overlay?.color ?? input.brand.background, baseAlpha);
      onImage = { color: resolved.color, alpha: resolved.alpha };
      contrast = Math.round(resolved.contrast * 100) / 100;
    }
    if (markSample) {
      if (layout.overlay?.kind === "solid") mark = { color: onImage.color, alpha: 0, scrim: input.brand.background };
      else if (input.logo && layout.logo) {
        // An uploaded logo keeps its own colours, so the scrim is sized to the logo, not to text.
        const tone = await logoTone(input.logo);
        if (tone) {
          const resolved = resolveLogoScrim(markSample, tone, input.brand.background);
          mark = { color: WHITE, alpha: resolved.alpha, scrim: resolved.scrim };
        }
      } else {
        const resolved = resolveOnImageText(markSample, input.brand.background, 0);
        mark = { color: resolved.color, alpha: resolved.alpha, scrim: input.brand.background };
      }
    }
  }

  const svg = buildSvg(layout, onImage, mark);
  composites.push({ input: await rasterize(svg, layout.width), left: 0, top: 0 });
  if (input.logo && layout.logo) {
    const logo = await sharp(input.logo).resize(layout.logo.w, layout.logo.h, { fit: "inside" }).png().toBuffer();
    composites.push({ input: logo, left: layout.logo.x, top: layout.logo.y });
  }
  const base = sharp({ create: { width: layout.width, height: layout.height, channels: 3, background: layout.background } }).composite(composites);
  const { buffer, quality } = await encode(base, input.format.maxBytes, Boolean(input.preview));
  const warnings = [...layout.warnings];
  if (input.format.maxBytes && buffer.length > input.format.maxBytes) warnings.push(`„${input.format.label}“ er ${Math.round(buffer.length / 1024)} KB en Google leyfir ${Math.round(input.format.maxBytes / 1024)} KB.`);
  return { buffer, width: layout.width, height: layout.height, bytes: buffer.length, quality, contrast, warnings };
}
