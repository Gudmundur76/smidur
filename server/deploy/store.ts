import { and, eq } from "drizzle-orm";
import { deployConnections, siteDeployments, type DeployConnectionRow, type SiteDeploymentRow } from "../../drizzle/schema";
import { forUpdate } from "../_core/sqlDialect";
import { sealToken, openToken } from "../_core/tokenSeal";
import { getDb } from "../db";

/** Phase 36 — persistence for Netlify deploy tokens and per-project site deployments. */

async function requireDb() {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return db;
}

export async function getConnection(ownerOpenId: string): Promise<DeployConnectionRow | null> {
  const db = await requireDb();
  const [row] = await db.select().from(deployConnections).where(and(eq(deployConnections.ownerOpenId, ownerOpenId), eq(deployConnections.provider, "netlify"))).limit(1);
  return row ?? null;
}

/** Seals and upserts the token; returns the connection id. */
export async function saveConnection(input: { ownerOpenId: string; accountName: string; token: string }) {
  const db = await requireDb();
  const tokenCiphertext = sealToken(input.token, input.ownerOpenId);
  const now = new Date();
  const [existing] = await forUpdate(db.select({ id: deployConnections.id }).from(deployConnections)
    .where(and(eq(deployConnections.ownerOpenId, input.ownerOpenId), eq(deployConnections.provider, "netlify"))).limit(1));
  if (existing) {
    await db.update(deployConnections).set({ accountName: input.accountName, tokenCiphertext, status: "active", updatedAt: now }).where(eq(deployConnections.id, existing.id));
    return existing.id;
  }
  const [row] = await db.insert(deployConnections).values({ ownerOpenId: input.ownerOpenId, accountName: input.accountName, tokenCiphertext, status: "active" }).returning({ id: deployConnections.id });
  return row.id;
}

export async function markConnectionInvalid(connectionId: number) {
  const db = await requireDb();
  await db.update(deployConnections).set({ status: "invalid", updatedAt: new Date() }).where(eq(deployConnections.id, connectionId));
}

export async function deleteConnection(ownerOpenId: string) {
  const db = await requireDb();
  const rows = await db.delete(deployConnections).where(and(eq(deployConnections.ownerOpenId, ownerOpenId), eq(deployConnections.provider, "netlify"))).returning({ id: deployConnections.id });
  return rows.length > 0;
}

/** Opens the sealed token for server-side API calls only; never leaves the process. */
export async function openConnectionToken(connection: DeployConnectionRow) {
  return openToken(connection.tokenCiphertext, connection.ownerOpenId);
}

// ---- Site deployments --------------------------------------------------------------------

export async function getSiteDeployment(projectId: number): Promise<SiteDeploymentRow | null> {
  const db = await requireDb();
  const [row] = await db.select().from(siteDeployments).where(and(eq(siteDeployments.projectId, projectId), eq(siteDeployments.provider, "netlify"))).limit(1);
  return row ?? null;
}

export async function saveSiteDeployment(input: { projectId: number; ownerOpenId: string; siteId: string; siteName: string; deployUrl: string; state: string; customDomain?: string | null; lastVersion?: number | null }) {
  const db = await requireDb();
  const now = new Date();
  const [existing] = await forUpdate(db.select({ id: siteDeployments.id }).from(siteDeployments)
    .where(and(eq(siteDeployments.projectId, input.projectId), eq(siteDeployments.provider, "netlify"))).limit(1));
  if (existing) {
    await db.update(siteDeployments).set({
      siteId: input.siteId,
      siteName: input.siteName,
      deployUrl: input.deployUrl,
      state: input.state,
      customDomain: input.customDomain ?? undefined,
      lastVersion: input.lastVersion ?? undefined,
      updatedAt: now,
    }).where(eq(siteDeployments.id, existing.id));
    return existing.id;
  }
  const [row] = await db.insert(siteDeployments).values({
    projectId: input.projectId,
    ownerOpenId: input.ownerOpenId,
    provider: "netlify",
    siteId: input.siteId,
    siteName: input.siteName,
    deployUrl: input.deployUrl,
    state: input.state,
    customDomain: input.customDomain ?? null,
    lastVersion: input.lastVersion ?? null,
  }).returning({ id: siteDeployments.id });
  return row.id;
}

export async function setDeploymentState(projectId: number, state: string) {
  const db = await requireDb();
  await db.update(siteDeployments).set({ state, updatedAt: new Date() }).where(and(eq(siteDeployments.projectId, projectId), eq(siteDeployments.provider, "netlify")));
}

export async function forgetSiteDeployment(projectId: number) {
  const db = await requireDb();
  const rows = await db.delete(siteDeployments).where(and(eq(siteDeployments.projectId, projectId), eq(siteDeployments.provider, "netlify"))).returning({ id: siteDeployments.id });
  return rows.length > 0;
}

// ---- Rate limit --------------------------------------------------------------------------

const WINDOW_MS = 60_000;
const MAX_PER_WINDOW = 4;
const hits = new Map<string, { windowStart: number; count: number }>();

export class DeployRateLimitError extends Error {
  constructor() {
    super("Of margar útsetningar á örstuttum tíma. Reyndu aftur í smástund.");
    this.name = "DeployRateLimitError";
  }
}

/** Per-user limit on deploy mutations (connect is validated separately below). */
export function enforceDeployRateLimit(openId: string, action: string, now = Date.now()) {
  const key = `${openId}:${action}`;
  const entry = hits.get(key);
  if (!entry || now - entry.windowStart >= WINDOW_MS) {
    hits.set(key, { windowStart: now, count: 1 });
    if (hits.size > 10_000) {
      for (const [hitKey, value] of hits) if (now - value.windowStart >= WINDOW_MS) hits.delete(hitKey);
    }
    return;
  }
  if (entry.count >= MAX_PER_WINDOW) throw new DeployRateLimitError();
  entry.count += 1;
}

/** Prune helper for tests. */
export function resetDeployRateLimits() {
  hits.clear();
}
