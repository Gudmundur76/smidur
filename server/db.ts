import { and, asc, count, desc, eq, getTableColumns, gt, inArray, isNull, lt, ne, sql } from "drizzle-orm";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { onSqlite } from "../drizzle/table";
import { aiUsageEvents, auditEvents, buildCandidates, authIdentities, betaFeedback, creditsLedger, InsertUser, projectBuilds, projectEntityRecords, projectInvites, projectMemberships, projectVersions, projects, slugRedirects, siteImports, users, type InsertAiUsageEvent, type ProjectBuild } from "../drizzle/schema";
import { appSpecSchema, validateEntityRecord, type AppSpec } from "../shared/appSpec";
import { accessPolicy, canPerform, effectiveAccess, hiddenFieldsForRead } from "../shared/appAccess";
import { pickCleanSlug, slugifyText, validateSlug } from "../shared/slug";
import { capVisualAssets, visualAssetSchema, type VisualAsset } from "../shared/visualKit";
import { applyDesignToSpec, designSpecSchema, type DesignSpec } from "../shared/designSkills";
import { buildInjectedDesignSpec, inferGeneratedAppType, injectDesignPlan, type DesignPlan } from "./design";
import type { FeedbackCategory } from "./feedback";
import { ENV } from "./_core/env";
import { containsText, forUpdate, jsonListHasId, lockUntilCommit, startsWith } from "./_core/sqlDialect";
import { askDatabase, openSqlite } from "./_core/sqliteDb";
import { BUILD_COST_CREDITS, VISUAL_ASSET_COST_CREDITS } from "../shared/const";
import { clampBuildModelColumn } from "./economics";
import { premiumSurchargeRefund, type ModelChoiceId } from "../shared/aiModels";
import { DEFAULT_LOCALE, DEFAULT_MARKET, type SupportedLocale, type SupportedMarket } from "../shared/locales";

export const BUILD_COST = BUILD_COST_CREDITS;
export const VISUAL_ASSET_COST = VISUAL_ASSET_COST_CREDITS;
export const STARTING_CREDITS = 72;
export type GeneratedAppType = AppSpec["appType"];
export { inferGeneratedAppType };
export type AuditEventType = "project.social_shared" | "project.slug_changed" | "project.design_changed" | "project.created" | "project.version_created" | "project.build_started" | "project.build_succeeded" | "project.build_failed" | "entity.public_submitted" | "project.rollback" | "project.published" | "project.unpublished" | "project.invite_created" | "project.invite_accepted" | "project.invite_revoked" | "project.invite_resent" | "project.member_role_changed" | "project.member_removed" | "entity.created" | "entity.updated" | "entity.deleted" | "entity.bulk_deleted" | "user.role_changed" | "user.identity_linked" | "user.identity_unlinked";
export type ProjectMemberRole = "owner" | "editor" | "viewer";
const roleRank: Record<ProjectMemberRole, number> = { viewer: 1, editor: 2, owner: 3 };

function buildGeneratedSpec(prompt: string, suggestion: string | null, name: string, designPlan?: DesignPlan) {
  return designPlan ? injectDesignPlan(designPlan, name) : buildInjectedDesignSpec(prompt, suggestion, name);
}

export class InsufficientCreditsError extends Error {
  constructor() {
    super("Þú átt ekki nægar inneignir til að byggja þetta verkefni.");
    this.name = "InsufficientCreditsError";
  }
}

let _db: ReturnType<typeof drizzle> | null = null;
let _client: ReturnType<typeof postgres> | null = null;

export async function getDb() {
  if (onSqlite) return (_db ??= openSqlite(await askDatabase()) as NonNullable<typeof _db>);
  if (!_db && ENV.databaseUrl) {
    try {
      _client = postgres(ENV.databaseUrl, { max: 2, prepare: false, ssl: "require" });
      _db = drizzle(_client);
    } catch (error) {
      console.warn("[Database] Failed to connect:", error);
      _db = null;
    }
  }
  return _db;
}

/** Runs before the server answers: brings the tables in its own database up to date and, the first time, fetches the data. */
export async function prepareDatabase() {
  if (!onSqlite) return;
  const ask = await askDatabase();
  const oldDatabase = ENV.databaseUrl || process.env.AMPLIFY_OLD_DATABASE_API;
  if (oldDatabase) await (await import("./_core/copyFromPostgres")).copyFromPostgres(ask, oldDatabase);
}

export async function closeDb() {
  if (!_client) return;
  await _client.end({ timeout: 5 });
  _client = null;
  _db = null;
}

export async function pingDatabase(timeoutMs = 3000) {
  const db = await getDb();
  if (!db) throw new Error("Database is not configured");
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      db.execute(sql`select 1`),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("Database ping timed out")), timeoutMs); }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function createBetaFeedback(input: { userOpenId: string; category: FeedbackCategory; message: string; pagePath?: string | null; projectId?: number | null }) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  if (input.projectId) await requireProjectAccess(db, input.userOpenId, input.projectId, "viewer");
  const [row] = await db.insert(betaFeedback).values({
    userOpenId: input.userOpenId,
    category: input.category,
    message: input.message,
    pagePath: input.pagePath ?? null,
    projectId: input.projectId ?? null,
  }).returning({ id: betaFeedback.id, createdAt: betaFeedback.createdAt });
  if (!row) throw new Error("Feedback could not be stored");
  return row;
}

export async function listBetaFeedback(limit = 50) {
  const db = await getDb();
  if (!db) return [];
  return db.select({
    id: betaFeedback.id,
    category: betaFeedback.category,
    message: betaFeedback.message,
    pagePath: betaFeedback.pagePath,
    projectId: betaFeedback.projectId,
    status: betaFeedback.status,
    createdAt: betaFeedback.createdAt,
    userName: users.name,
    userEmail: users.email,
  }).from(betaFeedback).leftJoin(users, eq(users.openId, betaFeedback.userOpenId)).orderBy(desc(betaFeedback.createdAt)).limit(Math.min(Math.max(limit, 1), 100));
}

type DbWriteSource = Pick<NonNullable<Awaited<ReturnType<typeof getDb>>>, "insert">;

function writeAuditEvent(source: DbWriteSource, input: { projectId?: number; actorOpenId: string; eventType: AuditEventType; entityType?: string; entityId?: string; metadata?: Record<string, unknown> }) {
  return source.insert(auditEvents).values({ ...input, metadata: input.metadata ?? {} });
}

/** Audit entry written outside a larger transaction (e.g. Phase 35 social shares). */
export async function recordAuditEvent(input: { projectId?: number; actorOpenId: string; eventType: AuditEventType; entityType?: string; entityId?: string; metadata?: Record<string, unknown> }) {
  const db = await getDb();
  if (!db) return;
  await writeAuditEvent(db, input);
}
export type DbQuerySource = Pick<NonNullable<Awaited<ReturnType<typeof getDb>>>, "select">;

export async function requireProjectAccess(source: DbQuerySource, actorOpenId: string, projectId: number, minimumRole: ProjectMemberRole = "viewer") {
  const [project] = await source.select().from(projects).where(eq(projects.id, projectId)).limit(1);
  if (!project) throw new Error("Project not found");
  let role: ProjectMemberRole | undefined = project.ownerOpenId === actorOpenId ? "owner" : undefined;
  if (!role) {
    const [membership] = await source.select({ role: projectMemberships.role }).from(projectMemberships).where(and(eq(projectMemberships.projectId, projectId), eq(projectMemberships.userOpenId, actorOpenId))).limit(1);
    role = membership?.role;
  }
  if (!role || roleRank[role] < roleRank[minimumRole]) throw new Error("Project access denied");
  return { project, role };
}

function hashInviteToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

function slugifyForCheck(name: string) { return slugifyText(name); }
function createPublicSlug(name: string) {
  const base = name.toLowerCase()
    .replace(/þ/g, "th").replace(/ð/g, "d").replace(/æ/g, "ae").replace(/ø/g, "o").replace(/ß/g, "ss")
    .normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "amplify-app";
  return `${base}-${randomBytes(5).toString("hex")}`;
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
    const [canonicalUser] = await tx.select({ id: users.id, email: users.email }).from(users).where(eq(users.openId, user.openId)).limit(1);
    if (!canonicalUser) throw new Error("User identity could not be resolved");
    await tx.insert(authIdentities).values({
      userId: canonicalUser.id,
      provider: "manus",
      providerSubject: user.openId,
      email: canonicalUser.email,
      lastSeenAt: values.lastSignedIn,
    }).onConflictDoUpdate({
      target: [authIdentities.userId, authIdentities.provider],
      set: { email: canonicalUser.email, lastSeenAt: values.lastSignedIn },
    });
    if (inserted.length > 0) await tx.insert(creditsLedger).values({ ownerOpenId: user.openId, amount: STARTING_CREDITS, reason: "Initial Amplify credits" });
  });
}

export async function getUserByOpenId(openId: string) {
  const db = await getDb();
  if (!db) return undefined;
  const result = await db.select().from(users).where(eq(users.openId, openId)).limit(1);
  return result.length > 0 ? result[0] : undefined;
}

/** The oldest account that uses this address. Accounts inside a partner's builder are separate and never match. */
export async function getUserByEmail(email: string) {
  const db = await getDb();
  if (!db) return undefined;
  const [user] = await db.select().from(users)
    .where(and(sql`lower(${users.email}) = ${email.trim().toLowerCase()}`, isNull(users.tenantId)))
    .orderBy(asc(users.id)).limit(1);
  return user;
}

export async function getUserByAuthIdentity(provider: "manus" | "neon", providerSubject: string) {
  const db = await getDb();
  if (!db) return undefined;
  const [result] = await db
    .select({ user: users })
    .from(authIdentities)
    .innerJoin(users, eq(users.id, authIdentities.userId))
    .where(and(eq(authIdentities.provider, provider), eq(authIdentities.providerSubject, providerSubject)))
    .limit(1);
  return result?.user;
}

export async function getAuthIdentityForUser(openId: string, provider: "manus" | "neon") {
  const db = await getDb();
  if (!db) return undefined;
  const [result] = await db
    .select({ provider: authIdentities.provider, providerSubject: authIdentities.providerSubject, email: authIdentities.email, createdAt: authIdentities.createdAt, lastSeenAt: authIdentities.lastSeenAt })
    .from(authIdentities)
    .innerJoin(users, eq(users.id, authIdentities.userId))
    .where(and(eq(users.openId, openId), eq(authIdentities.provider, provider)))
    .limit(1);
  return result;
}

export async function linkNeonIdentity(input: { actorOpenId: string; providerSubject: string; email?: string | null }) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return db.transaction(async tx => {
    const [user] = await tx.select({ id: users.id, openId: users.openId, email: users.email }).from(users).where(eq(users.openId, input.actorOpenId)).limit(1);
    if (!user) throw new Error("Notandi fannst ekki.");

    const [subjectMatch] = await tx.select({ id: authIdentities.id, userId: authIdentities.userId }).from(authIdentities).where(and(eq(authIdentities.provider, "neon"), eq(authIdentities.providerSubject, input.providerSubject))).limit(1);
    if (subjectMatch && subjectMatch.userId !== user.id) throw new Error("Þessi Neon identity er þegar tengd öðrum Amplify notanda.");

    const [existingNeon] = await tx.select({ id: authIdentities.id, providerSubject: authIdentities.providerSubject }).from(authIdentities).where(and(eq(authIdentities.userId, user.id), eq(authIdentities.provider, "neon"))).limit(1);
    if (existingNeon && existingNeon.providerSubject !== input.providerSubject) throw new Error("Þessi Amplify notandi er þegar tengdur Neon identity.");

    const [linked] = await tx.insert(authIdentities).values({ userId: user.id, provider: "neon", providerSubject: input.providerSubject, email: input.email ?? null }).onConflictDoNothing({ target: [authIdentities.provider, authIdentities.providerSubject] }).returning({ id: authIdentities.id });
    const identityId = linked?.id ?? existingNeon?.id ?? subjectMatch?.id;
    if (!identityId) throw new Error("Ekki tókst að tengja Neon identity.");
    await tx.update(authIdentities).set({ email: input.email ?? null, lastSeenAt: new Date() }).where(eq(authIdentities.id, identityId));
    await writeAuditEvent(tx, { actorOpenId: user.openId, eventType: "user.identity_linked", entityType: "auth_identity", entityId: String(identityId), metadata: { provider: "neon", email: input.email ?? null } });
    return { linked: true as const, provider: "neon" as const, email: input.email ?? null };
  });
}

