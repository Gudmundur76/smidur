import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { protectedProcedure, router } from "../_core/trpc";
import { GithubError } from "./client";
import { deleteGithubConnection, githubDiff, githubStatus, linkGithubProject, listGithubBranches, listGithubRepositories, pullGithubProject, pushGithubProject, GithubNotConnectedError, GithubNotConfiguredError, GithubProjectNotLinkedError, GithubRateLimitError } from "./service";

function toGithubError(error: unknown): TRPCError {
  if (error instanceof TRPCError) return error;
  if (error instanceof GithubRateLimitError) return new TRPCError({ code: "TOO_MANY_REQUESTS", message: error.message });
  if (error instanceof GithubNotConfiguredError) return new TRPCError({ code: "PRECONDITION_FAILED", message: error.message });
  if (error instanceof GithubNotConnectedError) return new TRPCError({ code: "PRECONDITION_FAILED", message: error.message });
  if (error instanceof GithubProjectNotLinkedError) return new TRPCError({ code: "PRECONDITION_FAILED", message: error.message });
  if (error instanceof GithubError) {
    const code = error.code === "unauthorized" ? "UNAUTHORIZED" : error.code === "not_found" ? "NOT_FOUND" : error.code === "conflict" ? "CONFLICT" : error.code === "rate_limited" ? "TOO_MANY_REQUESTS" : "BAD_REQUEST";
    return new TRPCError({ code, message: error.message, cause: error });
  }
  console.error("[GitHub] Request failed", error instanceof Error ? error.message : error);
  return new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "GitHub-aðgerðin tókst ekki. Reyndu aftur.", cause: error });
}

const repoName = z.string().trim().regex(/^[A-Za-z0-9_.-]{1,120}\/[A-Za-z0-9_.-]{1,120}$/, "Ógilt repository.");
const branchName = z.string().trim().min(1).max(200).regex(/^[A-Za-z0-9._/-]+$/, "Ógildur branch.").refine(value => !value.includes(".."), "Ógildur branch.");

export const githubRouter = router({
  status: protectedProcedure.input(z.object({ projectId: z.coerce.number().int().positive() })).query(async ({ ctx, input }) => {
    try { return await githubStatus(ctx.user.openId, input.projectId); }
    catch (error) { throw toGithubError(error); }
  }),
  repositories: protectedProcedure.query(async ({ ctx }) => {
    try { return await listGithubRepositories(ctx.user.openId); }
    catch (error) { throw toGithubError(error); }
  }),
  branches: protectedProcedure.input(z.object({ repoFullName: repoName })).query(async ({ ctx, input }) => {
    try { return await listGithubBranches(ctx.user.openId, input.repoFullName); }
    catch (error) { throw toGithubError(error); }
  }),
  link: protectedProcedure.input(z.object({ projectId: z.coerce.number().int().positive(), repoId: z.string().regex(/^\d{1,24}$/), repoFullName: repoName, branch: branchName })).mutation(async ({ ctx, input }) => {
    try { return await linkGithubProject({ ownerOpenId: ctx.user.openId, ...input }); }
    catch (error) { throw toGithubError(error); }
  }),
  push: protectedProcedure.input(z.object({ projectId: z.coerce.number().int().positive(), message: z.string().trim().min(3).max(160), idempotencyKey: z.string().uuid() })).mutation(async ({ ctx, input }) => {
    try { return await pushGithubProject({ ownerOpenId: ctx.user.openId, ...input }); }
    catch (error) { throw toGithubError(error); }
  }),
  diff: protectedProcedure.input(z.object({ projectId: z.coerce.number().int().positive() })).query(async ({ ctx, input }) => {
    try { return await githubDiff(ctx.user.openId, input.projectId); }
    catch (error) { throw toGithubError(error); }
  }),
  pull: protectedProcedure.input(z.object({ projectId: z.coerce.number().int().positive(), baseSha: z.string().regex(/^[a-f0-9]{40}$/i), idempotencyKey: z.string().uuid() })).mutation(async ({ ctx, input }) => {
    try { return await pullGithubProject({ ownerOpenId: ctx.user.openId, ...input }); }
    catch (error) { throw toGithubError(error); }
  }),
  disconnect: protectedProcedure.mutation(async ({ ctx }) => {
    try { return { ok: await deleteGithubConnection(ctx.user.openId) }; }
    catch (error) { throw toGithubError(error); }
  }),
});
