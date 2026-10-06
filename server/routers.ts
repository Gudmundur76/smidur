import { COOKIE_NAME, DEFAULT_PROJECT_NAME } from "@shared/const";
import { appSpecSchema, isPlaceholderSpec } from "@shared/appSpec";
import { TRPCError } from "@trpc/server";
import { getSessionCookieOptions } from "./_core/cookies";
import { verifyNeonRequest } from "./_core/neonAuth";
import { notifyOwner } from "./_core/notification";
import { systemRouter } from "./_core/systemRouter";
import { adminProcedure, protectedProcedure, publicProcedure, router } from "./_core/trpc";
import { enforceAiRateLimit, generateBuildSuggestion, verifySuggestionToken } from "./ai";
import { architectAppSpec } from "./architect";
import { BUILD_COST, InsufficientCreditsError, acceptProjectInvite, archiveVisualAsset, bulkDeleteEntityRecords, createBetaFeedback, createEntityRecord, createProjectDraft, createProjectInvite, createProjectVersion, deleteEntityRecord, ensureProjectVersion, findProjectByIdempotencyKey, getProjectBuildSource, getAuthIdentityForUser, getCreditBalance, getProjectById, getPublishedProjectBySlug, linkNeonIdentity, listAuditEvents, listBetaFeedback, listEntityRecords, listProjectInvites, listProjectMembers, listProjectVersions, listProjects, listUsers, persistVisualAsset, publishProject, refundVisualAssetGeneration, removeProjectMember, resendProjectInvite, reserveVisualAssetGeneration, revokeProjectInvite, rollbackProjectVersion, setUserRole, unlinkNeonIdentity, unpublishProject, updateEntityRecord, updateProjectMemberRole } from "./db";
import { designPlanSchema, planDesign } from "./design";
import { FeedbackRateLimitError, buildFeedbackNotification, enforceFeedbackRateLimit, feedbackInputSchema } from "./feedback";
import { visualTemplateIdSchema } from "../shared/visualKit";
import { enforceVisualAssetRateLimit, generateVisualAsset } from "./visualKit";
import { z } from "zod";

const promptInput = z.string().trim().min(10, "Lýstu hugmyndinni aðeins nánar.").max(2000, "Lýsingin má vera að hámarki 2.000 stafir.");
/** Cheap pre-check so the App Architect (an LLM call) never runs for a user who cannot pay. The transaction re-checks atomically. */
async function assertCanAffordBuild(openId: string) {
  if (await getCreditBalance(openId) < BUILD_COST) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: `Þú þarft ${BUILD_COST} inneignir til að byggja síðurnar.` });
  }
}
const entityDataInput = z.record(z.string().max(64), z.union([z.string().max(2000), z.number().finite(), z.boolean(), z.null()])).refine(data => Object.keys(data).length <= 30, "Entity má hafa að hámarki 30 fields.");