export async function unlinkNeonIdentity(actorOpenId: string) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return db.transaction(async tx => {
    const [user] = await tx.select({ id: users.id, openId: users.openId }).from(users).where(eq(users.openId, actorOpenId)).limit(1);
    if (!user) throw new Error("Notandi fannst ekki.");
    const [identity] = await tx.delete(authIdentities).where(and(eq(authIdentities.userId, user.id), eq(authIdentities.provider, "neon"))).returning({ id: authIdentities.id });
    if (!identity) throw new Error("Engin Neon identity er tengd þessum account.");
    await writeAuditEvent(tx, { actorOpenId: user.openId, eventType: "user.identity_unlinked", entityType: "auth_identity", entityId: String(identity.id), metadata: { provider: "neon" } });
    return { unlinked: true as const, provider: "neon" as const };
  });
}

export async function listAuditEvents(ownerOpenId: string, projectId: number, limit = 30) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return db.transaction(async tx => {
    const { project } = await requireProjectAccess(tx, ownerOpenId, projectId);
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

/** Largest single admin top-up; larger amounts need several deliberate grants. */
export const MAX_ADMIN_GRANT = 10_000;

/** Every account with its current Amplify credit balance (admin overview). */
export async function listCreditAccounts() {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const rows = await db
    .select({ openId: users.openId, name: users.name, email: users.email, role: users.role, balance: sql<number>`coalesce(sum(${creditsLedger.amount}), 0)` })
    .from(users)
    .leftJoin(creditsLedger, eq(creditsLedger.ownerOpenId, users.openId))
    .groupBy(users.openId, users.name, users.email, users.role, users.createdAt)
    .orderBy(desc(users.createdAt))
    .limit(500);
  return rows.map(row => ({ ...row, balance: Number(row.balance) }));
}

/**
 * Admin top-up (test credits, goodwill, support). Idempotent per requestId so a double click
 * or a retried request never grants twice. Not revenue: economics counts only paid Stripe purchases.
 */
export async function grantCredits(input: { actorOpenId: string; targetOpenId: string; amount: number; requestId: string }) {
  if (!Number.isInteger(input.amount) || input.amount < 1 || input.amount > MAX_ADMIN_GRANT) throw new Error("Invalid grant amount");
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const [target] = await db.select({ openId: users.openId }).from(users).where(eq(users.openId, input.targetOpenId)).limit(1);
  if (!target) throw new Error("User not found");
  const inserted = await db
    .insert(creditsLedger)
    .values({ ownerOpenId: target.openId, amount: input.amount, idempotencyKey: `admin-grant:${input.requestId}`, reason: "admin_grant" })
    .onConflictDoNothing()
    .returning({ id: creditsLedger.id });
  const granted = inserted.length > 0;
  if (granted) console.info(`[Admin] ${input.actorOpenId} granted ${input.amount} credits to ${target.openId}`);
  return { granted, balance: await getCreditBalance(target.openId) };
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

export async function listProjectMembers(actorOpenId: string, projectId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  await requireProjectAccess(db, actorOpenId, projectId);
  return db.select({ id: projectMemberships.id, projectId: projectMemberships.projectId, userOpenId: projectMemberships.userOpenId, role: projectMemberships.role, name: users.name, email: users.email, createdAt: projectMemberships.createdAt }).from(projectMemberships).innerJoin(users, eq(users.openId, projectMemberships.userOpenId)).where(eq(projectMemberships.projectId, projectId)).orderBy(desc(projectMemberships.createdAt));
}

export async function listProjectInvites(actorOpenId: string, projectId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  await requireProjectAccess(db, actorOpenId, projectId, "owner");
  return db.select({ id: projectInvites.id, projectId: projectInvites.projectId, email: projectInvites.email, role: projectInvites.role, status: projectInvites.status, expiresAt: projectInvites.expiresAt, createdAt: projectInvites.createdAt }).from(projectInvites).where(and(eq(projectInvites.projectId, projectId), eq(projectInvites.status, "pending"))).orderBy(desc(projectInvites.createdAt));
}

export async function createProjectInvite(input: { actorOpenId: string; projectId: number; email: string; role: "editor" | "viewer" }) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const email = input.email.trim().toLowerCase();
  return db.transaction(async tx => {
    await requireProjectAccess(tx, input.actorOpenId, input.projectId, "owner");
    const [existing] = await tx.select({ id: projectInvites.id }).from(projectInvites).where(and(eq(projectInvites.projectId, input.projectId), eq(projectInvites.email, email), eq(projectInvites.status, "pending"))).limit(1);
    if (existing) throw new Error("Það er þegar boð í bið fyrir þetta netfang.");
    const token = randomBytes(24).toString("base64url");
    const [invite] = await tx.insert(projectInvites).values({ projectId: input.projectId, email, role: input.role, tokenHash: hashInviteToken(token), invitedByOpenId: input.actorOpenId, status: "pending", expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000) }).returning({ id: projectInvites.id, email: projectInvites.email, role: projectInvites.role, expiresAt: projectInvites.expiresAt });
    await writeAuditEvent(tx, { projectId: input.projectId, actorOpenId: input.actorOpenId, eventType: "project.invite_created", entityType: "project_invite", entityId: String(invite.id), metadata: { email, role: input.role } });
    return { ...invite, token };
  });
}

export async function revokeProjectInvite(input: { actorOpenId: string; projectId: number; inviteId: number }) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return db.transaction(async tx => {
    await requireProjectAccess(tx, input.actorOpenId, input.projectId, "owner");
    const [invite] = await tx.update(projectInvites).set({ status: "revoked" }).where(and(eq(projectInvites.id, input.inviteId), eq(projectInvites.projectId, input.projectId), eq(projectInvites.status, "pending"))).returning({ id: projectInvites.id, email: projectInvites.email });
    if (!invite) throw new Error("Boð fannst ekki eða er ekki lengur í bið.");
    await writeAuditEvent(tx, { projectId: input.projectId, actorOpenId: input.actorOpenId, eventType: "project.invite_revoked", entityType: "project_invite", entityId: String(invite.id), metadata: { email: invite.email } });
    return invite;
  });
}

export async function resendProjectInvite(input: { actorOpenId: string; projectId: number; inviteId: number }) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return db.transaction(async tx => {
    await requireProjectAccess(tx, input.actorOpenId, input.projectId, "owner");
    const [previous] = await tx.select({ id: projectInvites.id, email: projectInvites.email, role: projectInvites.role }).from(projectInvites).where(and(eq(projectInvites.id, input.inviteId), eq(projectInvites.projectId, input.projectId), eq(projectInvites.status, "pending"))).limit(1);
    if (!previous) throw new Error("Boð fannst ekki eða er ekki lengur í bið.");
    const token = randomBytes(24).toString("base64url");
    await tx.update(projectInvites).set({ status: "revoked" }).where(eq(projectInvites.id, previous.id));
    const [invite] = await tx.insert(projectInvites).values({ projectId: input.projectId, email: previous.email, role: previous.role, tokenHash: hashInviteToken(token), invitedByOpenId: input.actorOpenId, status: "pending", expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000) }).returning({ id: projectInvites.id, email: projectInvites.email, role: projectInvites.role, expiresAt: projectInvites.expiresAt });
    await writeAuditEvent(tx, { projectId: input.projectId, actorOpenId: input.actorOpenId, eventType: "project.invite_resent", entityType: "project_invite", entityId: String(invite.id), metadata: { email: invite.email, replacedInviteId: previous.id, role: invite.role } });
    return { ...invite, token };
  });
}

export async function acceptProjectInvite(input: { actorOpenId: string; token: string; actorEmail?: string | null }) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return db.transaction(async tx => {
    const [invite] = await tx.select().from(projectInvites).where(and(eq(projectInvites.tokenHash, hashInviteToken(input.token)), eq(projectInvites.status, "pending"))).limit(1);
    if (!invite || invite.expiresAt < new Date()) throw new Error("Boðið er ógilt eða útrunnið.");
    if (!input.actorEmail || input.actorEmail.trim().toLowerCase() !== invite.email) throw new Error("Netfang innskráðs notanda passar ekki við boðið.");
    const [existingMembership] = await tx.select({ id: projectMemberships.id, role: projectMemberships.role }).from(projectMemberships).where(and(eq(projectMemberships.projectId, invite.projectId), eq(projectMemberships.userOpenId, input.actorOpenId))).limit(1);
    const effectiveRole: ProjectMemberRole = existingMembership?.role === "owner" ? "owner" : existingMembership?.role === "editor" || invite.role === "editor" ? "editor" : "viewer";
    const [membership] = existingMembership
      ? await tx.update(projectMemberships).set({ role: effectiveRole, updatedAt: new Date() }).where(eq(projectMemberships.id, existingMembership.id)).returning()
      : await tx.insert(projectMemberships).values({ projectId: invite.projectId, userOpenId: input.actorOpenId, role: effectiveRole }).returning();
    await tx.update(projectInvites).set({ status: "accepted", acceptedAt: new Date() }).where(eq(projectInvites.id, invite.id));
    await writeAuditEvent(tx, { projectId: invite.projectId, actorOpenId: input.actorOpenId, eventType: "project.invite_accepted", entityType: "project_membership", entityId: String(membership.id), metadata: { role: invite.role } });
    return membership;
  });
}

export async function updateProjectMemberRole(input: { actorOpenId: string; projectId: number; memberOpenId: string; role: "editor" | "viewer" }) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return db.transaction(async tx => {
    await requireProjectAccess(tx, input.actorOpenId, input.projectId, "owner");
    const [member] = await tx.update(projectMemberships).set({ role: input.role, updatedAt: new Date() }).where(and(eq(projectMemberships.projectId, input.projectId), eq(projectMemberships.userOpenId, input.memberOpenId), sql`${projectMemberships.role} <> 'owner'`)).returning();
    if (!member) throw new Error("Member fannst ekki eða er owner.");
    await writeAuditEvent(tx, { projectId: input.projectId, actorOpenId: input.actorOpenId, eventType: "project.member_role_changed", entityType: "project_membership", entityId: String(member.id), metadata: { memberOpenId: input.memberOpenId, role: input.role } });
    return member;
  });
}

export async function removeProjectMember(input: { actorOpenId: string; projectId: number; memberOpenId: string }) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return db.transaction(async tx => {
    await requireProjectAccess(tx, input.actorOpenId, input.projectId, "owner");
    const [member] = await tx.delete(projectMemberships).where(and(eq(projectMemberships.projectId, input.projectId), eq(projectMemberships.userOpenId, input.memberOpenId), sql`${projectMemberships.role} <> 'owner'`)).returning({ id: projectMemberships.id });
    if (!member) throw new Error("Member fannst ekki eða er owner.");
    await writeAuditEvent(tx, { projectId: input.projectId, actorOpenId: input.actorOpenId, eventType: "project.member_removed", entityType: "project_membership", entityId: String(member.id), metadata: { memberOpenId: input.memberOpenId } });
    return member;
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
  const [owned, shared] = await Promise.all([
    db.select().from(projects).where(eq(projects.ownerOpenId, ownerOpenId)),
    db.select({ project: projects }).from(projectMemberships).innerJoin(projects, eq(projectMemberships.projectId, projects.id)).where(eq(projectMemberships.userOpenId, ownerOpenId)),
  ]);
  const unique = new Map<number, typeof projects.$inferSelect>();
  [...owned, ...shared.map(row => row.project)].forEach(project => unique.set(project.id, project));
  return [...unique.values()].sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime() || b.createdAt.getTime() - a.createdAt.getTime());
}

export async function getProjectById(ownerOpenId: string, projectId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  try {
    const access = await requireProjectAccess(db, ownerOpenId, projectId);
    return { ...access.project, accessRole: access.role };
  } catch { return undefined; }
}

