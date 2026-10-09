import { TRPCError } from "@trpc/server";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  MARKETING_COPY_COST_CREDITS,
  MARKETING_FORMATS,
  MARKETING_IMAGE_COST_CREDITS,
  MASTER_FAMILIES,
  marketingBriefSchema,
  marketingCopySchema,
} from "../../shared/marketing";
import { AI_QUOTA_MESSAGE, OPENROUTER_KEY_LIMIT_MESSAGE } from "../aiQuota";
import { creditShortfallError } from "../creditShortfall";
import { InsufficientCreditsError, recordAiUsageEvents } from "../db";
import { PlanningLlmError } from "../planningLlm";
import { protectedProcedure, router } from "../_core/trpc";
import { generateMarketingCopy } from "./copy";
import { MarketingRateLimitError, enforceMarketingRateLimit, masterPromptFor, previewCampaignFormat, runImageJob } from "./service";
import {
  CampaignLimitError,
  CampaignNotFoundError,
  RevisionConflictError,
  chargeCopyGeneration,
  createCampaign,
  deleteCampaign,
  getCampaign,
  listCampaigns,
  refundCopyGeneration,
  saveGeneratedCopy,
  startImageJob,
  updateCampaign,
} from "./store";

const familySchema = z.enum(MASTER_FAMILIES as [string, ...string[]]).transform(value => value as (typeof MASTER_FAMILIES)[number]);
const formatIdSchema = z.string().refine(id => MARKETING_FORMATS.some(format => format.id === id), "Óþekkt snið");
const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const brandPatchSchema = z.object({
  background: hex,
  ink: hex,
  accent: hex,
  wordmark: z.string().trim().max(40),
  fontPairing: z.enum(["editorial", "modern", "bold"]),
});
const patchSchema = z.object({
  name: z.string().trim().max(80).optional(),
  layout: z.enum(["overlay", "panel", "editorial", "statement"]).optional(),
  formats: z.array(formatIdSchema).min(1).max(MARKETING_FORMATS.length).optional(),
  brief: marketingBriefSchema.optional(),
  brand: brandPatchSchema.optional(),
  copy: marketingCopySchema.optional(),
  focus: z.object({ family: familySchema, focusY: z.number().min(0).max(1) }).optional(),
  removeVisual: familySchema.optional(),
  removeLogo: z.boolean().optional(),
});

/** Maps domain errors to Icelandic client messages; anything unexpected stays generic. */
export function toMarketingError(error: unknown, credits?: number): TRPCError {
  if (error instanceof TRPCError) return error;
  if (error instanceof CampaignNotFoundError) return new TRPCError({ code: "NOT_FOUND", message: error.message });
  if (error instanceof RevisionConflictError) return new TRPCError({ code: "CONFLICT", message: error.message });
  if (error instanceof CampaignLimitError) return new TRPCError({ code: "BAD_REQUEST", message: error.message });
  if (error instanceof MarketingRateLimitError) return new TRPCError({ code: "TOO_MANY_REQUESTS", message: error.message });
  if (error instanceof InsufficientCreditsError) return creditShortfallError(credits ?? MARKETING_IMAGE_COST_CREDITS, "þessi aðgerð");
  if (error instanceof PlanningLlmError) {
    if (error.kind === "quota") return new TRPCError({ code: "PRECONDITION_FAILED", message: AI_QUOTA_MESSAGE });
    if (error.kind === "openrouter_key_limit") return new TRPCError({ code: "PRECONDITION_FAILED", message: OPENROUTER_KEY_LIMIT_MESSAGE });
    return new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Ekki tókst að skrifa textann núna. Inneignin var endurgreidd; reyndu aftur eftir smástund." });
  }
  if (error instanceof Error && /^Project (access denied|not found)$/.test(error.message)) return new TRPCError({ code: "NOT_FOUND", message: "Verkefnið fannst ekki." });
  console.error("[Marketing] Unexpected error", error instanceof Error ? error.message : error);
  return new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Eitthvað fór úrskeiðis. Reyndu aftur." });
}

