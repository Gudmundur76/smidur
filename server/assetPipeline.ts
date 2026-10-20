/**
 * Phase 131 — asset pipeline foundation: per-project style memory and a provenance record for every AI-generated asset.
 * Provenance is fail-soft: a logging problem must never fail or refund a generation.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { z } from "zod";
import { eq, desc, and } from "drizzle-orm";
import { assetProvenance, projectStyles } from "../drizzle/schema";
import { getDb } from "./db";

export const styleMemorySchema = z.object({
  artStyle: z.string().trim().max(300).default(""),
  palette: z.array(z.string().regex(/^#[0-9a-fA-F]{6}$/)).max(12).default([]),
  fonts: z.array(z.string().trim().max(60)).max(4).default([]),
  tone: z.string().trim().max(200).default(""),
  banned: z.array(z.string().trim().max(80)).max(20).default([]),
});
export type StyleMemory = z.infer<typeof styleMemorySchema>;
export type StyleNeed = "image" | "audio" | "copy";

/** Builds only the part of the style memory a job needs (images: look; audio: tone; copy: tone + fonts-free). */
export function styleBrief(style: StyleMemory | null | undefined, need: StyleNeed): string {
  if (!style) return "";
  const parts: string[] = [];
  if (need === "image") {
    if (style.artStyle) parts.push(`Art style: ${style.artStyle}.`);
    if (style.palette.length) parts.push(`Palette: ${style.palette.join(", ")}.`);
    if (style.tone) parts.push(`Mood: ${style.tone}.`);
  } else if (need === "audio" || need === "copy") {
    if (style.tone) parts.push(`Tone: ${style.tone}.`);
  }
  if (style.banned.length) parts.push(`Never include: ${style.banned.join(", ")}.`);
  return parts.join(" ");
}

export async function getProjectStyle(projectId: number): Promise<StyleMemory | null> {
  const db = await getDb();
  if (!db) return null;
  const [row] = await db.select().from(projectStyles).where(eq(projectStyles.projectId, projectId)).limit(1);
  const parsed = styleMemorySchema.safeParse(row?.style);
  return parsed.success ? parsed.data : null;
}
export async function setProjectStyle(projectId: number, input: unknown): Promise<StyleMemory> {
  const style = styleMemorySchema.parse(input);
  const db = await getDb();
  if (!db) throw new Error("Database unavailable");
  await db.insert(projectStyles).values({ projectId, style }).onConflictDoUpdate({ target: projectStyles.projectId, set: { style } });
  return style;
}

export type ProvenanceContext = {
  projectId: number | null; kind: string; label?: string;
  /** Style memory prepended to image prompts (loaded once per job). */
  style?: StyleMemory | null;
  /** Per-job cost cap in USD; generation stops once exceeded. spentUsd accumulates from provider-reported cost. */
  maxCostUsd?: number; spentUsd?: number;
};
export class CostCapError extends Error { constructor(public spent: number, public cap: number) { super(`Asset cost cap reached ($${spent.toFixed(3)} of $${cap.toFixed(2)})`); } }
/** Throws before a billable call when the job already spent its cap. */
export function assertWithinCostCap(ctx = currentProvenance()) {
  if (ctx?.maxCostUsd !== undefined && (ctx.spentUsd ?? 0) >= ctx.maxCostUsd) throw new CostCapError(ctx.spentUsd ?? 0, ctx.maxCostUsd);
}
export function addSpend(costUsd: number | null, ctx = currentProvenance()) {
  if (ctx && costUsd) ctx.spentUsd = (ctx.spentUsd ?? 0) + costUsd;
}
const als = new AsyncLocalStorage<ProvenanceContext>();
/** Everything generated inside `fn` is recorded against this project/kind. */
export function withProvenance<T>(ctx: ProvenanceContext, fn: () => Promise<T>): Promise<T> {
  return als.run(ctx, fn);
}
export function currentProvenance() { return als.getStore(); }

export type ProvenanceInput = { prompt: string; model: string; aspect?: string; costUsd: number | null; durationMs: number; seed?: string; assetRef?: string };
export async function recordProvenance(input: ProvenanceInput, ctx = currentProvenance()): Promise<void> {
  if (!ctx) return;
  try {
    const db = await getDb();
    if (!db) return;
    await db.insert(assetProvenance).values({
      projectId: ctx.projectId, kind: ctx.kind.slice(0, 32), label: ctx.label?.slice(0, 160) ?? null,
      prompt: input.prompt, model: input.model.slice(0, 120), seed: input.seed ?? null, aspect: input.aspect ?? null,
      costUsd: input.costUsd, durationMs: input.durationMs, assetRef: input.assetRef ?? null,
    });
  } catch (error) {
    console.warn("[Provenance] not recorded:", error instanceof Error ? error.message : error);
  }
}
export async function listProvenance(projectId: number, limit = 100) {
  const db = await getDb();
  if (!db) return [];
  return db.select().from(assetProvenance).where(eq(assetProvenance.projectId, projectId)).orderBy(desc(assetProvenance.createdAt)).limit(Math.min(limit, 200));
}
export async function reviewAsset(projectId: number, id: number, status: "approved" | "rejected") {
  const db = await getDb();
  if (!db) throw new Error("Database unavailable");
  await db.update(assetProvenance).set({ reviewStatus: status }).where(and(eq(assetProvenance.id, id), eq(assetProvenance.projectId, projectId)));
}
