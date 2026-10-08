// Builds the sandbox runtime served at /runtime/ for generated Amplify apps.
// Output goes to client/public/runtime (git-ignored) so both Vite dev and production builds serve it.
import { build } from "esbuild";
import { copyFileSync, mkdirSync, readdirSync } from "node:fs";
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
// Self-hosted OFL fonts for design skills (tracked in client/runtime-fonts, see shared/runtimeFonts.ts).
const fontSrc = path.join(root, "client/runtime-fonts");
const fontOut = path.join(outDir, "fonts");
mkdirSync(fontOut, { recursive: true });
const fonts = readdirSync(fontSrc).filter(name => name.endsWith(".woff2"));
for (const name of fonts) copyFileSync(path.join(fontSrc, name), path.join(fontOut, name));
console.log(`[runtime] built client/public/runtime/{vendor,tailwind}.js + ${fonts.length} fonts`);
