import { and, count, desc, eq, inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { auditEvents, creditsLedger, InsertUser, projectEntityRecords, projectVersions, projects, users } from "../drizzle/schema";
import { appSpecSchema, createGeneratedAppSpec, validateEntityRecord } from "../shared/appSpec";
import { ENV } from "./_core/env";

export const BUILD_COST = 6;
export const STARTING_CREDITS = 72;
export type GeneratedAppType = "booking" | "generic";
export type AuditEventType = "project.created" | "project.version_created" | "project.rollback" | "entity.created" | "entity.updated" | "entity.deleted" | "entity.bulk_deleted" | "user.role_changed";

export function inferGeneratedAppType(prompt: string, suggestion: string | null = null): GeneratedAppType {
  return /bókun|boka|jóg|yoga|tíma|stúdíó|studio|booking/i.test(`${prompt} ${suggestion ?? ""}`) ? "booking" : "generic";
}

function buildGeneratedSpec(appType: GeneratedAppType, name: string) {
  return createGeneratedAppSpec(appType, name);
}

export class InsufficientCreditsError extends Error {
  constructor() {
    super("Þú átt ekki nægar inneignir til að byggja þetta verkefni.");
    this.name = "InsufficientCreditsError";
  }
}

let _db: ReturnType<typeof drizzle> | null = null;

export async function getDb() {
  if (!_db && ENV.databaseUrl) {
    try {
      const client = postgres(ENV.databaseUrl, { max: 2, prepare: false });
      _db = drizzle(client);
    } catch (error) {
      console.warn("[Database] Failed to connect:", error);
      _db = null;
    }
  }
  return _db;
}

type DbWriteSource = Pick<NonNullable<Awaited<ReturnType<typeof getDb>>>, "insert">;

function writeAuditEvent(source: DbWriteSource, input: { projectId?: number; actorOpenId: string; eventType: AuditEventType; entityType?: string; entityId?: string; metadata?: Record<string, unknown> }) {
  return source.insert(auditEvents).values({ ...input, metadata: input.metadata ?? {} });
}

export async function upsertUser(user: InsertUser): Promise<void> {
  if (!user.openId) throw new Error("User openId is required for upsert");
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const values: InsertUser = { openId: user.openId, lastSignedIn: user.lastSignedIn ?? new Date() };
  const updateSet: Record<string, unknown> = { lastSignedIn: values.lastSignedIn };
  const textFields = ["name", "email", "loginMethod"] as const;
  for (const field of textFields) {
    const value = user[field];
    if (value !== undefined) { values[field] = value ?? null; updateSet[field] = value ?? null; }
  }
  if (user.role !== undefined) { values.role = user.role; updateSet.role = user.role; }
  else if (user.openId === ENV.ownerOpenId) { values.role = "admin"; updateSet.role = "admin"; }
  await db.transaction(async tx => {
    const inserted = await tx.insert(users).values(values).onConflictDoNothing({ target: users.openId }).returning({ id: users.id });
    await tx.update(users).set(updateSet).where(eq(users.openId, user.openId));
    if (inserted.length > 0) await tx.insert(creditsLedger).values({ ownerOpenId: user.openId, amount: STARTING_CREDITS, reason: "Initial Amplify credits" });
  });
}

export async function getUserByOpenId(openId: string) {
  const db = await getDb();
  if (!db) return undefined;
  const result = await db.select().from(users).where(eq(users.openId, openId)).limit(1);
  return result.length > 0 ? result[0] : undefined;
}

export async function listAuditEvents(ownerOpenId: string, projectId: number, limit = 30) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return db.transaction(async tx => {
    const [project] = await tx.select({ id: projects.id, name: projects.name }).from(projects).where(and(eq(projects.id, projectId), eq(projects.ownerOpenId, ownerOpenId))).limit(1);
    if (!project) throw new Error("Project not found");
    const existing = await tx.select({ id: auditEvents.id }).from(auditEvents).where(eq(auditEvents.projectId, projectId)).limit(1);
    if (existing.length === 0) await writeAuditEvent(tx, { projectId, actorOpenId: ownerOpenId, eventType: "project.created", entityType: "project", entityId: String(projectId), metadata: { name: project.name, legacyBackfill: true } });
    return tx.select().from(auditEvents).where(eq(auditEvents.projectId, projectId)).orderBy(desc(auditEvents.createdAt), desc(auditEvents.id)).limit(limit);
  });
}

export async function listUsers() {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return db.select({ openId: users.openId, name: users.name, email: users.email, role: users.role, createdAt: users.createdAt }).from(users).orderBy(desc(users.createdAt));
}

