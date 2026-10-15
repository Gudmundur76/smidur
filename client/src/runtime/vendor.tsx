/**
 * Sandbox runtime for generated Amplify apps. Built by `scripts/build-runtime.mjs` into `/runtime/vendor.js`
 * and loaded inside an `<iframe sandbox="allow-scripts allow-forms">` (opaque origin, no network).
 * Generated bundles resolve `react`, `react/jsx-runtime`, `@amplify/sdk` and `@amplify/motion` from `globalThis.__AMPLIFY_DEPS__`.
 *
 * Phase 36 — static export: when `__AMPLIFY_EXPORT_SUBMIT_URL__` is set (standalone exported
 * sites), form submits go directly to that HTTPS endpoint instead of the sandbox parent.
 */
import * as React from "react";
import * as jsxRuntime from "react/jsx-runtime";
import { createRoot } from "react-dom/client";
import { motion } from "./motion";
import { game } from "./game";
import { configureInspect, setInspect } from "./inspect";
import { auth, data, device, handleBackendMessage, handlePaymentMessage, payments, RequireUser, useList, usePaymentReturn, useUser } from "./backend";
import { handleTelegramMessage, telegram } from "./telegram";

type SubmitResult = { ok: boolean; error?: string };
type ListEntry = { data: Record<string, unknown>; createdAt: string };
type ListResult = { ok: boolean; entries?: ListEntry[]; error?: string };
type ParentMessage =
  | { type: "amplify:submit-result"; id: string; ok: boolean; error?: string }
  | { type: "amplify:list-result"; id: string; ok: boolean; entries?: ListEntry[]; error?: string }
  | { type: "amplify:navigate"; path: string }
  | { type: "amplify:playtest"; durationMs?: number }
  | { type: "amplify:screenshot" }
  | { type: "amplify:inspect"; on?: boolean };

const PROTOCOL = "amplify:v1";
const SUBMIT_TIMEOUT_MS = 20_000;

/** Absolute HTTPS URL injected by static exports; null inside the sandboxed builder frame. */
function exportSubmitUrl(): string | null {
  const value = (globalThis as { __AMPLIFY_EXPORT_SUBMIT_URL__?: unknown }).__AMPLIFY_EXPORT_SUBMIT_URL__;
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password ? url.toString() : null;
  } catch {
    return null;
  }
}

/** Public entries endpoint for exported sites (leaderboards etc.); null inside the builder frame. */
function exportListUrl(): string | null {
  const value = (globalThis as { __AMPLIFY_EXPORT_LIST_URL__?: unknown }).__AMPLIFY_EXPORT_LIST_URL__;
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password ? url.toString() : null;
  } catch {
    return null;
  }
}

/** Public slug injected into exported sites so submits/leaderboards reach the right project. */
function exportSlug(): string | null {
  const value = (globalThis as { __AMPLIFY_EXPORT_SLUG__?: unknown }).__AMPLIFY_EXPORT_SLUG__;
  return typeof value === "string" && /^[a-z0-9-]{3,80}$/.test(value) ? value : null;
}

function post(message: Record<string, unknown>) {
  window.parent.postMessage({ protocol: PROTOCOL, ...message }, "*");
}

