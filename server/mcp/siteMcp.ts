import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { and, desc, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { projectEntityRecords, projects, projectVersions } from "../../drizzle/schema";
import { accessPolicy, canPerform, effectiveAccess } from "../../shared/appAccess";
import { appSpecSchema, type AppPage, type AppSection, type AppSpec } from "../../shared/appSpec";
import { resolveMcpSettings, SITE_MCP_TOOLS, type ProjectMcpSettings } from "../../shared/projectMcp";
import { createPublicEntityRecord, getDb } from "../db";
import { alertOwner } from "../ownerAlerts";
import { enforcePublicSubmitRateLimit, PublicSubmitRateLimitError } from "../publicSubmit";
import { metaDescription } from "../publishedPages";

/** Read-only MCP for published websites. Exposes only public page copy: no entities, records, forms or users. */
export type PublicEntity = { id: string; label: string; pluralLabel: string; fields: Array<{ id: string; label: string; type: string }> };
export type WritableEntity = PublicEntity & { fields: Array<{ id: string; label: string; type: string; required?: boolean; options?: string[] }> };
export type PublicSite = { id: number; name: string; slug: string; description: string; pages: PublicPage[]; mcp: ProjectMcpSettings; entities?: PublicEntity[]; writable?: WritableEntity[]; forms?: PublicEntity[] };
/** What an authenticated write tool needs: the grant's scope and a caller bound to that member's app session. */
export type McpWriteAuth = { scope: string; call: (method: "POST" | "PATCH", path: string, body: unknown) => Promise<{ status: number; body: Record<string, unknown> }> };

/** Collections the owner allowed AI writes into. Every write still runs through handleAppApi, so the entity's access rule applies. */
export function writableEntities(spec: AppSpec, chosen: string[]): WritableEntity[] {
  const set = new Set(chosen);
  return spec.entities.filter(e => set.has(e.id)).map(e => ({
    id: e.id, label: e.label, pluralLabel: e.pluralLabel,
    fields: e.fields.map(f => ({ id: f.id, label: f.label, type: f.type, required: f.required, options: f.options?.map(o => o.value) })),
  }));
}

/**
 * Data collections that may ever be exposed: effective access must be "public" (so contact forms, member data and
 * submit-only inboxes are never eligible) and e-mail/phone fields are always stripped. Owner opt-in is applied on top.
 */
export function eligibleEntities(spec: AppSpec): PublicEntity[] {
  return spec.entities.filter(e => effectiveAccess(e, spec) === "public").map(e => ({
    id: e.id, label: e.label, pluralLabel: e.pluralLabel,
    fields: e.fields.filter(f => f.type !== "email" && f.type !== "phone").map(f => ({ id: f.id, label: f.label, type: f.type })),
  }));
}
export function selectedEntities(spec: AppSpec, chosen: string[]): PublicEntity[] {
  const set = new Set(chosen);
  return eligibleEntities(spec).filter(e => set.has(e.id));
}
function publicRecord(entity: PublicEntity, row: { id: number; data: Record<string, unknown>; createdAt: Date }) {
  const data: Record<string, unknown> = {};
  for (const f of entity.fields) if (f.id in row.data) data[f.id] = row.data[f.id];
  return { id: row.id, createdAt: row.createdAt.toISOString(), ...data };
}
export async function listRecords(site: PublicSite, entityId: string, limit: number, offset: number) {
  const entity = site.entities?.find(e => e.id === entityId);
  const db = await getDb();
  if (!entity || !db) return null;
  const where = and(eq(projectEntityRecords.projectId, site.id), eq(projectEntityRecords.entityId, entityId));
  const rows = await db.select({ id: projectEntityRecords.id, data: projectEntityRecords.data, createdAt: projectEntityRecords.createdAt }).from(projectEntityRecords).where(where).orderBy(desc(projectEntityRecords.id)).limit(limit).offset(offset);
  const [{ n }] = await db.select({ n: sql<number>`cast(count(*) as integer)` }).from(projectEntityRecords).where(where);
  return { entity: entity.id, total: n, offset, items: rows.map(r => publicRecord(entity, r)) };
}
export async function getRecord(site: PublicSite, entityId: string, id: number) {
  const entity = site.entities?.find(e => e.id === entityId);
  const db = await getDb();
  if (!entity || !db) return null;
  const [row] = await db.select({ id: projectEntityRecords.id, data: projectEntityRecords.data, createdAt: projectEntityRecords.createdAt }).from(projectEntityRecords)
    .where(and(eq(projectEntityRecords.projectId, site.id), eq(projectEntityRecords.entityId, entityId), eq(projectEntityRecords.id, id))).limit(1);
  return row ? publicRecord(entity, row) : null;
}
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
  return { id: row.id, name: row.name, slug: row.slug, description, pages: publicPagesFromSpec(parsed.data.pages), mcp, entities: selectedEntities(parsed.data, mcp.entities), writable: writableEntities(parsed.data, mcp.writeEntities), forms: openForms(parsed.data) };
}

