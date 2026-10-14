/**
 * Phase 69 — Drizzle store + Express mount for the generated-app backend (logic: appBackend.ts).
 */
import { and, asc, count, desc, eq, sql, type SQL } from "drizzle-orm";
import type { Express, Request, Response } from "express";
import { appSessions, appUsers, projectEntityRecords, projects, projectVersions } from "../drizzle/schema";
import { appSpecSchema } from "../shared/appSpec";
import { APP_USER_ROLES, type AppUserRole } from "../shared/appAccess";
import { sdk } from "./_core/sdk";
import { handlePaymentsApi } from "./appPayments";
import { appRateLimit, handleAppApi, resolveViewer, rateKind, type AppContext, type AppRecord, type AppStore, type AppUser } from "./appBackend";
import { getDb, getPublishedProjectBySlug, requireProjectAccess } from "./db";
import { visitorKey } from "./publicSubmit";

async function database() {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return db;
}
function toUser(row: typeof appUsers.$inferSelect): AppUser {
  const role = (APP_USER_ROLES as readonly string[]).includes(row.role) ? (row.role as AppUserRole) : "member";
  return { id: row.id, projectId: row.projectId, email: row.email, name: row.name, passwordHash: row.passwordHash, role, disabled: row.disabled };
}
function toRecord(row: typeof projectEntityRecords.$inferSelect): AppRecord {
  return { id: row.id, data: (row.data ?? {}) as Record<string, unknown>, authorAppUserId: row.authorAppUserId ?? null, createdAt: row.createdAt, updatedAt: row.updatedAt };
}

export const drizzleAppStore: AppStore = {
  async findUserByEmail(projectId, email) {
    const db = await database();
    const [row] = await db.select().from(appUsers).where(and(eq(appUsers.projectId, projectId), eq(appUsers.email, email))).limit(1);
    return row ? toUser(row) : undefined;
  },
  async getUser(id) {
    const db = await database();
    const [row] = await db.select().from(appUsers).where(eq(appUsers.id, id)).limit(1);
    return row ? toUser(row) : undefined;
  },
  async createUser(input) {
    const db = await database();
    const [row] = await db.insert(appUsers).values(input).returning();
    return toUser(row);
  },
  async touchSignIn(userId) {
    const db = await database();
    await db.update(appUsers).set({ lastSignedInAt: new Date() }).where(eq(appUsers.id, userId));
  },
  async createSession(input) {
    const db = await database();
    await db.insert(appSessions).values(input);
  },
  async findSession(tokenHash) {
    const db = await database();
    const [row] = await db.select().from(appSessions).where(eq(appSessions.tokenHash, tokenHash)).limit(1);
    return row ? { appUserId: row.appUserId, projectId: row.projectId, expiresAt: row.expiresAt } : undefined;
  },
  async deleteSession(tokenHash) {
    const db = await database();
    await db.delete(appSessions).where(eq(appSessions.tokenHash, tokenHash));
  },
  async listRecords(query) {
    const db = await database();
    const filters: SQL[] = [eq(projectEntityRecords.projectId, query.projectId), eq(projectEntityRecords.entityId, query.entityId)];
    if (query.authorId !== undefined) filters.push(eq(projectEntityRecords.authorAppUserId, query.authorId));
    for (const [key, value] of Object.entries(query.where)) {
      filters.push(value === null
        ? sql`${projectEntityRecords.data}->>${key} is null`
        : sql`${projectEntityRecords.data}->>${key} = ${String(value)}`);
    }
    if (query.search) filters.push(sql`${projectEntityRecords.data}::text ILIKE ${`%${query.search.replace(/[%_\\]/g, "\\$&")}%`}`);
    const where = and(...filters);
    let order: SQL;
    if (!query.sort) order = desc(projectEntityRecords.id);
    else if (query.sort.field === "createdAt") order = query.sort.dir === "asc" ? asc(projectEntityRecords.createdAt) : desc(projectEntityRecords.createdAt);
    else if (query.sort.field === "updatedAt") order = query.sort.dir === "asc" ? asc(projectEntityRecords.updatedAt) : desc(projectEntityRecords.updatedAt);
    else {
      const text = sql`${projectEntityRecords.data}->>${query.sort.field}`;
      const expr = query.sort.numeric ? sql`(case when ${text} ~ '^-?[0-9]+(\\.[0-9]+)?$' then (${text})::numeric end)` : text;
      order = query.sort.dir === "asc" ? sql`${expr} asc nulls last` : sql`${expr} desc nulls last`;
    }
    const [rows, totals] = await Promise.all([
      db.select().from(projectEntityRecords).where(where).orderBy(order, desc(projectEntityRecords.id)).limit(query.limit).offset(query.offset),
      db.select({ total: count() }).from(projectEntityRecords).where(where),
    ]);
    return { rows: rows.map(toRecord), total: Number(totals[0]?.total ?? 0) };
  },
  async getRecord(projectId, entityId, id) {
    const db = await database();
    const [row] = await db.select().from(projectEntityRecords)
      .where(and(eq(projectEntityRecords.id, id), eq(projectEntityRecords.projectId, projectId), eq(projectEntityRecords.entityId, entityId))).limit(1);
    return row ? toRecord(row) : undefined;
  },
  async insertRecord(input) {
    const db = await database();
    const [row] = await db.insert(projectEntityRecords).values({
      projectId: input.projectId,
      ownerOpenId: input.ownerOpenId,
      entityId: input.entityId,
      data: input.data as Record<string, string | number | boolean | null>,
      authorAppUserId: input.authorAppUserId,
    }).returning();
    return toRecord(row);
  },
  async updateRecord(projectId, id, data) {
    const db = await database();
    const [row] = await db.update(projectEntityRecords).set({ data: data as Record<string, string | number | boolean | null>, updatedAt: new Date() })
      .where(and(eq(projectEntityRecords.id, id), eq(projectEntityRecords.projectId, projectId))).returning();
    return row ? toRecord(row) : undefined;
  },
  async deleteRecord(projectId, id) {
    const db = await database();
    const rows = await db.delete(projectEntityRecords).where(and(eq(projectEntityRecords.id, id), eq(projectEntityRecords.projectId, projectId))).returning({ id: projectEntityRecords.id });
    return rows.length > 0;
  },
};