function normalizePath(path: string) {
  const clean = `/${String(path ?? "").replace(/^#?\/*/, "")}`.split(/[?#]/)[0];
  return clean.length > 1 ? clean.replace(/\/+$/, "") : "/";
}

function readInitialRoute() {
  const injected = (globalThis as { __AMPLIFY_INITIAL_ROUTE__?: unknown }).__AMPLIFY_INITIAL_ROUTE__;
  if (typeof injected === "string") return injected;
  return new URLSearchParams(window.location.hash.slice(1)).get("route") ?? "/";
}
let currentRoute = normalizePath(readInitialRoute());
const routeListeners = new Set<() => void>();
configureInspect(() => currentRoute);

export function navigate(path: string) {
  const next = normalizePath(path);
  if (next === currentRoute) return;
  currentRoute = next;
  routeListeners.forEach(listener => listener());
  window.scrollTo({ top: 0 });
  post({ type: "amplify:route", path: next });
}

export function useRoute() {
  return React.useSyncExternalStore(
    listener => {
      routeListeners.add(listener);
      return () => routeListeners.delete(listener);
    },
    () => currentRoute,
  );
}

type LinkProps = Omit<React.AnchorHTMLAttributes<HTMLAnchorElement>, "href"> & { to: string };

export function Link({ to, onClick, children, ...rest }: LinkProps) {
  return React.createElement(
    "a",
    {
      ...rest,
      href: `#${normalizePath(to)}`,
      onClick: (event: React.MouseEvent<HTMLAnchorElement>) => {
        onClick?.(event);
        if (event.defaultPrevented) return;
        event.preventDefault();
        navigate(to);
      },
    },
    children,
  );
}

const pendingSubmits = new Map<string, (result: SubmitResult) => void>();

/** Submits a form entry: fetch in exported sites, postMessage to Amplify inside the sandbox. */
export function submit(entityId: string, data: Record<string, unknown>): Promise<SubmitResult> {
  const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  const payload = JSON.parse(JSON.stringify(data ?? {}));
  const exportUrl = exportSubmitUrl();
  if (exportUrl) {
    return fetch(exportUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ slug: exportSlug(), entityId: String(entityId).slice(0, 128), data: payload }),
      signal: timeoutSignal(SUBMIT_TIMEOUT_MS),
    })
      .then(response => {
        if (!response.ok) return { ok: false, error: "Ekki tókst að senda formið." };
        return { ok: true };
      })
      .catch(() => ({ ok: false, error: "Tenging rofnaði. Reyndu aftur." }));
  }
  return new Promise(resolve => {
    const timer = window.setTimeout(() => {
      pendingSubmits.delete(id);
      resolve({ ok: false, error: "Tenging rofnaði. Reyndu aftur." });
    }, SUBMIT_TIMEOUT_MS);
    pendingSubmits.set(id, result => {
      window.clearTimeout(timer);
      resolve(result);
    });
    post({ type: "amplify:submit", id, entityId: String(entityId), data: payload });
  });
}

const pendingLists = new Map<string, (result: ListResult) => void>();

/** Lists the newest public entries of an entity (leaderboards): postMessage in the builder, fetch in exports. */
export function list(entityId: string): Promise<ListResult> {
  const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  const exportUrl = exportListUrl();
  if (exportUrl) {
    const url = `${exportUrl}${exportUrl.includes("?") ? "&" : "?"}entity=${encodeURIComponent(String(entityId).slice(0, 64))}`;
    return fetch(url, { signal: timeoutSignal(SUBMIT_TIMEOUT_MS) })
      .then(response => response.json().catch(() => null))
      .then(body => {
        if (!body || body.ok !== true || !Array.isArray(body.entries)) return { ok: false, error: "Stigataflan er ekki aðgengileg." } as ListResult;
        return { ok: true, entries: body.entries.slice(0, 25) } as ListResult;
      })
      .catch(() => ({ ok: false, error: "Tenging rofnaði. Reyndu aftur." }) as ListResult);
  }
  return new Promise(resolve => {
    const timer = window.setTimeout(() => {
      pendingLists.delete(id);
      resolve({ ok: false, error: "Tenging rofnaði. Reyndu aftur." });
    }, SUBMIT_TIMEOUT_MS);
    pendingLists.set(id, result => {
      window.clearTimeout(timer);
      resolve(result);
    });
    post({ type: "amplify:list", id, entityId: String(entityId) });
  });
}

