/** Phase 106/108 — shared Telegram Mini App helpers for /tg/:slug (player) and /tg/studio. */
const SDK_URL = "https://telegram.org/js/telegram-web-app.js";

export type WebApp = {
  initData: string;
  initDataUnsafe: { user?: { id: number; first_name?: string; username?: string; language_code?: string }; start_param?: string };
  platform: string;
  colorScheme: "light" | "dark";
  version: string;
  ready(): void;
  expand(): void;
  close(): void;
  isVersionAtLeast(version: string): boolean;
  setHeaderColor?(color: string): void;
  setBackgroundColor?(color: string): void;
  disableVerticalSwipes?(): void;
  requestFullscreen?(): void;
  openInvoice(url: string, callback: (status: "paid" | "cancelled" | "failed" | "pending") => void): void;
  openTelegramLink(url: string): void;
  HapticFeedback?: {
    impactOccurred(style: "light" | "medium" | "heavy" | "rigid" | "soft"): void;
    notificationOccurred(type: "error" | "success" | "warning"): void;
    selectionChanged(): void;
  };
};

export function telegramWebApp(): WebApp | null {
  const app = (window as unknown as { Telegram?: { WebApp?: WebApp } }).Telegram?.WebApp;
  return app && typeof app.initData === "string" && app.initData.length > 0 ? app : null;
}

let sdkPromise: Promise<WebApp | null> | null = null;
export function loadTelegramSdk(): Promise<WebApp | null> {
  if (sdkPromise) return sdkPromise;
  sdkPromise = new Promise(resolve => {
    if (telegramWebApp()) return resolve(telegramWebApp());
    const script = document.createElement("script");
    script.src = SDK_URL;
    script.async = true;
    const timer = window.setTimeout(() => resolve(telegramWebApp()), 6000);
    script.onload = () => { window.clearTimeout(timer); resolve(telegramWebApp()); };
    script.onerror = () => { window.clearTimeout(timer); resolve(null); };
    document.head.appendChild(script);
  });
  return sdkPromise;
}

export async function postJson(path: string, body: Record<string, unknown>) {
  try {
    const response = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return (await response.json().catch(() => ({ ok: false, error: "Unexpected server response." }))) as Record<string, unknown>;
  } catch {
    return { ok: false, error: "Network error. Check your connection." };
  }
}

export const sleep = (ms: number) => new Promise(resolve => window.setTimeout(resolve, ms));


/** Standard Mini App setup: ready, expand, dark chrome, no swipe-to-close, fullscreen on phones. */
export function prepareWebApp(app: WebApp, options: { fullscreen?: boolean } = {}) {
  app.ready();
  app.expand();
  app.setHeaderColor?.("#0b0d0c");
  app.setBackgroundColor?.("#0b0d0c");
  if (app.isVersionAtLeast("7.7")) app.disableVerticalSwipes?.();
  if (options.fullscreen !== false && app.isVersionAtLeast("8.0") && /^(ios|android)$/.test(app.platform)) {
    try { app.requestFullscreen?.(); } catch { /* optional */ }
  }
}
