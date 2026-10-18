/**
 * Phase 122 — developer export.
 *
 * A clean project a developer can keep working on outside Amplify:
 *   <name>/README.md            how it is organised and how to run it (English)
 *   <name>/package.json         `npm run build` rebuilds play/, `npm run serve` hosts it
 *   <name>/build.mjs            esbuild script with the same import rules as Amplify's own build
 *   <name>/src/**               the project's own source files (asset paths already point at play/assets/)
 *   <name>/libs/*.js            Amplify's prebuilt 2D / render cores, only when the game imports them
 *   <name>/index.template.html  the page shell build.mjs fills with the bundle and css
 *   <name>/play/**              the ready-to-deploy static build (same files as the plain ZIP export)
 *
 * The React / motion / sdk runtime stays a prebuilt file (play/runtime/vendor.js); that is stated in the README.
 */
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { strToU8, zipSync } from "fflate";
import type { CodeFile } from "./codegen/files";
import { buildExportDocument, buildStaticExport, fetchExportAssets, localizeForExport, safeTitle, type StaticExportInput, type StaticExportResult } from "./exportStatic";

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

const CSS_MARK = "/*__AMPLIFY_CSS__*/";
const JS_MARK = "/*__AMPLIFY_BUNDLE__*/";
const LIB_FILES = ["game-2d.js", "game-render.js"] as const;

/** Where the production image keeps the prebuilt cores; dev falls back to a built dist/. */
export function runtimeLibDirs(moduleDir = import.meta.dirname ?? ".", cwd = process.cwd()) {
  return [path.resolve(moduleDir, "runtime-libs"), path.resolve(cwd, "dist", "runtime-libs")];
}

export async function readRuntimeLibs(dirs = runtimeLibDirs()): Promise<Record<string, Uint8Array>> {
  const out: Record<string, Uint8Array> = {};
  const dir = dirs.find(candidate => existsSync(candidate));
  if (!dir) return out;
  for (const name of LIB_FILES) {
    try {
      out[`libs/${name}`] = new Uint8Array(await readFile(path.join(dir, name)));
    } catch {
      // A missing core is reported in the README instead of failing the export.
    }
  }
  return out;
}

export const BUILD_SCRIPT = String.raw`// Rebuilds play/index.html from src/. Run: npm install && npm run build   (add --dev to skip minifying)
import { build } from "esbuild";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));
const dev = process.argv.includes("--dev");

// Provided at runtime by play/runtime/vendor.js (React, motion, sdk, game helpers), exactly as inside Amplify.
const GLOBALS = { react: "react", "react/jsx-runtime": "jsxRuntime", "@amplify/sdk": "sdk", "@amplify/motion": "motion", "@amplify/game": "game" };
// Amplify's prebuilt graphics cores, shipped in libs/.
const LIBS = { "@amplify/game/2d": "libs/game-2d.js", "@amplify/game/render": "libs/game-render.js", "@amplify/game/assets": "libs/game-render.js" };

const amplify = {
  name: "amplify",
  setup(b) {
    b.onResolve({ filter: /.*/ }, args => {
      if (Object.hasOwn(GLOBALS, args.path)) return { path: args.path, namespace: "amplify-dep" };
      if (Object.hasOwn(LIBS, args.path)) return { path: path.join(root, LIBS[args.path]) };
      if (args.path.endsWith(".css") && args.kind !== "entry-point") return { path: args.path, namespace: "amplify-empty" };
      return undefined;
    });
    b.onLoad({ filter: /.*/, namespace: "amplify-dep" }, args => ({
      contents: "module.exports = globalThis.__AMPLIFY_DEPS__[" + JSON.stringify(GLOBALS[args.path]) + "];",
      loader: "js",
    }));
    b.onLoad({ filter: /.*/, namespace: "amplify-empty" }, () => ({ contents: "", loader: "js" }));
  },
};

function cssFiles(dir) {
  const found = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) found.push(...cssFiles(full));
    else if (entry.name.endsWith(".css")) found.push(full);
  }
  return found.sort();
}

const result = await build({
  entryPoints: [path.join(root, "src/App.tsx")],
  bundle: true,
  write: false,
  format: "iife",
  globalName: "__AMPLIFY_APP__",
  platform: "browser",
  target: "es2020",
  jsx: "automatic",
  minify: !dev,
  legalComments: "none",
  logLevel: "info",
  define: { "import.meta.url": JSON.stringify("https://amplify.invalid/runtime/three/") },
  plugins: [amplify],
});
const css = cssFiles(path.join(root, "src")).map(file => readFileSync(file, "utf8")).join("\n");
const js = result.outputFiles[0].text;
const html = readFileSync(path.join(root, "index.template.html"), "utf8")
  .replace(${JSON.stringify(CSS_MARK)}, () => css.replace(/<\/(style)/gi, "<\\/$1"))
  .replace(${JSON.stringify(JS_MARK)}, () => js.replace(/<\/(script)/gi, "<\\/$1").replace(/<!--/g, "<\\!--"));
writeFileSync(path.join(root, "play/index.html"), html);
console.log("Built play/index.html (" + Math.round(html.length / 1024) + " kB). Serve it with: npm run serve");
`;

