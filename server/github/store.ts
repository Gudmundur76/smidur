import { and, desc, eq, gt, lt } from "drizzle-orm";
import { githubConnections, githubOauthStates, githubProjectLinks, githubSyncEvents, type GithubConnectionRow, type GithubProjectLinkRow } from "../../drizzle/schema";
import { getDb } from "../db";
import { hashTokenState, openToken, sealToken } from "../_core/tokenSeal";

async function requireDb() {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return db;
}

export async function getGithubConnection(ownerOpenId: string): Promise<GithubConnectionRow | null> {
  const db = await requireDb();
  const [row] = await db.select().from(githubConnections).where(eq(githubConnections.ownerOpenId, ownerOpenId)).limit(1);
  return row ?? null;
}
export async function saveGithubConnection(input: { ownerOpenId: string; githubUserId: string; githubLogin: string; token: string; scopes: string }) {
  const db = await requireDb();
  const tokenCiphertext = sealToken(input.token, input.ownerOpenId);
  const values = { githubUserId: input.githubUserId, githubLogin: input.githubLogin, tokenCiphertext, scopes: input.scopes.slice(0, 500), status: "active", updatedAt: new Date() };
  const [row] = await db.insert(githubConnections).values({ ownerOpenId: input.ownerOpenId, ...values }).onConflictDoUpdate({ target: githubConnections.ownerOpenId, set: values }).returning({ id: githubConnections.id });
  return row.id;
}
export async function markGithubConnectionInvalid(id: number) {
  const db = await requireDb();
  await db.update(githubConnections).set({ status: "invalid", updatedAt: new Date() }).where(eq(githubConnections.id, id));
}
export async function deleteGithubConnection(ownerOpenId: string) {
  const db = await requireDb();
  const rows = await db.delete(githubConnections).where(eq(githubConnections.ownerOpenId, ownerOpenId)).returning({ id: githubConnections.id });
  return rows.length > 0;
}
export async function openGithubToken(connection: GithubConnectionRow) {
  return openToken(connection.tokenCiphertext, connection.ownerOpenId);
}

export async function saveGithubOauthState(input: { ownerOpenId: string; state: string; returnPath: string; expiresAt: Date }) {
  const db = await requireDb();
  await db.delete(githubOauthStates).where(lt(githubOauthStates.expiresAt, new Date()));
  const [row] = await db.insert(githubOauthStates).values({ stateHash: hashTokenState(input.state), ownerOpenId: input.ownerOpenId, returnPath: input.returnPath, expiresAt: input.expiresAt }).returning({ id: githubOauthStates.id });
  return row.id;
}
export async function claimGithubOauthState(input: { state: string; ownerOpenId: string }) {
  const db = await requireDb();
  const hash = hashTokenState(input.state);
  const [row] = await db.delete(githubOauthStates).where(and(eq(githubOauthStates.stateHash, hash), eq(githubOauthStates.ownerOpenId, input.ownerOpenId), gt(githubOauthStates.expiresAt, new Date()))).returning();
  return row ?? null;
}

export async function getGithubProjectLink(projectId: number): Promise<GithubProjectLinkRow | null> {
  const db = await requireDb();
  const [row] = await db.select().from(githubProjectLinks).where(eq(githubProjectLinks.projectId, projectId)).limit(1);
  return row ?? null;
}
export async function saveGithubProjectLink(input: { projectId: number; ownerOpenId: string; githubRepoId: string; repoFullName: string; branch: string }) {
  const db = await requireDb();
  const now = new Date();
  const values = { ownerOpenId: input.ownerOpenId, githubRepoId: input.githubRepoId, repoFullName: input.repoFullName, branch: input.branch, updatedAt: now };
  const [row] = await db.insert(githubProjectLinks).values({ projectId: input.projectId, ...values }).onConflictDoUpdate({ target: githubProjectLinks.projectId, set: values }).returning({ id: githubProjectLinks.id });
  return row.id;
}
export async function updateGithubProjectSha(projectId: number, sha: string, version: number) {
  const db = await requireDb();
  await db.update(githubProjectLinks).set({ lastRemoteSha: sha, lastAmplifyVersion: version, updatedAt: new Date() }).where(eq(githubProjectLinks.projectId, projectId));
}

export async function getGithubSyncEvents(projectId: number, limit = 12) {
  const db = await requireDb();
  return db.select({ id: githubSyncEvents.id, direction: githubSyncEvents.direction, status: githubSyncEvents.status, branch: githubSyncEvents.branch, commitSha: githubSyncEvents.commitSha, message: githubSyncEvents.message, error: githubSyncEvents.error, createdAt: githubSyncEvents.createdAt })
    .from(githubSyncEvents).where(eq(githubSyncEvents.projectId, projectId)).orderBy(desc(githubSyncEvents.createdAt)).limit(Math.min(Math.max(limit, 1), 40));
}
export async function getGithubSyncByKey(ownerOpenId: string, idempotencyKey: string) {
  const db = await requireDb();
  const [row] = await db.select().from(githubSyncEvents).where(and(eq(githubSyncEvents.ownerOpenId, ownerOpenId), eq(githubSyncEvents.idempotencyKey, idempotencyKey))).limit(1);
  return row ?? null;
}
export async function insertGithubSyncEvent(input: { projectId: number; ownerOpenId: string; direction: string; status: string; branch: string; commitSha?: string | null; idempotencyKey: string; message: string; error?: string | null }) {
  const db = await requireDb();
  const [row] = await db.insert(githubSyncEvents).values({ ...input, commitSha: input.commitSha ?? null, error: input.error?.slice(0, 500) ?? null }).returning();
  return row;
}
export async function updateGithubSyncEvent(id: number, input: { status: string; commitSha?: string | null; error?: string | null }) {
  const db = await requireDb();
  await db.update(githubSyncEvents).set({ status: input.status, commitSha: input.commitSha ?? undefined, error: input.error?.slice(0, 500) ?? null }).where(eq(githubSyncEvents.id, id));
}
