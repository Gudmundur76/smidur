import { createRequire } from "node:module";
import { existsSync } from "node:fs";
import path from "node:path";
import { build, type Message, type Plugin } from "esbuild";
import { ENTRY_FILE, type CodeFile } from "./files";

/** Bare imports mapped to globals provided by the sandbox runtime (`/runtime/vendor.js`). */
const EXTERNAL_GLOBALS: Record<string, string> = {
  react: "react",
  "react/jsx-runtime": "jsxRuntime",
  "@amplify/sdk": "sdk",
  "@amplify/motion": "motion",
  "@amplify/game": "game",
};

/** lucide-react is bundled from the installed ESM build so only the icons a generated app uses are shipped. */
const require = createRequire(import.meta.url);
let lucideEntry: string | null = null;
function resolveLucideEntry() {
  if (!lucideEntry) {
    const manifestPath = require.resolve("lucide-react/package.json");
    const manifest = require(manifestPath) as { module?: string };
    lucideEntry = path.join(path.dirname(manifestPath), manifest.module ?? "dist/esm/lucide-react.js");
  }
  return lucideEntry;
}

/**
 * three.js (game projects) is bundled per-app from the installed ESM build, exactly like
 * lucide-react: only games pay the bytes. require.resolve("three/package.json") is blocked by
 * the package's exports map, so resolve the CJS main and swap it for the sibling ESM module.
 */
let threeEntry: string | null = null;
function resolveThreeEntry() {
  if (!threeEntry) {
    const cjsMain = require.resolve("three");
    threeEntry = path.join(path.dirname(cjsMain), "three.module.js");
  }
  return threeEntry;
}
/** Phase 44: GLTFLoader for Visual Kit GLB models; bundled once, shares the single three instance. */
const THREE_EXAMPLES_ALLOWED: Record<string, string> = {
  "three/examples/jsm/loaders/GLTFLoader.js": path.join("examples", "jsm", "loaders", "GLTFLoader.js"),
  /** Phase 48: cloning rigged GLB models keeps skeletons animated (plain .clone() freezes them). */
  "three/examples/jsm/utils/SkeletonUtils.js": path.join("examples", "jsm", "utils", "SkeletonUtils.js"),
};
/** Phase 53: cannon-es physics (game projects) — bundled per-app like three, never in vendor. */
let cannonEntry: string | null = null;
function resolveCannonEntry() {
  if (!cannonEntry) {
    // require.resolve("cannon-es") → dist/cannon-es.cjs.js; the ESM build sits next to it.
    cannonEntry = path.join(path.dirname(require.resolve("cannon-es")), "cannon-es.js");
  }
  return cannonEntry;
}
const threeExampleEntries = new Map<string, string>();
function resolveThreeExampleEntry(specifier: string) {
  let entry = threeExampleEntries.get(specifier);
  if (!entry) {
    const cjsMain = require.resolve("three");
    // require.resolve("three") → three/build/three.module.js; examples/ is a sibling of build/.
    entry = path.join(path.dirname(cjsMain), "..", THREE_EXAMPLES_ALLOWED[specifier]);
    threeExampleEntries.set(specifier, entry);
  }
  return entry;
}

/**
 * Phase 67: `@amplify/game/render` (graphics core) is bundled per game like three. Dev/tests use
 * the TypeScript source; the production image only has dist/, where build-runtime.mjs put the
 * pre-bundled ESM copy (three external, so it resolves to the game's single three instance).
 */
export const GAME_RENDER_SPECIFIER = "@amplify/game/render";
/** Phase 77: the asset library loaders live in the same pre-bundled graphics core. */
export const GAME_ASSETS_SPECIFIER = "@amplify/game/assets";
/** Phase 79: the dependency-free 2D graphics core (Canvas 2D stage, puppets, tiles, platformer). */
export const GAME_2D_SPECIFIER = "@amplify/game/2d";
let game2dEntry: string | null = null;
function resolveGame2dEntry() {
  if (!game2dEntry) {
    const candidates = [
      path.resolve(import.meta.dirname, "..", "..", "client", "src", "runtime", "twod.ts"),
      path.resolve(import.meta.dirname, "runtime-libs", "game-2d.js"),
      path.resolve(process.cwd(), "dist", "runtime-libs", "game-2d.js"),
    ];
    game2dEntry = candidates.find(candidate => existsSync(candidate)) ?? candidates[1];
  }
  return game2dEntry;
}
let gameRenderEntry: string | null = null;
function resolveGameRenderEntry() {
  if (!gameRenderEntry) {
    const candidates = [
      path.resolve(import.meta.dirname, "..", "..", "client", "src", "runtime", "render.ts"),
      path.resolve(import.meta.dirname, "runtime-libs", "game-render.js"),
      path.resolve(process.cwd(), "dist", "runtime-libs", "game-render.js"),
    ];
    gameRenderEntry = candidates.find(candidate => existsSync(candidate)) ?? candidates[1];
  }
  return gameRenderEntry;
}

const RESOLVE_EXTENSIONS = ["", ".tsx", ".ts", "/index.tsx", "/index.ts"];

export type CompileResult =
  | { ok: true; bundle: string; css: string; warnings: string[] }
  | { ok: false; errors: string[] };