export async function listProjectVersions(ownerOpenId: string, projectId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  await requireProjectAccess(db, ownerOpenId, projectId);
  // Generated source and bundles are large; they are served by getProjectCodeVersion/getProjectCodeFiles instead.
  const { files: _files, bundle: _bundle, css: _css, ...lightColumns } = getTableColumns(projectVersions);
  return db.select(lightColumns).from(projectVersions).where(eq(projectVersions.projectId, projectId)).orderBy(desc(projectVersions.version));
}

export async function ensureProjectVersion(ownerOpenId: string, projectId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return db.transaction(async tx => {
    const { project } = await requireProjectAccess(tx, ownerOpenId, projectId);
    const [existing] = await tx.select().from(projectVersions).where(eq(projectVersions.projectId, projectId)).orderBy(desc(projectVersions.version)).limit(1);
    if (existing) {
      const parsed = appSpecSchema.safeParse(existing.spec);
      if (parsed.success) return existing;
      const appType = inferGeneratedAppType(existing.prompt, existing.suggestion);
      const [upgraded] = await tx.update(projectVersions).set({ spec: buildGeneratedSpec(existing.prompt, existing.suggestion, project.name) }).where(eq(projectVersions.id, existing.id)).returning();
      return upgraded ?? existing;
    }
    const appType = inferGeneratedAppType(project.prompt, project.suggestion);
    const [version] = await tx.insert(projectVersions).values({ projectId: project.id, ownerOpenId: project.ownerOpenId, version: 1, prompt: project.prompt, suggestion: project.suggestion ?? "", appType, spec: buildGeneratedSpec(project.prompt, project.suggestion ?? "", project.name) }).returning();
    return version;
  });
}

export async function rollbackProjectVersion(ownerOpenId: string, projectId: number, versionId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return db.transaction(async tx => {
    await lockUntilCommit(tx, projectCodeLockKey(projectId));
    const [running] = await tx.select({ id: projectBuilds.id, updatedAt: projectBuilds.updatedAt }).from(projectBuilds).where(and(eq(projectBuilds.projectId, projectId), eq(projectBuilds.status, "running"))).limit(1);
    if (running) {
      if (Date.now() - running.updatedAt.getTime() > BUILD_STALE_MS) await failBuildInTx(tx, running.id, "Byggingin rann út á tíma og var stöðvuð.");
      else throw new BuildInProgressError();
    }
    // Phase 66: explicit access check (editors may roll back, like every other project mutation).
    await requireProjectAccess(tx, ownerOpenId, projectId, "editor");
    const [version] = await tx.select().from(projectVersions).where(and(
      eq(projectVersions.id, versionId),
      eq(projectVersions.projectId, projectId),
    )).limit(1);
    if (!version) throw new Error("Version not found");
    const [project] = await tx.update(projects).set({
      currentVersion: version.version,
      prompt: version.prompt,
      suggestion: version.suggestion,
      updatedAt: new Date(),
    }).where(eq(projects.id, projectId)).returning(); // Phase 74: access checked above — editors may roll back too
    if (!project) throw new Error("Project not found");
    await writeAuditEvent(tx, { projectId, actorOpenId: ownerOpenId, eventType: "project.rollback", entityType: "project_version", entityId: String(version.id), metadata: { version: version.version } });
    return version;
  });
}

export async function publishProject(actorOpenId: string, projectId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return db.transaction(async tx => {
    const { project } = await requireProjectAccess(tx, actorOpenId, projectId, "editor");
    const [version] = await tx.select().from(projectVersions).where(and(eq(projectVersions.projectId, projectId), eq(projectVersions.version, project.currentVersion))).limit(1);
    if (!version) throw new Error("Engin útgáfa fannst til að birta.");
    let publicSlug = project.publicSlug;
    if (!publicSlug) {
      const usedRows = await tx.execute(sql`select 1 from projects where "publicSlug" = ${slugifyForCheck(project.name)} union all select 1 from slug_redirects where "oldSlug" = ${slugifyForCheck(project.name)}`);
      publicSlug = pickCleanSlug(project.name, () => (usedRows as unknown as unknown[]).length > 0) ?? createPublicSlug(project.name);
    }
    const [published] = await tx.update(projects).set({ publicSlug, publishedVersion: version.version, publishedAt: new Date(), status: "ready", updatedAt: new Date() }).where(eq(projects.id, projectId)).returning();
    await writeAuditEvent(tx, { projectId, actorOpenId, eventType: "project.published", entityType: "project_version", entityId: String(version.id), metadata: { version: version.version, publicSlug } });
    return { project: published, version };
  });
}

export async function unpublishProject(actorOpenId: string, projectId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return db.transaction(async tx => {
    const { project } = await requireProjectAccess(tx, actorOpenId, projectId, "owner");
    const [updated] = await tx.update(projects).set({ publishedVersion: null, publishedAt: null, status: "draft", updatedAt: new Date() }).where(eq(projects.id, projectId)).returning();
    if (!updated) throw new Error("Project fannst ekki.");
    await writeAuditEvent(tx, { projectId, actorOpenId, eventType: "project.unpublished", entityType: "project", entityId: String(projectId), metadata: { publicSlug: project.publicSlug } });
    return updated;
  });
}

export async function getPublishedProjectBySlug(publicSlug: string) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  let [project] = await db.select().from(projects).where(and(eq(projects.publicSlug, publicSlug), sql`${projects.publishedVersion} is not null`)).limit(1);
  if (!project) {
    // A renamed project keeps answering API calls made with its old slug (published apps may have it baked in).
    const [alias] = await db.select().from(slugRedirects).where(eq(slugRedirects.oldSlug, publicSlug)).limit(1);
    if (alias) [project] = await db.select().from(projects).where(and(eq(projects.id, alias.projectId), sql`${projects.publishedVersion} is not null`)).limit(1);
  }
  if (!project?.publishedVersion) return undefined;
  const [version] = await db.select().from(projectVersions).where(and(eq(projectVersions.projectId, project.id), eq(projectVersions.version, project.publishedVersion))).limit(1);
  if (!version) return undefined;
  // Visitors get the compiled bundle, never the generated source files.
  const { files: _files, ...publicVersion } = version;
  return { project, version: publicVersion };
}

export async function createProjectDraft(input: { ownerOpenId: string; idempotencyKey: string; name: string; prompt: string; suggestion: string; designPlan?: DesignPlan; spec?: AppSpec; locale?: string; market?: string }) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return db.transaction(async tx => {
    await lockUntilCommit(tx, input.ownerOpenId);
    const existing = await tx.select().from(projects).where(and(eq(projects.ownerOpenId, input.ownerOpenId), eq(projects.idempotencyKey, input.idempotencyKey))).limit(1);
    if (existing[0]) return existing[0];
    const [balanceRow] = await tx.select({ balance: sql<number>`coalesce(sum(${creditsLedger.amount}), 0)` }).from(creditsLedger).where(eq(creditsLedger.ownerOpenId, input.ownerOpenId));
    if (Number(balanceRow?.balance ?? 0) < BUILD_COST) throw new InsufficientCreditsError();
    const spec = input.spec ? appSpecSchema.parse(input.spec) : buildGeneratedSpec(input.prompt, input.suggestion, input.name, input.designPlan);
    const inserted = await tx.insert(projects).values({ ownerOpenId: input.ownerOpenId, idempotencyKey: input.idempotencyKey, name: input.name, prompt: input.prompt, suggestion: input.suggestion, status: "draft", locale: spec.designSystem.locale, market: spec.designSystem.market }).onConflictDoNothing({ target: projects.idempotencyKey }).returning();
    if (!inserted[0]) {
      const concurrent = await tx.select().from(projects).where(and(eq(projects.ownerOpenId, input.ownerOpenId), eq(projects.idempotencyKey, input.idempotencyKey))).limit(1);
      if (concurrent[0]) return concurrent[0];
      throw new Error("Ekki tókst að tryggja verkefnið");
    }
    await tx.insert(projectMemberships).values({ projectId: inserted[0].id, userOpenId: input.ownerOpenId, role: "owner" });
    await tx.insert(creditsLedger).values({ ownerOpenId: input.ownerOpenId, projectId: inserted[0].id, amount: -BUILD_COST, idempotencyKey: `build:${input.idempotencyKey}`, reason: "AI project build" });
    const appType = spec.appType;
    await tx.insert(projectVersions).values({ projectId: inserted[0].id, ownerOpenId: input.ownerOpenId, version: 1, prompt: input.prompt, suggestion: input.suggestion, appType, spec });
    await writeAuditEvent(tx, { projectId: inserted[0].id, actorOpenId: input.ownerOpenId, eventType: "project.created", entityType: "project", entityId: String(inserted[0].id), metadata: { name: input.name, appType } });
    return inserted[0];
  });
}

export async function createProjectVersion(input: { ownerOpenId: string; projectId: number; prompt: string; suggestion: string; designPlan?: DesignPlan; spec?: AppSpec; chargeCredits?: boolean; renameTo?: string }) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const chargeCredits = input.chargeCredits ?? true;
  return db.transaction(async tx => {
    await lockUntilCommit(tx, input.ownerOpenId);
    // Phase 66: same project lock as build completion/manual saves so max(version)+1 cannot race.
    await lockUntilCommit(tx, projectCodeLockKey(input.projectId));
    const { project } = await requireProjectAccess(tx, input.ownerOpenId, input.projectId, "editor");
    if (chargeCredits) {
      const [balanceRow] = await tx.select({ balance: sql<number>`coalesce(sum(${creditsLedger.amount}), 0)` }).from(creditsLedger).where(eq(creditsLedger.ownerOpenId, input.ownerOpenId));
      if (Number(balanceRow?.balance ?? 0) < BUILD_COST) throw new InsufficientCreditsError();
    }
    const [next] = await tx.select({ version: sql<number>`coalesce(max(${projectVersions.version}), 0) + 1` }).from(projectVersions).where(eq(projectVersions.projectId, input.projectId));
    const versionNumber = Number(next?.version ?? 1);
    const name = input.renameTo?.trim() || project.name;
    const spec = input.spec ? appSpecSchema.parse(input.spec) : buildGeneratedSpec(input.prompt, input.suggestion, name, input.designPlan);
    // Generated images were paid for; keep them when the pages are rebuilt.
    const [previous] = await tx.select({ spec: projectVersions.spec }).from(projectVersions).where(eq(projectVersions.projectId, input.projectId)).orderBy(desc(projectVersions.version)).limit(1);
    const previousSpec = previous ? appSpecSchema.safeParse(previous.spec) : null;
    if (previousSpec?.success) {
      const kept = previousSpec.data.visualKit.assets.filter(asset => asset.src && !asset.archived && !spec.visualKit.assets.some(item => item.id === asset.id));
      spec.visualKit.assets = capVisualAssets([...kept, ...spec.visualKit.assets]);
    }
    const appType = spec.appType;
    const [version] = await tx.insert(projectVersions).values({ projectId: input.projectId, ownerOpenId: project.ownerOpenId, version: versionNumber, prompt: input.prompt, suggestion: input.suggestion, appType, spec }).returning();
    await tx.update(projects).set({ currentVersion: versionNumber, prompt: input.prompt, suggestion: input.suggestion, name, updatedAt: new Date() }).where(eq(projects.id, input.projectId));
    if (chargeCredits) {
      await tx.insert(creditsLedger).values({ ownerOpenId: input.ownerOpenId, projectId: input.projectId, amount: -BUILD_COST, idempotencyKey: `version:${input.projectId}:${versionNumber}`, reason: `Generated preview v${versionNumber}` });
    }
    await writeAuditEvent(tx, { projectId: input.projectId, actorOpenId: input.ownerOpenId, eventType: "project.version_created", entityType: "project_version", entityId: String(version.id), metadata: { version: versionNumber, appType, charged: chargeCredits } });
    return version;
  });
}
/** Returns an existing draft for a retried createDraft call, so the architect is not re-run. */
export async function findProjectByIdempotencyKey(ownerOpenId: string, idempotencyKey: string) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const [existing] = await db.select().from(projects).where(and(eq(projects.ownerOpenId, ownerOpenId), eq(projects.idempotencyKey, idempotencyKey))).limit(1);
  return existing ?? null;
}
/** Trusted prompt + suggestion for a rebuild: read from a stored version the editor can access. */
export async function getProjectBuildSource(ownerOpenId: string, projectId: number, versionId?: number) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return db.transaction(async tx => {
    const { project } = await requireProjectAccess(tx, ownerOpenId, projectId, "editor");
    const condition = versionId ? and(eq(projectVersions.projectId, projectId), eq(projectVersions.id, versionId)) : eq(projectVersions.projectId, projectId);
    const [version] = await tx.select().from(projectVersions).where(condition).orderBy(desc(projectVersions.version)).limit(1);
    if (!version) throw new Error("Útgáfan fannst ekki.");
    return { project, version };
  });
}
export class VisualRequestReplayError extends Error {
  constructor() {
    super("Þessi mynd er þegar í vinnslu eða tilbúin.");
    this.name = "VisualRequestReplayError";
  }
}
function visualChargeKey(projectId: number, requestKey: string) {
  return `visual:${projectId}:${requestKey}`.slice(0, 128);
}
/**
 * Charges one Visual Kit image exactly once per (owner, project, requestKey). A replay of the same key
 * throws VisualRequestReplayError instead of charging again.
 */
