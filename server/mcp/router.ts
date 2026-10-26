import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { protectedProcedure, router } from "../_core/trpc";
import { createApiToken, listApiTokens, revokeApiToken } from "./tokens";
import { listOauthConnections, revokeOauthConnection } from "./platformOauth";

/** Phase 83: personal MCP tokens (Icelandic UI messages). */
export const apiTokensRouter = router({
  list: protectedProcedure.query(async ({ ctx }) => {
    const rows = await listApiTokens(ctx.user.openId);
    return rows.map(row => ({ ...row, lastUsedAt: row.lastUsedAt?.toISOString() ?? null, expiresAt: row.expiresAt?.toISOString() ?? null, createdAt: row.createdAt.toISOString() }));
  }),
  create: protectedProcedure.input(z.object({
    name: z.string().trim().min(1, "Gefðu lyklinum nafn.").max(80),
    expiresInDays: z.union([z.literal(30), z.literal(90), z.literal(365)]).nullable().default(90),
    allowBuild: z.boolean().default(false),
  })).mutation(async ({ ctx, input }) => {
    try {
      const { token, summary } = await createApiToken(ctx.user.openId, input);
      return { token, id: summary.id, prefix: summary.prefix };
    } catch (error) {
      throw new TRPCError({ code: "BAD_REQUEST", message: error instanceof Error ? error.message : "Ekki tókst að búa til lykil." });
    }
  }),
  oauthList: protectedProcedure.query(async ({ ctx }) => (await listOauthConnections(ctx.user.openId)).map(r => ({ id: r.id, name: r.name, scope: r.scope, createdAt: r.createdAt.toISOString() }))),
  oauthRevoke: protectedProcedure.input(z.object({ id: z.number().int().positive() })).mutation(async ({ ctx, input }) => {
    if (!(await revokeOauthConnection(ctx.user.openId, input.id))) throw new TRPCError({ code: "NOT_FOUND", message: "Tengingin fannst ekki." });
    return { ok: true };
  }),
  revoke: protectedProcedure.input(z.object({ id: z.number().int().positive() })).mutation(async ({ ctx, input }) => {
    const done = await revokeApiToken(ctx.user.openId, input.id);
    if (!done) throw new TRPCError({ code: "NOT_FOUND", message: "Lykillinn fannst ekki." });
    return { ok: true };
  }),
});