export async function setUserRole(input: { actorOpenId: string; targetOpenId: string; role: "user" | "admin" }) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  if (input.actorOpenId === input.targetOpenId) throw new Error("Þú getur ekki breytt þínu eigin hlutverki.");
  return db.transaction(async tx => {
    const [updated] = await tx.update(users).set({ role: input.role, updatedAt: new Date() }).where(eq(users.openId, input.targetOpenId)).returning({ openId: users.openId, name: users.name, email: users.email, role: users.role });
    if (!updated) throw new Error("Notandi fannst ekki.");
    await writeAuditEvent(tx, { actorOpenId: input.actorOpenId, eventType: "user.role_changed", entityType: "user", entityId: input.targetOpenId, metadata: { role: input.role } });
    return updated;
  });
}

export async function getCreditBalance(ownerOpenId: string) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const [result] = await db.select({ balance: sql<number>`coalesce(sum(${creditsLedger.amount}), 0)` }).from(creditsLedger).where(eq(creditsLedger.ownerOpenId, ownerOpenId));
  return Number(result?.balance ?? 0);
}

export async function listProjects(ownerOpenId: string) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return db.select().from(projects).where(eq(projects.ownerOpenId, ownerOpenId)).orderBy(desc(projects.updatedAt), desc(projects.createdAt));
}

export async function getProjectById(ownerOpenId: string, projectId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const result = await db.select().from(projects).where(and(eq(projects.ownerOpenId, ownerOpenId), eq(projects.id, projectId))).limit(1);
  return result[0];
}

export async function listProjectVersions(ownerOpenId: string, projectId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return db.select().from(projectVersions).where(and(eq(projectVersions.ownerOpenId, ownerOpenId), eq(projectVersions.projectId, projectId))).orderBy(desc(projectVersions.version));
}

export async function ensureProjectVersion(ownerOpenId: string, projectId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return db.transaction(async tx => {
    const [project] = await tx.select().from(projects).where(and(eq(projects.ownerOpenId, ownerOpenId), eq(projects.id, projectId))).limit(1);
    if (!project) return undefined;
    const [existing] = await tx.select().from(projectVersions).where(and(eq(projectVersions.ownerOpenId, ownerOpenId), eq(projectVersions.projectId, projectId))).orderBy(desc(projectVersions.version)).limit(1);
    if (existing) {
      const parsed = appSpecSchema.safeParse(existing.spec);
      if (parsed.success) return existing;
      const appType = inferGeneratedAppType(existing.prompt, existing.suggestion);
      const [upgraded] = await tx.update(projectVersions).set({ spec: buildGeneratedSpec(appType, project.name) }).where(eq(projectVersions.id, existing.id)).returning();
      return upgraded ?? existing;
    }
    const appType = inferGeneratedAppType(project.prompt, project.suggestion);
    const [version] = await tx.insert(projectVersions).values({ projectId: project.id, ownerOpenId, version: 1, prompt: project.prompt, suggestion: project.suggestion ?? "", appType, spec: buildGeneratedSpec(appType, project.name) }).returning();
    return version;
  });
}

export async function rollbackProjectVersion(ownerOpenId: string, projectId: number, versionId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return db.transaction(async tx => {
    const [version] = await tx.select().from(projectVersions).where(and(
      eq(projectVersions.id, versionId),
      eq(projectVersions.projectId, projectId),
      eq(projectVersions.ownerOpenId, ownerOpenId),
    )).limit(1);
    if (!version) throw new Error("Version not found");
    const [project] = await tx.update(projects).set({
      currentVersion: version.version,
      prompt: version.prompt,
      suggestion: version.suggestion,
      updatedAt: new Date(),
    }).where(and(eq(projects.id, projectId), eq(projects.ownerOpenId, ownerOpenId))).returning();
    if (!project) throw new Error("Project not found");
    await writeAuditEvent(tx, { projectId, actorOpenId: ownerOpenId, eventType: "project.rollback", entityType: "project_version", entityId: String(version.id), metadata: { version: version.version } });
    return version;
  });
}

