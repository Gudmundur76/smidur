/**
 * Builds the `srcdoc` document for a generated app. The iframe must use `sandbox="allow-scripts allow-forms"`
 * (never allow-same-origin), so the app runs in an opaque origin without cookies, storage or network access.
 */
import { runtimeFontFaceCss } from "./runtimeFonts";

export const CODE_FRAME_SANDBOX = "allow-scripts allow-forms allow-pointer-lock";
export const CODE_FRAME_PROTOCOL = "amplify:v1";
/**
 * Bump whenever the runtime API changes (new vendor exports such as @amplify/motion). Production caches
 * /runtime/ files for hours, so the version query makes every frame load the matching vendor build.
 */
export const RUNTIME_VERSION = "70";

/** Prevent generated text from closing the surrounding element early. */
export function escapeInlineScript(source: string) {
  return source.replace(/<\/(script)/gi, "<\\/$1").replace(/<!--/g, "<\\!--");
}

export function escapeInlineStyle(source: string) {
  return source.replace(/<\/(style)/gi, "<\\/$1");
}

function cleanOrigin(origin: string) {
  const parsed = new URL(origin);
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") throw new Error("Óleyfilegur uppruni fyrir keyrsluramma.");
  return parsed.origin;
}

/** Path prefix of Visual Kit images in generated code (canonical, stored in specs and source). */
export const STORAGE_MEDIA_PREFIX = "/manus-storage/visual-kit/";
/** Same-origin proxy used inside the sandbox (the storage path redirects to a CDN that CSP blocks). */
export const SANDBOX_MEDIA_PREFIX = "/api/media/visual-kit/";
export function sandboxMediaPaths(source: string) {
  return source.split(STORAGE_MEDIA_PREFIX).join(SANDBOX_MEDIA_PREFIX);
}

export function buildCodeFrameDocument(input: { bundle: string; css: string; origin: string; initialRoute?: string; title?: string }) {
  const origin = cleanOrigin(input.origin);
  const csp = [
    "default-src 'none'",
    // Phase 67: 'wasm-unsafe-eval' only permits compiling WebAssembly (Draco/Meshopt model
    // decoders) — not eval(); blob: workers are the Draco decoder threads.
    `script-src 'unsafe-inline' 'wasm-unsafe-eval' ${origin}/runtime/`,
    "worker-src blob:",
    "style-src 'unsafe-inline'",
    `img-src ${origin} data: blob:`,
    `font-src ${origin} data:`,
    `media-src ${origin} data: blob:`,
    // Phase 44: same-origin fetch for GLB models via /api/media (opaque origin, no credentials).
    // 'self' covers standalone/preview pages; ${origin} covers the srcdoc frame whose base URL is
    // the host page while its own origin stays opaque.
    `connect-src 'self' ${origin} ${origin.replace(/^http/, "ws")} blob: data:`,
    "form-action 'none'",
    "base-uri 'none'",
    "frame-src 'none'",
    "object-src 'none'",
  ].join("; ");
  const route = JSON.stringify(input.initialRoute ?? "/").replace(/</g, "\\u003c");
  const title = (input.title ?? "Amplify app").replace(/[<>&"]/g, "");
  return `<!doctype html>
<html lang="is">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<title>${title}</title>
<script>globalThis.__AMPLIFY_INITIAL_ROUTE__ = ${route};</script>
<style>${runtimeFontFaceCss(origin)}</style>
<script src="${origin}/runtime/tailwind.js?v=${RUNTIME_VERSION}"></script>
<style type="text/tailwindcss">${escapeInlineStyle(sandboxMediaPaths(input.css))}</style>
<script src="${origin}/runtime/vendor.js?v=${RUNTIME_VERSION}"></script>
</head>
<body>
<div id="root"></div>
<script>${escapeInlineScript(sandboxMediaPaths(input.bundle))}</script>
<script>globalThis.__AMPLIFY_DEPS__.mount(globalThis.__AMPLIFY_APP__ && globalThis.__AMPLIFY_APP__.default);</script>
</body>
</html>`;
}