const APP_KEY = /^(p\d{1,10}|[a-z0-9-]{3,80})$/;

/** Resolves `:app` → project + the spec that governs it (published spec for slugs, current spec for previews). */
export async function resolveAppContext(appKey: string, req: Request): Promise<AppContext | { error: string; status: number }> {
  if (!APP_KEY.test(appKey)) return { error: "Ógilt app.", status: 400 };
  const preview = /^p(\d+)$/.exec(appKey);
  if (preview) {
    let openId: string;
    try {
      openId = (await sdk.authenticateRequest(req)).openId;
    } catch {
      return { error: "Forskoðun krefst innskráningar í Amplify.", status: 401 };
    }
    const db = await database();
    const projectId = Number(preview[1]);
    try {
      await requireProjectAccess(db, openId, projectId, "viewer");
    } catch {
      return { error: "Verkefnið fannst ekki.", status: 404 };
    }
    const [project] = await db.select().from(projects).where(eq(projects.id, projectId)).limit(1);
    if (!project) return { error: "Verkefnið fannst ekki.", status: 404 };
    const [version] = await db.select({ spec: projectVersions.spec }).from(projectVersions)
      .where(and(eq(projectVersions.projectId, projectId), eq(projectVersions.version, project.currentVersion))).limit(1);
    const spec = appSpecSchema.safeParse(version?.spec);
    if (!spec.success) return { error: "Verkefnið er ekki tilbúið.", status: 409 };
    return { projectId, ownerOpenId: project.ownerOpenId, spec: spec.data };
  }
  const published = await getPublishedProjectBySlug(appKey);
  if (!published) return { error: "Appið fannst ekki eða er ekki birt.", status: 404 };
  const spec = appSpecSchema.safeParse(published.version.spec);
  if (!spec.success) return { error: "Appið er ekki tilbúið.", status: 409 };
  return { projectId: published.project.id, ownerOpenId: published.project.ownerOpenId, spec: spec.data };
}