export async function reserveVisualAssetGeneration(input: { ownerOpenId: string; projectId: number; requestKey: string }) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return db.transaction(async tx => {
    await lockUntilCommit(tx, input.ownerOpenId);
    const { project } = await requireProjectAccess(tx, input.ownerOpenId, input.projectId, "editor");
    const chargeKey = visualChargeKey(input.projectId, input.requestKey);
    const [replay] = await tx.select({ id: creditsLedger.id }).from(creditsLedger).where(and(eq(creditsLedger.ownerOpenId, input.ownerOpenId), eq(creditsLedger.idempotencyKey, chargeKey))).limit(1);
    if (replay) throw new VisualRequestReplayError();
    const [version] = await tx.select().from(projectVersions).where(and(eq(projectVersions.projectId, input.projectId), eq(projectVersions.version, project.currentVersion))).limit(1);
    if (!version) throw new Error("Project spec not found");
    const parsed = appSpecSchema.safeParse(version.spec);
    if (!parsed.success) throw new Error("Project spec is invalid");
    const [balanceRow] = await tx.select({ balance: sql<number>`coalesce(sum(${creditsLedger.amount}), 0)` }).from(creditsLedger).where(eq(creditsLedger.ownerOpenId, input.ownerOpenId));
    if (Number(balanceRow?.balance ?? 0) < VISUAL_ASSET_COST) throw new InsufficientCreditsError();
    await tx.insert(creditsLedger).values({ ownerOpenId: input.ownerOpenId, projectId: input.projectId, amount: -VISUAL_ASSET_COST, idempotencyKey: chargeKey, reason: "Visual Kit image generation" });
    return { projectName: project.name, projectPrompt: project.prompt, versionId: version.id, spec: parsed.data };
  });
}

/**
 * Adds a generated asset to the project's *current* version under the project lock. A build that
 * completes later merges the current Visual Kit (see completeProjectBuild), so no image is lost.
 */
export async function persistVisualAsset(input: { ownerOpenId: string; projectId: number; asset: VisualAsset }) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const asset = visualAssetSchema.parse(input.asset);
  return db.transaction(async tx => {
    await lockUntilCommit(tx, projectCodeLockKey(input.projectId));
    const { project } = await requireProjectAccess(tx, input.ownerOpenId, input.projectId, "editor");
    const [version] = await tx.select().from(projectVersions).where(and(eq(projectVersions.projectId, input.projectId), eq(projectVersions.version, project.currentVersion))).limit(1);
    if (!version) throw new Error("Project version not found");
    const parsed = appSpecSchema.parse(version.spec);
    const assets = capVisualAssets([...parsed.visualKit.assets.filter(existing => existing.id !== asset.id), asset]);
    const nextSpec = appSpecSchema.parse({ ...parsed, visualKit: { ...parsed.visualKit, assets } });
    const [updated] = await tx.update(projectVersions).set({ spec: nextSpec }).where(eq(projectVersions.id, version.id)).returning();
    return updated ?? version;
  });
}
/** Phase 34: adds several (free, imported) assets to the current version in one locked transaction. */
export async function persistVisualAssets(input: { ownerOpenId: string; projectId: number; assets: VisualAsset[] }) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const incoming = input.assets.map(asset => visualAssetSchema.parse(asset));
  if (!incoming.length) return null;
  return db.transaction(async tx => {
    await lockUntilCommit(tx, projectCodeLockKey(input.projectId));
    const { project } = await requireProjectAccess(tx, input.ownerOpenId, input.projectId, "editor");
    const [version] = await tx.select().from(projectVersions).where(and(eq(projectVersions.projectId, input.projectId), eq(projectVersions.version, project.currentVersion))).limit(1);
    if (!version) throw new Error("Project version not found");
    const parsed = appSpecSchema.parse(version.spec);
    const ids = new Set(incoming.map(asset => asset.id));
    const assets = capVisualAssets([...parsed.visualKit.assets.filter(existing => !ids.has(existing.id)), ...incoming]);
    const nextSpec = appSpecSchema.parse({ ...parsed, visualKit: { ...parsed.visualKit, assets } });
    const [updated] = await tx.update(projectVersions).set({ spec: nextSpec }).where(eq(projectVersions.id, version.id)).returning();
    return updated ?? version;
  });
}

export async function archiveVisualAsset(input: { ownerOpenId: string; projectId: number; assetId: string }) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return db.transaction(async tx => {
    await lockUntilCommit(tx, projectCodeLockKey(input.projectId));
    const { project } = await requireProjectAccess(tx, input.ownerOpenId, input.projectId, "editor");
    const [version] = await tx.select().from(projectVersions).where(and(eq(projectVersions.projectId, input.projectId), eq(projectVersions.version, project.currentVersion))).limit(1);
    if (!version) throw new Error("Project version not found");
    const parsed = appSpecSchema.parse(version.spec);
    const asset = parsed.visualKit.assets.find(item => item.id === input.assetId);
    if (!asset) throw new Error("Visual asset fannst ekki");
    const nextSpec = appSpecSchema.parse({ ...parsed, visualKit: { ...parsed.visualKit, assets: parsed.visualKit.assets.map(item => item.id === input.assetId ? { ...item, archived: true } : item) } });
    const [updated] = await tx.update(projectVersions).set({ spec: nextSpec }).where(eq(projectVersions.id, version.id)).returning();
    return updated ?? version;
  });
}

/** Refunds a reserved image exactly once (only when its charge exists; no access check so a refund is never lost). */
/** A charge older than this without its image or a refund was interrupted (crash/restart mid-generation). */
export const VISUAL_ORPHAN_AFTER_MS = 15 * 60_000;
/** Only recent charges are swept; older history is left untouched. */
export const VISUAL_ORPHAN_WINDOW_MS = 7 * 24 * 60 * 60_000;
/**
 * Refunds Visual Kit charges whose image never reached the project (the process died between the charge and
 * the persist/refund). Safe to run on every instance at once: a charge counts as delivered when its stable
 * asset id appears in ANY version of the project, the threshold is far beyond the generation deadline, and
 * the refund reuses the normal refund idempotency key, so each charge is refunded at most once.
 */
export async function refundOrphanedVisualCharges(options: { assetIdFor: (projectId: number, requestKey: string) => string; now?: Date; limit?: number; dryRun?: boolean }) {
  const db = await getDb();
  if (!db) return { scanned: 0, refunded: 0, keys: [] as string[] };
  const now = options.now ?? new Date();
  const olderThan = new Date(now.getTime() - VISUAL_ORPHAN_AFTER_MS);
  const newerThan = new Date(now.getTime() - VISUAL_ORPHAN_WINDOW_MS);
  const charges = await db
    .select({ ownerOpenId: creditsLedger.ownerOpenId, projectId: creditsLedger.projectId, amount: creditsLedger.amount, key: creditsLedger.idempotencyKey })
    .from(creditsLedger)
    .innerJoin(projects, eq(projects.id, creditsLedger.projectId))
    .where(and(startsWith(creditsLedger.idempotencyKey, "visual:"), lt(creditsLedger.amount, 0), lt(creditsLedger.createdAt, olderThan), gt(creditsLedger.createdAt, newerThan)))
    .orderBy(creditsLedger.id)
    .limit(Math.max(1, Math.min(500, options.limit ?? 200)));
  let refunded = 0;
  const keys: string[] = [];
  for (const charge of charges) {
    if (!charge.key || charge.projectId === null) continue;
    const prefix = `visual:${charge.projectId}:`;
    if (!charge.key.startsWith(prefix)) continue;
    const requestKey = charge.key.slice(prefix.length);
    const refundKey = `visual-refund:${charge.projectId}:${requestKey}`.slice(0, 128);
    const assetId = options.assetIdFor(charge.projectId, requestKey);
    const projectId = charge.projectId;
    const done = await db.transaction(async tx => {
      await lockUntilCommit(tx, charge.ownerOpenId);
      const [refund] = await tx.select({ id: creditsLedger.id }).from(creditsLedger).where(and(eq(creditsLedger.ownerOpenId, charge.ownerOpenId), eq(creditsLedger.idempotencyKey, refundKey))).limit(1);
      if (refund) return false;
      const [delivered] = await tx
        .select({ id: projectVersions.id })
        .from(projectVersions)
        .where(and(eq(projectVersions.projectId, projectId), jsonListHasId(projectVersions.spec, ["visualKit", "assets"], assetId)))
        .limit(1);
      if (delivered) return false;
      if (options.dryRun) {
        keys.push(charge.key ?? "");
        return false;
      }
      const inserted = await tx.insert(creditsLedger).values({
        ownerOpenId: charge.ownerOpenId,
        projectId,
        amount: Math.abs(charge.amount),
        idempotencyKey: refundKey,
        reason: "Visual Kit image refund (interrupted)",
      }).onConflictDoNothing().returning({ id: creditsLedger.id });
      return inserted.length > 0;
    });
    if (done) {
      refunded += 1;
      keys.push(charge.key);
    }
  }
  return { scanned: charges.length, refunded, keys };
}
export async function refundVisualAssetGeneration(input: { ownerOpenId: string; projectId: number; requestKey: string; reason?: string }) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  await db.transaction(async tx => {
    const chargeKey = visualChargeKey(input.projectId, input.requestKey);
    const [charge] = await tx.select({ id: creditsLedger.id }).from(creditsLedger).where(and(eq(creditsLedger.ownerOpenId, input.ownerOpenId), eq(creditsLedger.idempotencyKey, chargeKey))).limit(1);
    if (!charge) return;
    await tx.insert(creditsLedger).values({
      ownerOpenId: input.ownerOpenId,
      projectId: input.projectId,
      amount: VISUAL_ASSET_COST,
      idempotencyKey: `visual-refund:${input.projectId}:${input.requestKey}`.slice(0, 128),
      reason: input.reason ?? "Visual Kit image generation refund",
    }).onConflictDoNothing();
  });
}
/** Returns an already persisted asset of an idempotent request (replay after a lost response). */
export async function findVisualAsset(input: { ownerOpenId: string; projectId: number; assetId: string }) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return db.transaction(async tx => {
    const { project } = await requireProjectAccess(tx, input.ownerOpenId, input.projectId, "viewer");
    const [version] = await tx.select({ spec: projectVersions.spec }).from(projectVersions).where(and(eq(projectVersions.projectId, input.projectId), eq(projectVersions.version, project.currentVersion))).limit(1);
    const parsed = version ? appSpecSchema.safeParse(version.spec) : null;
    return parsed?.success ? parsed.data.visualKit.assets.find(asset => asset.id === input.assetId) ?? null : null;
  });
}

type DbSelectSource = { select: NonNullable<Awaited<ReturnType<typeof getDb>>>["select"] };