/** Phase 66: AbortSignal.timeout is Safari 16+/Firefox 100+; fall back to AbortController. */
function timeoutSignal(ms: number): AbortSignal | undefined {
  if (typeof AbortSignal !== "undefined" && typeof (AbortSignal as { timeout?: unknown }).timeout === "function") return AbortSignal.timeout(ms);
  if (typeof AbortController === "undefined") return undefined;
  const controller = new AbortController();
  setTimeout(() => controller.abort(), ms);
  return controller.signal;
}
/** Phase 66: only the embedding Amplify host (same origin as the srcdoc base URL) may drive the frame. */
const HOST_ORIGIN = (() => {
  try {
    const origin = new URL(document.baseURI).origin;
    return /^https?:/.test(origin) ? origin : null;
  } catch {
    return null;
  }
})();
window.addEventListener("message", event => {
  if (event.source !== window.parent) return;
  if (HOST_ORIGIN && event.origin !== HOST_ORIGIN) return;
  const message = event.data as (ParentMessage & { protocol?: string }) | null;
  if (!message || message.protocol !== PROTOCOL) return;
  if (handleBackendMessage(message as Parameters<typeof handleBackendMessage>[0])) return;
  if (handlePaymentMessage(message as Parameters<typeof handlePaymentMessage>[0])) return;
  if (handleTelegramMessage(message as Parameters<typeof handleTelegramMessage>[0])) return;
  if (message.type === "amplify:submit-result") {
    pendingSubmits.get(message.id)?.({ ok: Boolean(message.ok), error: message.error });
    pendingSubmits.delete(message.id);
  } else if (message.type === "amplify:list-result") {
    const entries = Array.isArray(message.entries) ? message.entries.slice(0, 25) : undefined;
    pendingLists.get(message.id)?.({ ok: Boolean(message.ok), entries, error: message.error });
    pendingLists.delete(message.id);
  } else if (message.type === "amplify:navigate") {
    navigate(message.path);
  } else if (message.type === "amplify:playtest") {
    runPlaytest(typeof message.durationMs === "number" ? message.durationMs : undefined);
  } else if (message.type === "amplify:screenshot") {
    requestScreenshot();
  } else if (message.type === "amplify:inspect") {
    setInspect(message.on === true);
  }
});

/**
 * Phase 52: the host asked for a frame capture. The game loop consumes the flag and captures
 * right after rendering (WebGL-safe). If no loop ticks within 1.2s (e.g. a DOM-only menu),
 * fall back to a direct capture — 2D canvases keep their content, WebGL may come back blank.
 */
let captureLoader: Promise<void> | null = null;
/** Phase 71: load /runtime/capture.js once (allowed by script-src origin/runtime/) and render the DOM. */
function captureDom(): Promise<string> {
  const g = globalThis as { __amplifyCapture?: () => Promise<string> };
  if (!captureLoader) {
    captureLoader = new Promise((resolve, reject) => {
      if (!HOST_ORIGIN) return reject(new Error("no host origin"));
      const script = document.createElement("script");
      // Same cache-busting version as the vendor.js that loaded us.
      const vendorSrc = (document.querySelector('script[src*="/runtime/vendor.js"]') as HTMLScriptElement | null)?.src ?? "";
      const version = vendorSrc.match(/[?&]v=([A-Za-z0-9._-]+)/)?.[1] ?? "1";
      script.src = `${HOST_ORIGIN}/runtime/capture.js?v=${version}`;
      script.onload = () => resolve();
      script.onerror = () => { captureLoader = null; reject(new Error("capture.js failed to load")); };
      document.head.append(script);
    });
  }
  return captureLoader.then(() => {
    if (!g.__amplifyCapture) throw new Error("capture unavailable");
    return g.__amplifyCapture();
  });
}