export const appRouter = router({
  system: systemRouter,
  auth: router({
    me: publicProcedure.query(opts => opts.ctx.user),
    identity: protectedProcedure.query(({ ctx }) => getAuthIdentityForUser(ctx.user.openId, "neon")),
    unlinkNeon: protectedProcedure.mutation(async ({ ctx }) => {
      try {
        return await unlinkNeonIdentity(ctx.user.openId);
      } catch (error) {
        throw new TRPCError({ code: "BAD_REQUEST", message: error instanceof Error ? error.message : "Ekki tókst að aftengja Neon identity.", cause: error });
      }
    }),
    linkNeon: protectedProcedure.mutation(async ({ ctx }) => {
      const neonIdentity = await verifyNeonRequest(ctx.req);
      if (!neonIdentity) throw new TRPCError({ code: "BAD_REQUEST", message: "Skráðu þig fyrst inn í Neon Auth í sama browser session." });
      try {
        return await linkNeonIdentity({ actorOpenId: ctx.user.openId, ...neonIdentity });
      } catch (error) {
        throw new TRPCError({ code: "CONFLICT", message: error instanceof Error ? error.message : "Ekki tókst að tengja Neon identity.", cause: error });
      }
    }),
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

  feedback: router({
    submit: protectedProcedure
      .input(feedbackInputSchema)
      .mutation(async ({ ctx, input }) => {
        try {
          enforceFeedbackRateLimit(ctx.user.openId);
        } catch (error) {
          if (error instanceof FeedbackRateLimitError) throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: error.message });
          throw error;
        }
        let stored: Awaited<ReturnType<typeof createBetaFeedback>>;
        try {
          stored = await createBetaFeedback({ userOpenId: ctx.user.openId, ...input });
        } catch (error) {
          if (error instanceof Error && /access denied|not found/i.test(error.message)) {
            throw new TRPCError({ code: "FORBIDDEN", message: "Þú hefur ekki aðgang að þessu verkefni." });
          }
          console.error("[Feedback] Failed to store feedback:", error);
          throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Ekki tókst að vista ábendinguna. Prófaðu aftur.", cause: error });
        }
        let notified = false;
        try {
          notified = await notifyOwner(buildFeedbackNotification({ feedbackId: stored.id, ...input, userName: ctx.user.name, userEmail: ctx.user.email }));
        } catch (error) {
          console.warn("[Feedback] Owner notification failed:", error instanceof Error ? error.message : error);
        }
        return { id: stored.id, notified };
      }),
  }),

  visualAssets: router({
    archive: protectedProcedure
      .input(z.object({ projectId: z.coerce.number().int().positive(), assetId: z.string().regex(/^[a-z][a-z0-9-]{1,48}$/) }))
      .mutation(async ({ ctx, input }) => {
        try {
          await archiveVisualAsset({ ownerOpenId: ctx.user.openId, ...input });
          return { success: true as const };
        } catch (error) {
          throw new TRPCError({ code: "BAD_REQUEST", message: error instanceof Error ? error.message : "Ekki tókst að fela asset.", cause: error });
        }
      }),
    generate: protectedProcedure
      .input(z.object({ projectId: z.coerce.number().int().positive(), templateId: visualTemplateIdSchema, brief: z.string().trim().max(1200).optional() }))
      .mutation(async ({ ctx, input }) => {
        let reservation: Awaited<ReturnType<typeof reserveVisualAssetGeneration>> | undefined;
        try {
          enforceVisualAssetRateLimit(ctx.user.openId);
          reservation = await reserveVisualAssetGeneration({ ownerOpenId: ctx.user.openId, projectId: input.projectId });
          const asset = await generateVisualAsset({ projectName: reservation.projectName, projectPrompt: reservation.projectPrompt, spec: reservation.spec, templateId: input.templateId, brief: input.brief });
          await persistVisualAsset({ ownerOpenId: ctx.user.openId, projectId: input.projectId, versionId: reservation.versionId, asset });
          return asset;
        } catch (error) {
          if (reservation) await refundVisualAssetGeneration({ ownerOpenId: ctx.user.openId, projectId: input.projectId }).catch(() => undefined);
          if (error instanceof InsufficientCreditsError) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Þú þarft 8 inneignir til að búa til Visual Kit mynd." });
          if (error instanceof Error && error.message.includes("hámarki")) throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: error.message });
          console.error("[VisualKit] Generation failed:", error);
          throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Ekki tókst að búa til myndina. Inneignin var endurgreidd — prófaðu aftur.", cause: error });
        }
      }),
  }),

  audit: router({
    recent: protectedProcedure.input(z.object({ projectId: z.coerce.number().int().positive(), limit: z.coerce.number().int().min(1).max(100).default(30) })).query(async ({ ctx, input }) => {
      try { return await listAuditEvents(ctx.user.openId, input.projectId, input.limit); }
      catch (error) { throw new TRPCError({ code: "NOT_FOUND", message: "Ekki tókst að sækja activity log.", cause: error }); }
    }),
  }),

  collaborators: router({
    members: protectedProcedure.input(z.object({ projectId: z.coerce.number().int().positive() })).query(async ({ ctx, input }) => {
      try { return await listProjectMembers(ctx.user.openId, input.projectId); }
      catch (error) { throw new TRPCError({ code: "FORBIDDEN", message: "Þú hefur ekki aðgang að þessu verkefni.", cause: error }); }
    }),
    invites: protectedProcedure.input(z.object({ projectId: z.coerce.number().int().positive() })).query(async ({ ctx, input }) => {
      try { return await listProjectInvites(ctx.user.openId, input.projectId); }
      catch (error) { throw new TRPCError({ code: "FORBIDDEN", message: "Aðeins owner getur séð boð í verkefnið.", cause: error }); }
    }),
    createInvite: protectedProcedure.input(z.object({ projectId: z.coerce.number().int().positive(), email: z.string().trim().email().max(320), role: z.enum(["editor", "viewer"]) })).mutation(async ({ ctx, input }) => {
      try { return await createProjectInvite({ actorOpenId: ctx.user.openId, ...input }); }
      catch (error) { throw new TRPCError({ code: "BAD_REQUEST", message: error instanceof Error ? error.message : "Ekki tókst að búa til boð.", cause: error }); }
    }),
    revokeInvite: protectedProcedure.input(z.object({ projectId: z.coerce.number().int().positive(), inviteId: z.coerce.number().int().positive() })).mutation(async ({ ctx, input }) => {
      try { return await revokeProjectInvite({ actorOpenId: ctx.user.openId, ...input }); }
      catch (error) { throw new TRPCError({ code: "FORBIDDEN", message: error instanceof Error ? error.message : "Ekki tókst að afturkalla boðið.", cause: error }); }
    }),
    resendInvite: protectedProcedure.input(z.object({ projectId: z.coerce.number().int().positive(), inviteId: z.coerce.number().int().positive() })).mutation(async ({ ctx, input }) => {
      try { return await resendProjectInvite({ actorOpenId: ctx.user.openId, ...input }); }
      catch (error) { throw new TRPCError({ code: "BAD_REQUEST", message: error instanceof Error ? error.message : "Ekki tókst að senda boðið aftur.", cause: error }); }
    }),
    acceptInvite: protectedProcedure.input(z.object({ token: z.string().trim().min(32).max(128) })).mutation(async ({ ctx, input }) => {
      try { return await acceptProjectInvite({ actorOpenId: ctx.user.openId, actorEmail: ctx.user.email, ...input }); }
      catch (error) { throw new TRPCError({ code: "BAD_REQUEST", message: error instanceof Error ? error.message : "Ekki tókst að samþykkja boðið.", cause: error }); }
    }),
    updateRole: protectedProcedure.input(z.object({ projectId: z.coerce.number().int().positive(), memberOpenId: z.string().min(1).max(64), role: z.enum(["editor", "viewer"]) })).mutation(async ({ ctx, input }) => {
      try { return await updateProjectMemberRole({ actorOpenId: ctx.user.openId, ...input }); }
      catch (error) { throw new TRPCError({ code: "FORBIDDEN", message: error instanceof Error ? error.message : "Ekki tókst að uppfæra hlutverk.", cause: error }); }
    }),
    remove: protectedProcedure.input(z.object({ projectId: z.coerce.number().int().positive(), memberOpenId: z.string().min(1).max(64) })).mutation(async ({ ctx, input }) => {
      try { return await removeProjectMember({ actorOpenId: ctx.user.openId, ...input }); }
      catch (error) { throw new TRPCError({ code: "FORBIDDEN", message: error instanceof Error ? error.message : "Ekki tókst að fjarlægja collaborator.", cause: error }); }
    }),
  }),

  admin: router({
    users: adminProcedure.query(() => listUsers()),
    feedback: adminProcedure
      .input(z.object({ limit: z.coerce.number().int().min(1).max(100).default(50) }).optional())
      .query(({ input }) => listBetaFeedback(input?.limit ?? 50)),
    setRole: adminProcedure.input(z.object({ targetOpenId: z.string().min(1).max(64), role: z.enum(["user", "admin"]) })).mutation(async ({ ctx, input }) => {
      try { return await setUserRole({ actorOpenId: ctx.user.openId, ...input }); }
      catch (error) { throw new TRPCError({ code: "BAD_REQUEST", message: error instanceof Error ? error.message : "Ekki tókst að uppfæra hlutverk.", cause: error }); }
    }),
  }),

  entities: router({
    list: protectedProcedure.input(z.object({ projectId: z.coerce.number().int().positive(), entityId: z.string().regex(/^[a-z][a-z0-9-]{1,48}$/), page: z.coerce.number().int().positive().default(1), pageSize: z.coerce.number().int().min(5).max(50).default(10), search: z.string().trim().max(120).optional() })).query(async ({ ctx, input }) => {
      try { return await listEntityRecords(ctx.user.openId, input.projectId, input.entityId, input); }
      catch (error) { throw new TRPCError({ code: "NOT_FOUND", message: "Entity fannst ekki í þessu verkefni.", cause: error }); }
    }),
    create: protectedProcedure.input(z.object({ projectId: z.coerce.number().int().positive(), entityId: z.string().regex(/^[a-z][a-z0-9-]{1,48}$/), data: entityDataInput })).mutation(async ({ ctx, input }) => {
      try { return await createEntityRecord({ ownerOpenId: ctx.user.openId, ...input }); }
      catch (error) { throw new TRPCError({ code: "BAD_REQUEST", message: error instanceof Error ? error.message : "Ekki tókst að stofna færslu.", cause: error }); }
    }),
    update: protectedProcedure.input(z.object({ projectId: z.coerce.number().int().positive(), entityId: z.string().regex(/^[a-z][a-z0-9-]{1,48}$/), recordId: z.coerce.number().int().positive(), data: entityDataInput })).mutation(async ({ ctx, input }) => {
      try { return await updateEntityRecord({ ownerOpenId: ctx.user.openId, ...input }); }
      catch (error) { throw new TRPCError({ code: "BAD_REQUEST", message: error instanceof Error ? error.message : "Ekki tókst að uppfæra færslu.", cause: error }); }
    }),
    delete: protectedProcedure.input(z.object({ projectId: z.coerce.number().int().positive(), entityId: z.string().regex(/^[a-z][a-z0-9-]{1,48}$/), recordId: z.coerce.number().int().positive() })).mutation(async ({ ctx, input }) => {
      try { return await deleteEntityRecord({ ownerOpenId: ctx.user.openId, ...input }); }
      catch (error) { throw new TRPCError({ code: "NOT_FOUND", message: "Ekki tókst að eyða færslu.", cause: error }); }
    }),
    bulkDelete: protectedProcedure.input(z.object({ projectId: z.coerce.number().int().positive(), entityId: z.string().regex(/^[a-z][a-z0-9-]{1,48}$/), recordIds: z.array(z.coerce.number().int().positive()).min(1).max(100).refine(ids => new Set(ids).size === ids.length, "Sama færsla má ekki koma tvisvar.") })).mutation(async ({ ctx, input }) => {
      try { return await bulkDeleteEntityRecords({ ownerOpenId: ctx.user.openId, ...input }); }
      catch (error) { throw new TRPCError({ code: "BAD_REQUEST", message: "Ekki tókst að eyða völdum færslum.", cause: error }); }
    }),
  }),

  projects: router({
    list: protectedProcedure.query(({ ctx }) => listProjects(ctx.user.openId)),
    shared: publicProcedure.input(z.object({ slug: z.string().regex(/^[a-z0-9-]{3,80}$/) })).query(async ({ input }) => {
      const result = await getPublishedProjectBySlug(input.slug);
      if (!result) throw new TRPCError({ code: "NOT_FOUND", message: "Þetta published app fannst ekki." });
      return result;
    }),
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
        designPlan: designPlanSchema.optional(),
      }))
      .mutation(async ({ ctx, input }) => {
        if (!verifySuggestionToken(input.suggestionToken, ctx.user.openId, input.prompt, input.suggestion, Date.now(), JSON.stringify(input.designPlan ?? ""))) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Tillagan er útrunnin eða ekki gild. Keyrðu breytinguna aftur." });
        }
        const project = await getProjectById(ctx.user.openId, input.projectId);
        if (!project) throw new TRPCError({ code: "NOT_FOUND", message: "Verkefnið fannst ekki eða þú hefur ekki aðgang að því." });
        await assertCanAffordBuild(ctx.user.openId);
        enforceAiRateLimit(`build:${ctx.user.openId}`);
        const built = await architectAppSpec({ prompt: input.prompt, suggestion: input.suggestion, name: project.name, designPlan: input.designPlan });
        try {
          return await createProjectVersion({
            ownerOpenId: ctx.user.openId,
            projectId: input.projectId,
            prompt: input.prompt,
            suggestion: input.suggestion,
            spec: built.spec,
            renameTo: project.name === DEFAULT_PROJECT_NAME ? built.spec.name : undefined,
          });
        } catch (error) {
          if (error instanceof InsufficientCreditsError) throw new TRPCError({ code: "PRECONDITION_FAILED", message: error.message });
          console.error("[Projects] Failed to create version:", error);
          throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Ekki tókst að vista nýja útgáfu. Prófaðu aftur.", cause: error });
        }
      }),
    publish: protectedProcedure.input(z.object({ projectId: z.coerce.number().int().positive() })).mutation(async ({ ctx, input }) => {
      try { return await publishProject(ctx.user.openId, input.projectId); }
      catch (error) { throw new TRPCError({ code: "FORBIDDEN", message: error instanceof Error ? error.message : "Ekki tókst að birta project.", cause: error }); }
    }),
    unpublish: protectedProcedure.input(z.object({ projectId: z.coerce.number().int().positive() })).mutation(async ({ ctx, input }) => {
      try { return await unpublishProject(ctx.user.openId, input.projectId); }
      catch (error) { throw new TRPCError({ code: "FORBIDDEN", message: error instanceof Error ? error.message : "Ekki tókst að taka project úr birtingu.", cause: error }); }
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
    /**
     * Rebuilds pages from a stored version's prompt + suggestion (trusted server data, no client content).
     * Free for placeholder versions saved before the App Architect existed; otherwise a normal build.
     */
    rebuild: protectedProcedure
      .input(z.object({ projectId: z.coerce.number().int().positive(), versionId: z.coerce.number().int().positive().optional() }))
      .mutation(async ({ ctx, input }) => {
        let source: Awaited<ReturnType<typeof getProjectBuildSource>>;
        try {
          source = await getProjectBuildSource(ctx.user.openId, input.projectId, input.versionId);
        } catch (error) {
          throw new TRPCError({ code: "FORBIDDEN", message: "Þú hefur ekki aðgang til að endurbyggja þetta verkefni.", cause: error });
        }
        const stored = appSpecSchema.safeParse(source.version.spec);
        const free = !stored.success || isPlaceholderSpec(stored.data);
        if (!free) await assertCanAffordBuild(ctx.user.openId);
        enforceAiRateLimit(`build:${ctx.user.openId}`);
        const plan = planDesign(source.version.prompt, source.version.suggestion);
        const designPlan = stored.success ? { ...plan, themeId: stored.data.theme.themeId } : plan;
        const built = await architectAppSpec({ prompt: source.version.prompt, suggestion: source.version.suggestion, name: source.project.name, designPlan });
        try {
          const version = await createProjectVersion({
            ownerOpenId: ctx.user.openId,
            projectId: input.projectId,
            prompt: source.version.prompt,
            suggestion: source.version.suggestion,
            spec: built.spec,
            chargeCredits: !free,
            renameTo: source.project.name === DEFAULT_PROJECT_NAME ? built.spec.name : undefined,
          });
          return { version, charged: !free, source: built.source };
        } catch (error) {
          if (error instanceof InsufficientCreditsError) throw new TRPCError({ code: "PRECONDITION_FAILED", message: error.message });
          console.error("[Projects] Failed to rebuild version:", error);
          throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Ekki tókst að byggja síðurnar. Engar inneignir voru dregnar frá.", cause: error });
        }
      }),
    createDraft: protectedProcedure
      .input(z.object({
        prompt: promptInput,
        suggestion: z.string().trim().min(1, "Tillagan vantar.").max(12000),
        suggestionToken: z.string().min(32).max(4096),
        idempotencyKey: z.string().uuid(),
        name: z.string().trim().min(1).max(160).default("Nýtt verkefni"),
        designPlan: designPlanSchema.optional(),
      }))
      .mutation(async ({ ctx, input }) => {
        if (!verifySuggestionToken(input.suggestionToken, ctx.user.openId, input.prompt, input.suggestion, Date.now(), JSON.stringify(input.designPlan ?? ""))) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "Tillagan er útrunnin eða ekki gild. Keyrðu bygginguna aftur.",
          });
        }

        // A retried save returns the stored draft without re-running the architect.
        const existing = await findProjectByIdempotencyKey(ctx.user.openId, input.idempotencyKey);
        if (existing) return existing;
        await assertCanAffordBuild(ctx.user.openId);
        enforceAiRateLimit(`build:${ctx.user.openId}`);
        const built = await architectAppSpec({ prompt: input.prompt, suggestion: input.suggestion, name: input.name, designPlan: input.designPlan });

        try {
          return await createProjectDraft({
            ownerOpenId: ctx.user.openId,
            idempotencyKey: input.idempotencyKey,
            name: built.spec.name,
            prompt: input.prompt,
            suggestion: input.suggestion,
            spec: built.spec,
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