async function getCurrentProjectSpec(source: DbSelectSource | null, ownerOpenId: string, projectId: number, minimumRole: ProjectMemberRole = "viewer") {
  if (!source) throw new Error("Database is not available");
  const { project } = await requireProjectAccess(source, ownerOpenId, projectId, minimumRole);
  const [version] = await source.select().from(projectVersions).where(and(eq(projectVersions.projectId, projectId), eq(projectVersions.version, project.currentVersion))).limit(1);
  if (!version) throw new Error("Project spec not found");
  const parsed = appSpecSchema.safeParse(version.spec);
  if (!parsed.success) throw new Error("Project spec is invalid");
  return { project, spec: parsed.data };
}

export async function listEntityRecords(ownerOpenId: string, projectId: number, entityId: string, options: { page: number; pageSize: number; search?: string }) {
  const db = await getDb();
  const { project, spec } = await getCurrentProjectSpec(db, ownerOpenId, projectId);
  if (!spec.entities.some(entity => entity.id === entityId)) throw new Error("Entity not found");
  const filters = [eq(projectEntityRecords.ownerOpenId, project.ownerOpenId), eq(projectEntityRecords.projectId, projectId), eq(projectEntityRecords.entityId, entityId)];
  if (options.search) filters.push(containsText(projectEntityRecords.data, options.search));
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
    const { project, spec } = await getCurrentProjectSpec(tx, input.ownerOpenId, input.projectId, "editor");
    const data = validateEntityRecord(spec, input.entityId, input.data);
    const [record] = await tx.insert(projectEntityRecords).values({ projectId: input.projectId, ownerOpenId: project.ownerOpenId, entityId: input.entityId, data }).returning();
    await writeAuditEvent(tx, { projectId: input.projectId, actorOpenId: input.ownerOpenId, eventType: "entity.created", entityType: input.entityId, entityId: String(record.id) });
    return record;
  });
}

export async function updateEntityRecord(input: { ownerOpenId: string; projectId: number; entityId: string; recordId: number; data: unknown }) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return db.transaction(async tx => {
    const { project, spec } = await getCurrentProjectSpec(tx, input.ownerOpenId, input.projectId, "editor");
    const data = validateEntityRecord(spec, input.entityId, input.data);
    const [record] = await tx.update(projectEntityRecords).set({ data, updatedAt: new Date() }).where(and(eq(projectEntityRecords.id, input.recordId), eq(projectEntityRecords.ownerOpenId, project.ownerOpenId), eq(projectEntityRecords.projectId, input.projectId), eq(projectEntityRecords.entityId, input.entityId))).returning();
    if (!record) throw new Error("Record not found");
    await writeAuditEvent(tx, { projectId: input.projectId, actorOpenId: input.ownerOpenId, eventType: "entity.updated", entityType: input.entityId, entityId: String(record.id) });
    return record;
  });
}

export async function deleteEntityRecord(input: { ownerOpenId: string; projectId: number; entityId: string; recordId: number }) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return db.transaction(async tx => {
    const { project } = await getCurrentProjectSpec(tx, input.ownerOpenId, input.projectId, "editor");
    const [record] = await tx.delete(projectEntityRecords).where(and(eq(projectEntityRecords.id, input.recordId), eq(projectEntityRecords.ownerOpenId, project.ownerOpenId), eq(projectEntityRecords.projectId, input.projectId), eq(projectEntityRecords.entityId, input.entityId))).returning({ id: projectEntityRecords.id });
    if (!record) throw new Error("Record not found");
    await writeAuditEvent(tx, { projectId: input.projectId, actorOpenId: input.ownerOpenId, eventType: "entity.deleted", entityType: input.entityId, entityId: String(record.id) });
    return record;
  });
}

export async function bulkDeleteEntityRecords(input: { ownerOpenId: string; projectId: number; entityId: string; recordIds: number[] }) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return db.transaction(async tx => {
    const { project, spec } = await getCurrentProjectSpec(tx, input.ownerOpenId, input.projectId, "editor");
    if (!spec.entities.some(entity => entity.id === input.entityId)) throw new Error("Entity not found");
    const deleted = await tx.delete(projectEntityRecords).where(and(
      eq(projectEntityRecords.ownerOpenId, project.ownerOpenId),
      eq(projectEntityRecords.projectId, input.projectId),
      eq(projectEntityRecords.entityId, input.entityId),
      inArray(projectEntityRecords.id, input.recordIds),
    )).returning({ id: projectEntityRecords.id });
    await writeAuditEvent(tx, { projectId: input.projectId, actorOpenId: input.ownerOpenId, eventType: "entity.bulk_deleted", entityType: input.entityId, metadata: { recordIds: deleted.map(record => record.id), deletedCount: deleted.length } });
    return { deletedCount: deleted.length };
  });
}

// ---------------------------------------------------------------------------
// Code builds (Phase 21): generated React code, compiled server-side.
// ---------------------------------------------------------------------------
export const BUILD_STALE_MS = 10 * 60_000;
/** Free runtime fixes allowed after each successful paid build (create/edit). */
export const MAX_FIXES_PER_VERSION = 3;
export type ProjectBuildKind = "create" | "edit" | "fix";

export class BuildInProgressError extends Error {
  constructor() {
    super("Bygging er þegar í gangi fyrir þetta verkefni. Bíddu þar til henni lýkur.");
    this.name = "BuildInProgressError";
  }
}
export class BuildLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BuildLimitError";
  }
}

function isRunningBuildConflict(error: unknown) {
  const candidates = [error, (error as { cause?: unknown } | null)?.cause];
  return candidates.some(item => {
    const pg = item as { code?: string; constraint_name?: string; message?: string } | null;
    return pg?.code === "23505" && (pg.constraint_name === "project_builds_one_running" || String(pg.message ?? "").includes("project_builds_one_running"));
  });
}

type DbTx = Parameters<Parameters<NonNullable<Awaited<ReturnType<typeof getDb>>>["transaction"]>[0]>[0];

/** Marks a running build as failed and refunds its charge exactly once (the status guard makes this idempotent). */
async function failBuildInTx(tx: DbTx, buildId: number, message: string) {
  const [failed] = await tx.update(projectBuilds)
    .set({ status: "failed", stage: "failed", error: message.slice(0, 600), finishedAt: new Date(), updatedAt: new Date() })
    .where(and(eq(projectBuilds.id, buildId), eq(projectBuilds.status, "running")))
    .returning();
  if (!failed) return null;
  if (failed.creditsCharged > 0) {
    await tx.insert(creditsLedger).values({ ownerOpenId: failed.requestedBy, projectId: failed.projectId, amount: failed.creditsCharged, idempotencyKey: `codebuild-refund:${failed.id}`, reason: `Refund for failed code build #${failed.id}` }).onConflictDoNothing();
  }
  await writeAuditEvent(tx, { projectId: failed.projectId, actorOpenId: failed.requestedBy, eventType: "project.build_failed", entityType: "project_build", entityId: String(failed.id), metadata: { refunded: failed.creditsCharged } });
  return failed;
}

/** Advisory-lock key that serializes builds, manual saves and rollbacks of one project. */
export function projectCodeLockKey(projectId: number) {
  return `project-code:${projectId}`;
}

/**
 * Creates a running build for the current version; charges `credits` (default BUILD_COST) in the
 * same transaction when requested. `modelChoice` is stored so the worker can honor the user's model.
 */
export async function startProjectBuild(input: { actorOpenId: string; projectId: number; kind: ProjectBuildKind; request: string; charge: boolean; requireCodeBase: boolean; credits?: number; modelChoice?: ModelChoiceId | null }) {
  const cost = input.charge ? Math.max(0, Math.trunc(input.credits ?? BUILD_COST)) : 0;
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  try {
    return await db.transaction(async tx => {
      await lockUntilCommit(tx, input.actorOpenId);
      // Same per-project lock as manual saves and rollbacks: version/build transitions of one project are serialized.
      await lockUntilCommit(tx, projectCodeLockKey(input.projectId));
      const { project } = await requireProjectAccess(tx, input.actorOpenId, input.projectId, "editor");
      const [base] = await tx.select({ version: projectVersions.version, kind: projectVersions.kind }).from(projectVersions).where(and(eq(projectVersions.projectId, input.projectId), eq(projectVersions.version, project.currentVersion))).limit(1);
      if (!base) throw new BuildLimitError("Engin útgáfa fannst til að byggja á.");
      if (input.requireCodeBase && base.kind !== "code") throw new BuildLimitError("Núverandi útgáfa er ekki kóðaútgáfa. Byggðu kóðann fyrst.");
      const [running] = await tx.select().from(projectBuilds).where(and(eq(projectBuilds.projectId, input.projectId), eq(projectBuilds.status, "running"))).limit(1);
      if (running) {
        if (Date.now() - running.updatedAt.getTime() > BUILD_STALE_MS) await failBuildInTx(tx, running.id, "Byggingin rann út á tíma og var stöðvuð.");
        else throw new BuildInProgressError();
      }
      if (input.kind === "fix") {
        // Every successful fix creates a new version, so counting per version
        // would let fixes chain forever for free. Count all fix attempts since
        // the latest successful non-fix build (create/edit) of the project.
        const [anchor] = await tx
          .select({ createdAt: projectBuilds.createdAt })
          .from(projectBuilds)
          .where(and(eq(projectBuilds.projectId, input.projectId), ne(projectBuilds.kind, "fix"), ne(projectBuilds.kind, "manual"), eq(projectBuilds.status, "succeeded")))
          .orderBy(desc(projectBuilds.createdAt))
          .limit(1);
        const fixConditions = [eq(projectBuilds.projectId, input.projectId), eq(projectBuilds.kind, "fix")];
        if (anchor) fixConditions.push(gt(projectBuilds.createdAt, anchor.createdAt));
        const [fixes] = await tx.select({ total: count() }).from(projectBuilds).where(and(...fixConditions));
        if (Number(fixes?.total ?? 0) >= MAX_FIXES_PER_VERSION) {
          throw new BuildLimitError(`Ókeypis lagfæringar eftir síðustu smíði eru fullnýttar (${MAX_FIXES_PER_VERSION}). Lýstu breytingunni með prompti í staðinn.`);
        }
      }
      if (cost > 0) {
        const [balanceRow] = await tx.select({ balance: sql<number>`coalesce(sum(${creditsLedger.amount}), 0)` }).from(creditsLedger).where(eq(creditsLedger.ownerOpenId, input.actorOpenId));
        if (Number(balanceRow?.balance ?? 0) < cost) throw new InsufficientCreditsError();
      }
      // A create build retried after a failure keeps the website it recreates (Phase 34).
      let sourceImportId: number | null = null;
      if (input.kind === "create") {
        const [previous] = await tx.select({ sourceImportId: projectBuilds.sourceImportId }).from(projectBuilds)
          .where(and(eq(projectBuilds.projectId, input.projectId), eq(projectBuilds.kind, "create"), sql`${projectBuilds.sourceImportId} is not null`))
          .orderBy(desc(projectBuilds.createdAt)).limit(1);
        sourceImportId = previous?.sourceImportId ?? null;
      }
      const [build] = await tx.insert(projectBuilds).values({
        projectId: input.projectId,
        ownerOpenId: project.ownerOpenId,
        requestedBy: input.actorOpenId,
        kind: input.kind,
        request: input.request.slice(0, 12000),
        sourceImportId,
        baseVersion: base.version,
        creditsCharged: cost,
        modelChoice: input.modelChoice && input.modelChoice !== "auto" ? input.modelChoice : null,
      }).returning();
      if (cost > 0) {
        await tx.insert(creditsLedger).values({ ownerOpenId: input.actorOpenId, projectId: input.projectId, amount: -cost, idempotencyKey: `codebuild:${build.id}`, reason: `Code build #${build.id} (${input.kind})` });
      }
      await writeAuditEvent(tx, { projectId: input.projectId, actorOpenId: input.actorOpenId, eventType: "project.build_started", entityType: "project_build", entityId: String(build.id), metadata: { kind: input.kind, baseVersion: base.version, charged: build.creditsCharged } });
      return build;
    });
  } catch (error) {
    if (isRunningBuildConflict(error)) throw new BuildInProgressError();
    throw error;
  }
}

