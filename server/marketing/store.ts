import { and, count, desc, eq, lt, sql } from "drizzle-orm";
import { creditsLedger, marketingCampaigns, marketingImageJobs, projectVersions, type MarketingCampaignRow, type MarketingImageJobRow } from "../../drizzle/schema";
import { appSpecSchema } from "../../shared/appSpec";
import {
  MARKETING_FORMATS,
  MASTER_FAMILIES,
  defaultBrandFromPalette,
  marketingBrandSchema,
  marketingBriefSchema,
  marketingCopySchema,
  marketingVisualsSchema,
  type MarketingBrand,
  type MarketingBrief,
  type MarketingCopy,
  type MarketingImage,
  type MarketingLayoutId,
  type MarketingVisuals,
  type MasterFamily,
} from "../../shared/marketing";
import { forUpdate, lockUntilCommit } from "../_core/sqlDialect";
import { InsufficientCreditsError, getDb, requireProjectAccess, type ProjectMemberRole } from "../db";

export const MAX_CAMPAIGNS_PER_PROJECT = 20;
export const MAX_RUNNING_IMAGE_JOBS_PER_USER = 3;
/**
 * A job older than this is treated as lost (server restart) and refunded. It must
 * exceed the worst-case model chain (≈6 min), so a slow but live job is never refunded twice.
 */
export const IMAGE_JOB_STALE_MS = 10 * 60 * 1000;
export const DEFAULT_FORMATS = MARKETING_FORMATS.filter(format => format.group === "social").map(format => format.id);

export class CampaignNotFoundError extends Error {
  constructor() {
    super("Herferðin fannst ekki.");
    this.name = "CampaignNotFoundError";
  }
}
export class CampaignLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CampaignLimitError";
  }
}
export class RevisionConflictError extends Error {
  constructor() {
    super("Herferðinni var breytt annars staðar. Sæktu nýjustu útgáfuna og reyndu aftur.");
    this.name = "RevisionConflictError";
  }
}

export type Campaign = {
  id: number;
  projectId: number;
  name: string;
  layout: MarketingLayoutId;
  formats: string[];
  brief: MarketingBrief;
  brand: MarketingBrand;
  copy: MarketingCopy | null;
  visuals: MarketingVisuals;
  revision: number;
  createdAt: Date;
  updatedAt: Date;
};

const layoutIds: MarketingLayoutId[] = ["overlay", "panel", "editorial", "statement"];
const formatIds = new Set(MARKETING_FORMATS.map(format => format.id));

