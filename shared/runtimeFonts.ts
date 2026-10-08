/**
 * Self-hosted OFL typefaces available to generated apps, the builder and DESIGN.md imports.
 * Files live in client/public/runtime/fonts (Latin subset — covers þ ð æ ö and „ “) and are
 * served from the app origin, so the sandboxed CodeFrame CSP (`font-src <origin>`) allows them.
 * Keep this list in sync with the files on disk (tested in server/designSkills.test.ts).
 */
export type RuntimeFontCategory = "serif" | "sans" | "mono" | "display";

export type RuntimeFontFace = { file: string; weight: string; style: "normal" | "italic" };

export type RuntimeFont = {
  family: string;
  category: RuntimeFontCategory;
  /** CSS fallback stack appended after the family name. */
  fallback: string;
  faces: RuntimeFontFace[];
  /** Weight range the family really supports (for prompt guidance). */
  weights: string;
};

export const RUNTIME_FONTS: ReadonlyArray<RuntimeFont> = [
  { family: "Fraunces", category: "serif", fallback: "Georgia, serif", weights: "100–900", faces: [{ file: "fraunces-var.woff2", weight: "100 900", style: "normal" }] },
  { family: "Manrope", category: "sans", fallback: "system-ui, sans-serif", weights: "200–800", faces: [{ file: "manrope-var.woff2", weight: "200 800", style: "normal" }] },
  { family: "Instrument Serif", category: "serif", fallback: "Georgia, serif", weights: "400 (+ skáletur)", faces: [{ file: "instrument-serif-400.woff2", weight: "400", style: "normal" }, { file: "instrument-serif-400-italic.woff2", weight: "400", style: "italic" }] },
  { family: "Hanken Grotesk", category: "sans", fallback: "system-ui, sans-serif", weights: "100–900", faces: [{ file: "hanken-grotesk-var.woff2", weight: "100 900", style: "normal" }] },
  { family: "Young Serif", category: "serif", fallback: "Georgia, serif", weights: "400", faces: [{ file: "young-serif-400.woff2", weight: "400", style: "normal" }] },
  { family: "Figtree", category: "sans", fallback: "system-ui, sans-serif", weights: "300–900", faces: [{ file: "figtree-var.woff2", weight: "300 900", style: "normal" }] },
  { family: "Archivo", category: "sans", fallback: "Arial, sans-serif", weights: "100–900", faces: [{ file: "archivo-var.woff2", weight: "100 900", style: "normal" }] },
  { family: "IBM Plex Mono", category: "mono", fallback: "ui-monospace, monospace", weights: "400, 500", faces: [{ file: "ibm-plex-mono-400.woff2", weight: "400", style: "normal" }, { file: "ibm-plex-mono-500.woff2", weight: "500", style: "normal" }] },
  { family: "Cormorant", category: "serif", fallback: "Georgia, serif", weights: "300–700", faces: [{ file: "cormorant-var.woff2", weight: "300 700", style: "normal" }] },
  { family: "Nunito Sans", category: "sans", fallback: "system-ui, sans-serif", weights: "200–1000", faces: [{ file: "nunito-sans-var.woff2", weight: "200 1000", style: "normal" }] },
  { family: "Anton", category: "display", fallback: "Impact, sans-serif", weights: "400", faces: [{ file: "anton-400.woff2", weight: "400", style: "normal" }] },
  { family: "JetBrains Mono", category: "mono", fallback: "ui-monospace, monospace", weights: "100–800", faces: [{ file: "jetbrains-mono-var.woff2", weight: "100 800", style: "normal" }] },
  { family: "Plus Jakarta Sans", category: "sans", fallback: "system-ui, sans-serif", weights: "200–800", faces: [{ file: "plus-jakarta-sans-var.woff2", weight: "200 800", style: "normal" }] },
  { family: "Bricolage Grotesque", category: "display", fallback: "system-ui, sans-serif", weights: "200–800", faces: [{ file: "bricolage-grotesque-var.woff2", weight: "200 800", style: "normal" }] },
  { family: "Nunito", category: "sans", fallback: "system-ui, sans-serif", weights: "200–1000", faces: [{ file: "nunito-var.woff2", weight: "200 1000", style: "normal" }] },
  { family: "Inter", category: "sans", fallback: "system-ui, sans-serif", weights: "100–900", faces: [{ file: "inter-var.woff2", weight: "100 900", style: "normal" }] },
];

export const RUNTIME_FONT_FAMILIES = RUNTIME_FONTS.map(font => font.family);
export type RuntimeFontFamily = (typeof RUNTIME_FONTS)[number]["family"];

export const RUNTIME_FONT_PATH = "/runtime/fonts/";

export function runtimeFont(family: string): RuntimeFont | undefined {
  const wanted = family.trim().toLowerCase();
  return RUNTIME_FONTS.find(font => font.family.toLowerCase() === wanted);
}

/** `"Fraunces", Georgia, serif` — safe to embed in CSS (families are a fixed allowlist). */
export function fontStack(family: string): string {
  const font = runtimeFont(family);
  if (!font) return "system-ui, sans-serif";
  return `"${font.family}", ${font.fallback}`;
}

/**
 * @font-face rules for every runtime font. `origin` is "" for same-document use (the builder)
 * or the app origin for the sandboxed srcdoc frame. Browsers only download faces actually used.
 */
export function runtimeFontFaceCss(origin = ""): string {
  const base = `${origin.replace(/\/+$/, "")}${RUNTIME_FONT_PATH}`;
  return RUNTIME_FONTS.flatMap(font => font.faces.map(face =>
    `@font-face{font-family:"${font.family}";src:url("${base}${face.file}") format("woff2");font-weight:${face.weight};font-style:${face.style};font-display:swap;}`,
  )).join("\n");
}
