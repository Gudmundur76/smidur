import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import opentype from "opentype.js";

/**
 * Marketing fonts are OFL-licensed static instances with Icelandic glyphs, shipped in
 * client/public/fonts/marketing (copied to dist/public by Vite). The same files are used
 * for measuring (opentype.js) and rasterising (resvg), so wrapping matches the output.
 */

export const MARKETING_FONT_FILES: Record<string, string> = {
  "Amplify Manrope 500": "Manrope-Medium.ttf",
  "Amplify Manrope 700": "Manrope-Bold.ttf",
  "Amplify Manrope 800": "Manrope-ExtraBold.ttf",
  "Amplify Fraunces 600": "Fraunces-SemiBold.ttf",
  "Amplify Archivo Condensed 800": "Archivo-CondensedExtraBold.ttf",
  "Amplify Archivo 500": "Archivo-Medium.ttf",
};

let resolvedDir: string | null = null;
export function marketingFontDir() {
  if (resolvedDir) return resolvedDir;
  const candidates = [
    path.resolve(import.meta.dirname, "public/fonts/marketing"),
    path.resolve(process.cwd(), "dist/public/fonts/marketing"),
    path.resolve(process.cwd(), "client/public/fonts/marketing"),
    path.resolve(import.meta.dirname, "../../client/public/fonts/marketing"),
  ];
  const found = candidates.find(dir => existsSync(path.join(dir, "Manrope-Medium.ttf")));
  if (!found) throw new Error("Marketing fonts are missing");
  resolvedDir = found;
  return found;
}

export function marketingFontFiles() {
  const dir = marketingFontDir();
  return Object.values(MARKETING_FONT_FILES).map(file => path.join(dir, file));
}

const parsed = new Map<string, opentype.Font>();
function font(family: string) {
  const cached = parsed.get(family);
  if (cached) return cached;
  const file = MARKETING_FONT_FILES[family];
  if (!file) throw new Error(`Unknown marketing font: ${family}`);
  const buffer = readFileSync(path.join(marketingFontDir(), file));
  const loaded = opentype.parse(buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength));
  parsed.set(family, loaded);
  return loaded;
}

export type Measure = (text: string, family: string, size: number, tracking?: number) => number;

/** Advance width in px, including kerning and letter-spacing (tracking in em). */
export const measureText: Measure = (text, family, size, tracking = 0) => {
  if (!text) return 0;
  const width = font(family).getAdvanceWidth(text, size, { kerning: true });
  return width + tracking * size * Math.max(0, Array.from(text).length - 1);
};

/** Cap height and descender as fractions of the font size (for vertical centring). */
export function fontMetrics(family: string) {
  const f = font(family);
  const unitsPerEm = f.unitsPerEm;
  const os2 = (f.tables as { os2?: { sCapHeight?: number } }).os2;
  return { capHeight: (os2?.sCapHeight ?? f.ascender * 0.7) / unitsPerEm, ascender: f.ascender / unitsPerEm, descender: Math.abs(f.descender) / unitsPerEm };
}
