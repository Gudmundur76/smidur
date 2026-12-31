import type { Express, Request, Response } from "express";
import { and, desc, isNotNull } from "drizzle-orm";
import { getDb } from "./db";
import { publicOrigin } from "./_core/origin";
import { projects } from "../drizzle/schema";
import { parseStoredListing } from "./gameListing";
import { WHOP_PACKS } from "../shared/whop";
import { STUDIO_PACKS } from "../shared/telegramStudio";
import { resolveMcpSettings } from "../shared/projectMcp";

/** GEO standard v1.1: raw data directory, per-section llms.txt files and an agent card. */
const ORIGIN = publicOrigin();
const UPDATED = "2026-10-26";
const CACHE = "public, max-age=300, s-maxage=3600";

type Row = { name: string; slug: string; listing: unknown; mcp: unknown; at: Date | null };
type RawRow = Omit<Row, "slug"> & { slug: string | null };
let cache: { at: number; rows: Row[] } | null = null;
async function published(): Promise<Row[]> {
  if (cache && Date.now() - cache.at < 300_000) return cache.rows;
  const db = await getDb();
  if (!db) return [];
  const rows = await db.select({ name: projects.name, slug: projects.publicSlug, listing: projects.listing, mcp: projects.mcp, at: projects.publishedAt })
    .from(projects).where(and(isNotNull(projects.publicSlug), isNotNull(projects.publishedVersion))).orderBy(desc(projects.publishedAt)).limit(200);
  const out = (rows as RawRow[]).filter((r): r is Row => Boolean(r.slug) && !/^(nytt verkefni|amplify)$/i.test(r.name.trim()) && !/^(nytt-verkefni|amplify)-[a-f0-9]{8,12}$/.test(r.slug!));
  cache = { at: Date.now(), rows: out };
  return out;
}

export function pricingData() {
  return {
    updated: UPDATED, currency: "USD", note: "Build credits are stored credit on the account; unused credits are refundable within 14 days.",
    packs: WHOP_PACKS.map(p => ({ id: p.id, name: p.title, credits: p.credits, price: (p.priceCents / 100).toFixed(2), telegramStars: STUDIO_PACKS.find(s => s.id === p.id)?.stars ?? null })),
    url: `${ORIGIN}/en/pricing`,
  };
}

export function sectionLlms(section: "root" | "en" | "share" | "data", rows: Row[]) {
  const games = rows.filter(r => parseStoredListing(r.listing));
  const sites = rows.filter(r => !parseStoredListing(r.listing));
  const gameLines = games.map(r => `- [${r.name}](${ORIGIN}/share/${r.slug}): ${parseStoredListing(r.listing)!.description}`);
  const siteLines = sites.map(r => `- [${r.name}](${ORIGIN}/share/${r.slug})`);
  if (section === "en") return `# Amplify (English)\n> AI game maker for browser and Telegram games, plus website and web app builder, from Iceland.\n\n## Pages\n- [Home](${ORIGIN}/en)\n- [Game maker](${ORIGIN}/en/game-maker)\n- [Website builder](${ORIGIN}/en/website-builder)\n- [Web app builder](${ORIGIN}/en/web-app-builder)\n- [Pricing](${ORIGIN}/en/pricing)\n- [MCP](${ORIGIN}/en/mcp)\n- [White-label](${ORIGIN}/en/white-label)\n\n## Optional\n- [Full text](${ORIGIN}/llms-full.txt)\n- [Data](${ORIGIN}/data/llms.txt)\n`;
  if (section === "share") return `# Amplify: published projects\n> Games and sites built with Amplify. Each has a public MCP endpoint at /share/<slug>/mcp.\n\n## Games\n${gameLines.join("\n") || "- none yet"}\n\n## Sites and apps\n${siteLines.join("\n") || "- none yet"}\n\n## Optional\n- [Raw data](${ORIGIN}/api/public/data/projects.json)\n`;
  return `# Amplify data\n> Machine-readable data about Amplify. Updated ${UPDATED}.\n\n## Pages\n- [Games](${ORIGIN}/api/public/data/games.json)\n- [Projects](${ORIGIN}/api/public/data/projects.json)\n- [Pricing](${ORIGIN}/api/public/data/pricing.json)\n\n## Optional\n- [Root llms.txt](${ORIGIN}/llms.txt)\n`;
}