function formatMessage(message: Message) {
  const location = message.location ? `${message.location.file.replace(/^virtual:/, "")}:${message.location.line}:${message.location.column}: ` : "";
  return `${location}${message.text}`.slice(0, 400);
}

function virtualFiles(files: CodeFile[]): Plugin {
  const sources = new Map(files.map(file => [file.path, file.content]));
  return {
    name: "amplify-virtual-files",
    setup(pluginBuild) {
      pluginBuild.onResolve({ filter: /.*/ }, args => {
        if (args.kind === "entry-point") return { path: path.posix.normalize(args.path), namespace: "virtual" };
        if (Object.hasOwn(EXTERNAL_GLOBALS, args.path)) return { path: args.path, namespace: "amplify-dep" };
        if (args.path === "lucide-react") return { path: resolveLucideEntry(), namespace: "file" };
        if (args.path === "three") return { path: resolveThreeEntry(), namespace: "file" };
        if (args.path === "cannon-es") return { path: resolveCannonEntry(), namespace: "file" };
        if (args.path === GAME_RENDER_SPECIFIER || args.path === GAME_ASSETS_SPECIFIER) return { path: resolveGameRenderEntry(), namespace: "file" };
        if (args.path === GAME_2D_SPECIFIER) return { path: resolveGame2dEntry(), namespace: "file" };
        if (THREE_EXAMPLES_ALLOWED[args.path]) return { path: resolveThreeExampleEntry(args.path), namespace: "file" };
        // Inside the real lucide-react package: let esbuild resolve its own relative modules.
        if (args.namespace === "file") return undefined;
        if (!args.path.startsWith(".")) {
          return { errors: [{ text: `Pakkinn „${args.path}“ er ekki leyfður. Leyfðir pakkar: react, lucide-react, @amplify/sdk, @amplify/motion (í leikjaverkefnum einnig three, three/examples/jsm/loaders/GLTFLoader.js, three/examples/jsm/utils/SkeletonUtils.js, cannon-es, @amplify/game, @amplify/game/render, @amplify/game/assets og @amplify/game/2d).` }] };
        }
        const base = path.posix.normalize(path.posix.join(path.posix.dirname(args.importer), args.path));
        if (base.endsWith(".css")) return { path: base, namespace: "amplify-empty" };
        for (const extension of RESOLVE_EXTENSIONS) {
          const candidate = `${base}${extension}`;
          if (sources.has(candidate)) return { path: candidate, namespace: "virtual" };
        }
        return { errors: [{ text: `Skráin „${args.path}“ fannst ekki (frá ${args.importer}).` }] };
      });
      pluginBuild.onLoad({ filter: /.*/, namespace: "virtual" }, args => {
        const contents = sources.get(args.path);
        if (contents === undefined) return { errors: [{ text: `Skráin ${args.path} fannst ekki.` }] };
        return { contents, loader: args.path.endsWith(".json") ? "json" : args.path.endsWith(".ts") ? "ts" : "tsx", resolveDir: path.posix.dirname(args.path) };
      });
      pluginBuild.onLoad({ filter: /.*/, namespace: "amplify-dep" }, args => ({
        contents: `module.exports = globalThis.__AMPLIFY_DEPS__[${JSON.stringify(EXTERNAL_GLOBALS[args.path])}];`,
        loader: "js",
      }));
      pluginBuild.onLoad({ filter: /.*/, namespace: "amplify-empty" }, () => ({ contents: "", loader: "js" }));
    },
  };
}

/** Bundle generated files into one IIFE that exposes `globalThis.__AMPLIFY_APP__.default`. Never touches the real file system. */
export async function compileProject(files: CodeFile[]): Promise<CompileResult> {
  const tsFiles = files.filter(file => !file.path.endsWith(".css"));
  const css = files.filter(file => file.path.endsWith(".css")).map(file => file.content).join("\n");
  try {
    const result = await build({
      entryPoints: [ENTRY_FILE],
      bundle: true,
      write: false,
      format: "iife",
      // Phase 77: three's DRACOLoader computes default decoder URLs from import.meta.url at module
      // load; in an IIFE that is undefined and `new URL()` throws, killing the whole app. Give it a
      // harmless absolute base — the runtime always sets the real decoder path.
      define: { "import.meta.url": JSON.stringify("https://amplify.invalid/runtime/three/") },
      globalName: "__AMPLIFY_APP__",
      platform: "browser",
      target: "es2020",
      jsx: "automatic",
      minify: true,
      legalComments: "none",
      logLevel: "silent",
      plugins: [virtualFiles(tsFiles)],
    });
    const bundle = result.outputFiles?.[0]?.text ?? "";
    if (!bundle) return { ok: false, errors: ["Þýðing skilaði engum kóða."] };
    return { ok: true, bundle, css, warnings: result.warnings.map(formatMessage).slice(0, 20) };
  } catch (error) {
    const failure = error as { errors?: Message[] };
    if (Array.isArray(failure.errors) && failure.errors.length) return { ok: false, errors: failure.errors.map(formatMessage).slice(0, 20) };
    return { ok: false, errors: [error instanceof Error ? error.message.slice(0, 400) : "Óþekkt þýðingarvilla."] };
  }
}