function requestScreenshot() {
  const g = globalThis as { __AMPLIFY_SCREENSHOT_REQUEST__?: boolean };
  g.__AMPLIFY_SCREENSHOT_REQUEST__ = true;
  window.setTimeout(() => {
    if (!g.__AMPLIFY_SCREENSHOT_REQUEST__) return; // the game loop already handled it
    g.__AMPLIFY_SCREENSHOT_REQUEST__ = false;
    try {
      const canvas = document.querySelector("canvas");
      // Phase 71: websites/apps (no dominant canvas) are captured from the DOM instead.
      const dominant = canvas && canvas.clientWidth * canvas.clientHeight >= (window.innerWidth * window.innerHeight) * 0.5;
      if (!canvas || !dominant) {
        captureDom()
          .then(image => post({ type: "amplify:screenshot-result", ok: true, image }))
          .catch(error => post({ type: "amplify:screenshot-result", ok: false, error: error instanceof Error ? error.message.slice(0, 120) : "dom capture failed" }));
        return;
      }
      const scale = Math.min(1, 960 / (canvas.width || 960));
      const off = document.createElement("canvas");
      off.width = Math.max(1, Math.round(canvas.width * scale));
      off.height = Math.max(1, Math.round(canvas.height * scale));
      const ctx = off.getContext("2d");
      if (!ctx) throw new Error("no 2d context");
      ctx.drawImage(canvas, 0, 0, off.width, off.height);
      post({ type: "amplify:screenshot-result", ok: true, image: off.toDataURL("image/jpeg", 0.72) });
    } catch (error) {
      post({ type: "amplify:screenshot-result", ok: false, error: error instanceof Error ? error.message : "capture failed" });
    }
  }, 1200);
}

/** Keep plain anchors inside the app: "/x" becomes in-app navigation, "#id" scrolls, external links are blocked. */
document.addEventListener("click", event => {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey) return;
  const anchor = (event.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
  if (!anchor) return;
  const href = anchor.getAttribute("href") ?? "";
  if (href.startsWith("mailto:") || href.startsWith("tel:")) return;
  event.preventDefault();
  if (href.startsWith("#/")) navigate(href.slice(1));
  else if (href.startsWith("#")) {
    let id = href.slice(1);
    try { id = decodeURIComponent(id); } catch { /* malformed escape: use raw id */ }
    document.getElementById(id)?.scrollIntoView({ behavior: "smooth" });
  }
  else if (href.startsWith("/")) navigate(href);
});

/**
 * Phase 50 playtest probe: on "amplify:playtest" the frame exercises itself with synthetic
 * input (WASD/Space/arrows + a pointer click) for ~6s, collects runtime errors and game-loop
 * frames, then posts "amplify:playtest-report" so the Builder can auto-fix boot/gameplay bugs.
 */
const playtest = { active: false, errors: [] as string[] };

function reportError(message: string, stack?: string) {
  if (playtest.active) playtest.errors.push(String(message).slice(0, 300));
  post({ type: "amplify:error", message: String(message).slice(0, 500), stack: String(stack ?? "").slice(0, 2000) });
}

function dispatchKey(type: "keydown" | "keyup", code: string, key: string) {
  window.dispatchEvent(new KeyboardEvent(type, { code, key, bubbles: true, cancelable: true }));
}

function runPlaytest(durationMs?: number) {
  if (playtest.active) return;
  // Bounded 3–10s; the host may ask for a shorter probe (quick re-checks after a fix).
  const duration = Math.min(10_000, Math.max(3_000, typeof durationMs === "number" ? durationMs : 6_000));
  playtest.active = true;
  playtest.errors = [];
  const g = globalThis as { __AMPLIFY_FRAME_COUNT__?: number };
  const framesAtStart = g.__AMPLIFY_FRAME_COUNT__ ?? 0;
  const canvas = document.querySelector("canvas");
  const keys: Array<[string, string]> = [["KeyW", "w"], ["KeyA", "a"], ["KeyS", "s"], ["KeyD", "d"], ["Space", " "], ["ArrowLeft", "ArrowLeft"], ["ArrowRight", "ArrowRight"]];
  keys.forEach(([code, key], index) => {
    window.setTimeout(() => dispatchKey("keydown", code, key), 400 + index * 350);
    window.setTimeout(() => dispatchKey("keyup", code, key), 520 + index * 350);
  });
  window.setTimeout(() => {
    const target = (canvas ?? document.body) as HTMLElement;
    const rect = target.getBoundingClientRect();
    const x = (rect.left || 0) + (rect.width || window.innerWidth) / 2;
    const y = (rect.top || 0) + (rect.height || window.innerHeight) / 2;
    for (const type of ["pointermove", "pointerdown", "pointerup", "click"]) {
      target.dispatchEvent(new PointerEvent(type, { clientX: x, clientY: y, bubbles: true, cancelable: true, pointerType: "mouse" }));
    }
  }, 1200);
  window.setTimeout(() => {
    playtest.active = false;
    post({
      type: "amplify:playtest-report",
      errors: playtest.errors.slice(0, 3),
      frames: Math.max(0, (g.__AMPLIFY_FRAME_COUNT__ ?? 0) - framesAtStart),
      canvas: Boolean(canvas),
    });
  }, duration);
}

