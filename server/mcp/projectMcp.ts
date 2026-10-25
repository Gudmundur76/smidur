/**
 * Per-project MCP server (public, read-only, stateless Streamable HTTP).
 *
 *   POST /share/:slug/mcp        MCP endpoint for one published game
 *   GET  /share/:slug/mcp.json   discovery card for that endpoint
 *   GET  /.well-known/mcp.json   site-level card: the Amplify MCP plus every published game endpoint
 *
 * Phase 1 covers games only and exposes data that is already public on the game page (listing,
 * controls, FAQ, play link). Nothing here touches user data, writes, secrets or payments.
 */
import type { Express, Request, Response } from "express";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { and, desc, eq, isNotNull } from "drizzle-orm";
import { z } from "zod";
import { projects } from "../../drizzle/schema";
import { getDb } from "../db";
import { amplifySubmitBase } from "../exportStatic";
import { clientIp, sharedRateHit } from "../sharedRateLimit";
import { parseStoredListing } from "../gameListing";
import { clipText, fallbackGameListing, type GameListing } from "../../shared/gameListing";

export const PROJECT_MCP_VERSION = "1.0.0";
const IP_PER_MINUTE = 60;
const SLUG_PER_MINUTE = 600;

export type PublicGame = { name: string; slug: string; listing: GameListing; publishedAt: string | null };

export function projectMcpUrl(origin: string, slug: string) { return `${origin}/share/${slug}/mcp`; }

function ok(structured: Record<string, unknown>) {
  return { content: [{ type: "text" as const, text: JSON.stringify(structured, null, 2) }], structuredContent: structured };
}

/** Text search over the public listing: returns the fields that match, best first. Pure and tested. */
export function searchListing(game: PublicGame, query: string, limit = 5) {
  const words = query.toLowerCase().split(/[^a-z0-9áðéíóúýþæö]+/i).filter(w => w.length > 1);
  if (!words.length) return [];
  const l = game.listing;
  const parts: Array<{ field: string; text: string }> = [
    { field: "description", text: l.description }, { field: "tagline", text: l.tagline }, { field: "about", text: l.about },
    ...l.features.map(text => ({ field: "feature", text })),
    ...l.controls.map(c => ({ field: "controls", text: `${c.input}: ${c.action}` })),
    ...l.faq.map(f => ({ field: "faq", text: `${f.q} ${f.a}` })),
    { field: "genres", text: l.genres.join(", ") }, { field: "keywords", text: l.keywords.join(", ") },
  ];
  return parts
    .map(p => ({ ...p, score: words.filter(w => p.text.toLowerCase().includes(w)).length }))
    .filter(p => p.score > 0 && p.text.trim())
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ field, text }) => ({ field, text }));
}

export function createGameMcpServer(game: PublicGame, origin: string) {
  const playUrl = `${origin}/share/${game.slug}`;
  const l = game.listing;
  const server = new McpServer({ name: `amplify-game-${game.slug}`, version: PROJECT_MCP_VERSION }, {
    instructions: `Read-only information about the browser game "${game.name}", built with Amplify (${origin}). Use get_play_link to give the user a link where they can play it for free.`,
  });
  const readOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;
  server.registerTool("get_info", {
    title: "Game overview", description: "Name, short description, URL, genres, 2D/3D and price of this game.", inputSchema: {}, annotations: readOnly,
  }, async () => ok({ name: game.name, description: l.description, tagline: l.tagline, url: playUrl, genres: l.genres, dimension: l.dimension, price: "free to play in the browser", builtWith: "Amplify (https://amplify.is)", publishedAt: game.publishedAt }));
  server.registerTool("get_game_info", {
    title: "Game details", description: "Full game details: about text, features, controls and keywords.", inputSchema: {}, annotations: readOnly,
  }, async () => ok({ name: game.name, about: l.about, features: l.features, controls: l.controls, genres: l.genres, keywords: l.keywords, dimension: l.dimension, platform: "web browser (desktop and mobile)" }));
  server.registerTool("get_faq", {
    title: "Game FAQ", description: "Frequently asked questions and answers about this game.", inputSchema: {}, annotations: readOnly,
  }, async () => ok({ faq: l.faq }));
  server.registerTool("search_content", {
    title: "Search game content", description: "Search the game's public description, features, controls and FAQ for a question or keyword.",
    inputSchema: { query: z.string().min(2).max(200).describe("Question or keywords, e.g. 'how do I move' or 'mobile'") }, annotations: readOnly,
  }, async ({ query }) => ok({ query, results: searchListing(game, query) }));
  server.registerTool("get_play_link", {
    title: "Play link", description: "The link where a person can play this game in the browser right now (free, no install).", inputSchema: {}, annotations: readOnly,
  }, async () => ok({ url: playUrl, note: "Opens in any modern browser on desktop or phone." }));
  return server;
}

