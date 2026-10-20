import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { protectedProcedure, router } from "./_core/trpc";
import { getDb, requireProjectAccess } from "./db";
import { getProjectStyle, listProvenance, reviewAsset, setProjectStyle, styleMemorySchema } from "./assetPipeline";

async function access(openId: string, projectId: number, role: "viewer" | "editor" | "owner") {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database unavailable" });
  try { await requireProjectAccess(db, openId, projectId, role); } catch { throw new TRPCError({ code: "NOT_FOUND", message: "Project not found" }); }
}
const projectId = z.number().int().positive();
export const assetPipelineRouter = router({
  getStyle: protectedProcedure.input(z.object({ projectId })).query(async ({ ctx, input }) => {
    await access(ctx.user.openId, input.projectId, "viewer");
    return (await getProjectStyle(input.projectId)) ?? styleMemorySchema.parse({});
  }),
  setStyle: protectedProcedure.input(z.object({ projectId, style: styleMemorySchema })).mutation(async ({ ctx, input }) => {
    await access(ctx.user.openId, input.projectId, "editor");
    return setProjectStyle(input.projectId, input.style);
  }),
  provenance: protectedProcedure.input(z.object({ projectId, limit: z.number().int().min(1).max(200).optional() })).query(async ({ ctx, input }) => {
    await access(ctx.user.openId, input.projectId, "viewer");
    return listProvenance(input.projectId, input.limit ?? 100);
  }),
  review: protectedProcedure.input(z.object({ projectId, id: z.number().int().positive(), status: z.enum(["approved", "rejected"]) })).mutation(async ({ ctx, input }) => {
    await access(ctx.user.openId, input.projectId, "editor");
    await reviewAsset(input.projectId, input.id, input.status);
    return { ok: true };
  }),
});
