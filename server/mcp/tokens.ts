/**
 * Phase 83 — personal API tokens for the Amplify MCP server.
 *
 * Format: `amp_<43 base64url chars>` (32 random bytes). Only the sha256 hash is stored; the
 * plain token is returned once at creation. Tokens are scoped to their owner's projects
 * through the same requireProjectAccess checks the app uses.
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { and, desc, eq, isNull, not } from "drizzle-orm";
import { apiTokens, users } from "../../drizzle/schema";
import { startsWith } from "../_core/sqlDialect";
import { getDb } from "../db";

export const TOKEN_PREFIX = "amp_";
export const MAX_TOKENS_PER_USER = 10;
const TOKEN_PATTERN = /^amp_[A-Za-z0-9_-]{43}$/;
const TOUCH_INTERVAL_MS = 60_000;

export type ApiTokenSummary = {
  id: number;
  name: string;
  prefix: string;
  scopes: string[];
  lastUsedAt: Date | null;
  expiresAt: Date | null;
  createdAt: Date;
};

export type TokenIdentity = { tokenId: number; openId: string; scopes: string[] };

export function hashToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

export function generateToken() {
  const token = `${TOKEN_PREFIX}${randomBytes(32).toString("base64url")}`;
  return { token, hash: hashToken(token), prefix: token.slice(0, 12) };
}

export function looksLikeToken(value: string) {
  return TOKEN_PATTERN.test(value);
}

/** `Authorization: Bearer amp_…` → token, or null. */
export function bearerToken(header: string | undefined | null) {
  if (!header) return null;
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  if (!match) return null;
  return looksLikeToken(match[1]) ? match[1] : null;
}

function requireDb<T>(db: T | null | undefined): T {
  if (!db) throw new Error("Database is not available");
  return db;
}

function summary(row: typeof apiTokens.$inferSelect): ApiTokenSummary {
  return {
    id: row.id,
    name: row.name,
    prefix: row.prefix,
    scopes: row.scopes.split(",").filter(Boolean),
    lastUsedAt: row.lastUsedAt,
    expiresAt: row.expiresAt,
    createdAt: row.createdAt,
  };
}

export async function listApiTokens(openId: string): Promise<ApiTokenSummary[]> {
  const db = requireDb(await getDb());
  const rows = await db.select().from(apiTokens)
    .where(and(eq(apiTokens.userOpenId, openId), isNull(apiTokens.revokedAt)))
    .orderBy(desc(apiTokens.createdAt));
  // OAuth access tokens are short-lived and managed under "connected apps", not as personal keys.
  return rows.filter(r => !r.name.startsWith("OAuth: ")).map(summary);
}

export async function createApiToken(openId: string, input: { name: string; expiresInDays?: number | null; allowBuild?: boolean }) {
  const db = requireDb(await getDb());
  const name = input.name.trim().slice(0, 80) || "MCP";
  const active = await db.select({ id: apiTokens.id }).from(apiTokens)
    .where(and(eq(apiTokens.userOpenId, openId), isNull(apiTokens.revokedAt), not(startsWith(apiTokens.name, "OAuth: "))));
  if (active.length >= MAX_TOKENS_PER_USER) throw new Error(`Hámark ${MAX_TOKENS_PER_USER} virkir lyklar. Afturkallaðu gamlan lykil fyrst.`);
  const { token, hash, prefix } = generateToken();
  const expiresAt = input.expiresInDays ? new Date(Date.now() + input.expiresInDays * 86_400_000) : null;
  const [row] = await db.insert(apiTokens).values({ userOpenId: openId, name, tokenHash: hash, prefix, expiresAt, scopes: input.allowBuild ? "read,export,build" : "read,export" }).returning();
  return { token, summary: summary(row) };
}

export async function revokeApiToken(openId: string, tokenId: number) {
  const db = requireDb(await getDb());
  const rows = await db.update(apiTokens).set({ revokedAt: new Date() })
    .where(and(eq(apiTokens.id, tokenId), eq(apiTokens.userOpenId, openId), isNull(apiTokens.revokedAt)))
    .returning({ id: apiTokens.id });
  return rows.length > 0;
}

/** Resolves a bearer token to its owner; null when unknown, revoked, expired or the user is gone. */
export async function verifyApiToken(token: string, now = new Date()): Promise<TokenIdentity | null> {
  if (!looksLikeToken(token)) return null;
  const db = requireDb(await getDb());
  const hash = hashToken(token);
  const [row] = await db.select({ token: apiTokens, userId: users.id }).from(apiTokens)
    .innerJoin(users, eq(users.openId, apiTokens.userOpenId))
    .where(eq(apiTokens.tokenHash, hash)).limit(1);
  if (!row) return null;
  const stored = Buffer.from(row.token.tokenHash, "hex");
  const given = Buffer.from(hash, "hex");
  if (stored.length !== given.length || !timingSafeEqual(stored, given)) return null;
  if (row.token.revokedAt) return null;
  if (row.token.expiresAt && row.token.expiresAt.getTime() <= now.getTime()) return null;
  if (!row.token.lastUsedAt || now.getTime() - row.token.lastUsedAt.getTime() > TOUCH_INTERVAL_MS) {
    await db.update(apiTokens).set({ lastUsedAt: now }).where(eq(apiTokens.id, row.token.id)).catch(() => undefined);
  }
  return { tokenId: row.token.id, openId: row.token.userOpenId, scopes: row.token.scopes.split(",").filter(Boolean) };
}

/** Phase 93 — true while the token exists, is not revoked and has not expired (download links). */
export async function isApiTokenActive(tokenId: number, now = new Date()) {
  if (!Number.isSafeInteger(tokenId) || tokenId <= 0) return false;
  const db = requireDb(await getDb());
  const [row] = await db.select({ revokedAt: apiTokens.revokedAt, expiresAt: apiTokens.expiresAt })
    .from(apiTokens).where(eq(apiTokens.id, tokenId)).limit(1);
  if (!row || row.revokedAt) return false;
  return !row.expiresAt || row.expiresAt.getTime() > now.getTime();
}