/**
 * Amplify-made showcase games (Rune Cascade, Moss Warden …) carry a hand-written store blob
 * ({ pitch, tagline, controls: "WASD · touch", tags, platforms }) instead of the generated GameListing.
 * Normalise both shapes into one public GameListing; the stored data is never modified.
 */
export function normalizeListing(value: unknown, name: string, prompt: string): GameListing | null {
  const strict = parseStoredListing(value);
  if (strict) return strict;
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  const str = (x: unknown, max: number) => (typeof x === "string" ? clipText(x, max) : "");
  const arr = (x: unknown) => (Array.isArray(x) ? x.filter((i): i is string => typeof i === "string") : []);
  const base = fallbackGameListing({ name: str(v.title, 60) || name, prompt, dimension: "2d" });
  const controls = typeof v.controls === "string"
    ? v.controls.split("·").map(c => c.trim()).filter(Boolean).slice(0, 8).map(c => ({ input: c.slice(0, 40), action: "supported control scheme" }))
    : [];
  const platforms = arr(v.platforms);
  return {
    ...base,
    description: str(v.pitch, 300) || base.description,
    tagline: str(v.tagline, 120) || base.tagline,
    about: str(prompt, 700),
    genres: [...arr(v.tags), ...arr(v.mechanics)].slice(0, 6),
    features: [str(v.artStyle, 120) && `Art style: ${str(v.artStyle, 100)}`, platforms.length ? `Platforms: ${platforms.join(", ")}` : ""].filter(Boolean) as string[],
    controls,
    keywords: [...base.keywords, ...arr(v.tags)].slice(0, 10),
  };
}

export async function loadPublicGame(slug: string): Promise<PublicGame | null> {
  if (!/^[a-z0-9-]{1,80}$/.test(slug)) return null;
  const db = await getDb();
  if (!db) return null;
  const [row] = await db
    .select({ name: projects.name, slug: projects.publicSlug, listing: projects.listing, prompt: projects.prompt, publishedAt: projects.publishedAt })
    .from(projects)
    .where(and(eq(projects.publicSlug, slug), isNotNull(projects.publishedVersion), isNotNull(projects.listing)))
    .limit(1);
  const listing = row ? normalizeListing(row.listing, row.name, row.prompt) : null;
  return row?.slug && listing ? { name: row.name, slug: row.slug, listing, publishedAt: row.publishedAt ? row.publishedAt.toISOString() : null } : null;
}

export function gameDiscoveryCard(game: PublicGame, origin: string) {
  return {
    name: `amplify-game-${game.slug}`, title: `${game.name} (Amplify)`, description: game.listing.description, version: PROJECT_MCP_VERSION,
    transport: { type: "streamable-http", url: projectMcpUrl(origin, game.slug) },
    authentication: { required: false },
    capabilities: { tools: ["get_info", "get_game_info", "get_faq", "search_content", "get_play_link"], readOnly: true },
    documentation: `${origin}/share/${game.slug}`,
  };
}

