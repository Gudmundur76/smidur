import { randomUUID } from "node:crypto";
import { and, desc, eq, gt, isNull, lt } from "drizzle-orm";
import { socialConnections, socialMedia, socialOauthStates, socialShares, type SocialConnectionRow, type SocialShareRow } from "../../drizzle/schema";
import type { InstagramPostType, ShareChannelState, ShareMode } from "../../shared/social";
import { forUpdate } from "../_core/sqlDialect";
import { getDb } from "../db";

/** Phase 35 — persistence for Postiz connections and shares. */
async function requireDb() {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return db;
}

// ---- Connections ------------------------------------------------------------------------

export async function getConnection(ownerOpenId: string): Promise<SocialConnectionRow | null> {
  const db = await requireDb();
  const [row] = await db.select().from(socialConnections).where(and(eq(socialConnections.ownerOpenId, ownerOpenId), eq(socialConnections.provider, "postiz"))).limit(1);
  return row ?? null;
}

export async function saveConnection(input: { ownerOpenId: string; organizationId: string; organizationName: string; accountName: string | null; tokenCiphertext: string; authMethod: "oauth" | "api_key" }) {
  const db = await requireDb();
  const now = new Date();
  return db.transaction(async tx => {
    const [existing] = await forUpdate(tx.select({ id: socialConnections.id, organizationId: socialConnections.organizationId }).from(socialConnections)
      .where(and(eq(socialConnections.ownerOpenId, input.ownerOpenId), eq(socialConnections.provider, "postiz"))).limit(1));
    if (existing) {
      // A different workspace makes earlier upload ids meaningless.
      if (existing.organizationId !== input.organizationId) await tx.delete(socialMedia).where(eq(socialMedia.connectionId, existing.id));
      await tx.update(socialConnections).set({ ...input, status: "active", updatedAt: now }).where(eq(socialConnections.id, existing.id));
      return existing.id;
    }
    const [row] = await tx.insert(socialConnections).values({ ...input, provider: "postiz", status: "active" }).returning({ id: socialConnections.id });
    return row.id;
  });
}

export async function markConnectionInvalid(connectionId: number) {
  const db = await requireDb();
  await db.update(socialConnections).set({ status: "invalid", updatedAt: new Date() }).where(eq(socialConnections.id, connectionId));
}

export async function deleteConnection(ownerOpenId: string) {
  const db = await requireDb();
  const rows = await db.delete(socialConnections).where(and(eq(socialConnections.ownerOpenId, ownerOpenId), eq(socialConnections.provider, "postiz"))).returning({ id: socialConnections.id });
  return rows.length > 0;
}

// ---- OAuth state ------------------------------------------------------------------------

export async function createOauthState(input: { stateHash: string; ownerOpenId: string; returnPath: string; ttlMs: number }) {
  const db = await requireDb();
  const now = Date.now();
  await db.delete(socialOauthStates).where(and(eq(socialOauthStates.ownerOpenId, input.ownerOpenId), lt(socialOauthStates.expiresAt, new Date(now - 24 * 60 * 60 * 1000))));
  await db.insert(socialOauthStates).values({ stateHash: input.stateHash, ownerOpenId: input.ownerOpenId, returnPath: input.returnPath, expiresAt: new Date(now + input.ttlMs) });
}

/** Marks the state used exactly once; null when unknown, expired or already used. */
export async function consumeOauthState(stateHash: string) {
  const db = await requireDb();
  const [row] = await db.update(socialOauthStates).set({ usedAt: new Date() })
    .where(and(eq(socialOauthStates.stateHash, stateHash), isNull(socialOauthStates.usedAt), gt(socialOauthStates.expiresAt, new Date())))
    .returning({ ownerOpenId: socialOauthStates.ownerOpenId, returnPath: socialOauthStates.returnPath });
  return row ?? null;
}

export async function findOauthStateReturn(stateHash: string) {
  const db = await requireDb();
  const [row] = await db.select({ returnPath: socialOauthStates.returnPath }).from(socialOauthStates).where(eq(socialOauthStates.stateHash, stateHash)).limit(1);
  return row?.returnPath ?? null;
}

// ---- Uploaded media cache ---------------------------------------------------------------

export async function findUploadedMedia(connectionId: number, contentHash: string) {
  const db = await requireDb();
  const [row] = await db.select({ mediaId: socialMedia.mediaId, path: socialMedia.path }).from(socialMedia)
    .where(and(eq(socialMedia.connectionId, connectionId), eq(socialMedia.contentHash, contentHash))).limit(1);
  return row ?? null;
}

export async function rememberUploadedMedia(input: { connectionId: number; contentHash: string; mediaId: string; path: string }) {
  const db = await requireDb();
  await db.insert(socialMedia).values(input).onConflictDoNothing();
}