/** Parses a stored row defensively: unknown formats are dropped and invalid JSON falls back to defaults. */
export function toCampaign(row: MarketingCampaignRow): Campaign {
  const copy = row.copy ? marketingCopySchema.safeParse(row.copy) : null;
  const brief = marketingBriefSchema.safeParse(row.brief ?? {});
  const brand = marketingBrandSchema.safeParse(row.brand);
  const visuals = marketingVisualsSchema.safeParse(row.visuals ?? {});
  const formats = Array.isArray(row.formats) ? row.formats.filter(id => typeof id === "string" && formatIds.has(id)) : [];
  return {
    id: row.id,
    projectId: row.projectId,
    name: row.name,
    layout: layoutIds.includes(row.layout as MarketingLayoutId) ? (row.layout as MarketingLayoutId) : "overlay",
    formats: formats.length ? formats : DEFAULT_FORMATS,
    brief: brief.success ? brief.data : marketingBriefSchema.parse({}),
    brand: brand.success ? brand.data : defaultBrandFromPalette([], row.name),
    copy: copy?.success ? copy.data : null,
    visuals: visuals.success ? visuals.data : marketingVisualsSchema.parse({}),
    revision: row.revision,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

async function requireDb() {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return db;
}
type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

async function loadCampaignRow(source: Pick<Db, "select">, campaignId: number) {
  const [row] = await source.select().from(marketingCampaigns).where(eq(marketingCampaigns.id, campaignId)).limit(1);
  if (!row) throw new CampaignNotFoundError();
  return row;
}

/** Campaign + access check; access errors are reported as "not found" so ids cannot be probed. */
async function campaignWithAccess(source: Pick<Db, "select">, actorOpenId: string, campaignId: number, minimumRole: ProjectMemberRole) {
  const row = await loadCampaignRow(source, campaignId);
  try {
    const access = await requireProjectAccess(source, actorOpenId, row.projectId, minimumRole);
    return { row, ...access };
  } catch (error) {
    if (error instanceof Error && /^Project (access denied|not found)$/.test(error.message)) throw new CampaignNotFoundError();
    throw error;
  }
}

async function balanceOf(tx: Pick<Db, "select">, ownerOpenId: string) {
  const [row] = await tx.select({ balance: sql<number>`coalesce(sum(${creditsLedger.amount}), 0)` }).from(creditsLedger).where(eq(creditsLedger.ownerOpenId, ownerOpenId));
  return Number(row?.balance ?? 0);
}

/** Debits credits under the same per-user advisory lock as builds, so concurrent requests cannot overdraw. */
export async function debitCredits(tx: Tx, input: { ownerOpenId: string; projectId: number; amount: number; idempotencyKey: string; reason: string }) {
  await lockUntilCommit(tx, input.ownerOpenId);
  if ((await balanceOf(tx, input.ownerOpenId)) < input.amount) throw new InsufficientCreditsError();
  await tx.insert(creditsLedger).values({ ownerOpenId: input.ownerOpenId, projectId: input.projectId, amount: -input.amount, idempotencyKey: input.idempotencyKey, reason: input.reason });
}

/** Refund keyed by the original charge; the ledger's unique (owner, key) makes a second refund a no-op. */
export async function refundCredits(source: Pick<Db, "insert">, input: { ownerOpenId: string; projectId: number; amount: number; idempotencyKey: string; reason: string }) {
  if (input.amount <= 0) return false;
  const inserted = await source
    .insert(creditsLedger)
    .values({ ownerOpenId: input.ownerOpenId, projectId: input.projectId, amount: input.amount, idempotencyKey: input.idempotencyKey, reason: input.reason })
    .onConflictDoNothing()
    .returning({ id: creditsLedger.id });
  return inserted.length > 0;
}

export async function listCampaigns(actorOpenId: string, projectId: number) {
  const db = await requireDb();
  const { role } = await requireProjectAccess(db, actorOpenId, projectId, "viewer");
  const rows = await db.select().from(marketingCampaigns).where(eq(marketingCampaigns.projectId, projectId)).orderBy(desc(marketingCampaigns.updatedAt));
  return { role, campaigns: rows.map(toCampaign) };
}

export async function createCampaign(actorOpenId: string, projectId: number, name: string) {
  const db = await requireDb();
  return db.transaction(async tx => {
    const { project } = await requireProjectAccess(tx, actorOpenId, projectId, "editor");
    const [existing] = await tx.select({ total: count() }).from(marketingCampaigns).where(eq(marketingCampaigns.projectId, projectId));
    if (Number(existing?.total ?? 0) >= MAX_CAMPAIGNS_PER_PROJECT) throw new CampaignLimitError(`Hámark ${MAX_CAMPAIGNS_PER_PROJECT} herferðir á verkefni. Eyddu eldri herferð fyrst.`);
    const [version] = await tx.select({ spec: projectVersions.spec }).from(projectVersions).where(and(eq(projectVersions.projectId, projectId), eq(projectVersions.version, project.currentVersion))).limit(1);
    const spec = version ? appSpecSchema.safeParse(version.spec) : null;
    const palette = spec?.success ? spec.data.visualKit.palette : [];
    const brief = marketingBriefSchema.parse({ offer: project.prompt.slice(0, 240) });
    const [row] = await tx
      .insert(marketingCampaigns)
      .values({
        projectId,
        createdBy: actorOpenId,
        name: name.trim().slice(0, 80) || project.name.slice(0, 80),
        layout: "overlay",
        formats: DEFAULT_FORMATS,
        brief,
        brand: defaultBrandFromPalette(palette, project.name),
        copy: null,
        visuals: marketingVisualsSchema.parse({}),
      })
      .returning();
    return toCampaign(row);
  });
}

export type CampaignJob = Pick<MarketingImageJobRow, "id" | "family" | "quality" | "status" | "error" | "model" | "createdAt" | "finishedAt">;

/** Fails and refunds jobs that outlived the stale limit (a restarted server never finishes them). */
async function expireStaleJobs(db: Db, campaignId: number, now = Date.now()) {
  const stale = await db
    .select()
    .from(marketingImageJobs)
    .where(and(eq(marketingImageJobs.campaignId, campaignId), eq(marketingImageJobs.status, "running"), lt(marketingImageJobs.updatedAt, new Date(now - IMAGE_JOB_STALE_MS))));
  for (const job of stale) await failImageJob(job.id, "Myndagerðin rann út á tíma. Inneignin var endurgreidd.");
}

export async function getCampaign(actorOpenId: string, campaignId: number) {
  const db = await requireDb();
  await expireStaleJobs(db, campaignId).catch(error => console.warn("[Marketing] Stale job cleanup failed", error instanceof Error ? error.message : error));
  const { row, role, project } = await campaignWithAccess(db, actorOpenId, campaignId, "viewer");
  const jobs = await db
    .select({ id: marketingImageJobs.id, family: marketingImageJobs.family, quality: marketingImageJobs.quality, status: marketingImageJobs.status, error: marketingImageJobs.error, model: marketingImageJobs.model, createdAt: marketingImageJobs.createdAt, finishedAt: marketingImageJobs.finishedAt })
    .from(marketingImageJobs)
    .where(eq(marketingImageJobs.campaignId, campaignId))
    .orderBy(desc(marketingImageJobs.createdAt))
    .limit(12);
  // Latest job per family is what the UI shows (running spinner or last error).
  const latest: Partial<Record<MasterFamily, CampaignJob>> = {};
  for (const job of jobs) if (!latest[job.family as MasterFamily]) latest[job.family as MasterFamily] = job;
  return { campaign: toCampaign(row), role, project: { id: project.id, name: project.name, prompt: project.prompt, ownerOpenId: project.ownerOpenId }, jobs: latest };
}

export type CampaignPatch = {
  name?: string;
  layout?: MarketingLayoutId;
  formats?: string[];
  brief?: MarketingBrief;
  brand?: Omit<MarketingBrand, "logo"> & { logo?: MarketingBrand["logo"] };
  copy?: MarketingCopy;
  focus?: { family: MasterFamily; focusY: number };
  removeVisual?: MasterFamily;
  removeLogo?: boolean;
};

/** Applies a validated patch; `expectedRevision` rejects edits made against an outdated copy. */
export async function updateCampaign(actorOpenId: string, campaignId: number, patch: CampaignPatch, expectedRevision?: number) {
  const db = await requireDb();
  return db.transaction(async tx => {
    await forUpdate(tx.select({ id: marketingCampaigns.id }).from(marketingCampaigns).where(eq(marketingCampaigns.id, campaignId)));
    const { row } = await campaignWithAccess(tx, actorOpenId, campaignId, "editor");
    if (expectedRevision !== undefined && row.revision !== expectedRevision) throw new RevisionConflictError();
    const current = toCampaign(row);
    const visuals: MarketingVisuals = { ...current.visuals };
    if (patch.focus && visuals[patch.focus.family]) visuals[patch.focus.family] = { ...visuals[patch.focus.family]!, focusY: Math.min(1, Math.max(0, patch.focus.focusY)) };
    if (patch.removeVisual) visuals[patch.removeVisual] = null;
    const brand = patch.brand ? marketingBrandSchema.parse({ ...patch.brand, logo: current.brand.logo }) : current.brand;
    if (patch.removeLogo) brand.logo = null;
    const formats = patch.formats ? Array.from(new Set(patch.formats.filter(id => formatIds.has(id)))) : current.formats;
    if (formats.length === 0) throw new CampaignLimitError("Veldu að minnsta kosti eitt snið.");
    const [updated] = await tx
      .update(marketingCampaigns)
      .set({
        name: patch.name !== undefined ? patch.name.trim().slice(0, 80) || current.name : current.name,
        layout: patch.layout ?? current.layout,
        formats,
        brief: patch.brief ? marketingBriefSchema.parse(patch.brief) : current.brief,
        brand,
        copy: patch.copy ? marketingCopySchema.parse(patch.copy) : current.copy,
        visuals,
        revision: row.revision + 1,
      })
      .where(eq(marketingCampaigns.id, campaignId))
      .returning();
    return toCampaign(updated);
  });
}

export async function deleteCampaign(actorOpenId: string, campaignId: number) {
  const db = await requireDb();
  await db.transaction(async tx => {
    await campaignWithAccess(tx, actorOpenId, campaignId, "editor");
    const [running] = await tx.select({ total: count() }).from(marketingImageJobs).where(and(eq(marketingImageJobs.campaignId, campaignId), eq(marketingImageJobs.status, "running")));
    if (Number(running?.total ?? 0) > 0) throw new CampaignLimitError("Bíddu þar til myndagerð lýkur áður en herferðinni er eytt.");
    await tx.delete(marketingCampaigns).where(eq(marketingCampaigns.id, campaignId));
  });
}

/** Stores an image as the campaign master for one family (upload or finished AI job). */
export async function setCampaignVisual(actorOpenId: string, campaignId: number, family: MasterFamily, image: MarketingImage) {
  const db = await requireDb();
  return db.transaction(async tx => {
    await forUpdate(tx.select({ id: marketingCampaigns.id }).from(marketingCampaigns).where(eq(marketingCampaigns.id, campaignId)));
    const { row } = await campaignWithAccess(tx, actorOpenId, campaignId, "editor");
    const current = toCampaign(row);
    const [updated] = await tx.update(marketingCampaigns).set({ visuals: { ...current.visuals, [family]: image }, revision: row.revision + 1 }).where(eq(marketingCampaigns.id, campaignId)).returning();
    return toCampaign(updated);
  });
}

export async function setCampaignLogo(actorOpenId: string, campaignId: number, logo: NonNullable<MarketingBrand["logo"]>) {
  const db = await requireDb();
  return db.transaction(async tx => {
    await forUpdate(tx.select({ id: marketingCampaigns.id }).from(marketingCampaigns).where(eq(marketingCampaigns.id, campaignId)));
    const { row } = await campaignWithAccess(tx, actorOpenId, campaignId, "editor");
    const current = toCampaign(row);
    const [updated] = await tx.update(marketingCampaigns).set({ brand: { ...current.brand, logo }, revision: row.revision + 1 }).where(eq(marketingCampaigns.id, campaignId)).returning();
    return toCampaign(updated);
  });
}

/** Charges for copy generation; returns what is needed to refund the exact charge on failure. */
export async function chargeCopyGeneration(actorOpenId: string, campaignId: number, amount: number, nonce: string) {
  const db = await requireDb();
  return db.transaction(async tx => {
    const { row, project } = await campaignWithAccess(tx, actorOpenId, campaignId, "editor");
    const idempotencyKey = `marketing-copy:${campaignId}:${nonce}`;
    await debitCredits(tx, { ownerOpenId: actorOpenId, projectId: row.projectId, amount, idempotencyKey, reason: "Markaðsefni: auglýsingatexti" });
    return { campaign: toCampaign(row), project: { id: project.id, name: project.name, prompt: project.prompt }, refundKey: `${idempotencyKey}:refund` };
  });
}

export async function refundCopyGeneration(actorOpenId: string, projectId: number, amount: number, refundKey: string) {
  const db = await requireDb();
  return refundCredits(db, { ownerOpenId: actorOpenId, projectId, amount, idempotencyKey: refundKey, reason: "Markaðsefni: endurgreiðsla texta" });
}

/** Saves generated copy (and the image idea when the user has not written one) without clobbering newer edits. */
export async function saveGeneratedCopy(actorOpenId: string, campaignId: number, copy: MarketingCopy, imageIdea: string) {
  const db = await requireDb();
  return db.transaction(async tx => {
    await forUpdate(tx.select({ id: marketingCampaigns.id }).from(marketingCampaigns).where(eq(marketingCampaigns.id, campaignId)));
    const { row } = await campaignWithAccess(tx, actorOpenId, campaignId, "editor");
    const current = toCampaign(row);
    const brief = current.brief.imageDirection || !imageIdea ? current.brief : { ...current.brief, imageDirection: imageIdea };
    const [updated] = await tx.update(marketingCampaigns).set({ copy: marketingCopySchema.parse(copy), brief, revision: row.revision + 1 }).where(eq(marketingCampaigns.id, campaignId)).returning();
    return toCampaign(updated);
  });
}

export type StartedImageJob = { job: MarketingImageJobRow; campaign: Campaign; project: { id: number; name: string; prompt: string } };

/** Reserves credits and records a running job; the unique partial index allows one running job per family. */
export async function startImageJob(input: { actorOpenId: string; campaignId: number; family: MasterFamily; quality: "standard" | "fast"; cost: number; buildPrompt: (campaign: Campaign, project: { name: string; prompt: string }) => string }): Promise<StartedImageJob> {
  if (!MASTER_FAMILIES.includes(input.family)) throw new CampaignLimitError("Óþekkt myndasnið.");
  const db = await requireDb();
  await expireStaleJobs(db, input.campaignId);
  return db.transaction(async tx => {
    await lockUntilCommit(tx, input.actorOpenId);
    const { row, project } = await campaignWithAccess(tx, input.actorOpenId, input.campaignId, "editor");
    const [sameFamily] = await tx.select({ id: marketingImageJobs.id }).from(marketingImageJobs).where(and(eq(marketingImageJobs.campaignId, input.campaignId), eq(marketingImageJobs.family, input.family), eq(marketingImageJobs.status, "running"))).limit(1);
    if (sameFamily) throw new CampaignLimitError("Mynd í þessu sniði er þegar í vinnslu.");
    const [mine] = await tx.select({ total: count() }).from(marketingImageJobs).where(and(eq(marketingImageJobs.requestedBy, input.actorOpenId), eq(marketingImageJobs.status, "running")));
    if (Number(mine?.total ?? 0) >= MAX_RUNNING_IMAGE_JOBS_PER_USER) throw new CampaignLimitError(`Hámark ${MAX_RUNNING_IMAGE_JOBS_PER_USER} myndir í vinnslu í einu. Bíddu eftir að ein klárist.`);
    if ((await balanceOf(tx, input.actorOpenId)) < input.cost) throw new InsufficientCreditsError();
    const campaign = toCampaign(row);
    const prompt = input.buildPrompt(campaign, { name: project.name, prompt: project.prompt });
    const [job] = await tx
      .insert(marketingImageJobs)
      .values({ campaignId: input.campaignId, projectId: row.projectId, requestedBy: input.actorOpenId, family: input.family, quality: input.quality, prompt, creditsCharged: input.cost })
      .returning();
    if (input.cost > 0) await tx.insert(creditsLedger).values({ ownerOpenId: input.actorOpenId, projectId: row.projectId, amount: -input.cost, idempotencyKey: `marketing-image:${job.id}`, reason: "Markaðsefni: grunnmynd" });
    return { job, campaign, project: { id: project.id, name: project.name, prompt: project.prompt } };
  });
}

/** Marks the job done and installs the image, but only if the job was still running (a stale expiry already refunded it). */
export async function completeImageJob(jobId: number, image: MarketingImage, usage: { model: string; costMicroUsd: number }) {
  const db = await requireDb();
  return db.transaction(async tx => {
    const [job] = await tx
      .update(marketingImageJobs)
      .set({ status: "succeeded", model: usage.model.slice(0, 128), costMicroUsd: usage.costMicroUsd, finishedAt: new Date() })
      .where(and(eq(marketingImageJobs.id, jobId), eq(marketingImageJobs.status, "running")))
      .returning();
    if (!job) return false;
    await forUpdate(tx.select({ id: marketingCampaigns.id }).from(marketingCampaigns).where(eq(marketingCampaigns.id, job.campaignId)));
    const row = await loadCampaignRow(tx, job.campaignId);
    const current = toCampaign(row);
    await tx.update(marketingCampaigns).set({ visuals: { ...current.visuals, [job.family]: image }, revision: row.revision + 1 }).where(eq(marketingCampaigns.id, job.campaignId));
    return true;
  });
}

/** Fails a running job and refunds its charge exactly once. */
export async function failImageJob(jobId: number, message: string, usage?: { model?: string; costMicroUsd?: number }) {
  const db = await requireDb();
  return db.transaction(async tx => {
    const [job] = await tx
      .update(marketingImageJobs)
      .set({ status: "failed", error: message.slice(0, 500), model: usage?.model?.slice(0, 128) ?? null, costMicroUsd: usage?.costMicroUsd ?? 0, finishedAt: new Date() })
      .where(and(eq(marketingImageJobs.id, jobId), eq(marketingImageJobs.status, "running")))
      .returning();
    if (!job) return false;
    await refundCredits(tx, { ownerOpenId: job.requestedBy, projectId: job.projectId, amount: job.creditsCharged, idempotencyKey: `marketing-image:${job.id}:refund`, reason: "Markaðsefni: endurgreiðsla myndar" });
    return true;
  });
}

/**
 * Sweep for jobs a previous process left running. Only stale jobs are touched: during a
 * rolling deploy the old instance may still be finishing a younger job.
 */
export async function failOrphanedImageJobs(olderThanMs = IMAGE_JOB_STALE_MS) {
  const db = await getDb();
  if (!db) return 0;
  const rows = await db.select({ id: marketingImageJobs.id }).from(marketingImageJobs).where(and(eq(marketingImageJobs.status, "running"), lt(marketingImageJobs.updatedAt, new Date(Date.now() - olderThanMs))));
  for (const row of rows) await failImageJob(row.id, "Myndagerðin var rofin þegar þjónninn endurræstist. Inneignin var endurgreidd.");
  return rows.length;
}