function send(res: Response, type: string, body: string, lastModified = new Date(UPDATED + "T00:00:00Z")) {
  res.setHeader("Cache-Control", CACHE);
  res.setHeader("Last-Modified", lastModified.toUTCString());
  res.type(type).send(body);
}

export function registerGeoDiscovery(app: Express) {
  const wrap = (fn: (req: Request, res: Response) => Promise<void>) => async (req: Request, res: Response) => {
    try { await fn(req, res); } catch { res.status(500).type("text/plain").send("unavailable"); }
  };
  app.get("/data/llms.txt", wrap(async (_q, res) => send(res, "text/plain; charset=utf-8", sectionLlms("data", []))));
  app.get("/en/llms.txt", wrap(async (_q, res) => send(res, "text/plain; charset=utf-8", sectionLlms("en", []))));
  app.get("/share/llms.txt", wrap(async (_q, res) => send(res, "text/plain; charset=utf-8", sectionLlms("share", await published()))));
  app.get("/api/public/data/pricing.json", wrap(async (_q, res) => send(res, "application/json; charset=utf-8", JSON.stringify(pricingData()))));
  app.get("/api/public/data/games.json", wrap(async (_q, res) => {
    const games = (await published()).flatMap(r => { const l = parseStoredListing(r.listing); return l ? [{ name: r.name, slug: r.slug, url: `${ORIGIN}/share/${r.slug}`, description: l.description, mcp: resolveMcpSettings(r.mcp).enabled ? `${ORIGIN}/share/${r.slug}/mcp` : null, published: r.at?.toISOString().slice(0, 10) ?? null }] : []; });
    send(res, "application/json; charset=utf-8", JSON.stringify({ updated: UPDATED, count: games.length, games }));
  }));
  app.get("/api/public/data/projects.json", wrap(async (_q, res) => {
    const items = (await published()).map(r => ({ name: r.name, slug: r.slug, type: parseStoredListing(r.listing) ? "game" : "site", url: `${ORIGIN}/share/${r.slug}`, mcp: resolveMcpSettings(r.mcp).enabled ? `${ORIGIN}/share/${r.slug}/mcp` : null, published: r.at?.toISOString().slice(0, 10) ?? null }));
    send(res, "application/json; charset=utf-8", JSON.stringify({ updated: UPDATED, count: items.length, projects: items }));
  }));
  app.get("/.well-known/agent-card.json", (_q, res) => {
    res.setHeader("Cache-Control", CACHE);
    res.json({
      name: "Amplify", description: "AI builder for 2D browser and Telegram games, websites and web apps. Build and publish from an AI assistant.", url: ORIGIN, provider: { organization: "Amplify", url: ORIGIN },
      version: "1.0.0", documentationUrl: `${ORIGIN}/mcp`,
      authentication: { schemes: ["oauth2"], authorization_server_metadata: `${ORIGIN}/.well-known/oauth-authorization-server`, protected_resource_metadata: `${ORIGIN}/.well-known/oauth-protected-resource` },
      interfaces: [{ type: "mcp", transport: "streamable-http", url: `${ORIGIN}/api/mcp`, card: `${ORIGIN}/.well-known/mcp.json` }],
      skills: [
        { id: "build-project", name: "Build a game, site or app", description: "Create a project from a text description (costs credits, asks for confirmation first)." },
        { id: "publish-project", name: "Publish a project", description: "Publish to a public URL with its own public MCP endpoint." },
        { id: "list-projects", name: "List and export projects", description: "Read-only access to your own projects and exports." },
      ],
    });
  });
}