/** Collections that anyone may add to without signing in (the site's own contact/booking/signup forms). Same rule createPublicEntityRecord enforces. */
export function openForms(spec: AppSpec): PublicEntity[] {
  return spec.entities.filter(e => canPerform(accessPolicy(effectiveAccess(e, spec)), "create", null))
    .map(e => ({ id: e.id, label: e.label, pluralLabel: e.pluralLabel, fields: e.fields.map(f => ({ id: f.id, label: f.label, type: f.type })) }));
}
export function createSiteMcpServer(site: PublicSite, origin: string, auth?: McpWriteAuth, visitor = "mcp") {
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
  const hasData = (site.entities?.length ?? 0) > 0;
  const noData = (msg: string) => ({ isError: true, content: [{ type: "text" as const, text: msg }] });
  if (hasData && allowed.has("list_entities")) server.registerTool("list_entities", { description: "Data collections the owner shares read-only, with their public fields.", inputSchema: {} },
    async () => text(site.entities));
  if (hasData && allowed.has("list_items")) server.registerTool("list_items", { description: "List records of a shared collection, newest first (max 50 per call).",
    inputSchema: { entity: z.string().max(50), limit: z.number().int().min(1).max(50).default(20), offset: z.number().int().min(0).max(100000).default(0) } },
    async ({ entity, limit, offset }) => { const r = await listRecords(site, entity, limit, offset); return r ? text(r) : noData(`Collection '${entity}' is not shared. Use list_entities.`); });
  if (hasData && allowed.has("get_item")) server.registerTool("get_item", { description: "One record of a shared collection by id.", inputSchema: { entity: z.string().max(50), id: z.number().int().positive() } },
    async ({ entity, id }) => { const r = await getRecord(site, entity, id); return r ? text(r) : noData("Not found."); });
  const recordSchema = z.record(z.string().max(60), z.union([z.string().max(2000), z.number(), z.boolean(), z.null()]));
  const forms = site.forms ?? [];
  if (allowed.has("submit_contact_form") && forms.length > 0) server.registerTool("submit_contact_form", {
    description: `Send a message to the owner of ${site.name} through one of the site's open forms (no sign-in needed). It writes a real record the owner will read, so ALWAYS show the user exactly what will be sent and get their explicit OK, then call again with confirm=true. Never invent contact details: use only what the user gave you. Forms and fields: ${JSON.stringify(forms)}`,
    inputSchema: { form: z.string().max(50), data: recordSchema, confirm: z.boolean().default(false) },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  }, async ({ form, data, confirm }) => {
    const f = forms.find(x => x.id === form);
    if (!f) return noData(`Form '${form}' is not open. Valid forms: ${forms.map(x => x.id).join(", ")}`);
    if (!confirm) return text({ preview: true, action: "send", site: site.name, form: f.label, data, next: "Show this to the user. Only after they explicitly agree, call again with confirm=true." });
    try {
      enforcePublicSubmitRateLimit(visitor, site.slug);
      const rec = await createPublicEntityRecord({ publicSlug: site.slug, entityId: f.id, data });
      alertOwner(`Ný skilaboð á ${site.name} (frá gervigreindarfulltrúa)`, [`Form: ${f.label}`, "Skoðaðu færsluna í stjórnborðinu. Efni skilaboðanna er ekki sent í tilkynningunni."], `mcp-form:${site.slug}`);
      return text({ sent: true, id: rec.id, note: "The site owner will see this message." });
    } catch (error) {
      return noData(error instanceof PublicSubmitRateLimitError ? error.message : "Could not send. Check the fields and try again.");
    }
  });
  const writable = site.writable ?? [];
  const canWrite = writable.length > 0 && auth && auth.scope.split(" ").includes("data:write");
  const confirmText = "Nothing is saved until confirm is true. First call with confirm=false (default) to get a preview, show it to the user in plain words, and only call again with confirm=true after they clearly agree.";
  const writeResult = (r: { status: number; body: Record<string, unknown> }) => (r.status >= 200 && r.status < 300 ? text(r.body.item ?? r.body) : noData(`Not saved (${r.status}): ${String(r.body.error ?? "rejected")}`));
  if (canWrite && allowed.has("create_item")) server.registerTool("create_item", {
    description: `Create a record in a collection as the signed-in member. ${confirmText} Collections and fields: ${JSON.stringify(writable)}`,
    inputSchema: { entity: z.string().max(50), data: recordSchema, confirm: z.boolean().default(false) },
  }, async ({ entity, data, confirm }) => {
    if (!writable.some(e => e.id === entity)) return noData(`Collection '${entity}' does not accept AI writes.`);
    if (!confirm) return text({ preview: true, action: "create", entity, data, next: "Ask the user to confirm, then call again with confirm=true." });
    return writeResult(await auth!.call("POST", `/data/${entity}`, { data }));
  });
  if (canWrite && allowed.has("update_item")) server.registerTool("update_item", {
    description: `Change fields of an existing record the signed-in member is allowed to edit. ${confirmText}`,
    inputSchema: { entity: z.string().max(50), id: z.number().int().positive(), data: recordSchema, confirm: z.boolean().default(false) },
  }, async ({ entity, id, data, confirm }) => {
    if (!writable.some(e => e.id === entity)) return noData(`Collection '${entity}' does not accept AI writes.`);
    if (!confirm) return text({ preview: true, action: "update", entity, id, data, next: "Ask the user to confirm, then call again with confirm=true." });
    return writeResult(await auth!.call("PATCH", `/data/${entity}/${id}`, { data }));
  });
  return server;
}