export async function createProjectDraft(input: { ownerOpenId: string; idempotencyKey: string; name: string; prompt: string; suggestion: string }) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return db.transaction(async tx => {
    const existing = await tx.select().from(projects).where(and(eq(projects.ownerOpenId, input.ownerOpenId), eq(projects.idempotencyKey, input.idempotencyKey))).limit(1);
    if (existing[0]) return existing[0];
    const [balanceRow] = await tx.select({ balance: sql<number>`coalesce(sum(${creditsLedger.amount}), 0)` }).from(creditsLedger).where(eq(creditsLedger.ownerOpenId, input.ownerOpenId));
    if (Number(balanceRow?.balance ?? 0) < BUILD_COST) throw new InsufficientCreditsError();
    const inserted = await tx.insert(projects).values({ ownerOpenId: input.ownerOpenId, idempotencyKey: input.idempotencyKey, name: input.name, prompt: input.prompt, suggestion: input.suggestion, status: "draft" }).onConflictDoNothing({ target: projects.idempotencyKey }).returning();
    if (!inserted[0]) {
      const concurrent = await tx.select().from(projects).where(and(eq(projects.ownerOpenId, input.ownerOpenId), eq(projects.idempotencyKey, input.idempotencyKey))).limit(1);
      if (concurrent[0]) return concurrent[0];
      throw new Error("Ekki tókst að tryggja verkefnið");
    }
    await tx.insert(creditsLedger).values({ ownerOpenId: input.ownerOpenId, projectId: inserted[0].id, amount: -BUILD_COST, reason: "AI project build" });
    const appType = inferGeneratedAppType(input.prompt, input.suggestion);
    await tx.insert(projectVersions).values({ projectId: inserted[0].id, ownerOpenId: input.ownerOpenId, version: 1, prompt: input.prompt, suggestion: input.suggestion, appType, spec: buildGeneratedSpec(appType, input.name) });
    await writeAuditEvent(tx, { projectId: inserted[0].id, actorOpenId: input.ownerOpenId, eventType: "project.created", entityType: "project", entityId: String(inserted[0].id), metadata: { name: input.name, appType } });
    return inserted[0];
  });
}

export async function createProjectVersion(input: { ownerOpenId: string; projectId: number; prompt: string; suggestion: string }) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return db.transaction(async tx => {
    const [project] = await tx.select().from(projects).where(and(eq(projects.ownerOpenId, input.ownerOpenId), eq(projects.id, input.projectId))).limit(1);
    if (!project) throw new Error("Project not found");
    const [balanceRow] = await tx.select({ balance: sql<number>`coalesce(sum(${creditsLedger.amount}), 0)` }).from(creditsLedger).where(eq(creditsLedger.ownerOpenId, input.ownerOpenId));
    if (Number(balanceRow?.balance ?? 0) < BUILD_COST) throw new InsufficientCreditsError();
    const [next] = await tx.select({ version: sql<number>`coalesce(max(${projectVersions.version}), 0) + 1` }).from(projectVersions).where(eq(projectVersions.projectId, input.projectId));
    const versionNumber = Number(next?.version ?? 1);
    const appType = inferGeneratedAppType(input.prompt, input.suggestion);
    const [version] = await tx.insert(projectVersions).values({ projectId: input.projectId, ownerOpenId: input.ownerOpenId, version: versionNumber, prompt: input.prompt, suggestion: input.suggestion, appType, spec: buildGeneratedSpec(appType, project.name) }).returning();
    await tx.update(projects).set({ currentVersion: versionNumber, prompt: input.prompt, suggestion: input.suggestion, updatedAt: new Date() }).where(eq(projects.id, input.projectId));
    await tx.insert(creditsLedger).values({ ownerOpenId: input.ownerOpenId, projectId: input.projectId, amount: -BUILD_COST, reason: `Generated preview v${versionNumber}` });
    await writeAuditEvent(tx, { projectId: input.projectId, actorOpenId: input.ownerOpenId, eventType: "project.version_created", entityType: "project_version", entityId: String(version.id), metadata: { version: versionNumber, appType } });
    return version;
  });
}

type DbSelectSource = { select: NonNullable<Awaited<ReturnType<typeof getDb>>>["select"] };

async function getCurrentProjectSpec(source: DbSelectSource | null, ownerOpenId: string, projectId: number) {
  if (!source) throw new Error("Database is not available");
  const [project] = await source.select().from(projects).where(and(eq(projects.ownerOpenId, ownerOpenId), eq(projects.id, projectId))).limit(1);
  if (!project) throw new Error("Project not found");
  const [version] = await source.select().from(projectVersions).where(and(eq(projectVersions.ownerOpenId, ownerOpenId), eq(projectVersions.projectId, projectId), eq(projectVersions.version, project.currentVersion))).limit(1);
  if (!version) throw new Error("Project spec not found");
  const parsed = appSpecSchema.safeParse(version.spec);
  if (!parsed.success) throw new Error("Project spec is invalid");
  return { project, spec: parsed.data };
}

