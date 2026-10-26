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
import { utcDay, webTop } from "../gameScores";
import type { Express, Request, Response } from "express";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { and, desc, eq, gte, isNotNull, sql } from "drizzle-orm";
import { z } from "zod";
import { projectMcpUsage, projects, telegramChatScores } from "../../drizzle/schema";
import { loadPublicSite, createSiteMcpServer } from "./siteMcp";
import { SITE_MCP_TOOLS } from "../../shared/projectMcp";
import { metaDescription } from "../publishedPages";
import { resolveMcpSettings, type ProjectMcpSettings } from "../../shared/projectMcp";
import { getDb } from "../db";
import { amplifySubmitBase } from "../exportStatic";
import { clientIp, sharedRateHit } from "../sharedRateLimit";
import { parseStoredListing } from "../gameListing";
import { WRITE_MCP_TOOLS } from "../../shared/projectMcp";
import { drizzleAppStore, resolveAppContext } from "../appRoutes";
import { handleAppApi, hashToken } from "../appBackend";
import { bearerFrom, hasScope, unauthorized, verifyMcpBearer, type McpGrant } from "./oauth";
import type { McpWriteAuth } from "./siteMcp";

/** Runs one app-API call as the OAuth member: a one-token store makes the grant act as that user's session, and nothing else. */
async function callAppAsMember(req: Request, slug: string, grant: McpGrant, method: "POST" | "PATCH", path: string, body: unknown) {
  const ctx = await resolveAppContext(slug, req);
  if ("error" in ctx) return { status: ctx.status, body: { ok: false, error: ctx.error } };
  const store = { ...drizzleAppStore, findSession: async (h: string) => (h === hashToken(grant.token) ? { appUserId: grant.appUserId, projectId: ctx.projectId, expiresAt: grant.expiresAt } : undefined) };
  return handleAppApi({ method, path, query: {}, body, token: grant.token }, ctx, store);
}
import { clipText, fallbackGameListing, type GameListing } from "../../shared/gameListing";

export const PROJECT_MCP_VERSION = "1.0.0";
const IP_PER_MINUTE = 60;
const SLUG_PER_MINUTE = 600;

export type PublicGame = { id?: number; name: string; slug: string; listing: GameListing; publishedAt: string | null; mcp?: ProjectMcpSettings };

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

