import { COOKIE_NAME } from "@shared/const";
import { TRPCError } from "@trpc/server";
import { getSessionCookieOptions } from "./_core/cookies";
import { systemRouter } from "./_core/systemRouter";
import { publicProcedure, router } from "./_core/trpc";
import { generateBuildSuggestion } from "./ai";
import { createProjectDraft } from "./db";
import { z } from "zod";

export const appRouter = router({
    // if you need to use socket.io, read and register route in server/_core/index.ts, all api should start with '/api/' so that the gateway can route correctly
  system: systemRouter,
  auth: router({
    me: publicProcedure.query(opts => opts.ctx.user),
    logout: publicProcedure.mutation(({ ctx }) => {
      const cookieOptions = getSessionCookieOptions(ctx.req);
      ctx.res.clearCookie(COOKIE_NAME, { ...cookieOptions, maxAge: -1 });
      return {
        success: true,
      } as const;
    }),
  }),

  ai: router({
    suggest: publicProcedure
      .input(z.object({
        prompt: z.string().trim().min(10).max(2000),
      }))
      .mutation(({ input }) => generateBuildSuggestion(input.prompt)),
  }),

  projects: router({
    createDraft: publicProcedure
      .input(z.object({
        prompt: z.string().trim().min(10).max(2000),
        suggestion: z.string().trim().min(1).max(12000),
        name: z.string().trim().min(1).max(160).default("Nýtt verkefni"),
      }))
      .mutation(async ({ ctx, input }) => {
        try {
          return await createProjectDraft({
            ownerOpenId: ctx.user?.openId ?? "preview-anonymous",
            name: input.name,
            prompt: input.prompt,
            suggestion: input.suggestion,
          });
        } catch (error) {
          console.error("[Projects] Failed to create draft:", error);
          throw new TRPCError({
            code: "INTERNAL_SERVER_ERROR",
            message: "Ekki tókst að vista verkefnið. Prófaðu aftur.",
            cause: error,
          });
        }
      }),
  }),

  // TODO: add feature routers here, e.g.
  // todo: router({
  //   list: protectedProcedure.query(({ ctx }) =>
  //     db.getUserTodos(ctx.user.id)
  //   ),
  // }),
});

export type AppRouter = typeof appRouter;
