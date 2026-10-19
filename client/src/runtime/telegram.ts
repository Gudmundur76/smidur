/**
 * Phase 106 — `telegram` in @amplify/sdk: Telegram Mini App features for games.
 *
 * The game runs in a sandboxed frame; the host page (/tg/:slug) owns Telegram.WebApp and the
 * verified session. Every call is a postMessage round-trip ("amplify:telegram"). Outside
 * Telegram (amplify.is/share, preview, exports) everything degrades safely:
 * available() is false, buy() resolves { status: "unavailable" }, haptic()/share() are no-ops.
 */
const PROTOCOL = "amplify:v1";

export type TelegramInfo = {
  available: boolean;
  user: { id: string; firstName: string; username?: string; languageCode?: string } | null;
  platform: string | null;
  colorScheme: "light" | "dark";
  startParam: string | null;
  /** Phase 110: a friend's score to beat when the game was opened from a challenge link. */
  challenge: { score: number } | null;
  /** Phase 110: rewarded video ads are configured (AdsGram). */
  ads: boolean;
};
export type TelegramAdResult = "rewarded" | "skipped" | "unavailable";
export type TelegramShopItem = { id: string; title: string; description: string; stars: number; consumable: boolean };
export type TelegramBuyResult = { status: "paid" | "cancelled" | "failed" | "pending" | "unavailable" | "owned"; item: string; error?: string };
export type HapticKind = "light" | "medium" | "heavy" | "rigid" | "soft" | "success" | "warning" | "error" | "selection";

const UNAVAILABLE: TelegramInfo = { available: false, user: null, platform: null, colorScheme: "dark", startParam: null, challenge: null, ads: false };
const pending = new Map<string, (result: unknown) => void>();
let info: TelegramInfo = UNAVAILABLE;
let infoPromise: Promise<TelegramInfo> | null = null;

function framed() {
  try {
    return window.parent !== window;
  } catch {
    return false;
  }
}

export type ChatBoardEntry = { name: string; score: number; me: boolean };
export type ChatBoard = { inChat: boolean; entries: ChatBoardEntry[]; players: number; myBest: number | null; myRank: number | null };
const EMPTY_BOARD: ChatBoard = { inChat: false, entries: [], players: 0, myBest: null, myRank: null };
function asBoard(raw: Record<string, unknown>): ChatBoard {
  if (raw.inChat !== true) return EMPTY_BOARD;
  const list = Array.isArray(raw.entries) ? raw.entries : [];
  const entries = list.slice(0, 10).map(item => {
    const e = (item ?? {}) as Record<string, unknown>;
    return { name: String(e.name ?? "Player").slice(0, 40), score: Math.max(0, Math.floor(Number(e.bestScore) || 0)), me: e.me === true };
  });
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  return { inChat: true, entries, players: num(raw.players) ?? entries.length, myBest: num(raw.myBest), myRank: num(raw.myRank) };
}

function request<T>(op: string, payload: Record<string, unknown>, timeoutMs: number, fallback: T): Promise<T> {
  if (!framed()) return Promise.resolve(fallback);
  const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return new Promise(resolve => {
    const timer = window.setTimeout(() => {
      pending.delete(id);
      resolve(fallback);
    }, timeoutMs);
    pending.set(id, result => {
      window.clearTimeout(timer);
      resolve((result ?? fallback) as T);
    });
    window.parent.postMessage({ protocol: PROTOCOL, type: "amplify:telegram", id, op, payload }, "*");
  });
}

function asInfo(value: unknown): TelegramInfo {
  if (!value || typeof value !== "object" || (value as { available?: unknown }).available !== true) return UNAVAILABLE;
  const raw = value as Record<string, unknown>;
  const user = raw.user && typeof raw.user === "object" ? (raw.user as Record<string, unknown>) : null;
  return {
    available: true,
    user: user && typeof user.id === "string"
      ? { id: user.id, firstName: typeof user.firstName === "string" ? user.firstName : "Player", username: typeof user.username === "string" ? user.username : undefined, languageCode: typeof user.languageCode === "string" ? user.languageCode : undefined }
      : null,
    platform: typeof raw.platform === "string" ? raw.platform : null,
    colorScheme: raw.colorScheme === "light" ? "light" : "dark",
    startParam: typeof raw.startParam === "string" ? raw.startParam : null,
    challenge: raw.challenge && typeof raw.challenge === "object" && Number((raw.challenge as { score?: unknown }).score) > 0
      ? { score: Math.floor(Number((raw.challenge as { score: unknown }).score)) }
      : null,
    ads: raw.ads === true,
  };
}

