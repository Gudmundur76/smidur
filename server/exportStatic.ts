/**
 * Phase 36 — Sjálfstæður statískur útflutningur birtra kóðaútgáfa.
 *
 * Útflutningurinn er ZIP-mappa (index.html + runtime/ + fonts/ + assets/) sem má setja á
 * hvern netþjón sem er — Netlify, Cloudflare Pages eða eigin vél — undir notandans eigin
 * léni. Efnin koma aðeins úr þýddri útgáfu sem Amplify þýddi sjálfur (kóðaútgáfa), aldrei
 * beint frá notendum.
 */
import path from "node:path";
import { existsSync } from "node:fs";
import { zipSync, strToU8 } from "fflate";
import { escapeInlineScript, escapeInlineStyle, sandboxMediaPaths, RUNTIME_VERSION } from "../shared/codeFrame";
import { RUNTIME_FONT_PATH, runtimeFontFaceCss } from "../shared/runtimeFonts";
import { storageGetSignedUrl } from "./storage";

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

const IMAGE_TIMEOUT_MS = 15_000;
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_IMAGES = 48;
const VISUAL_KIT_PREFIX = "/manus-storage/visual-kit/";
/** Phase 83: games join a base path with hashed file names (`BASE + "hero_1a2b3c4d.png"`). */
const BARE_KEY_PATTERN = /(?<![A-Za-z0-9/._~-])([A-Za-z0-9][A-Za-z0-9-]{1,119}_[0-9a-f]{8}\.(?:png|jpe?g|webp|json))(?![A-Za-z0-9])/g;

/** Uppruni Amplify fyrir form innsendingar útfluttra vefja (CORS-index). */
export function amplifySubmitBase(env: NodeJS.ProcessEnv = process.env) {
  const candidate = (env.AMPLIFY_PUBLIC_ORIGIN ?? "").trim() || (env.NODE_ENV === "production" ? "https://amplify.is" : "");
  if (!candidate) return null;
  try {
    const url = new URL(candidate);
    if (url.protocol !== "https:" || url.username || url.password) return null;
    return url.origin;
  } catch {
    return null;
  }
}

/** Safe, unique asset file name for an image reference inside the export. */
export function assetNameFor(key: string, contentType: string) {
  const clean = key.replace(/[^A-Za-z0-9._-]/g, "").slice(0, 80) || "mynd";
  const dot = clean.lastIndexOf(".");
  const base = dot > 0 ? clean.slice(0, dot) : clean;
  const ext = contentType.includes("png") ? "png" : contentType.includes("webp") ? "webp" : contentType.includes("gif") ? "gif" : "jpg";
  return `${base}.${ext}`;
}

/** Every visual-kit image key used by the bundle or css (`/manus-storage/visual-kit/<key>`). */
export function imageKeysFrom(sources: string[]): string[] {
  const found = new Set<string>();
  const pattern = /\/manus-storage\/(visual-kit\/[A-Za-z0-9._~-]{1,200})/g;
  for (const source of sources) {
    for (const match of source.matchAll(pattern)) {
      const key = match[1];
      if (key.includes("..")) continue;
      found.add(key);
      if (found.size >= MAX_IMAGES) break;
    }
    if (found.size >= MAX_IMAGES) break;
  }
  if (sources.some(source => source.includes(VISUAL_KIT_PREFIX))) {
    for (const source of sources) {
      for (const match of source.matchAll(BARE_KEY_PATTERN)) {
        if (found.size >= MAX_IMAGES) break;
        found.add(`visual-kit/${match[1]}`);
      }
    }
  }
  return [...found];
}

/**
 * Copies each referenced image into `assets/` and returns the rewrite map plus files. A failed
 * image is dropped (with a note) instead of failing the export — generated apps tolerate it.
 */
export async function fetchExportAssets(
  bundle: string,
  css: string,
  deps: { fetchImpl?: FetchLike; sign?: (key: string) => Promise<string> } = {},
): Promise<{ files: Record<string, Uint8Array>; rewrites: Map<string, string>; notes: string[]; prefixLocal: boolean }> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const sign = deps.sign ?? storageGetSignedUrl;
  const files: Record<string, Uint8Array> = {};
  const rewrites = new Map<string, string>();
  const notes: string[] = [];
  const keys = imageKeysFrom([bundle, css]);
  let prefixLocal = keys.length > 0;
  await Promise.all(keys.map(async key => {
    try {
      const signed = await sign(key);
      const upstream = await fetchImpl(signed, { signal: AbortSignal.timeout(IMAGE_TIMEOUT_MS) });
      if (!upstream.ok) throw new Error(`status ${upstream.status}`);
      const type = (upstream.headers.get("content-type") ?? "").toLowerCase();
      const isJson = key.endsWith(".json");
      if (isJson ? !/json|text\/plain|octet-stream/.test(type) : !type.startsWith("image/")) throw new Error("wrong content type");
      const bytes = new Uint8Array(await upstream.arrayBuffer());
      if (bytes.byteLength > MAX_IMAGE_BYTES) throw new Error("too large");
      const base = key.replace(/^visual-kit\//, "");
      // Hashed names keep their exact file name so `BASE + name` joins still resolve locally.
      const name = /_[0-9a-f]{8}\.(?:png|jpe?g|webp|json)$/.test(base) ? base : assetNameFor(base, type);
      let finalName = name;
      let counter = 2;
      while (files[`assets/${finalName}`]) finalName = name.replace(/(\.[a-z]+)?$/, `-${counter}$1`);
      files[`assets/${finalName}`] = bytes;
      rewrites.set(`/manus-storage/${key}`, `assets/${finalName}`);
    } catch {
      prefixLocal = false;
      notes.push(`Asset "${key}" could not be included (skipped).`);
    }
  }));
  return { files, rewrites, notes, prefixLocal };
}

