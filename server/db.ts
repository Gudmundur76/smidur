import { and, desc, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { creditsLedger, InsertUser, projects, users } from "../drizzle/schema";
import { ENV } from "./_core/env";

export const BUILD_COST = 6;
export const STARTING_CREDITS = 72;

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
      const client = postgres(ENV.databaseUrl, {
        max: 2,
        prepare: false,
      });
      _db = drizzle(client);
    } catch (error) {
      console.warn("[Database] Failed to connect:", error);
      _db = null;
    }
  }
  return _db;
}

export async function upsertUser(user: InsertUser): Promise<void> {
  if (!user.openId) throw new Error("User openId is required for upsert");

  const db = await getDb();
  if (!db) throw new Error("Database is not available");

  const values: InsertUser = {
    openId: user.openId,
    lastSignedIn: user.lastSignedIn ?? new Date(),
  };
  const updateSet: Record<string, unknown> = { lastSignedIn: values.lastSignedIn };

  const textFields = ["name", "email", "loginMethod"] as const;
  for (const field of textFields) {
    const value = user[field];
    if (value !== undefined) {
      values[field] = value ?? null;
      updateSet[field] = value ?? null;
    }
  }

  if (user.role !== undefined) {
    values.role = user.role;
    updateSet.role = user.role;
  } else if (user.openId === ENV.ownerOpenId) {
    values.role = "admin";
    updateSet.role = "admin";
  }

  await db.transaction(async tx => {
    const inserted = await tx.insert(users).values(values).onConflictDoNothing({ target: users.openId }).returning({ id: users.id });
    await tx.update(users).set(updateSet).where(eq(users.openId, user.openId));
    if (inserted.length > 0) {
      await tx.insert(creditsLedger).values({
        ownerOpenId: user.openId,
        amount: STARTING_CREDITS,
        reason: "Initial Amplify credits",
      });
    }
  });
}

export async function getUserByOpenId(openId: string) {
  const db = await getDb();
  if (!db) return undefined;

  const result = await db.select().from(users).where(eq(users.openId, openId)).limit(1);
  return result.length > 0 ? result[0] : undefined;
}

export async function getCreditBalance(ownerOpenId: string) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");

  const [result] = await db
    .select({ balance: sql<number>`coalesce(sum(${creditsLedger.amount}), 0)` })
    .from(creditsLedger)
    .where(eq(creditsLedger.ownerOpenId, ownerOpenId));
  return Number(result?.balance ?? 0);
}

export async function listProjects(ownerOpenId: string) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");

  return db
    .select()
    .from(projects)
    .where(eq(projects.ownerOpenId, ownerOpenId))
    .orderBy(desc(projects.updatedAt), desc(projects.createdAt));
}

export async function getProjectById(ownerOpenId: string, projectId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");

  const result = await db
    .select()
    .from(projects)
    .where(and(eq(projects.ownerOpenId, ownerOpenId), eq(projects.id, projectId)))
    .limit(1);
  return result[0];
}

export async function createProjectDraft(input: {
  ownerOpenId: string;
  idempotencyKey: string;
  name: string;
  prompt: string;
  suggestion: string;
}) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");

  return db.transaction(async tx => {
    const existing = await tx
      .select()
      .from(projects)
      .where(and(eq(projects.ownerOpenId, input.ownerOpenId), eq(projects.idempotencyKey, input.idempotencyKey)))
      .limit(1);
    if (existing[0]) return existing[0];

    const [balanceRow] = await tx
      .select({ balance: sql<number>`coalesce(sum(${creditsLedger.amount}), 0)` })
      .from(creditsLedger)
      .where(eq(creditsLedger.ownerOpenId, input.ownerOpenId));
    if (Number(balanceRow?.balance ?? 0) < BUILD_COST) throw new InsufficientCreditsError();

    const inserted = await tx
      .insert(projects)
      .values({
        ownerOpenId: input.ownerOpenId,
        idempotencyKey: input.idempotencyKey,
        name: input.name,
        prompt: input.prompt,
        suggestion: input.suggestion,
        status: "draft",
      })
      .onConflictDoNothing({ target: projects.idempotencyKey })
      .returning();

    if (!inserted[0]) {
      const concurrent = await tx
        .select()
        .from(projects)
        .where(and(eq(projects.ownerOpenId, input.ownerOpenId), eq(projects.idempotencyKey, input.idempotencyKey)))
        .limit(1);
      if (concurrent[0]) return concurrent[0];
      throw new Error("Ekki tókst að tryggja verkefnið");
    }

    await tx.insert(creditsLedger).values({
      ownerOpenId: input.ownerOpenId,
      projectId: inserted[0].id,
      amount: -BUILD_COST,
      reason: "AI project build",
    });

    return inserted[0];
  });
}
