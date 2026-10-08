import { and, count, desc, eq, gte, inArray, ne, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import {
  auditEvents,
  creditsLedger,
  marketingCampaigns,
  marketingImageJobs,
  projectBuilds,
  projectDailyViews,
  projectEntityRecords,
  projectVersions,
  projects,
  users,
} from "../drizzle/schema";
import { appSpecSchema } from "../shared/appSpec";
import {
  conversionRate,
  fillSeries,
  insightEventLabel,
  periodDayKeys,
  periodStart,
  relativeChange,
  sumSeries,
  summarizeRecord,
  utcDayKey,
  type InsightField,
  type InsightsPeriod,
} from "../shared/insights";
import { getDb, requireProjectAccess } from "./db";

const DAY_MS = 24 * 60 * 60 * 1000;
const PUBLIC_SUBMITTED = "entity.public_submitted";

/* ------------------------------------------------------------------ */
/* Public visit counting                                               */
/* ------------------------------------------------------------------ */

/** One counted visit per visitor and page per 30 minutes (the client also counts once per session). */
const VISITOR_WINDOW_MS = 30 * 60 * 1000;
/** Upper bound of counted visits per published page per hour, so scripted traffic cannot inflate numbers without limit. */
const MAX_VIEWS_PER_SLUG_PER_HOUR = 1200;
/** Upper bound of counted visits across all pages per minute (protects the database). */
const MAX_VIEWS_PER_MINUTE = 3000;
const MAX_TRACKED_VISITORS = 50_000;

const visitorSeen = new Map<string, number>();
const slugBuckets = new Map<string, { start: number; count: number }>();
let globalBucket = { start: 0, count: 0 };

function pruneViewLimits(now: number) {
  if (visitorSeen.size > MAX_TRACKED_VISITORS) {
    for (const [key, seenAt] of Array.from(visitorSeen)) if (now - seenAt >= VISITOR_WINDOW_MS) visitorSeen.delete(key);
    // Still too many: drop the oldest half (Map keeps insertion order).
    if (visitorSeen.size > MAX_TRACKED_VISITORS) {
      let drop = Math.floor(visitorSeen.size / 2);
      for (const key of Array.from(visitorSeen.keys())) {
        if (drop-- <= 0) break;
        visitorSeen.delete(key);
      }
    }
  }
  if (slugBuckets.size > 5000) {
    for (const [key, bucket] of Array.from(slugBuckets)) if (now - bucket.start >= 60 * 60 * 1000) slugBuckets.delete(key);
    // Unknown slugs also get a bucket; keep memory bounded even under scripted traffic.
    if (slugBuckets.size > 5000) {
      let drop = Math.floor(slugBuckets.size / 2);
      for (const key of Array.from(slugBuckets.keys())) {
        if (drop-- <= 0) break;
        slugBuckets.delete(key);
      }
    }
  }
}

/** Decides whether a visit is counted. Pure in-memory bookkeeping; never throws. */
export function allowPublicView(visitor: string, slug: string, now = Date.now()): boolean {
  pruneViewLimits(now);
  const visitorKey = `${visitor}\u0000${slug}`;
  const seenAt = visitorSeen.get(visitorKey);
  if (seenAt !== undefined && now - seenAt < VISITOR_WINDOW_MS) return false;

  if (now - globalBucket.start >= 60 * 1000) globalBucket = { start: now, count: 0 };
  if (globalBucket.count >= MAX_VIEWS_PER_MINUTE) return false;

  let bucket = slugBuckets.get(slug);
  if (!bucket || now - bucket.start >= 60 * 60 * 1000) {
    bucket = { start: now, count: 0 };
    slugBuckets.set(slug, bucket);
  }
  if (bucket.count >= MAX_VIEWS_PER_SLUG_PER_HOUR) return false;

  bucket.count += 1;
  globalBucket.count += 1;
  visitorSeen.delete(visitorKey);
  visitorSeen.set(visitorKey, now);
  return true;
}

/** Test helper. */
export function resetPublicViewLimits() {
  visitorSeen.clear();
  slugBuckets.clear();
  globalBucket = { start: 0, count: 0 };
}

/**
 * Counts one visit to a published page. Unknown or unpublished slugs are ignored.
 * Only an aggregate per project and day is stored.
 */
export async function recordPublicView(slug: string, visitor: string, now = new Date()): Promise<{ counted: boolean }> {
  if (!allowPublicView(visitor, slug, now.getTime())) return { counted: false };
  const db = await getDb();
  if (!db) return { counted: false };
  const [project] = await db
    .select({ id: projects.id })
    .from(projects)
    .where(and(eq(projects.publicSlug, slug), sql`${projects.publishedVersion} is not null`))
    .limit(1);
  if (!project) return { counted: false };
  await db
    .insert(projectDailyViews)
    .values({ projectId: project.id, day: utcDayKey(now), views: 1, updatedAt: now })
    .onConflictDoUpdate({
      target: [projectDailyViews.projectId, projectDailyViews.day],
      set: { views: sql`${projectDailyViews.views} + 1`, updatedAt: now },
    });
  return { counted: true };
}

/* ------------------------------------------------------------------ */
/* Project insights report                                             */
/* ------------------------------------------------------------------ */

export class InsightsAccessError extends Error {
  constructor() {
    super("Verkefnið fannst ekki eða þú hefur ekki aðgang að því.");
    this.name = "InsightsAccessError";
  }
}

function utcDay(column: AnyPgColumn): SQL<string> {
  return sql<string>`to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD')`;
}

type EntityInfo = { id: string; label: string; fields: InsightField[] };

function specEntities(spec: unknown): EntityInfo[] {
  const parsed = appSpecSchema.safeParse(spec);
  if (!parsed.success) return [];
  return parsed.data.entities.map(entity => ({
    id: entity.id,
    label: entity.pluralLabel || entity.label,
    fields: entity.fields.map(field => ({ id: field.id, label: field.label, type: field.type, options: field.options })),
  }));
}

function seconds(start: Date, end: Date | null): number | null {
  if (!end) return null;
  const value = (end.getTime() - start.getTime()) / 1000;
  return value >= 0 ? value : null;
}

export async function loadProjectInsights(actorOpenId: string, projectId: number, days: InsightsPeriod, now = new Date()) {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");

  let access: Awaited<ReturnType<typeof requireProjectAccess>>;
  try {
    access = await requireProjectAccess(db, actorOpenId, projectId, "viewer");
  } catch (error) {
    if (error instanceof Error && (error.message === "Project not found" || error.message === "Project access denied")) throw new InsightsAccessError();
    throw error;
  }
  const { project, role } = access;

  const keys = periodDayKeys(days, now);
  const previousKeys = periodDayKeys(days, now, 1);
  const since = periodStart(days, now);
  const previousSince = new Date(since.getTime() - days * DAY_MS);

  const recordDay = utcDay(projectEntityRecords.createdAt);
  const submittedDay = utcDay(auditEvents.createdAt);

  const [
    viewRows,
    recordRows,
    submittedRows,
    entityTotals,
    latestRecords,
    periodBuilds,
    [lastBuild],
    [credits],
    [campaignCount],
    [imageCount],
    activityRows,
    [versionCount],
    [firstView],
    [currentVersion],
  ] = await Promise.all([
    db
      .select({ day: projectDailyViews.day, count: projectDailyViews.views })
      .from(projectDailyViews)
      .where(and(eq(projectDailyViews.projectId, projectId), gte(projectDailyViews.day, previousKeys[0]))),
    db
      .select({ day: recordDay, count: count() })
      .from(projectEntityRecords)
      .where(and(eq(projectEntityRecords.projectId, projectId), gte(projectEntityRecords.createdAt, previousSince)))
      .groupBy(recordDay),
    db
      .select({ day: submittedDay, count: count() })
      .from(auditEvents)
      .where(and(eq(auditEvents.projectId, projectId), eq(auditEvents.eventType, PUBLIC_SUBMITTED), gte(auditEvents.createdAt, previousSince)))
      .groupBy(submittedDay),
    db
      .select({ entityId: projectEntityRecords.entityId, count: count() })
      .from(projectEntityRecords)
      .where(eq(projectEntityRecords.projectId, projectId))
      .groupBy(projectEntityRecords.entityId),
    db
      .select({ id: projectEntityRecords.id, entityId: projectEntityRecords.entityId, data: projectEntityRecords.data, createdAt: projectEntityRecords.createdAt })
      .from(projectEntityRecords)
      .where(eq(projectEntityRecords.projectId, projectId))
      .orderBy(desc(projectEntityRecords.createdAt), desc(projectEntityRecords.id))
      .limit(8),
    db
      .select({ status: projectBuilds.status, model: projectBuilds.model, createdAt: projectBuilds.createdAt, finishedAt: projectBuilds.finishedAt })
      .from(projectBuilds)
      .where(and(eq(projectBuilds.projectId, projectId), gte(projectBuilds.createdAt, since), ne(projectBuilds.kind, "manual"))),
    db
      .select({ status: projectBuilds.status, createdAt: projectBuilds.createdAt, finishedAt: projectBuilds.finishedAt })
      .from(projectBuilds)
      .where(and(eq(projectBuilds.projectId, projectId), ne(projectBuilds.kind, "manual")))
      .orderBy(desc(projectBuilds.createdAt))
      .limit(1),
    db
      .select({
        total: sql<number>`coalesce(sum(${creditsLedger.amount}), 0)::int`,
        period: sql<number>`coalesce(sum(case when ${creditsLedger.createdAt} >= ${since.toISOString()}::timestamptz then ${creditsLedger.amount} else 0 end), 0)::int`,
      })
      .from(creditsLedger)
      .where(eq(creditsLedger.projectId, projectId)),
    db.select({ value: count() }).from(marketingCampaigns).where(eq(marketingCampaigns.projectId, projectId)),
    db
      .select({ value: count() })
      .from(marketingImageJobs)
      .where(and(eq(marketingImageJobs.projectId, projectId), eq(marketingImageJobs.status, "succeeded"))),
    db
      .select({ id: auditEvents.id, eventType: auditEvents.eventType, createdAt: auditEvents.createdAt, actorName: users.name })
      .from(auditEvents)
      .leftJoin(users, eq(users.openId, auditEvents.actorOpenId))
      .where(eq(auditEvents.projectId, projectId))
      .orderBy(desc(auditEvents.createdAt), desc(auditEvents.id))
      .limit(10),
    db.select({ value: count() }).from(projectVersions).where(eq(projectVersions.projectId, projectId)),
    db
      .select({ day: sql<string | null>`min(${projectDailyViews.day})` })
      .from(projectDailyViews)
      .where(eq(projectDailyViews.projectId, projectId)),
    db
      .select({ spec: projectVersions.spec })
      .from(projectVersions)
      .where(and(eq(projectVersions.projectId, projectId), eq(projectVersions.version, project.currentVersion)))
      .limit(1),
  ]);

  const publicIds = latestRecords.length
    ? await db
        .select({ entityId: auditEvents.entityId })
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.projectId, projectId),
            eq(auditEvents.eventType, PUBLIC_SUBMITTED),
            inArray(auditEvents.entityId, latestRecords.map(record => String(record.id))),
          ),
        )
    : [];
  const publicSet = new Set(publicIds.map(row => row.entityId));

  const entities = specEntities(currentVersion?.spec);
  const entityById = new Map(entities.map(entity => [entity.id, entity]));

  const views = fillSeries(viewRows, keys);
  const previousViews = fillSeries(viewRows, previousKeys);
  const records = fillSeries(recordRows.map(row => ({ day: row.day, count: Number(row.count) })), keys);
  const submissions = fillSeries(submittedRows.map(row => ({ day: row.day, count: Number(row.count) })), keys);
  const previousSubmissions = fillSeries(submittedRows.map(row => ({ day: row.day, count: Number(row.count) })), previousKeys);

  const totals = {
    views: sumSeries(views),
    previousViews: sumSeries(previousViews),
    submissions: sumSeries(submissions),
    previousSubmissions: sumSeries(previousSubmissions),
    records: sumSeries(records),
  };

  const durations = periodBuilds
    .filter(build => build.status === "succeeded")
    .map(build => seconds(build.createdAt, build.finishedAt))
    .filter((value): value is number => value !== null);
  const modelCounts = new Map<string, number>();
  for (const build of periodBuilds) if (build.model) modelCounts.set(build.model, (modelCounts.get(build.model) ?? 0) + 1);

  return {
    role,
    days,
    generatedAt: now.toISOString(),
    project: {
      id: project.id,
      name: project.name,
      status: project.status,
      currentVersion: project.currentVersion,
      versions: Number(versionCount?.value ?? 0),
      publicSlug: project.publishedVersion ? project.publicSlug : null,
      publishedVersion: project.publishedVersion,
      publishedAt: project.publishedAt,
      createdAt: project.createdAt,
    },
    series: { days: keys, views, submissions, records },
    totals: {
      ...totals,
      viewsChange: relativeChange(totals.views, totals.previousViews),
      submissionsChange: relativeChange(totals.submissions, totals.previousSubmissions),
      conversion: conversionRate(totals.submissions, totals.views),
      previousConversion: conversionRate(totals.previousSubmissions, totals.previousViews),
    },
    viewsTrackedSince: firstView?.day ?? null,
    entities: entityTotals
      .map(row => ({ id: row.entityId, label: entityById.get(row.entityId)?.label ?? row.entityId, total: Number(row.count) }))
      .sort((a, b) => b.total - a.total),
    latest: latestRecords.map(record => {
      const entity = entityById.get(record.entityId);
      const data = record.data && typeof record.data === "object" && !Array.isArray(record.data) ? (record.data as Record<string, unknown>) : {};
      return {
        id: record.id,
        entityId: record.entityId,
        entityLabel: entity?.label ?? record.entityId,
        createdAt: record.createdAt,
        public: publicSet.has(String(record.id)),
        fields: entity ? summarizeRecord(entity.fields, data) : [],
      };
    }),
    builds: {
      total: periodBuilds.length,
      succeeded: periodBuilds.filter(build => build.status === "succeeded").length,
      failed: periodBuilds.filter(build => build.status === "failed").length,
      running: periodBuilds.filter(build => build.status === "running").length,
      avgSeconds: durations.length ? durations.reduce((sum, value) => sum + value, 0) / durations.length : null,
      models: Array.from(modelCounts, ([model, builds]) => ({ model, builds })).sort((a, b) => b.builds - a.builds),
      last: lastBuild ? { status: lastBuild.status, createdAt: lastBuild.createdAt, finishedAt: lastBuild.finishedAt } : null,
    },
    credits: {
      spentTotal: Math.max(0, -Number(credits?.total ?? 0)),
      spentPeriod: Math.max(0, -Number(credits?.period ?? 0)),
    },
    marketing: {
      campaigns: Number(campaignCount?.value ?? 0),
      images: Number(imageCount?.value ?? 0),
    },
    activity: activityRows.map(row => ({
      id: row.id,
      eventType: row.eventType,
      label: insightEventLabel(row.eventType),
      createdAt: row.createdAt,
      actorName: row.actorName ?? null,
    })),
  };
}

export type ProjectInsights = Awaited<ReturnType<typeof loadProjectInsights>>;