function replaceAll(source: string, rewrites: Map<string, string>) {
  let out = source;
  for (const [key, value] of rewrites) out = out.split(key).join(value);
  return out;
}

/**
 * Same asset-path rewriting for any text that ships in an export (css, bundle, and — in the developer export —
 * the TypeScript sources), so a rebuilt project resolves its images exactly like the prebuilt one.
 */
export function localizeForExport(source: string, opts: { images: Map<string, string>; prefixLocal?: boolean; submitBase: string | null }) {
  // Games may hard-code the absolute origin (https://amplify.is/manus-storage/...): normalise it first, otherwise the
  // local rewrite would leave "https://amplify.is" glued in front of "assets/".
  source = source.replace(/https?:\/\/[A-Za-z0-9.-]+(?::\d+)?(?=\/manus-storage\/)/g, "");
  const withLocal = opts.prefixLocal ? replaceAll(source, opts.images).split(VISUAL_KIT_PREFIX).join("assets/") : replaceAll(source, opts.images);
  let out = sandboxMediaPaths(withLocal);
  if (opts.submitBase) out = out.split("/api/media/visual-kit/").join(`${opts.submitBase}/api/media/visual-kit/`);
  return out;
}
export type StaticExportInput = {
  title: string;
  bundle: string;
  css: string;
  /** Phase 43: public slug of the published project; enables submits + leaderboards in exports. */
  publicSlug?: string | null;
  /** Phase 83: document language (games are English). */
  lang?: string;
};

