// Builds the sandbox runtime served at /runtime/ for generated Amplify apps.
// Output goes to client/public/runtime (git-ignored) so both Vite dev and production builds serve it.
import { build } from "esbuild";
import { copyFileSync, existsSync, mkdirSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outDir = path.join(root, "client/public/runtime");
const require = createRequire(import.meta.url);

mkdirSync(outDir, { recursive: true });

await build({
  entryPoints: [path.join(root, "client/src/runtime/vendor.tsx")],
  outfile: path.join(outDir, "vendor.js"),
  bundle: true,
  format: "iife",
  platform: "browser",
  target: "es2020",
  jsx: "automatic",
  minify: true,
  legalComments: "none",
  define: { "process.env.NODE_ENV": '"production"' },
  logLevel: "warning",
});

copyFileSync(require.resolve("@tailwindcss/browser"), path.join(outDir, "tailwind.js"));
// Phase 71: DOM screenshot helper for the website quality review, loaded on demand by vendor.js.
await build({
  entryPoints: [path.join(root, "client/src/runtime/capture.ts")],
  outfile: path.join(outDir, "capture.js"),
  bundle: true,
  format: "iife",
  platform: "browser",
  target: "es2020",
  minify: true,
  legalComments: "none",
  logLevel: "warning",
});
// Self-hosted OFL fonts for design skills (tracked in client/runtime-fonts, see shared/runtimeFonts.ts).
const fontSrc = path.join(root, "client/runtime-fonts");
const fontOut = path.join(outDir, "fonts");
mkdirSync(fontOut, { recursive: true });
const fonts = readdirSync(fontSrc).filter(name => name.endsWith(".woff2"));
for (const name of fonts) copyFileSync(path.join(fontSrc, name), path.join(fontOut, name));
// Phase 67: Draco decoder for compressed GLB models (fetched by DRACOLoader inside game frames).
const threeBuild = path.dirname(require.resolve("three"));
const dracoSrc = path.join(threeBuild, "..", "examples", "jsm", "libs", "draco", "gltf");
const dracoOut = path.join(outDir, "draco");
mkdirSync(dracoOut, { recursive: true });
for (const name of ["draco_decoder.wasm", "draco_wasm_wrapper.js"]) copyFileSync(path.join(dracoSrc, name), path.join(dracoOut, name));
// Phase 67: `@amplify/game/render` is bundled PER GAME by server/codegen/compile.ts. The production
// image ships only dist/ + node_modules, so pre-bundle the TypeScript source to plain ESM here with
// three kept external (each game resolves it to its single three instance).
await build({
  entryPoints: [path.join(root, "client/src/runtime/render.ts")],
  outfile: path.join(root, "dist/runtime-libs/game-render.js"),
  bundle: true,
  format: "esm",
  platform: "browser",
  target: "es2020",
  external: ["three", "three/*"],
  legalComments: "none",
  logLevel: "warning",
});
// Phase 79: `@amplify/game/2d` (no dependencies) is bundled per game the same way.
await build({
  entryPoints: [path.join(root, "client/src/runtime/twod.ts")],
  outfile: path.join(root, "dist/runtime-libs/game-2d.js"),
  bundle: true,
  format: "esm",
  platform: "browser",
  target: "es2020",
  legalComments: "none",
  logLevel: "warning",
});
// Phase 77: the CC0 asset catalogue ships inside dist/ (the production image only keeps dist/).
{
  const catalogSource = path.join(root, "shared/gameAssetCatalog.json");
  if (existsSync(catalogSource)) {
    mkdirSync(path.join(root, "dist/runtime-libs"), { recursive: true });
    copyFileSync(catalogSource, path.join(root, "dist/runtime-libs/game-asset-catalog.json"));
  }
}
console.log(`[runtime] built client/public/runtime/{vendor,tailwind}.js + ${fonts.length} fonts + draco + dist/runtime-libs/{game-render,game-2d}.js`);
