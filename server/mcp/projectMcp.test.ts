import { describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createGameMcpServer, gameDiscoveryCard, normalizeListing, searchListing, type PublicGame } from "./projectMcp";

const legacy = { pitch: "Swap adjacent runes to align three or more.", title: "Rune Cascade", tagline: "Match-3 across Norse islands", controls: "WASD / arrows · pointer / touch on mobile · gamepad", tags: ["rune"], mechanics: ["arcade"], platforms: ["web", "telegram"], artStyle: "dark Nordic folklore" };
const game = (): PublicGame => ({ name: "Rune Cascade", slug: "rune-cascade", publishedAt: null, listing: normalizeListing(legacy, "Rune Cascade", "A match-3 puzzle game on an 8x8 board.")! });

describe("project MCP", () => {
  it("normalises the hand-written showcase listing shape", () => {
    const l = game().listing;
    expect(l.description).toContain("Swap adjacent runes");
    expect(l.controls.map(c => c.input)).toEqual(["WASD / arrows", "pointer / touch on mobile", "gamepad"]);
    expect(l.faq.length).toBeGreaterThan(0);
    expect(normalizeListing(null, "x", "y")).toBeNull();
  });
  it("searches the public listing", () => {
    expect(searchListing(game(), "touch mobile")[0].text).toMatch(/touch|phone|mobile/i);
    expect(searchListing(game(), "!")).toEqual([]);
  });
  it("serves seven read-only tools over MCP and nothing that writes", async () => {
    const [a, b] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "t", version: "1" });
    await Promise.all([createGameMcpServer(game(), "https://amplify.is").connect(a), client.connect(b)]);
    const tools = (await client.listTools()).tools;
    expect(tools.map(t => t.name).sort()).toEqual(["get_daily_challenge", "get_faq", "get_game_info", "get_info", "get_leaderboard", "get_play_link", "search_content"]);
    expect(tools.every(t => t.annotations?.readOnlyHint === true && t.annotations?.destructiveHint === false)).toBe(true);
    const play = await client.callTool({ name: "get_play_link", arguments: {} });
    expect((play.structuredContent as { url: string }).url).toBe("https://amplify.is/share/rune-cascade");
    const hit = await client.callTool({ name: "search_content", arguments: { query: "gamepad" } });
    expect(JSON.stringify(hit.structuredContent)).toContain("gamepad");
    await client.close();
  });
  it("publishes a discovery card with the endpoint URL and no auth", () => {
    const c = gameDiscoveryCard(game(), "https://amplify.is");
    expect(c.transport).toEqual({ type: "streamable-http", url: "https://amplify.is/share/rune-cascade/mcp" });
    expect(c.authentication.required).toBe(false);
  });
});