function bearer(req: Request) {
  const header = req.headers.authorization;
  const match = typeof header === "string" ? /^Bearer ([A-Za-z0-9_-]{20,200})$/.exec(header.trim()) : null;
  return match ? match[1] : null;
}
function cors(res: Response) {
  // Token-based (no cookies), so a wildcard origin is safe for exported sites on custom domains.
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
  res.setHeader("Access-Control-Max-Age", "600");
}

export function registerAppBackendRoutes(app: Express) {
  app.options("/api/app/:app/*", (req, res) => {
    if (!req.params.app.startsWith("p")) cors(res);
    res.status(204).end();
  });
  app.all("/api/app/:app/*", async (req, res) => {
    const appKey = String(req.params.app ?? "");
    const isPreview = /^p\d+$/.test(appKey);
    if (!isPreview) cors(res);
    res.setHeader("Cache-Control", "no-store");
    const path = `/${String((req.params as Record<string, string>)[0] ?? "")}`;
    if (!appRateLimit(rateKind(req.method, path.slice(1)), visitorKey(req), appKey)) {
      res.status(429).json({ ok: false, error: "Of margar beiðnir á stuttum tíma. Reyndu aftur eftir nokkrar mínútur." });
      return;
    }
    try {
      const context = await resolveAppContext(appKey, req);
      if ("error" in context) {
        res.status(context.status).json({ ok: false, error: context.error });
        return;
      }
      if (path.split("/").filter(Boolean)[0] === "payments") {
        const { user } = await resolveViewer(context, bearer(req), drizzleAppStore, Date.now());
        const body = req.body && typeof req.body === "object" && !Array.isArray(req.body) ? (req.body as Record<string, unknown>) : {};
        const origin = typeof req.headers.origin === "string" ? req.headers.origin : "";
        const returnOrigin = !isPreview && /^https:\/\/[a-z0-9.-]+(:\d+)?$/i.test(origin) && !/(^|\.)amplify\.is$|manus\.(space|computer)$|^localhost$|^127\./i.test(new URL(origin).hostname) ? origin : undefined;
        const paid = await handlePaymentsApi({ method: req.method, segments: path.split("/").filter(Boolean), body, returnOrigin }, { ...context, appKey }, user);
        res.status(paid.status).json(paid.body);
        return;
      }
      const result = await handleAppApi({ method: req.method, path, query: req.query as Record<string, unknown>, body: req.body, token: bearer(req) }, context, drizzleAppStore);
      res.status(result.status).json(result.body);
    } catch (error) {
      console.error("[app-backend]", error instanceof Error ? error.message : error);
      res.status(500).json({ ok: false, error: "Óvænt villa á þjóninum. Reyndu aftur." });
    }
  });
}

// --- owner dashboard (tRPC) ---------------------------------------------------------------------

export async function listAppUsersForOwner(actorOpenId: string, projectId: number) {
  const db = await database();
  await requireProjectAccess(db, actorOpenId, projectId, "editor");
  const rows = await db.select({
    id: appUsers.id, email: appUsers.email, name: appUsers.name, role: appUsers.role, disabled: appUsers.disabled,
    createdAt: appUsers.createdAt, lastSignedInAt: appUsers.lastSignedInAt,
  }).from(appUsers).where(eq(appUsers.projectId, projectId)).orderBy(desc(appUsers.createdAt)).limit(500);
  const [{ total }] = await db.select({ total: count() }).from(appUsers).where(eq(appUsers.projectId, projectId));
  return { users: rows, total: Number(total) };
}

export async function updateAppUserForOwner(actorOpenId: string, input: { projectId: number; userId: number; role?: AppUserRole; disabled?: boolean }) {
  const db = await database();
  await requireProjectAccess(db, actorOpenId, input.projectId, "editor");
  const patch: Partial<typeof appUsers.$inferInsert> = {};
  if (input.role) patch.role = input.role;
  if (typeof input.disabled === "boolean") patch.disabled = input.disabled;
  const [row] = await db.update(appUsers).set(patch).where(and(eq(appUsers.id, input.userId), eq(appUsers.projectId, input.projectId))).returning({ id: appUsers.id });
  if (!row) throw new Error("Notandinn fannst ekki.");
  // Disabling or changing a role ends existing sessions so the change applies immediately.
  await db.delete(appSessions).where(eq(appSessions.appUserId, input.userId));
  return { ok: true as const };
}
