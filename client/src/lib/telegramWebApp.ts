/** Phase 106/108 — shared Telegram Mini App helpers for /tg/:slug (player) and /tg/studio. */
const SDK_URL = "https://telegram.org/js/telegram-web-app.js";

export type WebApp = {
  initData: string;
  initDataUnsafe: { user?: { id: number; first_name?: string; username?: string; language_code?: string; is_premium?: boolean }; start_param?: string };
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
  /** Bot API 8.0+: send a prepared rich message (savePreparedInlineMessage) to any chat. */
  shareMessage?(id: string, callback?: (sent: boolean) => void): void;
  /** Bot API 7.8+: open the story editor; widget_link works for Premium users only. */
  shareToStory?(mediaUrl: string, params?: { text?: string; widget_link?: { url: string; name?: string } }): void;
  /** Bot API 8.0+ */
  addToHomeScreen?(): void;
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

/* Phase 110: AdsGram rewarded video (https://docs.adsgram.ai). Loaded only when a block id is configured. */
type AdController = { show(): Promise<{ done: boolean; error: boolean }> };
let adsPromise: Promise<AdController | null> | null = null;
export function loadAdsGram(blockId: string): Promise<AdController | null> {
  if (adsPromise) return adsPromise;
  adsPromise = new Promise(resolve => {
    const ready = () => {
      const sdk = (window as unknown as { Adsgram?: { init(options: { blockId: string }): AdController } }).Adsgram;
      try { resolve(sdk ? sdk.init({ blockId }) : null); } catch { resolve(null); }
    };
    const script = document.createElement("script");
    script.src = "https://sad.adsgram.ai/js/sad.min.js";
    script.async = true;
    const timer = window.setTimeout(() => resolve(null), 8000);
    script.onload = () => { window.clearTimeout(timer); ready(); };
    script.onerror = () => { window.clearTimeout(timer); resolve(null); };
    document.head.appendChild(script);
  });
  return adsPromise;
}
