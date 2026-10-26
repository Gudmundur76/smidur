import { paymentsRouter } from "./payments/router";
import { studioEconomics } from "./telegramStudio";
import { withAnimatedCharacters } from "./animatedSprites";
import { encodeSelectionRequest, normalizeSelection } from "../shared/elementSelection";
import { ensureGameListing, parseStoredListing } from "./gameListing";
import { clearPublishedPageCache, isPlaceholderProjectName } from "./publishedPages";
import { and, eq } from "drizzle-orm";
import { projects, projectVersions } from "../drizzle/schema";
import { getDb, requireProjectAccess } from "./db";
import { getMcpUsage } from "./mcp/projectMcp";
import { eligibleEntities } from "./mcp/siteMcp";
import { PROJECT_MCP_TOOLS, SITE_MCP_TOOLS, WRITE_MCP_TOOLS, resolveMcpSettings, type ProjectMcpToolId } from "../shared/projectMcp";
const availableMcpTools = (listing: unknown): ProjectMcpToolId[] => (listing ? PROJECT_MCP_TOOLS : SITE_MCP_TOOLS).map(t => t.id);
import { pingIndexNow, sharePageUrl } from "./indexNow";
import { GAME_LOOKS, withGameLook } from "../shared/gameArt";
import { listAppUsersForOwner, updateAppUserForOwner } from "./appRoutes";
import { COOKIE_NAME, DEFAULT_PROJECT_NAME } from "@shared/const";
import { appSpecSchema, isPlaceholderSpec } from "@shared/appSpec";
import { TRPCError } from "@trpc/server";
import { getSessionCookieOptions } from "./_core/cookies";
import { verifyNeonRequest } from "./_core/neonAuth";
import { notifyOwner } from "./_core/notification";
import { systemRouter } from "./_core/systemRouter";
import { createPromoCode, listPromoCodes, setPromoActive } from "./promoCodes";
import { adminProcedure, protectedProcedure, publicProcedure, router } from "./_core/trpc";
import { loadEconomicsReport } from "./economics";
import { enforceAiRateLimit, generateBuildSuggestion, verifySuggestionToken, reviewGameVisual, reviewSiteVisual } from "./ai";
import { architectAppSpec } from "./architect";
import { StaleBaseVersionError, VisualRequestReplayError, findVisualAsset, createStartedProject, changePublicSlug, getOwnedSiteImport, getProjectDesignSource, setProjectDesign, listProjectBuildHistory, BUILD_COST, VISUAL_ASSET_COST, MAX_ADMIN_GRANT, grantCredits, listCreditAccounts, BuildInProgressError, BuildLimitError, InsufficientCreditsError, createPublicEntityRecord, getLatestProjectBuild, getProjectCodeFiles, getProjectCodeVersion, startProjectBuild, acceptProjectInvite, archiveVisualAsset, bulkDeleteEntityRecords, createBetaFeedback, createEntityRecord, createProjectDraft, createProjectInvite, createProjectVersion, deleteEntityRecord, ensureProjectVersion, findProjectByIdempotencyKey, getProjectBuildSource, getAuthIdentityForUser, getCreditBalance, getProjectById, getPublishedProjectBySlug, linkNeonIdentity, listAuditEvents, listBetaFeedback, listEntityRecords, listProjectInvites, listProjectMembers, listProjectVersions, listProjects, listUsers, persistVisualAsset, publishProject, recordAiUsageEvents, refundVisualAssetGeneration, removeProjectMember, resendProjectInvite, reserveVisualAssetGeneration, revokeProjectInvite, rollbackProjectVersion, getBuildCandidate, adoptBuildCandidate, CandidateStaleError, setUserRole, unlinkNeonIdentity, unpublishProject, updateEntityRecord, updateProjectMemberRole , listPublicEntityRecordsByProject, listPublicEntityRecordsBySlug } from "./db";
import { designPlanSchema, planDesign } from "./design";
import { FeedbackRateLimitError, buildFeedbackNotification, enforceFeedbackRateLimit, feedbackInputSchema } from "./feedback";
import { visualTemplateIdSchema } from "../shared/visualKit";
import { designSkillIdSchema, designToDesignMd, resolveDesign, visualUsageSchema } from "../shared/designSkills";
import { DESIGN_MD_MAX_CHARS, DesignMdError, enforceDesignImportRateLimit, parseDesignMd } from "./designMd";
import { enforceArtDirectionRateLimit, generateArtDirections, normalizeArtDirection, toArtDirectionError } from "./artDirector";
import { getCommonsPhoto, importCommonsPhoto, searchCommonsPhotos } from "./commonsPhotos";
import { enforceVisualAssetRateLimit, generateVisualAsset, visualAssetIdFor, withVisualDeadline } from "./visualKit";
import { buildRuntimeFixRequest, buildVisualFixRequest } from "./codegen/generate";
import { enqueueCodeBuild } from "./codegen/worker";
import { DeployNotConnectedError, DeployRateLimitError, NoExportError, attachCustomDomain, connectDeployToken, deployProjectToNetlify, disconnectDeploy, refreshDeployState } from "./deploy/service";
import { ManualSaveRateLimitError, enforceManualSaveRateLimit, manualSaveInputSchema, saveManualCode } from "./codegen/manualSave";
import { emptyProgress, sanitizeProgress, startImageCount, startVisualLabel } from "./codegen/progress";
import { PublicReadRateLimitError, enforcePublicReadRateLimit, PublicSubmitRateLimitError, enforcePublicSubmitRateLimit, publicSubmitInputSchema, visitorKey } from "./publicSubmit";
import { BillingUnavailableError, CheckoutRateLimitError, InvalidReturnOriginError, PurchaseNotFoundError, UnknownPackError, confirmCheckoutForUser, createCreditCheckout, enforceCheckoutRateLimit, isBillingConfigured, listCreditPurchases, stripeMode, stripePublishableKey } from "./billing";
import { PAYPAL_ORDER_ID_PATTERN, confirmPaypalForUser, createPaypalCreditOrder, isPaypalUsable, paypalEnvironment, paypalPublicClientId } from "./paypal";
import { CREDIT_PACKS, CREDIT_PACK_IDS } from "../shared/creditPacks";
import { MODEL_CHOICE_IDS, PREMIUM_SURCHARGE_CREDITS, creditsForChoice, isPremiumChoice, type ModelChoiceId } from "../shared/aiModels";
import { ModelChoiceUnavailableError, assertModelChoiceAvailable, listModelChoices } from "./codegen/modelChoice";
import { marketingRouter } from "./marketing/router";
import { socialRouter } from "./social/router";
import { assetPipelineRouter } from "./assetPipelineRouter";
import { githubRouter } from "./github/router";
import { whiteLabelRouter, assertTenantEngine } from "./whiteLabel/router";
import { toPublicTenant } from "./whiteLabel/store";
import { apiTokensRouter } from "./mcp/router";
import { InsightsAccessError, loadProjectInsights, recordPublicView } from "./insights";
import { INSIGHTS_PERIODS } from "../shared/insights";
import { creditShortfallError } from "./creditShortfall";
import { SiteImportLimitError, inspectSiteForUser, siteImportErrorMessage } from "./siteImport/service";
import { selectImportImages } from "./siteImport/images";
import { BetaCodeInvalidError, hasBetaAccess, redeemBetaCode } from "./betaSignup";
import { siteSnapshotSchema } from "./siteImport/types";
import { SITE_IMPORT_URL_MAX } from "../shared/siteImport";
import { DEFAULT_LOCALE, DEFAULT_MARKET, localeSchema, marketSchema } from "../shared/locales";
import { z } from "zod";

