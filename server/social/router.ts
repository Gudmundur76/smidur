/** Phase 35 — tRPC API for sharing Visual Kit and campaign images via the user's own Postiz. */
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { protectedProcedure as signedIn, router } from "../_core/trpc";
import { ENV } from "../_core/env";
import {
  SocialError,
  cancelShare,
  channelConnectUrl,
  connectWithApiKey,
  disconnect,
  listChannels,
  listProjectShares,
  refreshShare,
  shareInputSchema,
  shareToSocial,
  socialStatus,
} from "./service";

const CODES: Record<SocialError["kind"], TRPCError["code"]> = {
  not_configured: "PRECONDITION_FAILED",
  not_connected: "PRECONDITION_FAILED",
  bad_request: "BAD_REQUEST",
  not_found: "NOT_FOUND",
  rate_limited: "TOO_MANY_REQUESTS",
  unavailable: "SERVICE_UNAVAILABLE",
};

async function run<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof TRPCError) throw error;
    if (error instanceof SocialError) throw new TRPCError({ code: CODES[error.kind], message: error.message });
    console.error("[Social] Request failed", error instanceof Error ? error.message : error);
    throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Eitthvað fór úrskeiðis. Reyndu aftur." });
  }
}

const projectId = z.number().int().positive();
/** Sharing to social is limited to the studio owner (OWNER_OPEN_ID) and admins for now. */
export function isSocialOwner(user: { openId: string; role?: string | null }) {
  return user.role === "admin" || (ENV.ownerOpenId !== "" && user.openId === ENV.ownerOpenId);
}
const protectedProcedure = signedIn.use(({ ctx, next }) => {
  if (!isSocialOwner(ctx.user)) throw new TRPCError({ code: "FORBIDDEN", message: "Social sharing is not available for this account yet." });
  return next();
});

export const socialRouter = router({
  access: signedIn.query(({ ctx }) => ({ allowed: isSocialOwner(ctx.user) })),
  status: protectedProcedure.input(z.object({ projectId: projectId.optional() }).optional()).query(({ ctx, input }) => run(() => socialStatus(ctx.user.openId, input?.projectId))),
  connectKey: protectedProcedure.input(z.object({ apiKey: z.string().min(1).max(400) })).mutation(({ ctx, input }) => run(() => connectWithApiKey(ctx.user.openId, input.apiKey))),
  disconnect: protectedProcedure.mutation(({ ctx }) => run(() => disconnect(ctx.user.openId))),
  channels: protectedProcedure.input(z.object({ refresh: z.boolean().optional() }).optional()).query(({ ctx, input }) => run(() => listChannels(ctx.user.openId, { refresh: input?.refresh }))),
  addChannel: protectedProcedure.input(z.object({ identifier: z.string().min(1).max(60) })).mutation(({ ctx, input }) => run(() => channelConnectUrl(ctx.user.openId, input.identifier))),
  share: protectedProcedure.input(shareInputSchema).mutation(({ ctx, input }) => run(() => shareToSocial(ctx.user.openId, input))),
  shares: protectedProcedure.input(z.object({ projectId })).query(({ ctx, input }) => run(() => listProjectShares(ctx.user.openId, input.projectId))),
  refreshShare: protectedProcedure.input(z.object({ shareId: z.number().int().positive() })).mutation(({ ctx, input }) => run(() => refreshShare(ctx.user.openId, input.shareId))),
  cancelShare: protectedProcedure.input(z.object({ shareId: z.number().int().positive() })).mutation(({ ctx, input }) => run(() => cancelShare(ctx.user.openId, input.shareId))),
});
