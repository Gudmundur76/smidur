import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { encodeStartParam } from "../shared/telegram";
import { handleTelegramWebhook, setTelegramDepsForTests, webhookSecretFor, type TelegramStore } from "./telegram";
import { INLINE_MAX_RESULTS, buildInlineResults, resetInlineCache, matchesQuery } from "./telegramInline";

const TOKEN = "123456789:AAFakeTokenForTestsOnly_abcdefghijklmnop";
const games = [
  { slug: "rune-cascade", title: "Rune Cascade", tagline: "Match rune stones", genres: ["puzzle", "match-3"] },
  { slug: "fjord-rally", title: "Fjord Rally", tagline: "Drift the fjords", genres: ["racing"] },
  { slug: "aurora-strike", title: "Aurora Strike", genres: ["shmup"] },
];
let calls: Array<{ method: string; payload: Record<string, unknown> }> = [];

beforeEach(() => {
  resetInlineCache();
  calls = [];
  const store = { listGames: async (limit: number) => games.slice(0, limit) } as unknown as TelegramStore;
  setTelegramDepsForTests({
    store, token: () => TOKEN, now: () => Date.now(), origin: "https://amplify.is",
    api: async (method: string, payload: Record<string, unknown>) => {
      calls.push({ method, payload });
      if (method === "getMe") return { ok: true, result: { id: 1, username: "Amplifygamebot", has_main_web_app: false } };
      return { ok: true, result: true };
    },
  } as never);
});
afterEach(() => setTelegramDepsForTests(null));

describe("Phase 112 — inline mode", () => {
  it("filters games by title, slug, tagline and genre", () => {
    expect(matchesQuery(games[0], "")).toBe(true);
    expect(matchesQuery(games[0], "match")).toBe(true);
    expect(matchesQuery(games[1], "RACING")).toBe(true);
    expect(matchesQuery(games[1], "puzzle")).toBe(false);
  });

  it("builds article cards (title, description, thumbnail) with a referral Play link and a Studio card", async () => {
    const results = await buildInlineResults({ id: "q1", from: { id: 42 }, query: "" });
    expect(results).not.toBeNull();
    const photos = results!.filter(r => r.id !== "studio");
    expect(photos).toHaveLength(3);
    expect(photos.every(r => r.type === "article" && typeof r.title === "string" && r.title && r.description)).toBe(true);
    const first = photos[0] as { thumbnail_url: string; title: string; reply_markup: { inline_keyboard: Array<Array<{ text: string; url: string }>> } };
    expect(first.title).not.toContain("|");
    expect(first.thumbnail_url).toBe("https://amplify.is/share/rune-cascade/og.jpg");
    const button = first.reply_markup.inline_keyboard[0][0];
    expect(button.text).toBe("▶ Play Rune Cascade");
    expect(button.url).toContain("t.me/Amplifygamebot");
    expect(button.url).toContain(encodeStartParam({ slug: "rune-cascade", ref: "42" }));
    expect(results!.some(r => r.id === "studio")).toBe(true);
    expect(results!.length).toBeLessThanOrEqual(INLINE_MAX_RESULTS);
  });

  it("searches narrow the list and drop the Studio card", async () => {
    const results = await buildInlineResults({ id: "q2", from: { id: 7 }, query: "fjord" });
    expect(results!.map(r => r.id)).toEqual(["g:fjord-rally"]);
  });

  it("the webhook answers inline queries as personal results", async () => {
    const reply = await handleTelegramWebhook({ inline_query: { id: "abc", from: { id: 42 }, query: "rune" } }, webhookSecretFor(TOKEN));
    expect(reply.status).toBe(200);
    const answer = calls.find(c => c.method === "answerInlineQuery");
    expect(answer?.payload).toMatchObject({ inline_query_id: "abc", is_personal: true });
    expect((answer?.payload.results as unknown[]).length).toBe(1);
  });

  it("subscribes the webhook to inline_query updates", () => {
    const src = readFileSync("server/telegram.ts", "utf8");
    expect(src).toContain('allowed_updates: ["message", "pre_checkout_query", "inline_query"]');
  });
});
