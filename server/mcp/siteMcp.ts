import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { and, eq, isNotNull, isNull } from "drizzle-orm";
import { z } from "zod";
import { projects, projectVersions } from "../../drizzle/schema";
import { appSpecSchema, type AppPage, type AppSection } from "../../shared/appSpec";
import { resolveMcpSettings, SITE_MCP_TOOLS, type ProjectMcpSettings } from "../../shared/projectMcp";
import { getDb } from "../db";
import { metaDescription } from "../publishedPages";

/** Read-only MCP for published websites. Exposes only public page copy: no entities, records, forms or users. */
export type PublicSite = { id: number; name: string; slug: string; description: string; pages: PublicPage[]; mcp: ProjectMcpSettings };
export type PublicPage = { path: string; title: string; text: string };

function sectionText(s: AppSection): string[] {
  const out: string[] = [];
  const o = s as Record<string, unknown>;
  for (const k of ["eyebrow", "heading", "intro", "body"]) if (typeof o[k] === "string") out.push(o[k] as string);
  for (const k of ["items", "members"]) {
    if (Array.isArray(o[k])) for (const it of o[k] as Array<Record<string, unknown>>) out.push(Object.values(it).filter(v => typeof v === "string").join(" - "));
  }
  return out.filter(Boolean);
}

/** Data pages (entity-bound) are private app screens, so only copy pages are exposed. */
export function publicPagesFromSpec(pages: AppPage[]): PublicPage[] {
  return pages.filter(p => !p.entityId && p.sections?.length).map(p => ({ path: p.path, title: p.title, text: (p.sections ?? []).flatMap(sectionText).join("\n") }));
}

export function searchPages(pages: PublicPage[], query: string, limit = 5) {
  const terms = query.toLowerCase().split(/\s+/).filter(t => t.length > 1);
  if (!terms.length) return [];
  return pages.map(p => {
    const hay = `${p.title}\n${p.text}`.toLowerCase();
    const score = terms.reduce((a, t) => a + (p.title.toLowerCase().includes(t) ? 3 : 0) + (hay.includes(t) ? 1 : 0), 0);
    const i = Math.max(0, hay.indexOf(terms[0] ?? ""));
    return { path: p.path, title: p.title, score, snippet: p.text.slice(Math.max(0, i - 40), i + 200).replace(/\s+/g, " ") };
  }).filter(r => r.score > 0).sort((a, b) => b.score - a.score).slice(0, limit);
}

export async function loadPublicSite(slug: string): Promise<PublicSite | null> {
  if (!/^[a-z0-9-]{1,80}$/.test(slug)) return null;
  const db = await getDb();
  if (!db) return null;
  const [row] = await db.select({ id: projects.id, name: projects.name, slug: projects.publicSlug, suggestion: projects.suggestion, prompt: projects.prompt, v: projects.publishedVersion, mcp: projects.mcp })
    .from(projects).where(and(eq(projects.publicSlug, slug), isNotNull(projects.publishedVersion), isNull(projects.listing))).limit(1);
  const mcp = resolveMcpSettings(row?.mcp, SITE_MCP_TOOLS.map(t => t.id));
  if (!row?.slug || !row.v || !mcp.enabled) return null;
  const [ver] = await db.select({ spec: projectVersions.spec }).from(projectVersions).where(and(eq(projectVersions.projectId, row.id), eq(projectVersions.version, row.v))).limit(1);
  const parsed = appSpecSchema.safeParse(ver?.spec);
  if (!parsed.success) return null;
  const description = metaDescription(row.suggestion || row.prompt || "", 400);
  return { id: row.id, name: row.name, slug: row.slug, description, pages: publicPagesFromSpec(parsed.data.pages), mcp };
}

export function createSiteMcpServer(site: PublicSite, origin: string) {
  const allowed = new Set<string>(site.mcp.tools);
  const url = `${origin}/share/${site.slug}`;
  const server = new McpServer({ name: `amplify-${site.slug}`, version: "1.0.0" }, { instructions: `Read-only access to the public pages of ${site.name}.` });
  const text = (v: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(v, null, 2) }] });
  if (allowed.has("get_info")) server.registerTool("get_info", { description: "Name, description, URL and page list of this website.", inputSchema: {} },
    async () => text({ name: site.name, description: site.description, url, builtWith: "Amplify (https://amplify.is)", pages: site.pages.map(p => ({ path: p.path, title: p.title })) }));
  if (allowed.has("get_pages")) server.registerTool("get_pages", { description: "List the public pages (path and title).", inputSchema: {} },
    async () => text(site.pages.map(p => ({ path: p.path, title: p.title, url: `${url}#${p.path}` }))));
  if (allowed.has("get_page")) server.registerTool("get_page", { description: "Full text of one public page by path, for example '/'.", inputSchema: { path: z.string().max(120) } },
    async ({ path }) => { const p = site.pages.find(x => x.path === path); return p ? text(p) : { isError: true, content: [{ type: "text" as const, text: `No page at ${path}. Use get_pages.` }] }; });
  if (allowed.has("search_content")) server.registerTool("search_content", { description: "Search the website's public text.", inputSchema: { query: z.string().min(2).max(200) } },
    async ({ query }) => text({ query, results: searchPages(site.pages, query) }));
  return server;
}