/** Heartbeat + progress label; ignored once the build is no longer running. */
export async function setProjectBuildStage(buildId: number, stage: string) {
  const db = await getDb();
  if (!db) return;
  await db.update(projectBuilds).set({ stage, updatedAt: new Date() }).where(and(eq(projectBuilds.id, buildId), eq(projectBuilds.status, "running")));
}

/** Everything the worker needs: the build row and its base version (with source files). */
export async function getProjectBuildWork(buildId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const [build] = await db.select().from(projectBuilds).where(eq(projectBuilds.id, buildId)).limit(1);
  if (!build) return null;
  const [project] = await db.select().from(projects).where(eq(projects.id, build.projectId)).limit(1);
  const [base] = await db.select().from(projectVersions).where(and(eq(projectVersions.projectId, build.projectId), eq(projectVersions.version, build.baseVersion ?? 0))).limit(1);
  if (!project || !base) return null;
  let source: unknown = null;
  if (build.sourceImportId) {
    // Only the snapshot the requester inspected themselves (owner check at start; re-checked here).
    const [row] = await db.select({ snapshot: siteImports.snapshot, ownerOpenId: siteImports.ownerOpenId }).from(siteImports).where(eq(siteImports.id, build.sourceImportId)).limit(1);
    if (row && row.ownerOpenId === build.requestedBy) source = row.snapshot;
  }
  return { build, project, base, source };
}

/** Stores the compiled result as a new code version and makes it current. Returns null if the build was already stopped. */
function mergeVisualKitAssets(baseSpec: Record<string, unknown>, currentSpec: Record<string, unknown> | undefined): Record<string, unknown> {
  if (!currentSpec || currentSpec === baseSpec) return baseSpec;
  const base = appSpecSchema.safeParse(baseSpec);
  const current = appSpecSchema.safeParse(currentSpec);
  if (!base.success || !current.success) return baseSpec;
  return appSpecSchema.parse({ ...base.data, visualKit: { ...base.data.visualKit, assets: current.data.visualKit.assets } });
}
export async function completeProjectBuild(input: { buildId: number; files: Array<{ path: string; content: string }>; bundle: string; css: string; summary: string; model: string; progress?: unknown }) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const [target] = await db.select({ projectId: projectBuilds.projectId }).from(projectBuilds).where(eq(projectBuilds.id, input.buildId)).limit(1);
  if (!target) return null;
  return db.transaction(async tx => {
    // Same lock order as start/save/rollback/design/Visual Kit writers: project lock before the build row.
    await lockUntilCommit(tx, projectCodeLockKey(target.projectId));
    const [build] = await forUpdate(tx.select().from(projectBuilds).where(and(eq(projectBuilds.id, input.buildId), eq(projectBuilds.status, "running"))).limit(1));
    if (!build) return null;
    const [base] = await tx.select().from(projectVersions).where(and(eq(projectVersions.projectId, build.projectId), eq(projectVersions.version, build.baseVersion ?? 0))).limit(1);
    if (!base) throw new Error("Grunnútgáfan fannst ekki.");
    // Visual Kit images generated or archived while the build ran live on the current version: keep them.
    const [projectRow] = await tx.select({ currentVersion: projects.currentVersion }).from(projects).where(eq(projects.id, build.projectId)).limit(1);
    const [current] = projectRow && projectRow.currentVersion !== base.version
      ? await tx.select({ spec: projectVersions.spec }).from(projectVersions).where(and(eq(projectVersions.projectId, build.projectId), eq(projectVersions.version, projectRow.currentVersion))).limit(1)
      : [base];
    const nextSpec = mergeVisualKitAssets(base.spec, current?.spec);
    const [next] = await tx.select({ version: sql<number>`coalesce(max(${projectVersions.version}), 0) + 1` }).from(projectVersions).where(eq(projectVersions.projectId, build.projectId));
    const versionNumber = Number(next?.version ?? 1);
    const [version] = await tx.insert(projectVersions).values({
      projectId: build.projectId,
      ownerOpenId: base.ownerOpenId,
      version: versionNumber,
      prompt: base.prompt,
      suggestion: base.suggestion,
      appType: base.appType,
      spec: nextSpec,
      kind: "code",
      files: input.files,
      bundle: input.bundle,
      css: input.css,
    }).returning({ id: projectVersions.id, version: projectVersions.version });
    await tx.update(projects).set({ currentVersion: versionNumber, updatedAt: new Date() }).where(eq(projects.id, build.projectId));
    // A premium model was chosen but a fallback model finished the build: return the surcharge.
    const surchargeRefund = premiumSurchargeRefund(build.modelChoice, build.creditsCharged, input.model);
    if (surchargeRefund > 0) {
      await tx.insert(creditsLedger).values({ ownerOpenId: build.requestedBy, projectId: build.projectId, amount: surchargeRefund, idempotencyKey: `codebuild-tier-refund:${build.id}`, reason: `Premium surcharge refund for build #${build.id} (fallback model)` }).onConflictDoNothing();
    }
    await tx.update(projectBuilds).set({
      status: "succeeded",
      stage: "done",
      resultVersion: versionNumber,
      summary: input.summary.slice(0, 600),
      // Staged builds join several model ids; the column is varchar(128) — clamp or the
      // final status update throws and the whole (expensive) build reports as failed.
      model: clampBuildModelColumn(input.model),
      ...(input.progress !== undefined ? { progress: input.progress } : {}),
      ...(surchargeRefund > 0 ? { creditsCharged: build.creditsCharged - surchargeRefund } : {}),
      finishedAt: new Date(),
      updatedAt: new Date(),
    }).where(eq(projectBuilds.id, build.id));
    await writeAuditEvent(tx, { projectId: build.projectId, actorOpenId: build.requestedBy, eventType: "project.build_succeeded", entityType: "project_version", entityId: String(version.id), metadata: { buildId: build.id, version: versionNumber, model: input.model, files: input.files.length } });
    return version;
  });
}

/** Stores LLM usage of a finished build (success or failure). Values are clamped to safe integer ranges. */
export async function recordProjectBuildUsage(buildId: number, usage: { calls: number; promptTokens: number; completionTokens: number; costUsd: number; unpricedCalls: number }) {
  const db = await getDb();
  if (!db) return;
  const clamp = (value: number) => Math.max(0, Math.min(2_000_000_000, Math.round(Number.isFinite(value) ? value : 0)));
  await db.update(projectBuilds).set({
    llmCalls: clamp(usage.calls),
    promptTokens: clamp(usage.promptTokens),
    completionTokens: clamp(usage.completionTokens),
    costMicroUsd: clamp(usage.costUsd * 1_000_000),
    unpricedCalls: clamp(usage.unpricedCalls),
  }).where(eq(projectBuilds.id, buildId));
}
/**
 * Stores provider-level AI usage without prompts or replies. The event list is the source of
 * truth for mixed-provider cost accounting; aggregate fields on project_builds remain for older builds.
 */
export async function recordAiUsageEvents(events: Array<Omit<InsertAiUsageEvent, "id" | "createdAt">>) {
  if (!events.length) return;
  const db = await getDb();
  if (!db) return;
  await db.insert(aiUsageEvents).values(events.map(event => ({
    ...event,
    promptTokens: Math.max(0, Math.trunc(event.promptTokens ?? 0)),
    completionTokens: Math.max(0, Math.trunc(event.completionTokens ?? 0)),
    durationMs: Math.max(0, Math.trunc(event.durationMs ?? 0)),
    costMicroUsd: event.costMicroUsd === null || event.costMicroUsd === undefined ? null : Math.max(0, Math.round(event.costMicroUsd)),
  })));
}
export async function failProjectBuild(buildId: number, message: string) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return db.transaction(tx => failBuildInTx(tx, buildId, message));
}

// ---------------------------------------------------------------------------
// Builder (Phase 30): start from one prompt, live progress, chat history and manual code saves.
// ---------------------------------------------------------------------------
export class StaleBaseVersionError extends Error {
  constructor() {
    super("Kóðanum var breytt annars staðar á meðan. Opnaðu nýjustu útgáfuna og reyndu aftur.");
    this.name = "StaleBaseVersionError";
  }
}

/**
 * Creates a project from one prompt and its first (charged) code build in one transaction.
 * Version 1 has an empty suggestion: the worker plans it (suggestion + architect spec) before writing code.
 * A retried call with the same idempotency key returns the existing project and its first build.
 */
export async function createStartedProject(input: { ownerOpenId: string; idempotencyKey: string; prompt: string; name: string; credits: number; modelChoice?: ModelChoiceId | null; progress: unknown; design?: DesignSpec; sourceImportId?: number | null; locale?: SupportedLocale; market?: SupportedMarket; game?: boolean }) {
  const cost = Math.max(0, Math.trunc(input.credits));
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return db.transaction(async tx => {
    await lockUntilCommit(tx, input.ownerOpenId);
    const [existing] = await tx.select().from(projects).where(and(eq(projects.ownerOpenId, input.ownerOpenId), eq(projects.idempotencyKey, input.idempotencyKey))).limit(1);
    if (existing) {
      const [firstBuild] = await tx.select({ id: projectBuilds.id }).from(projectBuilds).where(eq(projectBuilds.projectId, existing.id)).orderBy(projectBuilds.createdAt).limit(1);
      return { project: existing, buildId: firstBuild?.id ?? null, created: false as const };
    }
    const [balanceRow] = await tx.select({ balance: sql<number>`coalesce(sum(${creditsLedger.amount}), 0)` }).from(creditsLedger).where(eq(creditsLedger.ownerOpenId, input.ownerOpenId));
    if (Number(balanceRow?.balance ?? 0) < cost) throw new InsufficientCreditsError();
    const locale = input.locale ?? DEFAULT_LOCALE;
    const market = input.market ?? DEFAULT_MARKET;
    const [project] = await tx.insert(projects).values({ ownerOpenId: input.ownerOpenId, idempotencyKey: input.idempotencyKey, name: input.name, prompt: input.prompt, suggestion: null, status: "draft", locale, market }).returning();
    await tx.insert(projectMemberships).values({ projectId: project.id, userOpenId: input.ownerOpenId, role: "owner" });
    const generated = buildGeneratedSpec(input.prompt, null, input.name);
    const spec = input.design ? appSpecSchema.parse(applyDesignToSpec(generated, input.design)) : generated;
    spec.designSystem.locale = locale;
    spec.designSystem.market = market;
    if (input.game) spec.designSystem.game = true;
    spec.visualKit.locale = locale;
    await tx.insert(projectVersions).values({ projectId: project.id, ownerOpenId: input.ownerOpenId, version: 1, prompt: input.prompt, suggestion: "", appType: spec.appType, spec });
    const [build] = await tx.insert(projectBuilds).values({
      projectId: project.id,
      ownerOpenId: input.ownerOpenId,
      requestedBy: input.ownerOpenId,
      kind: "create",
      request: input.prompt.slice(0, 12000),
      baseVersion: 1,
      creditsCharged: cost,
      stage: "planning",
      progress: input.progress,
      modelChoice: input.modelChoice && input.modelChoice !== "auto" ? input.modelChoice : null,
      sourceImportId: input.sourceImportId ?? null,
    }).returning();
    if (cost > 0) {
      await tx.insert(creditsLedger).values({ ownerOpenId: input.ownerOpenId, projectId: project.id, amount: -cost, idempotencyKey: `codebuild:${build.id}`, reason: `Code build #${build.id} (create)` });
    }
    await writeAuditEvent(tx, { projectId: project.id, actorOpenId: input.ownerOpenId, eventType: "project.created", entityType: "project", entityId: String(project.id), metadata: { name: input.name, appType: spec.appType, startedFromPrompt: true } });
    await writeAuditEvent(tx, { projectId: project.id, actorOpenId: input.ownerOpenId, eventType: "project.build_started", entityType: "project_build", entityId: String(build.id), metadata: { kind: "create", baseVersion: 1, charged: cost } });
    return { project, buildId: build.id, created: true as const };
  });
}

/**
 * Stores the plan of a build that started from one prompt on its base version (suggestion + spec)
 * and gives the project the planned name if it still has the provisional one. Ignored once the build stopped.
 */