/** Builds the standalone index.html for a compiled code version. */
export function buildExportDocument(input: StaticExportInput & { submitBase: string | null; images: Map<string, string>; prefixLocal?: boolean }) {
  const localOpts = { images: input.images, prefixLocal: input.prefixLocal, submitBase: input.submitBase };
  const css = localizeForExport(input.css, localOpts);
  let bundle = localizeForExport(input.bundle, localOpts);
  // Phase 77: CC0 library assets stay hosted by Amplify (immutable, CORS *).
  const usesLibrary = Boolean(input.submitBase) && bundle.includes("/api/game-assets/");
  if (usesLibrary) bundle = bundle.split("/api/game-assets/").join(`${input.submitBase}/api/game-assets/`);
  const title = input.title.replace(/[<>&"]/g, "").slice(0, 120);
  const submit = input.submitBase ? JSON.stringify(`${input.submitBase}/api/public/submit`) : "null";
  const slug = input.publicSlug ? JSON.stringify(input.publicSlug) : "null";
  const list = input.submitBase && input.publicSlug ? JSON.stringify(`${input.submitBase}/api/public/entries?slug=${encodeURIComponent(input.publicSlug)}`) : "null";
  // Static CSP: scripts/styles self-contained, images and fonts local, form submits reach Amplify only.
  const csp = [
    "default-src 'none'",
    "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'",
    "worker-src blob:",
    "style-src 'unsafe-inline'",
    `img-src 'self' data: blob:${usesLibrary || (input.submitBase && bundle.includes(`${input.submitBase}/api/media/`)) ? ` ${input.submitBase}` : ""}`,
    "font-src 'self' data:",
    `connect-src 'self' blob: data:${input.submitBase ? ` ${input.submitBase}` : ""}`,
    "base-uri 'none'",
    "frame-src 'none'",
    "object-src 'none'",
  ].join("; ");
  return `<!doctype html>
<html lang="${input.lang === "en" ? "en" : "is"}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<title>${title}</title>
<style>${runtimeFontFaceCss("").split(RUNTIME_FONT_PATH).join("fonts/")}</style>
<script>globalThis.__AMPLIFY_EXPORT_SUBMIT_URL__ = ${submit};</script>
<script>globalThis.__AMPLIFY_EXPORT_SLUG__ = ${slug};globalThis.__AMPLIFY_EXPORT_LIST_URL__ = ${list};</script>
<script src="runtime/tailwind.js?v=${RUNTIME_VERSION}"></script>
<style type="text/tailwindcss">${escapeInlineStyle(css)}</style>
<script src="runtime/vendor.js?v=${RUNTIME_VERSION}"></script>
</head>
<body>
<div id="root"></div>
<script>${escapeInlineScript(bundle)}</script>
<script>globalThis.__AMPLIFY_DEPS__.mount(globalThis.__AMPLIFY_APP__ && globalThis.__AMPLIFY_APP__.default);</script>
</body>
</html>`;
}

const MODULE_DIR = import.meta.dirname ?? ".";

/** Production bundles resolve to dist/; dev resolves to server/. */
export function runtimeAssetDirs(moduleDir = MODULE_DIR, exists: (dir: string) => boolean = existsSync) {
  const distRuntime = path.resolve(moduleDir, "public/runtime");
  const devRuntime = path.resolve(moduleDir, "../client/public/runtime");
  const runtimeDir = exists(distRuntime) ? distRuntime : devRuntime;
  const bundledFonts = path.join(runtimeDir, "fonts");
  const devFonts = path.resolve(moduleDir, "../client/runtime-fonts");
  return { runtimeDir, fontsDir: exists(bundledFonts) ? bundledFonts : devFonts };
}

/** Reads runtime files from disk; folder names mirror /runtime/ inside Amplify. */
export async function readRuntimeFiles(options: { draco?: boolean } = {}): Promise<Record<string, Uint8Array>> {
  const { readFile, readdir } = await import("node:fs/promises");
  const { runtimeDir, fontsDir } = runtimeAssetDirs();
  const files: Record<string, Uint8Array> = {};
  for (const name of ["tailwind.js", "vendor.js"]) {
    try {
      files[`runtime/${name}`] = new Uint8Array(await readFile(path.join(runtimeDir, name)));
    } catch {
      // Missing runtime files fail the export loudly in buildStaticExport.
    }
  }
  if (options.draco) {
    // Phase 67: games using the render kit's model loader decode Draco GLBs locally.
    for (const name of ["draco_wasm_wrapper.js", "draco_decoder.wasm"]) {
      try {
        files[`runtime/draco/${name}`] = new Uint8Array(await readFile(path.join(runtimeDir, "draco", name)));
      } catch {
        // Uncompressed models still load without the decoder.
      }
    }
  }
  try {
    for (const name of await readdir(fontsDir)) {
      if (!name.endsWith(".woff2")) continue;
      files[`fonts/${name}`] = new Uint8Array(await readFile(path.join(fontsDir, name)));
    }
  } catch {
    // Fonts are optional for the document to run; system fallbacks apply.
  }
  return files;
}

export function safeTitle(title: string) {
  return (title.replace(/[^a-z0-9-]+/gi, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "vefur");
}

/** Full export of one compiled version → ZIP bytes ready to deploy anywhere. */
export async function buildStaticExport(input: StaticExportInput & { submitBase: string | null; fetchImpl?: FetchLike; sign?: (key: string) => Promise<string> }): Promise<StaticExportResult> {
  const assets = await fetchExportAssets(input.bundle, input.css, { fetchImpl: input.fetchImpl, sign: input.sign });
  const runtime = await readRuntimeFiles({ draco: input.bundle.includes("draco_wasm_wrapper") });
  if (!runtime["runtime/vendor.js"] || !runtime["runtime/tailwind.js"]) throw new Error("Keyrsluskrár runtime vantar í útflutning.");
  const html = buildExportDocument({ ...input, images: assets.rewrites, prefixLocal: assets.prefixLocal });
  const files: Record<string, Uint8Array> = {
    "index.html": strToU8(html),
    ...runtime,
    ...assets.files,
    "README.txt": strToU8(input.lang === "en" ? [
      "Built with Amplify (amplify.is) — standalone static export.",
      "",
      "Upload every file to your web server, or drag the folder onto Netlify / Cloudflare Pages.",
      input.submitBase ? `Scores and forms: submissions go to Amplify at ${input.submitBase}.` : "Scores and forms: no submissions are active in this export.",
      "",
      "Custom domain: point a CNAME record at your host and set the domain as primary there.",
    ].join("\n") : [
      "Vefur byggður í Amplify (amplify.is) — sjálfstæður statískur útflutningur.",
      "",
      "Settu allar skrár á netþjóninn eða ýttu möppunni á Netlify/Cloudflare Pages.",
      input.submitBase
        ? `Form: form innsendingar fara í Amplify á ${input.submitBase}.`
        : "Form: engin innsending er virk í þessum útflutningi.",
      "",
      "Eigið lén: vísaðu CNAME færslunni í hýsingarþjónustuna og settu lénið sem aðallén þar.",
    ].join("\n")),
  };
  const zip = zipSync(files, { level: 6 });
  return { fileName: `${safeTitle(input.title)}-amplify.zip`, files, zip, notes: assets.notes };
}

export type StaticExportResult = {
  fileName: string;
  files: Record<string, Uint8Array>;
  zip: Uint8Array;
  notes: string[];
};