async function mcpEligibleEntities(db: NonNullable<Awaited<ReturnType<typeof getDb>>>, project: { id: number; publishedVersion: number | null }) {
  if (!project.publishedVersion) return [];
  const [ver] = await db.select({ spec: projectVersions.spec }).from(projectVersions).where(and(eq(projectVersions.projectId, project.id), eq(projectVersions.version, project.publishedVersion))).limit(1);
  const parsed = appSpecSchema.safeParse(ver?.spec);
  return parsed.success ? eligibleEntities(parsed.data) : [];
}

/** Every collection of the published app (id, labels, access rule) — candidates for owner-approved AI writes. */
async function mcpAllEntities(db: NonNullable<Awaited<ReturnType<typeof getDb>>>, project: { id: number; publishedVersion: number | null }) {
  if (!project.publishedVersion) return [];
  const [ver] = await db.select({ spec: projectVersions.spec }).from(projectVersions).where(and(eq(projectVersions.projectId, project.id), eq(projectVersions.version, project.publishedVersion))).limit(1);
  const parsed = appSpecSchema.safeParse(ver?.spec);
  return parsed.success ? parsed.data.entities.map(e => ({ id: e.id, label: e.label, pluralLabel: e.pluralLabel, access: e.access ?? "legacy" })) : [];
}

const promptInput = z.string().trim().min(10, "Lýstu hugmyndinni aðeins nánar.").max(2000, "Lýsingin má vera að hámarki 2.000 stafir.");
/** Cheap pre-check so the App Architect (an LLM call) never runs for a user who cannot pay. The transaction re-checks atomically. */
async function assertCanAffordBuild(openId: string, credits: number = BUILD_COST) {
  if (await getCreditBalance(openId) < credits) {
    throw creditShortfallError(credits, "smíði síðnanna");
  }
}
const modelChoiceInput = z.enum(MODEL_CHOICE_IDS).optional();
/** Validates that the chosen model can run right now (OpenRouter models need the server key). */
function requireModelChoice(choice: ModelChoiceId | undefined): ModelChoiceId {
  const id = choice ?? "auto";
  try {
    assertModelChoiceAvailable(id);
  } catch (error) {
    if (error instanceof ModelChoiceUnavailableError) throw new TRPCError({ code: "BAD_REQUEST", message: error.message });
    throw error;
  }
  return id;
}
/** Maps build-start failures to user-facing tRPC errors (no internal details leak). */
function toBuildError(error: unknown, credits: number = BUILD_COST): TRPCError {
  if (error instanceof TRPCError) return error;
  if (error instanceof InsufficientCreditsError) return creditShortfallError(credits, "kóðasmíð");
  if (error instanceof BuildInProgressError) return new TRPCError({ code: "CONFLICT", message: error.message });
  if (error instanceof BuildLimitError) return new TRPCError({ code: "PRECONDITION_FAILED", message: error.message });
  if (error instanceof Error && (error.message === "Project not found" || error.message === "Project access denied")) {
    return new TRPCError({ code: "FORBIDDEN", message: "Þú hefur ekki aðgang til að byggja þetta verkefni." });
  }
  console.error("[Codegen] Failed to start build:", error);
  return new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Ekki tókst að hefja byggingu. Engar inneignir voru dregnar frá.", cause: error });
}
function toSaveError(error: unknown): TRPCError {
  if (error instanceof TRPCError) return error;
  if (error instanceof ManualSaveRateLimitError) return new TRPCError({ code: "TOO_MANY_REQUESTS", message: error.message });
  if (error instanceof StaleBaseVersionError || error instanceof BuildInProgressError) return new TRPCError({ code: "CONFLICT", message: error.message });
  if (error instanceof BuildLimitError) return new TRPCError({ code: "PRECONDITION_FAILED", message: error.message });
  if (error instanceof Error && (error.message === "Project not found" || error.message === "Project access denied")) {
    return new TRPCError({ code: "FORBIDDEN", message: "Þú hefur ekki aðgang til að breyta kóða þessa verkefnis." });
  }
  console.error("[Codegen] Manual save failed:", error);
  return new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Ekki tókst að vista kóðann. Reyndu aftur.", cause: error });
}
function toDesignError(error: unknown): TRPCError {
  if (error instanceof TRPCError) return error;
  if (error instanceof DesignMdError) return new TRPCError({ code: "BAD_REQUEST", message: error.message });
  if (error instanceof BuildInProgressError) return new TRPCError({ code: "CONFLICT", message: "Smíði er í gangi. Bíddu þar til henni lýkur áður en þú skiptir um hönnun." });
  if (error instanceof Error && error.message === "Project access denied") return new TRPCError({ code: "FORBIDDEN", message: "Aðeins eigendur og ritstjórar geta breytt hönnun verkefnisins." });
  if (error instanceof Error && error.message.includes("hámarki")) return new TRPCError({ code: "TOO_MANY_REQUESTS", message: error.message });
  return toAccessError(error);
}
function toAccessError(error: unknown): TRPCError {
  if (error instanceof Error && (error.message === "Project not found" || error.message === "Project access denied")) {
    return new TRPCError({ code: "NOT_FOUND", message: "Verkefnið fannst ekki eða þú hefur ekki aðgang að því." });
  }
  console.error("[Codegen] Query failed:", error);
  return new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Ekki tókst að sækja kóðann.", cause: error });
}
/** Maps billing failures to buyer-facing Icelandic tRPC errors; Stripe internals never leak. */
function toBillingError(error: unknown): TRPCError {
  if (error instanceof TRPCError) return error;
  if (error instanceof CheckoutRateLimitError) return new TRPCError({ code: "TOO_MANY_REQUESTS", message: error.message });
  if (error instanceof UnknownPackError || error instanceof InvalidReturnOriginError) return new TRPCError({ code: "BAD_REQUEST", message: error.message });
  if (error instanceof PurchaseNotFoundError) return new TRPCError({ code: "NOT_FOUND", message: error.message });
  if (error instanceof BillingUnavailableError) return new TRPCError({ code: "PRECONDITION_FAILED", message: error.message });
  console.error("[Billing] Request failed:", error instanceof Error ? error.message : error);
  return new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Ekki tókst að opna greiðslusíðuna. Engin upphæð var gjaldfærð — reyndu aftur.", cause: error });
}
const projectIdInput = z.coerce.number().int().positive();
const entityDataInput = z.record(z.string().max(64), z.union([z.string().max(2000), z.number().finite(), z.boolean(), z.null()])).refine(data => Object.keys(data).length <= 30, "Entity má hafa að hámarki 30 fields.");