/** Anonymous top scores: best score per Telegram player across chats; never returns names or ids. */
/** Web scores are self-reported by the game in the visitor's browser (anonymous nickname + random id), so they are bragging-rights data, not verified. */
export async function webBoardFor(slug: string, limit: number, day?: string) {
  const { rows, players, plays } = await webTop(slug, limit, day);
  return { players, totalPlays: plays, top: rows.map(r => ({ rank: r.rank, score: r.score, nickname: r.nick })), note: "Self-reported by the game in the player's browser; nicknames are chosen by players and scores are not verified." };
}
export async function leaderboardFor(slug: string, limit: number) {
  const db = await getDb();
  const note = "Telegram scores come with the Telegram session; web scores are self-reported and unverified.";
  if (!db) return { available: false, note, top: [] };
  const rows = await db.select({ best: sql<number>`max(${telegramChatScores.bestScore})`, plays: sql<number>`sum(${telegramChatScores.plays})` })
    .from(telegramChatScores).where(eq(telegramChatScores.slug, slug)).groupBy(telegramChatScores.telegramUserId)
    .orderBy(sql`max(${telegramChatScores.bestScore}) desc`);
  const top = rows.slice(0, limit).map((r, i) => ({ rank: i + 1, score: Number(r.best) }));
  return { available: true, players: rows.length, totalPlays: rows.reduce((n, r) => n + Number(r.plays), 0), top, web: await webBoardFor(slug, limit), note };
}
export function createGameMcpServer(game: PublicGame, origin: string) {
  const allowed = new Set<string>(game.mcp?.tools ?? resolveMcpSettings(null).tools);
  const playUrl = `${origin}/share/${game.slug}`;
  const l = game.listing;
  const server = new McpServer({ name: `amplify-game-${game.slug}`, version: PROJECT_MCP_VERSION }, {
    instructions: `Read-only information about the browser game "${game.name}", built with Amplify (${origin}). Use get_play_link to give the user a link where they can play it for free.`,
  });
  const readOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;
  if (allowed.has("get_info")) server.registerTool("get_info", {
    title: "Game overview", description: "Name, short description, URL, genres, 2D/3D and price of this game.", inputSchema: {}, annotations: readOnly,
  }, async () => ok({ name: game.name, description: l.description, tagline: l.tagline, url: playUrl, genres: l.genres, dimension: l.dimension, price: "free to play in the browser", builtWith: "Amplify (https://amplify.is)", publishedAt: game.publishedAt }));
  if (allowed.has("get_game_info")) server.registerTool("get_game_info", {
    title: "Game details", description: "Full game details: about text, features, controls and keywords.", inputSchema: {}, annotations: readOnly,
  }, async () => ok({ name: game.name, about: l.about, features: l.features, controls: l.controls, genres: l.genres, keywords: l.keywords, dimension: l.dimension, platform: "web browser (desktop and mobile)" }));
  if (allowed.has("get_faq")) server.registerTool("get_faq", {
    title: "Game FAQ", description: "Frequently asked questions and answers about this game.", inputSchema: {}, annotations: readOnly,
  }, async () => ok({ faq: l.faq }));
  if (allowed.has("search_content")) server.registerTool("search_content", {
    title: "Search game content", description: "Search the game's public description, features, controls and FAQ for a question or keyword.",
    inputSchema: { query: z.string().min(2).max(200).describe("Question or keywords, e.g. 'how do I move' or 'mobile'") }, annotations: readOnly,
  }, async ({ query }) => ok({ query, results: searchListing(game, query) }));
  if (allowed.has("get_leaderboard")) server.registerTool("get_leaderboard", {
    title: "Leaderboard", description: "Top scores for this game. `top` = players inside Telegram (ranks and scores only, no names). `web` = players in the browser (self-reported, chosen nicknames, unverified). Anonymous.",
    inputSchema: { limit: z.number().int().min(1).max(25).default(10).describe("How many top scores to return") }, annotations: readOnly,
  }, async ({ limit }) => ok(await leaderboardFor(game.slug, limit)));
  if (allowed.has("get_daily_challenge")) server.registerTool("get_daily_challenge", {
    title: "Daily challenge", description: "Today's challenge: the best browser scores of the current UTC day (resets 00:00 UTC) and the link to play and beat them. Scores are self-reported and unverified.",
    inputSchema: { limit: z.number().int().min(1).max(25).default(10).describe("How many of today's top scores to return") }, annotations: readOnly,
  }, async ({ limit }) => {
    const day = utcDay();
    const board = await webBoardFor(game.slug, limit, day);
    const next = new Date(`${day}T00:00:00Z`); next.setUTCDate(next.getUTCDate() + 1);
    return ok({ game: game.name, dateUtc: day, resetsAtUtc: next.toISOString(), challenge: board.top[0] ? `Beat today's top score of ${board.top[0].score}.` : "Nobody has scored today yet. Be the first on today's board.", todayBoard: board, playUrl, note: board.note });
  });
  if (allowed.has("get_play_link")) server.registerTool("get_play_link", {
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
    .select({ id: projects.id, name: projects.name, slug: projects.publicSlug, listing: projects.listing, prompt: projects.prompt, publishedAt: projects.publishedAt, mcp: projects.mcp })
    .from(projects)
    .where(and(eq(projects.publicSlug, slug), isNotNull(projects.publishedVersion), isNotNull(projects.listing)))
    .limit(1);
  const listing = row ? normalizeListing(row.listing, row.name, row.prompt) : null;
  const mcp = resolveMcpSettings(row?.mcp);
  if (!mcp.enabled) return null;
  return row?.slug && listing ? { id: row.id, mcp, name: row.name, slug: row.slug, listing, publishedAt: row.publishedAt ? row.publishedAt.toISOString() : null } : null;
}

export function gameDiscoveryCard(game: PublicGame, origin: string) {
  return {
    name: `amplify-game-${game.slug}`, title: `${game.name} (Amplify)`, description: game.listing.description, version: PROJECT_MCP_VERSION,
    transport: { type: "streamable-http", url: projectMcpUrl(origin, game.slug) },
    authentication: { required: false },
    capabilities: { tools: game.mcp?.tools ?? resolveMcpSettings(null).tools, readOnly: true },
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
      const site = game ? null : await loadPublicSite(slug);
      if (!game && !site) return rpcError(res, 404, -32004, "No published project with this slug, or its MCP server is turned off.");
      let writeAuth: McpWriteAuth | undefined;
      if (site) {
        const calls = (Array.isArray(req.body) ? req.body : [req.body]).filter((m: { method?: string }) => m?.method === "tools/call");
        const wantsWrite = calls.some((m: { params?: { name?: string } }) => WRITE_MCP_TOOLS.includes(m?.params?.name as never));
        const token = bearerFrom(req);
        const hasWrites = (site.writable?.length ?? 0) > 0 && site.mcp.tools.some(t => WRITE_MCP_TOOLS.includes(t));
        if (token || (wantsWrite && hasWrites)) {
          const grant = token ? await verifyMcpBearer(token, site.id) : null;
          if (!grant) return unauthorized(res, origin(req), slug, token ? "invalid_token" : undefined);
          if (wantsWrite && !hasScope(grant.scope, "data:write")) return unauthorized(res, origin(req), slug, "insufficient_scope");
          if (wantsWrite) {
            const wr = await sharedRateHit(`pmcp:write:${grant.grantId}`, 20);
            if (!wr.ok) { res.setHeader("Retry-After", String(wr.retryAfterSec)); return rpcError(res, 429, -32002, "Too many changes. Retry shortly."); }
          }
          writeAuth = { scope: grant.scope, call: (method, path, body) => callAppAsMember(req, slug, grant, method, path, body) };
        }
      }
      const server = game ? createGameMcpServer(game, origin(req)) : createSiteMcpServer(site!, origin(req), writeAuth, clientIp(req));
      const useId = game?.id ?? site?.id;
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
      res.on("close", () => { void transport.close(); void server.close(); });
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
      if (useId && req.body?.method === "tools/call" && typeof req.body?.params?.name === "string") void recordMcpUse(useId, req.body.params.name.slice(0, 60));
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
      if (!game) {
        const site = await loadPublicSite(String(req.params.slug));
        if (!site) return void res.status(404).json({ error: "not_found" });
        res.setHeader("Cache-Control", "public, max-age=300");
        return void res.json({ name: `amplify-site-${site.slug}`, title: `${site.name} (Amplify)`, description: site.description, version: PROJECT_MCP_VERSION, transport: { type: "streamable-http", url: projectMcpUrl(origin(req), site.slug) }, authentication: { required: false }, capabilities: { tools: site.mcp.tools }, documentation: `${origin(req)}/share/${site.slug}` });
      }
      res.setHeader("Cache-Control", "public, max-age=300");
      res.json(gameDiscoveryCard(game, origin(req)));
    } catch { res.status(500).json({ error: "unavailable" }); }
  });
  app.get("/.well-known/mcp.json", async (req, res) => {
    cors(res);
    try {
      const o = origin(req);
      const db = await getDb();
      const rows = db ? await db.select({ name: projects.name, slug: projects.publicSlug, listing: projects.listing, prompt: projects.prompt, mcp: projects.mcp }).from(projects)
        .where(and(isNotNull(projects.publicSlug), isNotNull(projects.publishedVersion))).orderBy(desc(projects.publishedAt)).limit(100) : [];
      const games = rows.flatMap(r => { const l = r.listing && r.slug && resolveMcpSettings(r.mcp).enabled ? normalizeListing(r.listing, r.name, r.prompt) : null; return r.slug && l ? [{ name: r.name, description: l.description, url: projectMcpUrl(o, r.slug), card: `${o}/share/${r.slug}/mcp.json` }] : []; });
      const sites = rows.flatMap(r => r.listing || !r.slug || !resolveMcpSettings(r.mcp, SITE_MCP_TOOLS.map(t => t.id)).enabled || /^(nytt-verkefni|amplify)-[a-f0-9]{8,12}$/.test(r.slug) ? [] : [{ name: r.name, description: metaDescription(r.prompt || "", 200), url: projectMcpUrl(o, r.slug), card: `${o}/share/${r.slug}/mcp.json` }]);
      res.setHeader("Cache-Control", "public, max-age=300");
      res.json({ name: "amplify", description: "Amplify builds games, apps and websites from a text description.", platform: { transport: { type: "streamable-http", url: `${o}/api/mcp` }, authentication: { required: true, type: "oauth2", flows: ["authorization_code"], pkce: ["S256"], dynamic_client_registration: `${o}/oauth/register`, authorization_server_metadata: `${o}/.well-known/oauth-authorization-server`, protected_resource_metadata: `${o}/.well-known/oauth-protected-resource/api/mcp`, scopes: ["amplify:read", "amplify:build"], alternative: "Personal API key from /tengingar sent as a Bearer token" } }, games, sites, agentCard: `${o}/.well-known/agent-card.json` });
    } catch { res.status(500).json({ error: "unavailable" }); }
  });
}