export async function applyBuildPlan(input: { buildId: number; suggestion: string; spec: AppSpec; provisionalName: string }) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const spec = appSpecSchema.parse(input.spec);
  return db.transaction(async tx => {
    const [build] = await forUpdate(tx.select().from(projectBuilds).where(and(eq(projectBuilds.id, input.buildId), eq(projectBuilds.status, "running"))).limit(1));
    if (!build) return null;
    const [version] = await tx.update(projectVersions)
      .set({ suggestion: input.suggestion.slice(0, 20000), spec, appType: spec.appType })
      .where(and(eq(projectVersions.projectId, build.projectId), eq(projectVersions.version, build.baseVersion ?? 0)))
      .returning();
    const [project] = await tx.select({ name: projects.name }).from(projects).where(eq(projects.id, build.projectId)).limit(1);
    const rename = project && project.name === input.provisionalName && spec.name.trim() ? spec.name.trim().slice(0, 160) : null;
    await tx.update(projects).set({ suggestion: input.suggestion.slice(0, 20000), ...(rename ? { name: rename } : {}), updatedAt: new Date() }).where(eq(projects.id, build.projectId));
    await tx.update(projectBuilds).set({ updatedAt: new Date() }).where(eq(projectBuilds.id, build.id));
    return version ?? null;
  });
}

/** Live progress (also a heartbeat); ignored once the build is no longer running. */
export async function setProjectBuildProgress(buildId: number, progress: unknown, stage?: string) {
  const db = await getDb();
  if (!db) return;
  await db.update(projectBuilds)
    .set({ progress, ...(stage ? { stage } : {}), updatedAt: new Date() })
    .where(and(eq(projectBuilds.id, buildId), eq(projectBuilds.status, "running")));
}

/**
 * Sets the design skill (or imported DESIGN.md) of the current version in place — like Visual Kit
 * assets, it is project configuration until the next code change uses it. Editors only; refused
 * while a build runs, because the build's result spec is derived from its base version.
 */
export async function setProjectDesign(input: { actorOpenId: string; projectId: number; design: DesignSpec }) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const design = designSpecSchema.parse(input.design);
  return db.transaction(async tx => {
    await lockUntilCommit(tx, projectCodeLockKey(input.projectId));
    const { project } = await requireProjectAccess(tx, input.actorOpenId, input.projectId, "editor");
    const [running] = await tx.select({ id: projectBuilds.id, updatedAt: projectBuilds.updatedAt }).from(projectBuilds).where(and(eq(projectBuilds.projectId, input.projectId), eq(projectBuilds.status, "running"))).limit(1);
    if (running) {
      if (Date.now() - running.updatedAt.getTime() > BUILD_STALE_MS) await failBuildInTx(tx, running.id, "Byggingin rann út á tíma og var stöðvuð.");
      else throw new BuildInProgressError();
    }
    const [version] = await tx.select().from(projectVersions).where(and(eq(projectVersions.projectId, input.projectId), eq(projectVersions.version, project.currentVersion))).limit(1);
    if (!version) throw new Error("Project version not found");
    const nextSpec = appSpecSchema.parse(applyDesignToSpec(appSpecSchema.parse(version.spec), design));
    await tx.update(projectVersions).set({ spec: nextSpec }).where(eq(projectVersions.id, version.id));
    await tx.update(projects).set({ updatedAt: new Date() }).where(eq(projects.id, input.projectId));
    await writeAuditEvent(tx, {
      projectId: input.projectId,
      actorOpenId: input.actorOpenId,
      eventType: "project.design_changed",
      entityType: "project_version",
      entityId: String(version.id),
      metadata: { skillId: design.skillId, source: design.custom ? "design-md" : "skill", chosenBy: design.chosenBy },
    });
    return { versionId: version.id, version: version.version, spec: nextSpec };
  });
}
/** Current version's spec for the design panel (any member may read it). */
export async function getProjectDesignSource(actorOpenId: string, projectId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const { project, role } = await requireProjectAccess(db, actorOpenId, projectId);
  const [version] = await db.select({ id: projectVersions.id, version: projectVersions.version, spec: projectVersions.spec }).from(projectVersions).where(and(eq(projectVersions.projectId, projectId), eq(projectVersions.version, project.currentVersion))).limit(1);
  if (!version) throw new Error("Project version not found");
  return { project, role, version: version.version, spec: appSpecSchema.parse(version.spec) };
}
export const BUILD_HISTORY_LIMIT = 40;

/** Builder chat history: the latest builds of a project, oldest first. Viewers may read it. */
export async function listProjectBuildHistory(actorOpenId: string, projectId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  await requireProjectAccess(db, actorOpenId, projectId);
  // A build whose worker stopped sending heartbeats is failed and refunded here, so the builder never polls it forever.
  const [running] = await db.select({ id: projectBuilds.id, updatedAt: projectBuilds.updatedAt }).from(projectBuilds).where(and(eq(projectBuilds.projectId, projectId), eq(projectBuilds.status, "running"))).limit(1);
  if (running && Date.now() - running.updatedAt.getTime() > BUILD_STALE_MS) {
    await failProjectBuild(running.id, "Byggingin rann út á tíma og var stöðvuð. Inneign hefur verið endurgreidd.");
  }
  const rows = await db.select({
    id: projectBuilds.id, kind: projectBuilds.kind, status: projectBuilds.status, stage: projectBuilds.stage, request: projectBuilds.request,
    baseVersion: projectBuilds.baseVersion, resultVersion: projectBuilds.resultVersion, creditsCharged: projectBuilds.creditsCharged,
    model: projectBuilds.model, modelChoice: projectBuilds.modelChoice, summary: projectBuilds.summary, error: projectBuilds.error,
    progress: projectBuilds.progress, requestedBy: projectBuilds.requestedBy, createdAt: projectBuilds.createdAt, updatedAt: projectBuilds.updatedAt, finishedAt: projectBuilds.finishedAt,
  }).from(projectBuilds).where(eq(projectBuilds.projectId, projectId)).orderBy(desc(projectBuilds.createdAt)).limit(BUILD_HISTORY_LIMIT);
  return rows.reverse();
}

/**
 * Saves code edited by hand as a new code version (no model, no charge). The caller compiles first.
 * Rejected when the project moved on from `baseVersion` or a build is running (it would overwrite the save).
 */
export async function saveManualCodeVersion(input: { actorOpenId: string; projectId: number; baseVersion: number; files: Array<{ path: string; content: string }>; bundle: string; css: string; summary: string; progress: unknown }) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return db.transaction(async tx => {
    await lockUntilCommit(tx, projectCodeLockKey(input.projectId));
    const { project } = await requireProjectAccess(tx, input.actorOpenId, input.projectId, "editor");
    if (project.currentVersion !== input.baseVersion) throw new StaleBaseVersionError();
    const [running] = await tx.select({ id: projectBuilds.id, updatedAt: projectBuilds.updatedAt }).from(projectBuilds).where(and(eq(projectBuilds.projectId, input.projectId), eq(projectBuilds.status, "running"))).limit(1);
    if (running) {
      if (Date.now() - running.updatedAt.getTime() > BUILD_STALE_MS) await failBuildInTx(tx, running.id, "Byggingin rann út á tíma og var stöðvuð.");
      else throw new BuildInProgressError();
    }
    const [base] = await tx.select().from(projectVersions).where(and(eq(projectVersions.projectId, input.projectId), eq(projectVersions.version, input.baseVersion))).limit(1);
    if (!base || base.kind !== "code") throw new BuildLimitError("Núverandi útgáfa er ekki kóðaútgáfa.");
    const [next] = await tx.select({ version: sql<number>`coalesce(max(${projectVersions.version}), 0) + 1` }).from(projectVersions).where(eq(projectVersions.projectId, input.projectId));
    const versionNumber = Number(next?.version ?? 1);
    const [version] = await tx.insert(projectVersions).values({
      projectId: input.projectId, ownerOpenId: base.ownerOpenId, version: versionNumber, prompt: base.prompt, suggestion: base.suggestion,
      appType: base.appType, spec: base.spec, kind: "code", files: input.files, bundle: input.bundle, css: input.css,
    }).returning({ id: projectVersions.id, version: projectVersions.version });
    await tx.update(projects).set({ currentVersion: versionNumber, updatedAt: new Date() }).where(eq(projects.id, input.projectId));
    const now = new Date();
    const [build] = await tx.insert(projectBuilds).values({
      projectId: input.projectId, ownerOpenId: project.ownerOpenId, requestedBy: input.actorOpenId, kind: "manual", status: "succeeded", stage: "done",
      request: input.summary.slice(0, 12000), baseVersion: input.baseVersion, resultVersion: versionNumber, creditsCharged: 0,
      summary: input.summary.slice(0, 600), progress: input.progress, finishedAt: now, updatedAt: now,
    }).returning({ id: projectBuilds.id });
    await writeAuditEvent(tx, { projectId: input.projectId, actorOpenId: input.actorOpenId, eventType: "project.version_created", entityType: "project_version", entityId: String(version.id), metadata: { version: versionNumber, manual: true, buildId: build.id, files: input.files.length } });
    return { version: versionNumber, buildId: build.id };
  });
}

export type ProjectBuildStatus = Pick<ProjectBuild, "id" | "kind" | "status" | "stage" | "baseVersion" | "resultVersion" | "creditsCharged" | "modelChoice" | "summary" | "error" | "createdAt" | "updatedAt" | "finishedAt">;

/** Latest build for a project; a running build that stopped sending heartbeats is failed and refunded here. */
export async function getLatestProjectBuild(actorOpenId: string, projectId: number): Promise<ProjectBuildStatus | null> {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  await requireProjectAccess(db, actorOpenId, projectId);
  const select = () => db.select({
    id: projectBuilds.id, kind: projectBuilds.kind, status: projectBuilds.status, stage: projectBuilds.stage,
    baseVersion: projectBuilds.baseVersion, resultVersion: projectBuilds.resultVersion, creditsCharged: projectBuilds.creditsCharged, modelChoice: projectBuilds.modelChoice,
    summary: projectBuilds.summary, error: projectBuilds.error, createdAt: projectBuilds.createdAt, updatedAt: projectBuilds.updatedAt, finishedAt: projectBuilds.finishedAt,
  }).from(projectBuilds).where(eq(projectBuilds.projectId, projectId)).orderBy(desc(projectBuilds.createdAt)).limit(1);
  const [latest] = await select();
  if (latest?.status === "running" && Date.now() - latest.updatedAt.getTime() > BUILD_STALE_MS) {
    await failProjectBuild(latest.id, "Byggingin rann út á tíma og var stöðvuð. Inneign hefur verið endurgreidd.");
    const [refreshed] = await select();
    return refreshed ?? null;
  }
  return latest ?? null;
}

/** Compiled bundle for one version (current by default); viewers may run it. */
export async function getProjectCodeVersion(actorOpenId: string, projectId: number, versionNumber?: number) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const { project } = await requireProjectAccess(db, actorOpenId, projectId);
  const [version] = await db.select({ version: projectVersions.version, kind: projectVersions.kind, bundle: projectVersions.bundle, css: projectVersions.css })
    .from(projectVersions).where(and(eq(projectVersions.projectId, projectId), eq(projectVersions.version, versionNumber ?? project.currentVersion))).limit(1);
  return version ?? null;
}

/** Generated source files for one version; editors only (source is the product being built). */
export async function getProjectCodeFiles(actorOpenId: string, projectId: number, versionNumber?: number) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const { project } = await requireProjectAccess(db, actorOpenId, projectId, "editor");
  const [version] = await db.select({ version: projectVersions.version, kind: projectVersions.kind, files: projectVersions.files })
    .from(projectVersions).where(and(eq(projectVersions.projectId, projectId), eq(projectVersions.version, versionNumber ?? project.currentVersion))).limit(1);
  return version ?? null;
}

