import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { TELEGRAM_OPS, telegramViralLink } from "../shared/telegram";
import { TELEGRAM_GAME_RULES } from "../shared/games";
import { RUNTIME_VERSION } from "../shared/codeFrame";
import { setTelegramDepsForTests, type TelegramStore } from "./telegram";
import { setChatScoreStoreForTests, telegramChatBoard, telegramChatScore, type ChatBoardEntry, type ChatScoreStore } from "./telegramChat";

const TOKEN = "123456789:AAFakeTokenForTestsOnly_abcdefghijklmnop";
const NOW = 1_800_000_000_000;
function initData(userId: number, name: string, chat?: { instance: string; type: string }) {
  const fields: Record<string, string> = {
    auth_date: String(Math.floor(NOW / 1000) - 60),
    user: JSON.stringify({ id: userId, first_name: name }),
  };
  if (chat) {
    fields.chat_instance = chat.instance;
    fields.chat_type = chat.type;
  }
  const check = Object.keys(fields).sort().map(key => `${key}=${fields[key]}`).join("\n");
  const secret = createHmac("sha256", "WebAppData").update(TOKEN).digest();
  const hash = createHmac("sha256", secret).update(check).digest("hex");
  return new URLSearchParams({ ...fields, hash }).toString();
}
function memoryScores(): ChatScoreStore {
  const rows = new Map<string, ChatBoardEntry & { slug: string; chat: string }>();
  const key = (slug: string, chat: string, user: string) => `${slug}|${chat}|${user}`;
  const inChat = (slug: string, chat: string) => [...rows.values()].filter(r => r.slug === slug && r.chat === chat);
  return {
    async top(slug, chat, limit) { return inChat(slug, chat).sort((a, b) => b.bestScore - a.bestScore).slice(0, limit); },
    async get(slug, chat, user) { return rows.get(key(slug, chat, user)) ?? null; },
    async upsert(slug, chat, user, name, score) {
      const prev = rows.get(key(slug, chat, user));
      rows.set(key(slug, chat, user), { slug, chat, telegramUserId: user, name, bestScore: Math.max(prev?.bestScore ?? 0, score) });
    },
    async rank(slug, chat, score) { return inChat(slug, chat).filter(r => r.bestScore > score).length + 1; },
    async players(slug, chat) { return inChat(slug, chat).length; },
  };
}
const gameStore = {
  async findPublishedGame(slug: string) { return slug === "rune-cascade" ? { projectId: 57, slug, title: "Rune Cascade", files: null } : null; },
  async listGames() { return []; },
} as unknown as TelegramStore;

beforeEach(() => {
  setChatScoreStoreForTests(memoryScores());
  setTelegramDepsForTests({ store: gameStore, token: () => TOKEN, now: () => NOW, origin: "https://amplify.is", api: async () => ({ ok: true, result: {} }) } as never);
});
afterEach(() => {
  setChatScoreStoreForTests(null);
  setTelegramDepsForTests(null);
});

describe("Phase 111 — per-chat leaderboards", () => {
  const group = { instance: "-777", type: "group" };
  it("ranks players inside one chat and reports who you passed", async () => {
    const anna = await telegramChatScore({ slug: "rune-cascade", score: 1200, initData: initData(1, "Anna", group) });
    expect(anna.status).toBe(200);
    expect(anna.body).toMatchObject({ inChat: true, improved: true, players: 1, myRank: 1 });
    const ben = await telegramChatScore({ slug: "rune-cascade", score: 1500, initData: initData(2, "Ben", group) });
    expect(ben.body).toMatchObject({ inChat: true, improved: true, passed: ["Anna"], players: 2, myRank: 1 });
    const worse = await telegramChatScore({ slug: "rune-cascade", score: 900, initData: initData(2, "Ben", group) });
    expect(worse.body).toMatchObject({ improved: false, passed: [], myBest: 1500 });
    const board = await telegramChatBoard({ slug: "rune-cascade", initData: initData(1, "Anna", group) });
    const entries = (board.body as { entries: Array<{ name: string; me: boolean }> }).entries;
    expect(entries.map(e => e.name)).toEqual(["Ben", "Anna"]);
    expect(entries[1].me).toBe(true);
  });
  it("keeps chats separate and hides the board outside a shared chat", async () => {
    await telegramChatScore({ slug: "rune-cascade", score: 50, initData: initData(1, "Anna", group) });
    const other = await telegramChatBoard({ slug: "rune-cascade", initData: initData(1, "Anna", { instance: "-888", type: "supergroup" }) });
    expect(other.body).toMatchObject({ inChat: true, players: 0 });
    const dm = await telegramChatBoard({ slug: "rune-cascade", initData: initData(1, "Anna", { instance: "-1", type: "sender" }) });
    expect(dm.body).toMatchObject({ inChat: false });
    const none = await telegramChatBoard({ slug: "rune-cascade", initData: initData(1, "Anna") });
    expect(none.body).toMatchObject({ inChat: false });
  });
  it("rejects forged initData, unknown games and bad scores", async () => {
    const forged = initData(1, "Anna", group).replace(/hash=[0-9a-f]+/, "hash=" + "0".repeat(64));
    expect((await telegramChatScore({ slug: "rune-cascade", score: 10, initData: forged })).status).toBeGreaterThanOrEqual(400);
    expect((await telegramChatScore({ slug: "nope-game", score: 10, initData: initData(1, "Anna", group) })).status).toBe(404);
    expect((await telegramChatScore({ slug: "rune-cascade", score: -5, initData: initData(1, "Anna", group) })).status).toBe(400);
  });
});

describe("Phase 111 — wiring", () => {
  it("exposes chat ops, a launch page and codegen rules", () => {
    expect(TELEGRAM_OPS).toEqual(expect.arrayContaining(["chatBoard", "chatScore"]));
    expect(telegramViralLink("Amplifygamebot", { slug: "rune-cascade", ref: "42" }, "app")).toBe("https://t.me/Amplifygamebot/Play?startapp=rune-cascade__r42");
    expect(Number(RUNTIME_VERSION)).toBeGreaterThanOrEqual(67);
    expect(TELEGRAM_GAME_RULES).toContain("submitChatScore");
    expect(TELEGRAM_GAME_RULES).toContain("This chat");
    const app = readFileSync("client/src/App.tsx", "utf8");
    expect(app.indexOf('"/tg/launch"')).toBeLessThan(app.indexOf('"/tg/:slug"'));
    const runtime = readFileSync("client/src/runtime/telegram.ts", "utf8");
    expect(runtime).toContain("async submitChatScore(");
    expect(runtime).toContain("async chatBoard(");
    const routes = readFileSync("server/telegramRoutes.ts", "utf8");
    expect(routes).toContain('"/api/telegram/chat-score"');
  });
});