/** One counter row per project, day and tool; no IPs or arguments are kept. Fail-soft. */
export async function recordMcpUse(projectId: number, tool: string) {
  try {
    const db = await getDb();
    if (!db) return;
    await db.insert(projectMcpUsage).values({ projectId, day: new Date().toISOString().slice(0, 10), tool, calls: 1 })
      .onConflictDoUpdate({ target: [projectMcpUsage.projectId, projectMcpUsage.day, projectMcpUsage.tool], set: { calls: sql`${projectMcpUsage.calls} + 1` } });
  } catch (error) { console.warn("[ProjectMCP] usage log failed", error instanceof Error ? error.message : error); }
}

export async function getMcpUsage(projectId: number, days = 30) {
  const db = await getDb();
  if (!db) return { total: 0, byTool: [] as Array<{ tool: string; calls: number }>, byDay: [] as Array<{ day: string; calls: number }> };
  const since = new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
  const rows = await db.select().from(projectMcpUsage).where(and(eq(projectMcpUsage.projectId, projectId), gte(projectMcpUsage.day, since)));
  const tool = new Map<string, number>(); const day = new Map<string, number>();
  for (const r of rows) { tool.set(r.tool, (tool.get(r.tool) ?? 0) + r.calls); day.set(r.day, (day.get(r.day) ?? 0) + r.calls); }
  return {
    total: rows.reduce((a, r) => a + r.calls, 0),
    byTool: [...tool].map(([t, calls]) => ({ tool: t, calls })).sort((a, b) => b.calls - a.calls),
    byDay: [...day].map(([d, calls]) => ({ day: d, calls })).sort((a, b) => a.day.localeCompare(b.day)),
  };
}