/** Spec of one version, without an access check: call only after the caller's access was verified (e.g. getProjectCodeFiles). */
export async function getProjectSpecForVersion(projectId: number, versionNumber: number) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const [version] = await db.select({ spec: projectVersions.spec }).from(projectVersions)
    .where(and(eq(projectVersions.projectId, projectId), eq(projectVersions.version, versionNumber))).limit(1);
  return version?.spec ?? null;
}
/** Form submission from a published app; the entity and fields are validated against the published spec. */
export async function createPublicEntityRecord(input: { publicSlug: string; entityId: string; data: unknown }) {
  const published = await getPublishedProjectBySlug(input.publicSlug);
  if (!published) throw new Error("Útgefna appið fannst ekki.");
  const spec = appSpecSchema.parse(published.version.spec);
  const entity = spec.entities.find(item => item.id === input.entityId);
  // Phase 69: anonymous submits only reach entities whose access rules allow anyone to create.
  if (entity && !canPerform(accessPolicy(effectiveAccess(entity, spec)), "create", null)) throw new Error("Skráðu þig inn til að senda þetta form.");
  const data = validateEntityRecord(spec, input.entityId, input.data);
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return db.transaction(async tx => {
    const [record] = await tx.insert(projectEntityRecords).values({ projectId: published.project.id, ownerOpenId: published.project.ownerOpenId, entityId: input.entityId, data }).returning({ id: projectEntityRecords.id });
    await writeAuditEvent(tx, { projectId: published.project.id, actorOpenId: published.project.ownerOpenId, eventType: "entity.public_submitted", entityType: input.entityId, entityId: String(record.id), metadata: { public: true, slug: input.publicSlug } });
    return { id: record.id, projectName: published.project.name, ownerOpenId: published.project.ownerOpenId };
  });
}

/**
 * Phase 43: newest entries of a spec-declared entity for in-app leaderboards. Returns only the
 * entity's declared fields (visitor-contributed data, e.g. player name + score) — never internal
 * columns — and never more than 25 rows. No owner check: the builder frame and published pages
 * both call this for any project id; the entity must exist in the project's current spec.
 */
export async function listPublicEntityRecordsByProject(projectId: number, entityId: string, viewerOpenId?: string | null) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const [project] = await db.select().from(projects).where(eq(projects.id, projectId)).limit(1);
  if (!project) throw new Error("Verkefnið fannst ekki.");
  // Security: unpublished projects are only readable by their owner/members (no enumeration by integer id).
  let specVersion = project.publishedVersion ?? project.currentVersion;
  if (!project.publishedAt) {
    if (!viewerOpenId) throw new Error("Verkefnið fannst ekki.");
    try { await requireProjectAccess(db, viewerOpenId, projectId, "viewer"); } catch { throw new Error("Verkefnið fannst ekki."); }
    specVersion = project.currentVersion;
  }
  const [version] = await db.select({ spec: projectVersions.spec }).from(projectVersions)
    .where(and(eq(projectVersions.projectId, projectId), eq(projectVersions.version, specVersion))).limit(1);
  if (!version?.spec) throw new Error("Verkefnið er ekki tilbúið.");
  const spec = appSpecSchema.parse(version.spec);
  const entity = spec.entities.find(item => item.id === entityId);
  if (!entity) throw new Error("Entity fannst ekki í þessu verkefni.");
  // Phase 69: only anonymously readable entities are listed here; contact details are never exposed.
  const access = effectiveAccess(entity, spec);
  if (!canPerform(accessPolicy(access), "read", null)) throw new Error("Þessi gögn eru ekki opinber.");
  const hidden = hiddenFieldsForRead(access, entity.fields, null);
  const rows = await db.select({ data: projectEntityRecords.data, createdAt: projectEntityRecords.createdAt })
    .from(projectEntityRecords)
    .where(and(eq(projectEntityRecords.projectId, projectId), eq(projectEntityRecords.entityId, entityId)))
    .orderBy(desc(projectEntityRecords.id))
    .limit(25);
  const declared = new Set(entity.fields.map(field => field.id).filter(id => !hidden.has(id)));
  return {
    entries: rows.map(row => ({
      data: Object.fromEntries(Object.entries(row.data && typeof row.data === "object" ? (row.data as Record<string, unknown>) : {}).filter(([key]) => declared.has(key))),
      createdAt: row.createdAt.toISOString(),
    })),
  };
}

/** Slug variant for exported sites (GET /api/public/entries); only published projects resolve. */
export async function listPublicEntityRecordsBySlug(publicSlug: string, entityId: string) {
  const published = await getPublishedProjectBySlug(publicSlug);
  if (!published) throw new Error("Útgefna appið fannst ekki.");
  return listPublicEntityRecordsByProject(published.project.id, entityId);
}

/** Phase 34: stores an inspected website snapshot for its owner; referenced later by its public UUID. */
export async function saveSiteImport(input: { ownerOpenId: string; url: string; host: string; snapshot: unknown; pageCount: number; imageCount: number }) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const [row] = await db.insert(siteImports).values({
    publicId: randomUUID(),
    ownerOpenId: input.ownerOpenId,
    url: input.url.slice(0, 2048),
    host: input.host.slice(0, 253),
    snapshot: input.snapshot,
    pageCount: input.pageCount,
    imageCount: input.imageCount,
  }).returning();
  return row;
}
/** Owner-only lookup; snapshots older than SITE_IMPORT_MAX_AGE_MS must be inspected again. */
export const SITE_IMPORT_MAX_AGE_MS = 24 * 60 * 60 * 1000;
export async function getOwnedSiteImport(ownerOpenId: string, publicId: string) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const [row] = await db.select().from(siteImports).where(and(eq(siteImports.publicId, publicId), eq(siteImports.ownerOpenId, ownerOpenId))).limit(1);
  if (!row || Date.now() - row.createdAt.getTime() > SITE_IMPORT_MAX_AGE_MS) return null;
  return row;
}

/** Phase 75: alternative edit kept while the builder reviews it (one per build; older rows pruned). */
export const BUILD_CANDIDATE_TTL_MS = 24 * 60 * 60_000;
export async function saveBuildCandidate(input: { buildId: number; projectId: number; files: Array<{ path: string; content: string }>; bundle: string; css: string; summary: string; model: string }) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  await db.delete(buildCandidates).where(lt(buildCandidates.createdAt, new Date(Date.now() - BUILD_CANDIDATE_TTL_MS)));
  const [row] = await db.insert(buildCandidates).values({
    buildId: input.buildId,
    projectId: input.projectId,
    files: input.files,
    bundle: input.bundle,
    css: input.css,
    summary: input.summary.slice(0, 600),
    model: clampBuildModelColumn(input.model),
  }).onConflictDoNothing().returning({ id: buildCandidates.id });
  return row ?? null;
}
/** The alternative of a succeeded build, readable by anyone who may view the project. */
export async function getBuildCandidate(actorOpenId: string, projectId: number, buildId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  await requireProjectAccess(db, actorOpenId, projectId, "viewer");
  const [row] = await db.select({
    id: buildCandidates.id,
    buildId: buildCandidates.buildId,
    bundle: buildCandidates.bundle,
    css: buildCandidates.css,
    summary: buildCandidates.summary,
    createdAt: buildCandidates.createdAt,
  }).from(buildCandidates).where(and(eq(buildCandidates.buildId, buildId), eq(buildCandidates.projectId, projectId))).limit(1);
  if (!row || Date.now() - row.createdAt.getTime() > BUILD_CANDIDATE_TTL_MS) return null;
  return row;
}
export class CandidateStaleError extends Error {
  constructor() { super("Verkefninu hefur verið breytt síðan tillagan var gerð."); }
}
/**
 * Adopts the alternative as a new version — free, no model call. Only valid while the project
 * still shows the build's own result (nothing was edited or rolled back in between); the
 * candidate is an edit of the build's base version, so it inherits that version's prompt/spec.
 */
export async function adoptBuildCandidate(actorOpenId: string, projectId: number, buildId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return db.transaction(async tx => {
    await lockUntilCommit(tx, projectCodeLockKey(projectId));
    const { project } = await requireProjectAccess(tx, actorOpenId, projectId, "editor");
    const [running] = await tx.select({ id: projectBuilds.id }).from(projectBuilds).where(and(eq(projectBuilds.projectId, projectId), eq(projectBuilds.status, "running"))).limit(1);
    if (running) throw new BuildInProgressError();
    const [build] = await tx.select().from(projectBuilds).where(and(eq(projectBuilds.id, buildId), eq(projectBuilds.projectId, projectId))).limit(1);
    if (!build || build.status !== "succeeded" || !build.resultVersion) throw new Error("Build not found");
    if (project.currentVersion !== build.resultVersion) throw new CandidateStaleError();
    const [candidate] = await forUpdate(tx.select().from(buildCandidates).where(eq(buildCandidates.buildId, buildId)).limit(1));
    if (!candidate) throw new Error("Candidate not found");
    const [result] = await tx.select().from(projectVersions).where(and(eq(projectVersions.projectId, projectId), eq(projectVersions.version, build.resultVersion))).limit(1);
    if (!result) throw new Error("Version not found");
    const [next] = await tx.select({ version: sql<number>`coalesce(max(${projectVersions.version}), 0) + 1` }).from(projectVersions).where(eq(projectVersions.projectId, projectId));
    const versionNumber = Number(next?.version ?? 1);
    // The result version already carries any Visual Kit assets merged during the build.
    const [version] = await tx.insert(projectVersions).values({
      projectId,
      ownerOpenId: result.ownerOpenId,
      version: versionNumber,
      prompt: result.prompt,
      suggestion: result.suggestion,
      appType: result.appType,
      spec: result.spec,
      kind: "code",
      files: candidate.files,
      bundle: candidate.bundle,
      css: candidate.css,
    }).returning({ id: projectVersions.id, version: projectVersions.version });
    await tx.update(projects).set({ currentVersion: versionNumber, updatedAt: new Date() }).where(eq(projects.id, projectId));
    await tx.delete(buildCandidates).where(eq(buildCandidates.id, candidate.id));
    await writeAuditEvent(tx, { projectId, actorOpenId, eventType: "project.version_created", entityType: "project_version", entityId: String(version.id), metadata: { version: versionNumber, adoptedCandidateOf: buildId } });
    return version;
  });
}

/** Current slug for a renamed project's old slug, or null. Used for the 301 on /share/<oldSlug>. */
export async function resolveSlugRedirect(oldSlug: string): Promise<string | null> {
  const db = await getDb();
  if (!db) return null;
  const [row] = await db.select({ slug: projects.publicSlug }).from(slugRedirects)
    .innerJoin(projects, eq(projects.id, slugRedirects.projectId))
    .where(and(eq(slugRedirects.oldSlug, oldSlug), sql`${projects.publishedVersion} is not null`)).limit(1);
  return row?.slug && row.slug !== oldSlug ? row.slug : null;
}

/** Owner renames the public URL. The old slug keeps 301-redirecting; slugs are never reused by another project. */
export async function changePublicSlug(actorOpenId: string, projectId: number, desired: string) {
  const slug = desired.trim().toLowerCase();
  const invalid = validateSlug(slug);
  if (invalid) throw new Error(invalid);
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return db.transaction(async tx => {
    const { project } = await requireProjectAccess(tx, actorOpenId, projectId, "owner");
    if (!project.publicSlug || !project.publishedVersion) throw new Error("Birtu verkefnið áður en slóðinni er breytt.");
    if (project.publicSlug === slug) return { slug, previous: slug, changed: false };
    const [taken] = await tx.select({ id: projects.id }).from(projects).where(eq(projects.publicSlug, slug)).limit(1);
    if (taken) throw new Error("Þessi slóð er þegar í notkun.");
    const [alias] = await tx.select().from(slugRedirects).where(eq(slugRedirects.oldSlug, slug)).limit(1);
    if (alias && alias.projectId !== projectId) throw new Error("Þessi slóð er þegar í notkun.");
    if (alias) await tx.delete(slugRedirects).where(eq(slugRedirects.oldSlug, slug));
    await tx.insert(slugRedirects).values({ oldSlug: project.publicSlug, projectId }).onConflictDoNothing();
    await tx.update(projects).set({ publicSlug: slug, updatedAt: new Date() }).where(eq(projects.id, projectId));
    await writeAuditEvent(tx, { projectId, actorOpenId, eventType: "project.slug_changed", entityType: "project", entityId: String(projectId), metadata: { from: project.publicSlug, to: slug } });
    return { slug, previous: project.publicSlug, changed: true };
  });
}