function readme(input: { title: string; usesLibs: boolean; libsMissing: boolean; notes: string[]; hasSubmit: boolean }) {
  return [
    `# ${input.title}`,
    "",
    "A game built with Amplify (amplify.is), exported as a project you can keep developing anywhere.",
    "",
    "## Quick start",
    "",
    "```bash",
    "npm install        # esbuild, three, cannon-es, lucide-react",
    "npm run build      # src/ -> play/index.html   (npm run build -- --dev skips minifying)",
    "npm run serve      # http://localhost:3000, any static server works",
    "```",
    "",
    "`play/` is already built, so you can also just open it through any static host (Netlify, Cloudflare Pages, itch.io, your own server) without installing anything.",
    "",
    "## Layout",
    "",
    "| Path | What it is |",
    "|---|---|",
    "| `src/App.tsx` | Entry point. Everything the game does starts here. |",
    "| `src/**` | The rest of your game: components, game logic, styles (`*.css` are concatenated into the page). |",
    "| `libs/` | Amplify's prebuilt 2D / render cores that `@amplify/game/2d`, `@amplify/game/render` and `@amplify/game/assets` resolve to." + (input.usesLibs ? "" : " (not needed by this game, so absent)") + " |",
    "| `build.mjs` | The build script: about 60 lines of esbuild with the same import rules Amplify uses. Edit it freely. |",
    "| `index.template.html` | Page shell. build.mjs injects the css and the bundle into it. |",
    "| `play/` | The deployable site: `index.html`, `runtime/` (prebuilt React + Amplify helpers), `fonts/`, `assets/` (images and sprite atlases). |",
    "",
    "## What the imports mean",
    "",
    "- `react`, `react/jsx-runtime`, `@amplify/sdk`, `@amplify/motion` and `@amplify/game` are **not bundled**. They come from `play/runtime/vendor.js` at run time (React 19 and the Amplify helpers). Keep `play/runtime/` next to `index.html`.",
    "- `@amplify/game/2d`, `@amplify/game/render`, `@amplify/game/assets` are bundled from `libs/`. `three` is resolved from `node_modules`, so there is a single three.js instance.",
    "- Other npm packages are not wired up. To add one, install it and it will bundle like any esbuild dependency; only the packages above are guaranteed to work with `play/runtime/`.",
    "- Source files already point at `play/assets/...` for images. Put new images there and reference them the same way.",
    "",
    "## Good to know",
    "",
    input.hasSubmit
      ? "- Leaderboards and form submits call Amplify's public endpoints (amplify.is). They keep working from any domain; rate limits apply."
      : "- This export has no online features switched on.",
    "- Telegram, payments and sign-in provided by the Amplify platform only work inside Amplify. A standalone copy runs as a guest.",
    "- The files under `play/runtime/` and `libs/` are Amplify's runtime. Keep them with the project; see https://amplify.is for terms.",
    ...(input.libsMissing ? ["- The prebuilt game cores could not be bundled into this export. Re-export from Amplify, or contact support, before running `npm run build`."] : []),
    ...(input.notes.length ? ["", "## Export notes", "", ...input.notes.map(note => `- ${note}`)] : []),
    "",
  ].join("\n");
}

export type DeveloperExportInput = StaticExportInput & {
  submitBase: string | null;
  files: CodeFile[];
  fetchImpl?: FetchLike;
  sign?: (key: string) => Promise<string>;
  /** Tests inject the prebuilt cores instead of reading dist/. */
  libs?: Record<string, Uint8Array>;
};

/** Full developer export → ZIP bytes. */
export async function buildDeveloperExport(input: DeveloperExportInput): Promise<StaticExportResult> {
  const staticExport = await buildStaticExport(input);
  const assets = await fetchExportAssets(input.bundle, input.css, { fetchImpl: input.fetchImpl, sign: input.sign });
  const opts = { images: assets.rewrites, prefixLocal: assets.prefixLocal, submitBase: input.submitBase };
  const root = safeTitle(input.title);
  const out: Record<string, Uint8Array> = {};

  // Deployable build, minus the plain export's Icelandic README.
  for (const [name, bytes] of Object.entries(staticExport.files)) if (name !== "README.txt") out[`${root}/play/${name}`] = bytes;

  const sources = input.files.filter(file => /^src\//.test(file.path));
  for (const file of sources) out[`${root}/${file.path}`] = strToU8(localizeForExport(file.content, opts));

  const usesLibs = sources.some(file => /@amplify\/game\/(2d|render|assets)/.test(file.content));
  const libs = usesLibs ? (input.libs ?? await readRuntimeLibs()) : {};
  for (const [name, bytes] of Object.entries(libs)) out[`${root}/${name}`] = bytes;
  const libsMissing = usesLibs && LIB_FILES.every(name => !libs[`libs/${name}`]);

  out[`${root}/index.template.html`] = strToU8(buildExportDocument({ ...input, bundle: JS_MARK, css: CSS_MARK, images: assets.rewrites, prefixLocal: false }));
  out[`${root}/build.mjs`] = strToU8(BUILD_SCRIPT);
  out[`${root}/package.json`] = strToU8(JSON.stringify({
    name: root.toLowerCase(),
    version: "1.0.0",
    private: true,
    type: "module",
    scripts: { build: "node build.mjs", serve: "npx --yes serve play -l 3000" },
    dependencies: { "cannon-es": "^0.20.0", "lucide-react": "^0.453.0", three: "^0.186.1" },
    devDependencies: { esbuild: "^0.25.10" },
  }, null, 2) + "\n");
  out[`${root}/.gitignore`] = strToU8("node_modules\n");
  out[`${root}/README.md`] = strToU8(readme({ title: input.title.replace(/[<>&"]/g, "").slice(0, 120), usesLibs, libsMissing, notes: staticExport.notes, hasSubmit: Boolean(input.submitBase) }));

  return { fileName: `${root}-source.zip`, files: out, zip: zipSync(out, { level: 6 }), notes: staticExport.notes };
}