export const marketingRouter = router({
  list: protectedProcedure.input(z.object({ projectId: z.number().int().positive() })).query(async ({ ctx, input }) => {
    try {
      return await listCampaigns(ctx.user.openId, input.projectId);
    } catch (error) {
      throw toMarketingError(error);
    }
  }),
  create: protectedProcedure.input(z.object({ projectId: z.number().int().positive(), name: z.string().trim().max(80).default("") })).mutation(async ({ ctx, input }) => {
    try {
      return await createCampaign(ctx.user.openId, input.projectId, input.name);
    } catch (error) {
      throw toMarketingError(error);
    }
  }),
  get: protectedProcedure.input(z.object({ campaignId: z.number().int().positive() })).query(async ({ ctx, input }) => {
    try {
      const { campaign, role, project, jobs } = await getCampaign(ctx.user.openId, input.campaignId);
      return { campaign, role, project: { id: project.id, name: project.name }, jobs };
    } catch (error) {
      throw toMarketingError(error);
    }
  }),
  update: protectedProcedure.input(z.object({ campaignId: z.number().int().positive(), expectedRevision: z.number().int().nonnegative().optional(), patch: patchSchema })).mutation(async ({ ctx, input }) => {
    try {
      return await updateCampaign(ctx.user.openId, input.campaignId, input.patch, input.expectedRevision);
    } catch (error) {
      throw toMarketingError(error);
    }
  }),
  remove: protectedProcedure.input(z.object({ campaignId: z.number().int().positive() })).mutation(async ({ ctx, input }) => {
    try {
      await deleteCampaign(ctx.user.openId, input.campaignId);
      return { ok: true as const };
    } catch (error) {
      throw toMarketingError(error);
    }
  }),
  generateCopy: protectedProcedure.input(z.object({ campaignId: z.number().int().positive() })).mutation(async ({ ctx, input }) => {
    const cost = MARKETING_COPY_COST_CREDITS;
    let charge: Awaited<ReturnType<typeof chargeCopyGeneration>> | null = null;
    try {
      enforceMarketingRateLimit("copy", ctx.user.openId);
      charge = await chargeCopyGeneration(ctx.user.openId, input.campaignId, cost, randomUUID());
      const generated = await generateMarketingCopy(
        { projectName: charge.project.name, projectPrompt: charge.project.prompt, brief: charge.campaign.brief, brand: charge.campaign.brand },
        { recordUsage: event => recordAiUsageEvents([event]) },
        { ownerOpenId: ctx.user.openId, projectId: charge.project.id },
      );
      console.log("[Marketing] Copy generated", { campaignId: input.campaignId, model: generated.model, costUsd: generated.usage.costUsd });
      return await saveGeneratedCopy(ctx.user.openId, input.campaignId, generated.copy, generated.imageIdea);
    } catch (error) {
      if (charge) await refundCopyGeneration(ctx.user.openId, charge.campaign.projectId, cost, charge.refundKey).catch(refund => console.error("[Marketing] Copy refund failed", refund instanceof Error ? refund.message : refund));
      throw toMarketingError(error, cost);
    }
  }),
  generateImage: protectedProcedure
    .input(z.object({ campaignId: z.number().int().positive(), family: familySchema, quality: z.enum(["standard", "fast"]).default("standard") }))
    .mutation(async ({ ctx, input }) => {
      try {
        enforceMarketingRateLimit("image", ctx.user.openId);
        const started = await startImageJob({ actorOpenId: ctx.user.openId, campaignId: input.campaignId, family: input.family, quality: input.quality, cost: MARKETING_IMAGE_COST_CREDITS, buildPrompt: masterPromptFor(input.family) });
        void runImageJob(started);
        return { jobId: started.job.id, family: input.family };
      } catch (error) {
        throw toMarketingError(error, MARKETING_IMAGE_COST_CREDITS);
      }
    }),
  preview: protectedProcedure.input(z.object({ campaignId: z.number().int().positive(), formatId: formatIdSchema })).query(async ({ ctx, input }) => {
    try {
      enforceMarketingRateLimit("preview", ctx.user.openId);
      const { campaign } = await getCampaign(ctx.user.openId, input.campaignId);
      return await previewCampaignFormat(campaign, input.formatId);
    } catch (error) {
      throw toMarketingError(error);
    }
  }),
});