export const telegram = {
  /** Resolves once the host answered (≤ 2.5 s). Call before showing a shop or Telegram-only UI. */
  ready(): Promise<TelegramInfo> {
    if (!infoPromise) infoPromise = request("context", {}, 2500, UNAVAILABLE).then(value => (info = asInfo(value)));
    return infoPromise;
  },
  /** true only inside Telegram after ready() resolved. */
  available(): boolean {
    return info.available;
  },
  /** The Telegram player (first name, username) or null. Never use it as a secret. */
  user() {
    return info.user;
  },
  /** Light tactile feedback on phones: "light" for taps, "success"/"error" for outcomes. */
  haptic(kind: HapticKind = "light") {
    if (info.available) void request("haptic", { kind }, 1500, null);
  },
  /** Items declared in the game's shop.json (prices in Telegram Stars). */
  async shop(): Promise<TelegramShopItem[]> {
    if (!(await telegram.ready()).available) return [];
    const result = await request<{ items?: unknown }>("shop", {}, 15000, {});
    return Array.isArray(result.items) ? (result.items as TelegramShopItem[]) : [];
  },
  /**
   * Opens Telegram's native Stars payment sheet for a shop.json item. Grant the item ONLY when
   * status === "paid" (or "owned" for a non-consumable bought earlier).
   */
  async buy(item: string): Promise<TelegramBuyResult> {
    if (!(await telegram.ready()).available) return { status: "unavailable", item };
    const result = await request<Partial<TelegramBuyResult>>("buy", { item }, 5 * 60_000, { status: "failed", error: "Payment timed out." });
    const status = result.status && ["paid", "cancelled", "failed", "pending", "owned"].includes(result.status) ? result.status : "failed";
    return { status, item, error: typeof result.error === "string" ? result.error : undefined };
  },
  /** Paid purchases of this player: { "no-ads": 1, "extra-life": 3 }. Use it to restore non-consumables. */
  async owned(): Promise<Record<string, number>> {
    if (!(await telegram.ready()).available) return {};
    const result = await request<{ counts?: unknown }>("purchases", {}, 15000, {});
    return result.counts && typeof result.counts === "object" ? (result.counts as Record<string, number>) : {};
  },
  /** Uses up one owned consumable (e.g. "second-wind"). Resolves true only when the server removed one from the player's stock. */
  async consume(item: string): Promise<boolean> {
    if (!(await telegram.ready()).available) return false;
    const result = await request<{ ok?: unknown }>("consume", { item }, 15000, {});
    return result.ok === true;
  },
  /**
   * Shares this game to any Telegram chat as a rich card (key art + "Play"/"Beat this score" button).
   * Pass the score on game over: friends who open the link see it as a challenge, and the sharer
   * earns referral credit. Resolves true when the message was sent (false when cancelled/unavailable).
   */
  async share(text = "", options: { score?: number } = {}): Promise<boolean> {
    if (!info.available) return false;
    const score = Number(options.score);
    const result = await request<{ sent?: unknown }>("share", { text: String(text).slice(0, 200), score: Number.isFinite(score) && score > 0 ? Math.floor(score) : null }, 120_000, {});
    return result.sent === true;
  },
  /** Opens Telegram's story editor with this game's key art and a caption (e.g. "I reached Night 9!"). */
  async story(text = ""): Promise<boolean> {
    if (!info.available) return false;
    const result = await request<{ ok?: unknown }>("story", { text: String(text).slice(0, 200) }, 5000, {});
    return result.ok === true;
  },
  /**
   * Phase 111: this chat's board. When the game was opened from a group/private chat link, every chat
   * has its own ranking ("This chat"). inChat=false outside a chat context — then hide the panel.
   */
  async chatBoard(): Promise<ChatBoard> {
    if (!info.available) return EMPTY_BOARD;
    return asBoard(await request<Record<string, unknown>>("chatBoard", {}, 8000, {}));
  },
  /** Submit a finished run to this chat's board. Returns the board plus `passed` (names you overtook). */
  async submitChatScore(score: number): Promise<ChatBoard & { improved: boolean; passed: string[] }> {
    const value = Number(score);
    if (!info.available || !Number.isFinite(value) || value < 0) return { ...EMPTY_BOARD, improved: false, passed: [] };
    const result = await request<Record<string, unknown>>("chatScore", { score: Math.floor(value) }, 8000, {});
    const passed = Array.isArray(result.passed) ? result.passed.filter((n): n is string => typeof n === "string").slice(0, 3) : [];
    return { ...asBoard(result), improved: result.improved === true, passed };
  },
  /** A friend's score to beat (from a challenge link), or null. Show it on the title/HUD. */
  challenge(): { score: number } | null {
    return info.challenge;
  },
  /** true when rewarded video ads are available — only then show a "Watch an ad" button. */
  adsAvailable(): boolean {
    return info.available && info.ads;
  },
  /**
   * Plays a rewarded video ad. Grant the reward ONLY when the result is "rewarded".
   * Always offer a Stars purchase or a free path as well; ads are not shown everywhere.
   */
  async rewardedAd(): Promise<TelegramAdResult> {
    if (!info.available || !info.ads) return "unavailable";
    const result = await request<{ status?: unknown }>("ad", {}, 90_000, { status: "unavailable" });
    return result.status === "rewarded" || result.status === "skipped" ? result.status : "unavailable";
  },
  /** Asks Telegram to add the game to the phone's home screen (Telegram 8.0+; no-op elsewhere). */
  addToHomeScreen() {
    if (info.available) void request("home", {}, 3000, null);
  },
  /** Closes the Mini App. */
  close() {
    if (info.available) void request("close", {}, 1500, null);
  },
};

/** Called by the runtime's single message listener (vendor.tsx). Returns true if handled. */
export function handleTelegramMessage(message: { type?: string; id?: unknown; result?: unknown }) {
  if (message.type !== "amplify:telegram-result" || typeof message.id !== "string") return false;
  pending.get(message.id)?.(message.result);
  pending.delete(message.id);
  return true;
}

// Ask early so available() is usually correct by the time the title screen renders.
if (framed()) void telegram.ready();