function origin(req: Request) {
  const configured = amplifySubmitBase();
  if (configured) return configured;
  const host = req.get("x-forwarded-host") ?? req.get("host");
  return host ? `${req.get("x-forwarded-proto") ?? "http"}://${host}` : "https://amplify.is";
}
function cors(res: Response) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Mcp-Session-Id, Mcp-Protocol-Version, Accept");
  res.setHeader("Access-Control-Allow-Methods", "POST, GET, OPTIONS");
}
const rpcError = (res: Response, status: number, code: number, message: string) => res.status(status).json({ jsonrpc: "2.0", error: { code, message }, id: null });

export function registerProjectMcpRoutes(app: Express) {
  const MCP = "/share/:slug/mcp";
  app.options([MCP, "/share/:slug/mcp.json", "/.well-known/mcp.json"], (_req, res) => { cors(res); res.status(204).end(); });
  app.post(MCP, async (req, res) => {
    cors(res); res.setHeader("Cache-Control", "no-store");
    try {
      const slug = String(req.params.slug);
      const ip = await sharedRateHit(`pmcp:ip:${clientIp(req)}`, IP_PER_MINUTE);
      if (!ip.ok) { res.setHeader("Retry-After", String(ip.retryAfterSec)); return rpcError(res, 429, -32002, `Rate limit: at most ${IP_PER_MINUTE} requests per minute per address.`); }
      const bySlug = await sharedRateHit(`pmcp:slug:${slug}`, SLUG_PER_MINUTE);
      if (!bySlug.ok) { res.setHeader("Retry-After", String(bySlug.retryAfterSec)); return rpcError(res, 429, -32002, "This game's MCP endpoint is busy. Retry shortly."); }
      const game = await loadPublicGame(slug);
      if (!game) return rpcError(res, 404, -32004, "No published game with this slug.");
      const server = createGameMcpServer(game, origin(req));
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
      res.on("close", () => { void transport.close(); void server.close(); });
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
      console.log(`[ProjectMCP] ${slug} ${req.body?.method ?? "?"}${req.body?.params?.name ? `:${req.body.params.name}` : ""}`);
    } catch (error) {
      console.error("[ProjectMCP] request failed", error instanceof Error ? error.message : error);
      if (!res.headersSent) rpcError(res, 500, -32603, "Internal server error");
    }
  });
  app.get(MCP, (_req, res) => { cors(res); rpcError(res, 405, -32000, "Method not allowed. Use POST (stateless Streamable HTTP)."); });
  app.get("/share/:slug/mcp.json", async (req, res) => {
    cors(res);
    try {
      const game = await loadPublicGame(String(req.params.slug));
      if (!game) return void res.status(404).json({ error: "not_found" });
      res.setHeader("Cache-Control", "public, max-age=300");
      res.json(gameDiscoveryCard(game, origin(req)));
    } catch { res.status(500).json({ error: "unavailable" }); }
  });
  app.get("/.well-known/mcp.json", async (req, res) => {
    cors(res);
    try {
      const o = origin(req);
      const db = await getDb();
      const rows = db ? await db.select({ name: projects.name, slug: projects.publicSlug, listing: projects.listing, prompt: projects.prompt }).from(projects)
        .where(and(isNotNull(projects.publicSlug), isNotNull(projects.publishedVersion), isNotNull(projects.listing))).orderBy(desc(projects.publishedAt)).limit(100) : [];
      const games = rows.flatMap(r => { const l = r.slug ? normalizeListing(r.listing, r.name, r.prompt) : null; return r.slug && l ? [{ name: r.name, description: l.description, url: projectMcpUrl(o, r.slug), card: `${o}/share/${r.slug}/mcp.json` }] : []; });
      res.setHeader("Cache-Control", "public, max-age=300");
      res.json({ name: "amplify", description: "Amplify builds games, apps and websites from a text description.", platform: { transport: { type: "streamable-http", url: `${o}/api/mcp` }, authentication: { required: true, scheme: "Bearer personal token from /tengingar" } }, games });
    } catch { res.status(500).json({ error: "unavailable" }); }
  });
}
