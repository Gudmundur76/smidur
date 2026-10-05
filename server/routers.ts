import { COOKIE_NAME } from "@shared/const";
import { TRPCError } from "@trpc/server";
import { getSessionCookieOptions } from "./_core/cookies";
import { systemRouter } from "./_core/systemRouter";
import { protectedProcedure, publicProcedure, router } from "./_core/trpc";
import { enforceAiRateLimit, generateBuildSuggestion, verifySuggestionToken } from "./ai";
import { BUILD_COST, InsufficientCreditsError, createProjectDraft, createProjectVersion, ensureProjectVersion, getCreditBalance, getProjectById, listProjectVersions, listProjects, rollbackProjectVersion } from "./db";
import { z } from "zod";

const promptInput = z.string().trim().min(10, "Lýstu hugmyndinni aðeins nánar.").max(2000, "Lýsingin má vera að hámarki 2.000 stafir.");

export const appRouter = router({
  system: systemRouter,
  auth: router({
    me: publicProcedure.query(opts => opts.ctx.user),
    logout: publicProcedure.mutation(({ ctx }) => {
      const cookieOptions = getSessionCookieOptions(ctx.req);
      ctx.res.clearCookie(COOKIE_NAME, { ...cookieOptions, maxAge: -1 });
      return { success: true } as const;
    }),
  }),

  ai: router({
    suggest: protectedProcedure
      .input(z.object({ prompt: promptInput }))
      .mutation(({ ctx, input }) => {
        enforceAiRateLimit(ctx.user.openId);
        return generateBuildSuggestion(input.prompt, ctx.user.openId);
      }),
  }),

  credits: router({
    balance: protectedProcedure.query(({ ctx }) => getCreditBalance(ctx.user.openId)),
  }),

  projects: router({
    list: protectedProcedure.query(({ ctx }) => listProjects(ctx.user.openId)),
    byId: protectedProcedure
      .input(z.object({ id: z.coerce.number().int().positive() }))
      .query(async ({ ctx, input }) => {
        const project = await getProjectById(ctx.user.openId, input.id);
        if (!project) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Verkefnið fannst ekki eða þú hefur ekki aðgang að því." });
        }
        return project;
      }),
    versions: protectedProcedure
      .input(z.object({ projectId: z.coerce.number().int().positive() }))
      .query(async ({ ctx, input }) => {
        await ensureProjectVersion(ctx.user.openId, input.projectId);
        return listProjectVersions(ctx.user.openId, input.projectId);
      }),
    createVersion: protectedProcedure
      .input(z.object({
        projectId: z.coerce.number().int().positive(),
        prompt: promptInput,
        suggestion: z.string().trim().min(1, "Tillagan vantar.").max(12000),
        suggestionToken: z.string().min(32).max(4096),
      }))
      .mutation(async ({ ctx, input }) => {
        if (!verifySuggestionToken(input.suggestionToken, ctx.user.openId, input.prompt, input.suggestion)) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Tillagan er útrunnin eða ekki gild. Keyrðu breytinguna aftur." });
        }
        try {
          return await createProjectVersion({ ownerOpenId: ctx.user.openId, projectId: input.projectId, prompt: input.prompt, suggestion: input.suggestion });
        } catch (error) {
          if (error instanceof InsufficientCreditsError) throw new TRPCError({ code: "PRECONDITION_FAILED", message: error.message });
          console.error("[Projects] Failed to create version:", error);
          throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Ekki tókst að vista nýja útgáfu. Prófaðu aftur.", cause: error });
        }
      }),
    rollback: protectedProcedure
      .input(z.object({ projectId: z.coerce.number().int().positive(), versionId: z.coerce.number().int().positive() }))
      .mutation(async ({ ctx, input }) => {
        try {
          return await rollbackProjectVersion(ctx.user.openId, input.projectId, input.versionId);
        } catch (error) {
          console.error("[Projects] Failed to rollback version:", error);
          throw new TRPCError({ code: "NOT_FOUND", message: "Ekki tókst að endurheimta þessa útgáfu.", cause: error });
        }
      }),
    createDraft: protectedProcedure
      .input(z.object({
        prompt: promptInput,
        suggestion: z.string().trim().min(1, "Tillagan vantar.").max(12000),
        suggestionToken: z.string().min(32).max(4096),
        idempotencyKey: z.string().uuid(),
        name: z.string().trim().min(1).max(160).default("Nýtt verkefni"),
      }))
      .mutation(async ({ ctx, input }) => {
        if (!verifySuggestionToken(input.suggestionToken, ctx.user.openId, input.prompt, input.suggestion)) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "Tillagan er útrunnin eða ekki gild. Keyrðu bygginguna aftur.",
          });
        }

        try {
          return await createProjectDraft({
            ownerOpenId: ctx.user.openId,
            idempotencyKey: input.idempotencyKey,
            name: input.name,
            prompt: input.prompt,
            suggestion: input.suggestion,
          });
        } catch (error) {
          if (error instanceof InsufficientCreditsError) {
            throw new TRPCError({ code: "PRECONDITION_FAILED", message: error.message });
          }
          console.error("[Projects] Failed to create draft:", error);
          throw new TRPCError({
            code: "INTERNAL_SERVER_ERROR",
            message: `Ekki tókst að vista verkefnið. ${BUILD_COST} inneignir hafa ekki verið dregnar frá. Prófaðu aftur.`,
            cause: error,
          });
        }
      }),
  }),
});

export type AppRouter = typeof appRouter;