export async function listEntityRecords(ownerOpenId: string, projectId: number, entityId: string, options: { page: number; pageSize: number; search?: string }) {
  const db = await getDb();
  const { spec } = await getCurrentProjectSpec(db, ownerOpenId, projectId);
  if (!spec.entities.some(entity => entity.id === entityId)) throw new Error("Entity not found");
  const filters = [eq(projectEntityRecords.ownerOpenId, ownerOpenId), eq(projectEntityRecords.projectId, projectId), eq(projectEntityRecords.entityId, entityId)];
  if (options.search) filters.push(sql`${projectEntityRecords.data}::text ILIKE ${`%${options.search}%`}`);
  const where = and(...filters);
  const offset = (options.page - 1) * options.pageSize;
  const [records, [{ total }]] = await Promise.all([
    db!.select().from(projectEntityRecords).where(where).orderBy(desc(projectEntityRecords.updatedAt), desc(projectEntityRecords.id)).limit(options.pageSize).offset(offset),
    db!.select({ total: count() }).from(projectEntityRecords).where(where),
  ]);
  const totalCount = Number(total ?? 0);
  return { records, total: totalCount, page: options.page, pageSize: options.pageSize, totalPages: Math.max(1, Math.ceil(totalCount / options.pageSize)) };
}

export async function createEntityRecord(input: { ownerOpenId: string; projectId: number; entityId: string; data: unknown }) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return db.transaction(async tx => {
    const { spec } = await getCurrentProjectSpec(tx, input.ownerOpenId, input.projectId);
    const data = validateEntityRecord(spec, input.entityId, input.data);
    const [record] = await tx.insert(projectEntityRecords).values({ projectId: input.projectId, ownerOpenId: input.ownerOpenId, entityId: input.entityId, data }).returning();
    await writeAuditEvent(tx, { projectId: input.projectId, actorOpenId: input.ownerOpenId, eventType: "entity.created", entityType: input.entityId, entityId: String(record.id) });
    return record;
  });
}

export async function updateEntityRecord(input: { ownerOpenId: string; projectId: number; entityId: string; recordId: number; data: unknown }) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return db.transaction(async tx => {
    const { spec } = await getCurrentProjectSpec(tx, input.ownerOpenId, input.projectId);
    const data = validateEntityRecord(spec, input.entityId, input.data);
    const [record] = await tx.update(projectEntityRecords).set({ data, updatedAt: new Date() }).where(and(eq(projectEntityRecords.id, input.recordId), eq(projectEntityRecords.ownerOpenId, input.ownerOpenId), eq(projectEntityRecords.projectId, input.projectId), eq(projectEntityRecords.entityId, input.entityId))).returning();
    if (!record) throw new Error("Record not found");
    await writeAuditEvent(tx, { projectId: input.projectId, actorOpenId: input.ownerOpenId, eventType: "entity.updated", entityType: input.entityId, entityId: String(record.id) });
    return record;
  });
}

export async function deleteEntityRecord(input: { ownerOpenId: string; projectId: number; entityId: string; recordId: number }) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return db.transaction(async tx => {
    const [record] = await tx.delete(projectEntityRecords).where(and(eq(projectEntityRecords.id, input.recordId), eq(projectEntityRecords.ownerOpenId, input.ownerOpenId), eq(projectEntityRecords.projectId, input.projectId), eq(projectEntityRecords.entityId, input.entityId))).returning({ id: projectEntityRecords.id });
    if (!record) throw new Error("Record not found");
    await writeAuditEvent(tx, { projectId: input.projectId, actorOpenId: input.ownerOpenId, eventType: "entity.deleted", entityType: input.entityId, entityId: String(record.id) });
    return record;
  });
}

export async function bulkDeleteEntityRecords(input: { ownerOpenId: string; projectId: number; entityId: string; recordIds: number[] }) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return db.transaction(async tx => {
    const { spec } = await getCurrentProjectSpec(tx, input.ownerOpenId, input.projectId);
    if (!spec.entities.some(entity => entity.id === input.entityId)) throw new Error("Entity not found");
    const deleted = await tx.delete(projectEntityRecords).where(and(
      eq(projectEntityRecords.ownerOpenId, input.ownerOpenId),
      eq(projectEntityRecords.projectId, input.projectId),
      eq(projectEntityRecords.entityId, input.entityId),
      inArray(projectEntityRecords.id, input.recordIds),
    )).returning({ id: projectEntityRecords.id });
    await writeAuditEvent(tx, { projectId: input.projectId, actorOpenId: input.ownerOpenId, eventType: "entity.bulk_deleted", entityType: input.entityId, metadata: { recordIds: deleted.map(record => record.id), deletedCount: deleted.length } });
    return { deletedCount: deleted.length };
  });
}