const deployRouter = router({
  /** Connects the user's own Netlify deploy token (validated and stored sealed). */
  connect: protectedProcedure.input(z.object({ token: z.string().trim().min(16).max(300) })).mutation(async ({ ctx, input }) => {
    const result = await connectDeployToken({ ownerOpenId: ctx.user.openId, token: input.token });
    if (!result.ok) throw new TRPCError({ code: "BAD_REQUEST", message: result.error });
    return { ok: true as const, accountName: result.accountName };
  }),
  disconnect: protectedProcedure.mutation(async ({ ctx }) => disconnectDeploy(ctx.user.openId)),
  /** Deploys the current compiled code version as a static site on Netlify. */
  netlify: protectedProcedure.input(z.object({ projectId: projectIdInput })).mutation(async ({ ctx, input }) => {
    try {
      return await deployProjectToNetlify({ ownerOpenId: ctx.user.openId, projectId: input.projectId });
    } catch (error) {
      if (error instanceof DeployRateLimitError) throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: error.message });
      if (error instanceof NoExportError) throw new TRPCError({ code: "BAD_REQUEST", message: error.message });
      if (error instanceof DeployNotConnectedError) throw new TRPCError({ code: "BAD_REQUEST", message: error.message });
      throw toAccessError(error);
    }
  }),
  /** Latest deploy state from Netlify (single cheap GET). */
  status: protectedProcedure.input(z.object({ projectId: projectIdInput })).query(async ({ ctx, input }) => {
    try {
      return await refreshDeployState({ ownerOpenId: ctx.user.openId, projectId: input.projectId });
    } catch (error) {
      if (error instanceof DeployNotConnectedError) return { ok: false as const, error: "Netlify reikningur er ekki tengdur." };
      throw toAccessError(error);
    }
  }),
  /** Attaches the user's own domain (DNS pointed by the user). */
  domain: protectedProcedure.input(z.object({ projectId: projectIdInput, domain: z.string().trim().min(4).max(253) })).mutation(async ({ ctx, input }) => {
    const result = await attachCustomDomain({ ownerOpenId: ctx.user.openId, projectId: input.projectId, domain: input.domain });
    if (!result.ok) throw new TRPCError({ code: "BAD_REQUEST", message: result.error });
    return result;
  }),
});
export const appRouter = router({
  beta: router({
    checkAccess: protectedProcedure.query(({ ctx }) => hasBetaAccess(ctx.user.openId)),
    redeem: protectedProcedure
      .input(z.object({ code: z.string().trim().min(6).max(24) }))
      .mutation(async ({ ctx, input }) => {
        try {
          return { ok: true, ...(await redeemBetaCode(ctx.user.openId, input.code)) };
        } catch (error) {
          if (error instanceof BetaCodeInvalidError) return { ok: false, error: error.message };
          throw error;
        }
      }),
  }),

  marketing: marketingRouter,
  social: socialRouter,
  assets: assetPipelineRouter,
  github: githubRouter,
  apiTokens: apiTokensRouter,
  whiteLabel: whiteLabelRouter,
  payments: paymentsRouter,
  deploy: deployRouter,
  system: systemRouter,
  auth: router({
    me: publicProcedure.query(opts => opts.ctx.user),
    // React Query rejects `undefined`: a user without a linked Neon identity gets `null`.
    identity: protectedProcedure.query(async ({ ctx }) => (await getAuthIdentityForUser(ctx.user.openId, "neon")) ?? null),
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
    /** Code generation models the user can pick, with price in credits and current availability. */
    modelChoices: publicProcedure.query(() => listModelChoices()),
    suggest: protectedProcedure
      .input(z.object({ prompt: promptInput }))
      .mutation(({ ctx, input }) => {
        enforceAiRateLimit(ctx.user.openId);
        return generateBuildSuggestion(input.prompt, ctx.user.openId, {});
      }),
  }),

  credits: router({
    balance: protectedProcedure.query(({ ctx }) => getCreditBalance(ctx.user.openId)),
  }),
  billing: router({
    packs: publicProcedure.query(async () => {
      return {
        configured: isBillingConfigured(),
        stripe: isBillingConfigured(),
        stripeTest: stripeMode() === "test",
        stripePublishableKey: stripePublishableKey(),
        // Phase 121: PayPal is retired for new purchases; only historic orders are still reconciled.
        paypal: false,
        packs: CREDIT_PACKS,
      };
    }),
    paypalCheckout: protectedProcedure
      .input(z.object({ packId: z.enum(CREDIT_PACK_IDS), returnOrigin: z.string().trim().url().max(300), embedded: z.boolean().optional() }))
      .mutation(async ({ ctx, input }) => {
        if (ctx.tenant) throw new TRPCError({ code: "FORBIDDEN", message: "Use this builder's own credit packs." });
        try {
          enforceCheckoutRateLimit(ctx.user.openId);
          return await createPaypalCreditOrder({ user: { openId: ctx.user.openId, email: ctx.user.email, name: ctx.user.name }, packId: input.packId, returnOrigin: input.returnOrigin, embedded: input.embedded, originContext: { requestOrigin: ctx.req.headers.origin ?? null } });
        } catch (error) {
          throw toBillingError(error);
        }
      }),
    paypalConfirm: protectedProcedure
      .input(z.object({ orderId: z.string().trim().regex(PAYPAL_ORDER_ID_PATTERN, "Ógilt auðkenni greiðslu.") }))
      .mutation(async ({ ctx, input }) => {
        try {
          return await confirmPaypalForUser(ctx.user.openId, input.orderId);
        } catch (error) {
          throw toBillingError(error);
        }
      }),
    checkout: protectedProcedure
      .input(z.object({ packId: z.enum(CREDIT_PACK_IDS), returnOrigin: z.string().trim().url().max(300), embedded: z.boolean().optional(), currency: z.enum(["isk", "usd"]).optional() }))
      .mutation(async ({ ctx, input }) => {
        if (ctx.tenant) throw new TRPCError({ code: "FORBIDDEN", message: "Use this builder's own credit packs." });
        try {
          enforceCheckoutRateLimit(ctx.user.openId);
          return await createCreditCheckout({ user: { openId: ctx.user.openId, email: ctx.user.email, name: ctx.user.name }, packId: input.packId, returnOrigin: input.returnOrigin, embedded: input.embedded, currency: input.currency, originContext: { requestOrigin: ctx.req.headers.origin ?? null } });
        } catch (error) {
          throw toBillingError(error);
        }
      }),
    confirm: protectedProcedure
      .input(z.object({ sessionId: z.string().trim().regex(/^cs_[A-Za-z0-9_]{8,250}$/, "Ógilt auðkenni greiðslu.") }))
      .mutation(async ({ ctx, input }) => {
        try {
          return await confirmCheckoutForUser(ctx.user.openId, input.sessionId);
        } catch (error) {
          throw toBillingError(error);
        }
      }),
    purchases: protectedProcedure.query(async ({ ctx }) => {
      try {
        return await listCreditPurchases(ctx.user.openId);
      } catch (error) {
        throw toBillingError(error);
      }
    }),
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
    /** Free Wikimedia Commons photo search (licence-filtered). */
    searchPhotos: protectedProcedure
      .input(z.object({ query: z.string().trim().min(2).max(120) }))
      .query(async ({ ctx, input }) => {
        try {
          enforceVisualAssetRateLimit(`commons:${ctx.user.openId}`);
          const photos = await searchCommonsPhotos(input.query);
          return photos.map(photo => ({ title: photo.title, thumbUrl: photo.thumbUrl, width: photo.width, height: photo.height, description: photo.description, credit: photo.credit }));
        } catch (error) {
          throw new TRPCError({ code: "BAD_REQUEST", message: error instanceof Error ? error.message : "Leit að ljósmyndum mistókst.", cause: error });
        }
      }),
    /** Copies one Commons photo into the project's Visual Kit (looked up again by title server-side). */
    addPhoto: protectedProcedure
      .input(z.object({ projectId: z.coerce.number().int().positive(), title: z.string().min(8).max(220), usage: z.enum(["hero", "atmosphere", "detail"]).optional() }))
      .mutation(async ({ ctx, input }) => {
        try {
          enforceVisualAssetRateLimit(`commons:${ctx.user.openId}`);
          const photo = await getCommonsPhoto(input.title);
          if (!photo) throw new Error("Myndin fannst ekki eða leyfi hennar leyfir ekki notkun.");
          const asset = await importCommonsPhoto(photo, { projectId: input.projectId, usage: input.usage });
          await persistVisualAsset({ ownerOpenId: ctx.user.openId, projectId: input.projectId, asset });
          return asset;
        } catch (error) {
          throw new TRPCError({ code: "BAD_REQUEST", message: error instanceof Error ? error.message : "Ekki tókst að bæta myndinni við.", cause: error });
        }
      }),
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
      .input(z.object({
        projectId: z.coerce.number().int().positive(),
        templateId: visualTemplateIdSchema.optional(),
        /** Phase 31: recipe of the project's design skill (hero/atmosphere/detail/social). */
        recipeId: visualUsageSchema.optional(),
        brief: z.string().trim().max(1200).optional(),
        /** One key per click: a replay never charges twice and returns the same image. */
        requestId: z.string().uuid(),
      }).refine(value => Boolean(value.templateId || value.recipeId), { message: "Veldu sniðmát eða uppskrift." }))
      .mutation(async ({ ctx, input }) => {
        let reservation: Awaited<ReturnType<typeof reserveVisualAssetGeneration>> | undefined;
        const requestKey = `req:${input.requestId}`;
        const assetId = visualAssetIdFor(input.projectId, requestKey);
        try {
          enforceVisualAssetRateLimit(ctx.user.openId);
          const reserved = await reserveVisualAssetGeneration({ ownerOpenId: ctx.user.openId, projectId: input.projectId, requestKey });
          reservation = reserved;
          const generated = await withVisualDeadline(signal => generateVisualAsset({ signal, projectName: reserved.projectName, projectPrompt: reserved.projectPrompt, spec: reserved.spec, templateId: input.templateId, recipeId: input.recipeId, brief: input.brief, assetId }));
          await recordAiUsageEvents([{
            ownerOpenId: ctx.user.openId,
            projectId: input.projectId,
            category: "visual",
            provider: generated.usage.provider,
            model: generated.usage.model,
            promptTokens: 0,
            completionTokens: 0,
            costMicroUsd: generated.usage.costUsd === null ? null : Math.round(generated.usage.costUsd * 1_000_000),
            estimated: generated.usage.costUsd === null,
            durationMs: generated.usage.ms,
          }]).catch(usageError => console.warn("[VisualKit] Could not record AI usage", usageError instanceof Error ? usageError.message : usageError));
          const asset = generated.asset;
          await persistVisualAsset({ ownerOpenId: ctx.user.openId, projectId: input.projectId, asset });
          return asset;
        } catch (error) {
          if (error instanceof VisualRequestReplayError) {
            const existing = await findVisualAsset({ ownerOpenId: ctx.user.openId, projectId: input.projectId, assetId }).catch(() => null);
            if (existing) return existing;
            throw new TRPCError({ code: "CONFLICT", message: error.message });
          }
          if (reservation) await refundVisualAssetGeneration({ ownerOpenId: ctx.user.openId, projectId: input.projectId, requestKey }).catch(() => undefined);
          if (error instanceof InsufficientCreditsError) throw creditShortfallError(VISUAL_ASSET_COST, "Visual Kit mynd");
          if (error instanceof Error && error.message.includes("hámarki")) throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: error.message });
          console.error("[VisualKit] Generation failed:", error);
          throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Ekki tókst að búa til myndina. Inneignin var endurgreidd — prófaðu aftur.", cause: error });
        }
      }),
  }),

  insights: router({
    /** Project insights (Innsýn): visits, submissions, conversion, builds, credits and activity. Any project member may read it. */
    project: protectedProcedure
      .input(z.object({ projectId: z.number().int().positive(), days: z.union([z.literal(INSIGHTS_PERIODS[0]), z.literal(INSIGHTS_PERIODS[1]), z.literal(INSIGHTS_PERIODS[2])]) }))
      .query(async ({ ctx, input }) => {
        try {
          return await loadProjectInsights(ctx.user.openId, input.projectId, input.days);
        } catch (error) {
          if (error instanceof InsightsAccessError) throw new TRPCError({ code: "NOT_FOUND", message: error.message });
          console.error("[Insights] Failed to load project insights", error);
          throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Ekki tókst að sækja innsýn. Reyndu aftur eftir smá stund.", cause: error });
        }
      }),
  }),
  /** Phase 69: end users of the project's generated app (auth accounts) — owner/editor only. */
  appUsers: router({
    list: protectedProcedure.input(z.object({ projectId: z.number().int().positive() })).query(async ({ ctx, input }) => {
      try {
        return await listAppUsersForOwner(ctx.user.openId, input.projectId);
      } catch (error) {
        if (error instanceof Error && /access denied|not found/i.test(error.message)) throw new TRPCError({ code: "NOT_FOUND", message: "Verkefnið fannst ekki." });
        throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Ekki tókst að sækja notendur appsins.", cause: error });
      }
    }),
    update: protectedProcedure
      .input(z.object({ projectId: z.number().int().positive(), userId: z.number().int().positive(), role: z.enum(["member", "staff", "admin"]).optional(), disabled: z.boolean().optional() }))
      .mutation(async ({ ctx, input }) => {
        try {
          return await updateAppUserForOwner(ctx.user.openId, input);
        } catch (error) {
          if (error instanceof Error && /access denied|not found|fannst ekki/i.test(error.message)) throw new TRPCError({ code: "NOT_FOUND", message: error.message.includes("fannst") ? error.message : "Verkefnið fannst ekki." });
          throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Ekki tókst að uppfæra notandann.", cause: error });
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
    creditAccounts: adminProcedure.query(() => listCreditAccounts()),
    promoList: adminProcedure.query(async () => {
      try { return await listPromoCodes(); }
      catch (error) { throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: error instanceof Error ? error.message : "Could not load promo codes." }); }
    }),
    promoCreate: adminProcedure
      .input(z.object({ code: z.string().max(40), percentOff: z.number().int().min(1).max(100), maxRedemptions: z.number().int().min(1).max(100000).nullable().optional(), expiresAt: z.number().int().nullable().optional(), firstTimeOnly: z.boolean().optional() }))
      .mutation(async ({ input }) => {
        try { return await createPromoCode(input); }
        catch (error) { throw new TRPCError({ code: "BAD_REQUEST", message: error instanceof Error ? error.message.slice(0, 200) : "Could not create code." }); }
      }),
    promoSetActive: adminProcedure
      .input(z.object({ id: z.string().regex(/^promo_[A-Za-z0-9]{6,60}$/), active: z.boolean() }))
      .mutation(async ({ input }) => {
        try { return await setPromoActive(input.id, input.active); }
        catch (error) { throw new TRPCError({ code: "BAD_REQUEST", message: error instanceof Error ? error.message.slice(0, 200) : "Could not update code." }); }
      }),
    grantCredits: adminProcedure
      .input(z.object({ targetOpenId: z.string().min(1).max(64), amount: z.number().int().min(1).max(MAX_ADMIN_GRANT), requestId: z.string().uuid() }))
      .mutation(async ({ ctx, input }) => {
        try { return await grantCredits({ actorOpenId: ctx.user.openId, ...input }); }
        catch (error) {
          if (error instanceof Error && error.message === "User not found") throw new TRPCError({ code: "NOT_FOUND", message: "Notandinn fannst ekki." });
          console.error("[Admin] Credit grant failed:", error instanceof Error ? error.message : error);
          throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Ekki tókst að bæta við inneign. Ekkert var skráð." });
        }
      }),
    economics: adminProcedure
      .input(z.object({ days: z.union([z.literal(7), z.literal(30), z.literal(90)]).default(30) }).optional())
      .query(async ({ input }) => {
        try { return await loadEconomicsReport({ days: input?.days ?? 30 }); }
        catch (error) { throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Ekki tókst að sækja kostnaðaryfirlit.", cause: error }); }
      }),
    /** Phase 108: Telegram Game Studio — Stars revenue vs AI cost of Telegram users' builds. */
    telegramStudio: adminProcedure
      .input(z.object({ days: z.union([z.literal(7), z.literal(30), z.literal(90)]).default(30) }).optional())
      .query(async ({ input }) => {
        try { return await studioEconomics(input?.days ?? 30); }
        catch (error) { throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Ekki tókst að sækja Telegram-yfirlit.", cause: error }); }
      }),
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
    /** Phase 43: public read for in-app leaderboards (visitor-submitted data, spec-declared fields only). */
    publicList: publicProcedure
      .input(z.object({
        projectId: z.coerce.number().int().positive().optional(),
        slug: z.string().regex(/^[a-z0-9-]{3,80}$/).optional(),
        entityId: z.string().regex(/^[a-z][a-z0-9-]{1,48}$/),
      }).refine(value => value.projectId !== undefined || value.slug !== undefined, { message: "Vantar verkefni eða slóð." }))
      .query(async ({ ctx, input }) => {
        try {
          enforcePublicReadRateLimit(visitorKey(ctx.req), input.slug ?? `p${input.projectId}`);
          return input.slug
            ? await listPublicEntityRecordsBySlug(input.slug, input.entityId)
            : await listPublicEntityRecordsByProject(input.projectId as number, input.entityId, ctx.user?.openId);
        } catch (error) {
          if (error instanceof PublicReadRateLimitError) throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: error.message });
          throw new TRPCError({ code: "NOT_FOUND", message: error instanceof Error ? error.message : "Listi fannst ekki.", cause: error });
        }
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

  /** Phase 34: "Endurgera vef úr slóð" — reads a public website into a validated snapshot (free, rate limited). */
  siteImport: router({
    inspect: protectedProcedure
      .input(z.object({
        url: z.string().trim().min(4, "Sláðu inn vefslóð, t.d. haf-afl.is.").max(SITE_IMPORT_URL_MAX, "Slóðin er of löng."),
        /** The user confirms they own the site or have the right to reuse its content. */
        attest: z.literal(true, "Staðfestu að þú eigir vefinn eða hafir heimild til að nota efni hans."),
      }))
      .mutation(async ({ ctx, input }) => {
        try {
          return await inspectSiteForUser(ctx.user.openId, input.url);
        } catch (error) {
          if (!(error instanceof SiteImportLimitError)) console.warn("[SiteImport] inspect failed", error instanceof Error ? `${error.name}: ${error.message}` : "unknown");
          throw new TRPCError({ code: error instanceof SiteImportLimitError ? "TOO_MANY_REQUESTS" : "BAD_REQUEST", message: siteImportErrorMessage(error) });
        }
      }),
  }),
  projects: router({
    list: protectedProcedure.query(({ ctx }) => listProjects(ctx.user.openId)),
    shared: publicProcedure.input(z.object({ slug: z.string().regex(/^[a-z0-9-]{3,80}$/) })).query(async ({ input }) => {
      const result = await getPublishedProjectBySlug(input.slug);
      if (!result) throw new TRPCError({ code: "NOT_FOUND", message: "Þetta birta app fannst ekki." });
      // Public visitors only receive what is needed to render the app: no owner identity, prompt or source files.
      return {
        project: { name: result.project.name, publicSlug: result.project.publicSlug, listing: parseStoredListing(result.project.listing) },
        version: {
          version: result.version.version,
          kind: result.version.kind,
          spec: result.version.spec,
          bundle: result.version.kind === "code" ? result.version.bundle : null,
          css: result.version.kind === "code" ? result.version.css : null,
        },
      };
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
        const built = await architectAppSpec({ prompt: input.prompt, suggestion: input.suggestion, name: project.name, designPlan: input.designPlan, usage: { ownerOpenId: ctx.user.openId, projectId: input.projectId } });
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
          if (error instanceof InsufficientCreditsError) throw creditShortfallError(BUILD_COST, "ný útgáfa");
          console.error("[Projects] Failed to create version:", error);
          throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Ekki tókst að vista nýja útgáfu. Prófaðu aftur.", cause: error });
        }
      }),
    publish: protectedProcedure.input(z.object({ projectId: z.coerce.number().int().positive() })).mutation(async ({ ctx, input }) => {
      try {
        const published = await publishProject(ctx.user.openId, input.projectId);
        // Phase 80: English SEO/GEO listing for games (fail-soft, background; websites are skipped).
        void ensureGameListing(input.projectId, { onStored: slug => clearPublishedPageCache(slug) })
          .then(() => { if (published.project.publicSlug) clearPublishedPageCache(published.project.publicSlug); })
          // IndexNow after the listing exists, so crawlers see the final title/meta (placeholder names stay out of the sitemap, so skip them).
          .then(() => { if (published.project.publicSlug && !isPlaceholderProjectName(published.project.name)) void pingIndexNow([sharePageUrl(published.project.publicSlug)]); })
          .catch(error => console.warn("[GameListing] ensure failed", error instanceof Error ? error.message : "unknown"));
        return published;
      }
      catch (error) { throw new TRPCError({ code: "FORBIDDEN", message: error instanceof Error ? error.message : "Ekki tókst að birta project.", cause: error }); }
    }),
    setSlug: protectedProcedure.input(z.object({ projectId: z.coerce.number().int().positive(), slug: z.string().min(1).max(80) })).mutation(async ({ ctx, input }) => {
      try {
        const result = await changePublicSlug(ctx.user.openId, input.projectId, input.slug);
        if (result.changed) {
          clearPublishedPageCache(result.previous); clearPublishedPageCache(result.slug);
          void pingIndexNow([sharePageUrl(result.slug), sharePageUrl(result.previous)]).catch(() => undefined);
        }
        return result;
      } catch (error) { throw new TRPCError({ code: "BAD_REQUEST", message: error instanceof Error ? error.message : "Ekki tókst að breyta slóðinni.", cause: error }); }
    }),
    /** "Connect to AI" panel: MCP endpoint, owner settings and 30-day usage (any member may read). */
    mcp: protectedProcedure.input(z.object({ projectId: z.coerce.number().int().positive() })).query(async ({ ctx, input }) => {
      const db = await getDb();
      if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database is not available" });
      try {
        const { project, role } = await requireProjectAccess(db, ctx.user.openId, input.projectId);
        const published = Boolean(project.publishedVersion && project.publicSlug);
        return {
          published, canEdit: role === "owner", slug: project.publicSlug, kind: project.listing ? ("game" as const) : ("site" as const),
          settings: resolveMcpSettings(project.mcp, availableMcpTools(project.listing)),
          tools: project.listing ? PROJECT_MCP_TOOLS : SITE_MCP_TOOLS, usage: await getMcpUsage(project.id, 30),
          entities: project.listing ? [] : await mcpEligibleEntities(db, project),
          writeCandidates: project.listing ? [] : await mcpAllEntities(db, project),
        };
      } catch (error) { throw toAccessError(error); }
    }),
    setMcp: protectedProcedure
      .input(z.object({ projectId: z.coerce.number().int().positive(), enabled: z.boolean(), tools: z.array(z.string().max(40)).max(20), entities: z.array(z.string().max(50)).max(30).default([]), writeEntities: z.array(z.string().max(50)).max(30).default([]) }))
      .mutation(async ({ ctx, input }) => {
        const db = await getDb();
        if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Database is not available" });
        try {
          const { project } = await requireProjectAccess(db, ctx.user.openId, input.projectId, "owner");
          const settings = resolveMcpSettings({ enabled: input.enabled, tools: input.tools, entities: input.entities, writeEntities: input.writeEntities }, availableMcpTools(project.listing));
          if (project.listing) { settings.entities = []; settings.writeEntities = []; settings.tools = settings.tools.filter(t => !WRITE_MCP_TOOLS.includes(t)); }
          else { const ok = new Set((await mcpEligibleEntities(db, project)).map(e => e.id)); settings.entities = settings.entities.filter(e => ok.has(e)); }
          if (!project.listing) { const known = new Set((await mcpAllEntities(db, project)).map(e => e.id)); settings.writeEntities = settings.writeEntities.filter(e => known.has(e)); }
          await db.update(projects).set({ mcp: settings }).where(eq(projects.id, project.id));
          if (project.publicSlug) clearPublishedPageCache(project.publicSlug);
          return settings;
        } catch (error) { throw toAccessError(error); }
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
          if (error instanceof BuildInProgressError) throw new TRPCError({ code: "CONFLICT", message: "Smíði er í gangi. Bíddu þar til henni lýkur áður en þú skiptir um útgáfu." });
          console.error("[Projects] Failed to rollback version:", error);
          throw new TRPCError({ code: "NOT_FOUND", message: "Ekki tókst að endurheimta þessa útgáfu.", cause: error });
        }
      }),
    /** Phase 75: the stored second alternative of an automatic design fix (null when none / expired). */
    buildCandidate: protectedProcedure
      .input(z.object({ projectId: z.coerce.number().int().positive(), buildId: z.coerce.number().int().positive() }))
      .query(async ({ ctx, input }) => {
        try {
          return await getBuildCandidate(ctx.user.openId, input.projectId, input.buildId);
        } catch (error) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Tillagan fannst ekki.", cause: error });
        }
      }),
    /** Phase 75: adopt the alternative as a new version (free — no model call). */
    adoptCandidate: protectedProcedure
      .input(z.object({ projectId: z.coerce.number().int().positive(), buildId: z.coerce.number().int().positive() }))
      .mutation(async ({ ctx, input }) => {
        try {
          return await adoptBuildCandidate(ctx.user.openId, input.projectId, input.buildId);
        } catch (error) {
          if (error instanceof BuildInProgressError) throw new TRPCError({ code: "CONFLICT", message: "Smíði er í gangi. Bíddu þar til henni lýkur." });
          if (error instanceof CandidateStaleError) throw new TRPCError({ code: "CONFLICT", message: error.message });
          throw new TRPCError({ code: "NOT_FOUND", message: "Ekki tókst að nota hina tillöguna.", cause: error });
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
        const built = await architectAppSpec({ prompt: source.version.prompt, suggestion: source.version.suggestion, name: source.project.name, designPlan, usage: { ownerOpenId: ctx.user.openId, projectId: input.projectId } });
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
          if (error instanceof InsufficientCreditsError) throw creditShortfallError(BUILD_COST, "endursmíði");
          console.error("[Projects] Failed to rebuild version:", error);
          throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Ekki tókst að byggja síðurnar. Engar inneignir voru dregnar frá.", cause: error });
        }
      }),
    /** Latest code build (status/stage) for polling while a build runs. */
    /**
     * Lovable-style start: one prompt creates the project and its first (charged) code build at once.
     * The worker plans it (suggestion + architect) and writes the code in the background; the client opens the builder.
     */
    start: protectedProcedure
      .input(z.object({
        prompt: promptInput,
        idempotencyKey: z.string().uuid(),
        modelChoice: modelChoiceInput,
        /** Design skill picked in the composer; omitted = chosen automatically from the prompt. */
        designSkillId: designSkillIdSchema.optional(),
        /** Phase 72: an art direction picked in the composer (re-validated and contrast-corrected here). */
        direction: z.unknown().optional(),
        /** Generate a Visual Kit hero image (charged as one Visual Kit image) before the code is written. */
        withVisual: z.boolean().optional().default(false),
        /** Phase 33: "scenes" = cinematic pack of three matching scene images (three Visual Kit images). */
        visualPack: z.enum(["none", "hero", "scenes"]).optional(),
        /** Phase 34: recreate a website inspected with siteImport.inspect (its importId, owner-only, 24 h). */
        importId: z.string().uuid().optional(),
        /** Copy the site's own photos and logo into the Visual Kit (free). */
        importImages: z.boolean().optional().default(true),
        /** Phase 41: visitor-facing language and market context for generated content. */
        locale: localeSchema.optional().default(DEFAULT_LOCALE),
        market: marketSchema.optional().default(DEFAULT_MARKET),
        /** Phase 43: explicit game mode from the composer toggle. */
        game: z.boolean().optional(),
        /** Phase 79: game look (2D pixel/painted/vector or 3D); appended to the brief as a "Visual look" line. */
        look: z.enum(GAME_LOOKS).optional(),
        /** Phase 82: 3D-rendered animation atlases for 2D characters (appended as a brief line). */
        animated: z.boolean().optional(),
      }))
      .mutation(async ({ ctx, input }) => {
        if (ctx.tenant) {
          // Phase 84: a white-label builder only offers its chosen engines; web/app content
          // follows the partner's language (games stay English by rule).
          assertTenantEngine(ctx.tenant.row, input.game ? "game" : "web");
          input.locale = toPublicTenant(ctx.tenant.row, ctx.tenant.basePath).outputLocale;
          input.importId = undefined;
        }
        const modelChoice = requireModelChoice(input.modelChoice);
        const credits = creditsForChoice(modelChoice);
        const direction = input.direction === undefined || input.direction === null ? null : normalizeArtDirection(input.direction);
        if (input.direction && !direction) throw new TRPCError({ code: "BAD_REQUEST", message: "Hönnunarstefnan er ógild. Veldu hana aftur." });
        const imageCount = startImageCount(input.visualPack, input.withVisual);
        const required = credits + imageCount * VISUAL_ASSET_COST;
        // A retry with the same key returns the project it already created (never charged twice),
        // even when the first start used up the balance.
        const replay = await findProjectByIdempotencyKey(ctx.user.openId, input.idempotencyKey);
        let source: { id: number; name: string; host: string; pages: number; images: number } | null = null;
        if (!replay && input.importId) {
          const row = await getOwnedSiteImport(ctx.user.openId, input.importId);
          const snapshot = row ? siteSnapshotSchema.safeParse(row.snapshot) : null;
          if (!row || !snapshot?.success) throw new TRPCError({ code: "BAD_REQUEST", message: "Skoðun vefsins fannst ekki eða er útrunnin. Skoðaðu vefinn aftur." });
          source = { id: row.id, name: snapshot.data.name, host: snapshot.data.host, pages: snapshot.data.pages.length, images: input.importImages ? selectImportImages(snapshot.data).length : 0 };
        }
        if (!replay) {
          await assertCanAffordBuild(ctx.user.openId, required);
          enforceAiRateLimit(`build:${ctx.user.openId}`);
        }
        try {
          const started = await createStartedProject({
            ownerOpenId: ctx.user.openId,
            idempotencyKey: input.idempotencyKey,
            prompt: input.game === true ? withAnimatedCharacters(withGameLook(input.prompt, input.look), input.animated && input.look !== "3d") : input.prompt,
            name: source ? source.name.slice(0, 160) : DEFAULT_PROJECT_NAME,
            credits,
            modelChoice,
            design: direction
              ? { skillId: direction.baseSkillId, chosenBy: "user", direction }
              : input.designSkillId ? { skillId: input.designSkillId, chosenBy: "user" } : undefined,
            sourceImportId: source?.id ?? null,
            locale: input.locale,
            market: input.market,
            game: input.game === true,
            progress: {
              ...emptyProgress("planning"),
              ...(imageCount > 0 ? { visual: { status: "waiting" as const, label: startVisualLabel(imageCount), count: imageCount } } : {}),
              ...(source ? { source: { host: source.host, name: source.name, pages: source.pages, status: source.images > 0 ? "waiting" as const : "skipped" as const, images: source.images, imported: 0 } } : {}),
            },
          });
          if (started.created && started.buildId) enqueueCodeBuild(started.buildId);
          return { projectId: started.project.id, buildId: started.buildId, charged: started.created ? credits : 0 };
        } catch (error) { throw toBuildError(error, credits); }
      }),
    /** Builder chat: requests, plans, written files and outcomes of the latest builds (oldest first). */
    buildHistory: protectedProcedure.input(z.object({ projectId: projectIdInput })).query(async ({ ctx, input }) => {
      try {
        const rows = await listProjectBuildHistory(ctx.user.openId, input.projectId);
        return rows.map(({ requestedBy, progress, ...row }) => ({ ...row, mine: requestedBy === ctx.user.openId, progress: sanitizeProgress(progress) }));
      } catch (error) { throw toAccessError(error); }
    }),
    /** Design panel: the project's design skill (or imported DESIGN.md), its Visual Kit and a DESIGN.md export. */
    design: protectedProcedure.input(z.object({ projectId: projectIdInput })).query(async ({ ctx, input }) => {
      try {
        const source = await getProjectDesignSource(ctx.user.openId, input.projectId);
        const effective = resolveDesign(source.spec);
        const assets = source.spec.visualKit.assets.filter(asset => !asset.archived && asset.src?.startsWith("/manus-storage/"));
        return {
          version: source.version,
          canEdit: source.role === "owner" || source.role === "editor",
          chosenBy: source.spec.design?.chosenBy ?? null,
          design: effective,
          assets: assets.slice(-24).reverse(),
          markdown: designToDesignMd(effective, source.project.name),
          visualCost: VISUAL_ASSET_COST,
        };
      } catch (error) { throw toAccessError(error); }
    }),
    /**
     * Phase 72: the art director writes three distinct directions (free, rate-limited). From the
     * composer it plans from the prompt; from the design panel it plans from the project.
     */
    artDirections: protectedProcedure
      .input(z.object({
        prompt: z.string().trim().min(8, "Lýstu verkefninu í nokkrum orðum fyrst.").max(4000).optional(),
        projectId: projectIdInput.optional(),
        skillId: designSkillIdSchema.optional(),
        locale: localeSchema.optional(),
        market: marketSchema.optional(),
      }))
      .mutation(async ({ ctx, input }) => {
        try {
          let prompt = input.prompt ?? "";
          let context: string | undefined;
          let locale = input.locale;
          let market = input.market;
          if (input.projectId) {
            const source = await getProjectDesignSource(ctx.user.openId, input.projectId);
            if (source.role !== "owner" && source.role !== "editor") throw new TRPCError({ code: "FORBIDDEN", message: "Aðeins eigandi og ritstjórar geta breytt hönnun." });
            prompt = prompt || source.project.prompt;
            context = `Verkefni: ${source.project.name}. Síður: ${source.spec.pages.map(page => page.title).join(", ")}.`;
            locale = locale ?? localeSchema.catch(DEFAULT_LOCALE).parse(source.project.locale);
            market = market ?? marketSchema.catch(DEFAULT_MARKET).parse(source.project.market);
          }
          if (prompt.trim().length < 8) throw new TRPCError({ code: "BAD_REQUEST", message: "Lýstu verkefninu í nokkrum orðum fyrst." });
          enforceArtDirectionRateLimit(ctx.user.openId);
          const directions = await generateArtDirections({
            prompt, context, count: 3, locale, market,
            lockSkill: input.skillId ?? null,
            ownerOpenId: ctx.user.openId,
            projectId: input.projectId ?? null,
          });
          return { directions };
        } catch (error) {
          if (error instanceof TRPCError) throw error;
          throw toArtDirectionError(error);
        }
      }),
    /** Phase 72: saves an art direction as the project's design (free; restyling is a normal edit build). */
    designDirection: protectedProcedure.input(z.object({ projectId: projectIdInput, direction: z.unknown() })).mutation(async ({ ctx, input }) => {
      const direction = normalizeArtDirection(input.direction);
      if (!direction) throw new TRPCError({ code: "BAD_REQUEST", message: "Hönnunarstefnan er ógild. Búðu til nýjar stefnur." });
      try {
        const saved = await setProjectDesign({ actorOpenId: ctx.user.openId, projectId: input.projectId, design: { skillId: direction.baseSkillId, chosenBy: "user", direction } });
        return { version: saved.version, design: resolveDesign(saved.spec) };
      } catch (error) { throw toDesignError(error); }
    }),
    /** Switches the design skill (free; restyling the code is a separate, normal edit build). */
    designSet: protectedProcedure.input(z.object({ projectId: projectIdInput, skillId: designSkillIdSchema })).mutation(async ({ ctx, input }) => {
      try {
        const saved = await setProjectDesign({ actorOpenId: ctx.user.openId, projectId: input.projectId, design: { skillId: input.skillId, chosenBy: "user" } });
        return { version: saved.version, design: resolveDesign(saved.spec) };
      } catch (error) { throw toDesignError(error); }
    }),
    /** Imports a DESIGN.md as the project's design (tokens mapped to Amplify's palette/fonts; prose kept as guidance). */
    designImport: protectedProcedure
      .input(z.object({ projectId: projectIdInput, markdown: z.string().min(20, "DESIGN.md skráin er tóm.").max(DESIGN_MD_MAX_CHARS, "DESIGN.md skráin er of stór (hámark 60.000 stafir).") }))
      .mutation(async ({ ctx, input }) => {
        try {
          enforceDesignImportRateLimit(ctx.user.openId);
          const parsed = parseDesignMd(input.markdown);
          const saved = await setProjectDesign({
            actorOpenId: ctx.user.openId,
            projectId: input.projectId,
            design: { skillId: parsed.design.baseSkillId, chosenBy: "import", custom: parsed.design },
          });
          return { version: saved.version, design: resolveDesign(saved.spec), notes: parsed.notes };
        } catch (error) { throw toDesignError(error); }
      }),
    /** Saves hand-edited code as a new version (compiled on the server, no model, free). Compile errors are returned, not thrown. */
    codeSave: protectedProcedure.input(manualSaveInputSchema).mutation(async ({ ctx, input }) => {
      try {
        enforceManualSaveRateLimit(ctx.user.openId);
        return await saveManualCode(ctx.user.openId, input);
      } catch (error) { throw toSaveError(error); }
    }),
    buildStatus: protectedProcedure.input(z.object({ projectId: projectIdInput })).query(async ({ ctx, input }) => {
      try { return await getLatestProjectBuild(ctx.user.openId, input.projectId); }
      catch (error) { throw toAccessError(error); }
    }),
    /** Compiled bundle + CSS of a version (current by default) for the sandboxed preview frame. */
    codeBundle: protectedProcedure
      .input(z.object({ projectId: projectIdInput, version: z.coerce.number().int().positive().optional() }))
      .query(async ({ ctx, input }) => {
        try { return await getProjectCodeVersion(ctx.user.openId, input.projectId, input.version); }
        catch (error) { throw toAccessError(error); }
      }),
    /** Generated source files (editors only). */
    codeSource: protectedProcedure
      .input(z.object({ projectId: projectIdInput, version: z.coerce.number().int().positive().optional() }))
      .query(async ({ ctx, input }) => {
        try { return await getProjectCodeFiles(ctx.user.openId, input.projectId, input.version); }
        catch (error) { throw toAccessError(error); }
      }),
    /** Generates real React code from the current (spec) version. Costs BUILD_COST; refunded if the build fails. */
    codeBuild: protectedProcedure.input(z.object({ projectId: projectIdInput, modelChoice: modelChoiceInput })).mutation(async ({ ctx, input }) => {
      const modelChoice = requireModelChoice(input.modelChoice);
      const credits = creditsForChoice(modelChoice);
      enforceAiRateLimit(`build:${ctx.user.openId}`);
      try {
        const build = await startProjectBuild({ actorOpenId: ctx.user.openId, projectId: input.projectId, kind: "create", request: "Byggja kóða úr núverandi útgáfu.", charge: true, credits, modelChoice, requireCodeBase: false });
        enqueueCodeBuild(build.id);
        return { buildId: build.id, charged: build.creditsCharged };
      } catch (error) { throw toBuildError(error, credits); }
    }),
    /**
     * Phase 52: visual review of a live game screenshot against the original brief (vision model).
     * Free, rate-limited; used by the automatic feedback loop after a clean playtest.
     */
    visualReview: protectedProcedure
      .input(z.object({
        projectId: projectIdInput,
        image: z.string().regex(/^data:image\/(jpeg|png);base64,/, "Myndin verður að vera data URL.").max(400_000, "Myndin er of stór."),
        /** Phase 71: "site" = advisory website/app review (Icelandic issues), "game" = game loop review. */
        kind: z.enum(["game", "site"]).default("game"),
        /** Phase 74: optional 390px mobile capture of the same version (site reviews only). */
        mobileImage: z.string().regex(/^data:image\/(jpeg|png);base64,/, "Myndin verður að vera data URL.").max(400_000, "Myndin er of stór.").optional(),
      }))
      .mutation(async ({ ctx, input }) => {
        const project = await getProjectById(ctx.user.openId, input.projectId);
        if (!project) throw new TRPCError({ code: "NOT_FOUND", message: "Verkefnið fannst ekki." });
        enforceAiRateLimit(`visual:${ctx.user.openId}`);
        const direction = input.kind === "site"
          ? await getProjectDesignSource(ctx.user.openId, project.id).then(source => source.spec.design?.direction ?? null).catch(() => null)
          : null;
        const review = input.kind === "site"
          ? await reviewSiteVisual(project.prompt, input.image, ctx.user.openId, { locale: project.locale, usage: { projectId: project.id }, direction, mobileImage: input.mobileImage ?? null })
          : await reviewGameVisual(project.prompt, input.image, ctx.user.openId, { projectId: project.id });
        return { review };
      }),
    /** Changes the current code version with a prompt (charged) or fixes a runtime error (free, max 3 per version). */
    codeEdit: protectedProcedure
      .input(z.object({
        projectId: projectIdInput,
        mode: z.enum(["edit", "fix"]).default("edit"),
        /** Phase 54: "visual" = free quality fix from the screenshot review loop (same 3/version budget). */
        fixKind: z.enum(["runtime", "visual"]).default("runtime"),
        request: z.string().trim().min(3, "Lýstu breytingunni aðeins nánar.").max(4000, "Lýsingin má vera að hámarki 4.000 stafir."),
        stack: z.string().max(4000).optional(),
        modelChoice: modelChoiceInput,
        /** Phase 70: element picked with "Velja hluta" in the preview (validated by normalizeSelection). */
        selection: z.unknown().optional(),
      }))
      .mutation(async ({ ctx, input }) => {
        const fix = input.mode === "fix";
        // Free runtime fixes always use the automatic chain; the choice only applies to paid edits.
        const modelChoice = fix ? "auto" : requireModelChoice(input.modelChoice);
        const credits = creditsForChoice(modelChoice);
        enforceAiRateLimit(`build:${ctx.user.openId}`);
        try {
          const build = await startProjectBuild({
            actorOpenId: ctx.user.openId,
            projectId: input.projectId,
            kind: fix ? "fix" : "edit",
            request: fix
              ? input.fixKind === "visual"
                ? buildVisualFixRequest(input.request)
                : buildRuntimeFixRequest(input.request, input.stack)
              : encodeSelectionRequest(input.request, normalizeSelection(input.selection)),
            charge: !fix,
            credits,
            modelChoice,
            requireCodeBase: true,
          });
          enqueueCodeBuild(build.id);
          return { buildId: build.id, charged: build.creditsCharged };
        } catch (error) { throw toBuildError(error, credits); }
      }),
    /** Counts one visit to a published page (no login). Only a daily aggregate is stored; never fails the page. */
    sharedView: publicProcedure.input(z.object({ slug: z.string().regex(/^[a-z0-9-]{3,80}$/) })).mutation(async ({ ctx, input }) => {
      try {
        const result = await recordPublicView(input.slug, visitorKey(ctx.req));
        return { ok: true as const, counted: result.counted };
      } catch (error) {
        console.warn("[Insights] Could not record a page view", error instanceof Error ? error.message : error);
        return { ok: true as const, counted: false };
      }
    }),
    /** Form submission from a published app (no login); validated against the published spec and rate limited. */
    sharedSubmit: publicProcedure.input(publicSubmitInputSchema).mutation(async ({ ctx, input }) => {
      try {
        enforcePublicSubmitRateLimit(visitorKey(ctx.req), input.slug);
        const record = await createPublicEntityRecord({ publicSlug: input.slug, entityId: input.entityId, data: input.data });
        return { ok: true as const, id: record.id };
      } catch (error) {
        if (error instanceof PublicSubmitRateLimitError) throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: error.message });
        if (error instanceof Error && error.message === "Útgefna appið fannst ekki.") throw new TRPCError({ code: "NOT_FOUND", message: error.message });
        throw new TRPCError({ code: "BAD_REQUEST", message: "Ekki tókst að senda formið. Athugaðu reitina og reyndu aftur.", cause: error });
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
        modelChoice: modelChoiceInput,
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
        const modelChoice = requireModelChoice(input.modelChoice);
        await assertCanAffordBuild(ctx.user.openId, creditsForChoice(modelChoice));
        enforceAiRateLimit(`build:${ctx.user.openId}`);
        const built = await architectAppSpec({ prompt: input.prompt, suggestion: input.suggestion, name: input.name, designPlan: input.designPlan, usage: { ownerOpenId: ctx.user.openId } });

        let project: Awaited<ReturnType<typeof createProjectDraft>>;
        try {
          project = await createProjectDraft({
            ownerOpenId: ctx.user.openId,
            idempotencyKey: input.idempotencyKey,
            name: built.spec.name,
            prompt: input.prompt,
            suggestion: input.suggestion,
            spec: built.spec,
          });
        } catch (error) {
          if (error instanceof InsufficientCreditsError) {
            throw creditShortfallError(creditsForChoice(modelChoice), "smíði síðnanna");
          }
          console.error("[Projects] Failed to create draft:", error);
          throw new TRPCError({
            code: "INTERNAL_SERVER_ERROR",
            message: `Ekki tókst að vista verkefnið. ${BUILD_COST} inneignir hafa ekki verið dregnar frá. Prófaðu aftur.`,
            cause: error,
          });
        }
        // The draft's build cost covers the first standard code generation; a premium model adds its
        // surcharge here. The spec preview shows until the build finishes.
        const surcharge = isPremiumChoice(modelChoice) ? PREMIUM_SURCHARGE_CREDITS : 0;
        const firstBuild = { actorOpenId: ctx.user.openId, projectId: project.id, kind: "create" as const, request: input.prompt, requireCodeBase: false };
        try {
          const build = await startProjectBuild({ ...firstBuild, charge: surcharge > 0, credits: surcharge, modelChoice });
          enqueueCodeBuild(build.id);
        } catch (error) {
          if (error instanceof InsufficientCreditsError && surcharge > 0) {
            // The balance changed since the pre-check: build with the automatic chain instead of failing.
            try {
              const build = await startProjectBuild({ ...firstBuild, charge: false, modelChoice: "auto" });
              enqueueCodeBuild(build.id);
            } catch (fallbackError) {
              console.error("[Codegen] Could not start the first code build:", fallbackError);
            }
          } else {
            console.error("[Codegen] Could not start the first code build:", error);
          }
        }
        return project;
      }),
  }),
});

export type AppRouter = typeof appRouter;