window.addEventListener("error", event => reportError(event.message, event.error?.stack));
window.addEventListener("unhandledrejection", event => reportError(String(event.reason?.message ?? event.reason), event.reason?.stack));

class AppErrorBoundary extends React.Component<{ children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: Error) {
    // Phase 97b: the playtest bot reads this — a crash caught here never reaches window.onerror.
    (window as unknown as { __AMPLIFY_CRASH__?: string }).__AMPLIFY_CRASH__ = String(error?.message ?? error).slice(0, 300);
    reportError(error.message, error.stack);
  }
  render() {
    if (!this.state.failed) return this.props.children;
    // Games are always English (players live in an English UI); apps keep the Icelandic copy.
    const game = Boolean((window as unknown as { __AMPLIFY_GAME__?: boolean }).__AMPLIFY_GAME__);
    return React.createElement(
      "div",
      { style: { minHeight: "100vh", display: "grid", placeItems: "center", padding: 32, fontFamily: "system-ui, sans-serif", background: "#0f1110", color: "#f2efe8", textAlign: "center" } },
      React.createElement("div", null,
        React.createElement("p", { style: { fontSize: 13, letterSpacing: ".12em", textTransform: "uppercase", opacity: 0.6 } }, game ? "Runtime error" : "Keyrsluvilla"),
        React.createElement("h1", { style: { fontSize: 24, margin: "12px 0" } }, game ? "The game hit an error." : "Appið rakst á villu."),
        React.createElement("p", { style: { opacity: 0.75, maxWidth: 420 } }, game ? "Reload to try again." : "Amplify getur lagað hana sjálfkrafa — notaðu „Laga villu“ í forskoðuninni."),
      ),
    );
  }
}

function mount(App: React.ComponentType | undefined) {
  const container = document.getElementById("root");
  if (!container) return;
  if (typeof App !== "function") {
    reportError("src/App.tsx skilar ekki default export component.");
    return;
  }
  createRoot(container).render(React.createElement(AppErrorBoundary, null, React.createElement(App)));
  post({ type: "amplify:ready", path: currentRoute });
  // Phase 49 self-check watchdog: a bundle that mounts nothing (silent blank screen) is a boot
  // failure — report it so the host page can auto-fix instead of showing an empty frame.
  window.setTimeout(() => {
    try {
      if (container.isConnected && container.childElementCount === 0) {
        reportError("Appið rendraði ekkert (tómur #root 3 sekúndur eftir ræsingu). Líklegt brotið render — athugaðu hvort App skili JSX undir öllum skilyrðum.");
      }
    } catch {
      // never break the app because of the watchdog
    }
  }, 3000);
}

const sdk = { Link, navigate, useRoute, submit, list, auth, data, device, useUser, useList, RequireUser, payments, usePaymentReturn, telegram };

(globalThis as unknown as { __AMPLIFY_DEPS__: Record<string, unknown> }).__AMPLIFY_DEPS__ = {
  react: React,
  jsxRuntime,
  sdk,
  motion,
  game,
  mount,
};