// ---- Shares -----------------------------------------------------------------------------

export type ShareSource = { kind: "visual"; assetId: string; label: string } | { kind: "campaign"; campaignId: number; label: string };

export type ShareChannel = {
  integrationId: string;
  identifier: string;
  name: string;
  formatId: string | null;
  postId: string | null;
  state: ShareChannelState;
  releaseUrl: string | null;
  error: string | null;
};

export type ShareStatus = "sending" | "sent" | "partial" | "failed" | "cancelled";

export type ShareRecord = {
  id: number;
  publicId: string;
  projectId: number;
  source: ShareSource;
  mode: ShareMode;
  instagramType: InstagramPostType;
  scheduledAt: string | null;
  content: string;
  channels: ShareChannel[];
  status: ShareStatus;
  error: string | null;
  createdAt: string;
  updatedAt: string;
};

type StoredSource = ShareSource & { instagramType?: InstagramPostType };

function toRecord(row: SocialShareRow): ShareRecord {
  const source = row.source as StoredSource;
  const { instagramType, ...rest } = source;
  return {
    id: row.id,
    publicId: row.publicId,
    projectId: row.projectId,
    source: rest as ShareSource,
    mode: row.mode as ShareMode,
    instagramType: instagramType === "story" ? "story" : "post",
    scheduledAt: row.scheduledAt ? row.scheduledAt.toISOString() : null,
    content: row.content,
    channels: Array.isArray(row.channels) ? (row.channels as ShareChannel[]) : [],
    status: row.status as ShareStatus,
    error: row.error,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** Inserts a share in `sending`; returns `{ created: false }` with the earlier share for a repeated key. */
export async function claimShare(input: {
  ownerOpenId: string;
  idempotencyKey: string;
  projectId: number;
  connectionId: number;
  source: ShareSource;
  instagramType: InstagramPostType;
  mode: ShareMode;
  scheduledAt: Date | null;
  content: string;
}) {
  const db = await requireDb();
  const [row] = await db.insert(socialShares).values({
    publicId: randomUUID(),
    idempotencyKey: input.idempotencyKey,
    ownerOpenId: input.ownerOpenId,
    projectId: input.projectId,
    connectionId: input.connectionId,
    source: { ...input.source, instagramType: input.instagramType },
    mode: input.mode,
    scheduledAt: input.scheduledAt,
    content: input.content,
    channels: [],
    status: "sending",
  }).onConflictDoNothing({ target: [socialShares.ownerOpenId, socialShares.idempotencyKey] }).returning();
  if (row) return { created: true as const, share: toRecord(row) };
  const [existing] = await db.select().from(socialShares).where(and(eq(socialShares.ownerOpenId, input.ownerOpenId), eq(socialShares.idempotencyKey, input.idempotencyKey))).limit(1);
  if (!existing) throw new Error("Share claim failed");
  return { created: false as const, share: toRecord(existing) };
}

export async function updateShare(id: number, patch: { status?: ShareStatus; channels?: ShareChannel[]; error?: string | null }) {
  const db = await requireDb();
  const [row] = await db.update(socialShares).set({ ...patch, updatedAt: new Date() }).where(eq(socialShares.id, id)).returning();
  return row ? toRecord(row) : null;
}

export async function getShare(ownerOpenId: string, shareId: number) {
  const db = await requireDb();
  const [row] = await db.select().from(socialShares).where(and(eq(socialShares.id, shareId), eq(socialShares.ownerOpenId, ownerOpenId))).limit(1);
  return row ? toRecord(row) : null;
}

/** The actor's own shares for a project, newest first (they post to the actor's own channels). */
export async function listShares(ownerOpenId: string, projectId: number, limit = 20) {
  const db = await requireDb();
  const rows = await db.select().from(socialShares).where(and(eq(socialShares.ownerOpenId, ownerOpenId), eq(socialShares.projectId, projectId)))
    .orderBy(desc(socialShares.createdAt)).limit(limit);
  return rows.map(toRecord);
}

/** Shares stuck in `sending` (process died mid-request) are reported as failed after a grace period. */
export async function expireStuckShares(ownerOpenId: string, olderThanMs = 5 * 60 * 1000) {
  const db = await requireDb();
  await db.update(socialShares).set({ status: "failed", error: "Sendingin rofnaði. Athugaðu stöðuna í Postiz áður en þú reynir aftur.", updatedAt: new Date() })
    .where(and(eq(socialShares.ownerOpenId, ownerOpenId), eq(socialShares.status, "sending"), lt(socialShares.updatedAt, new Date(Date.now() - olderThanMs))));
}

