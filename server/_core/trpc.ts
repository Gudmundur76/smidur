import { NOT_ADMIN_ERR_MSG, UNAUTHED_ERR_MSG } from '@shared/const';
import { initTRPC, TRPCError } from "@trpc/server";
import superjson from "superjson";
import type { TrpcContext } from "./context";
import type { AuthIdentity } from "../../shared/auth";
import { creditShortfallData } from "../creditShortfall";
import { friendlyValidationMessage } from "./zodMessages";

const t = initTRPC.context<TrpcContext>().create({
  transformer: superjson,
  errorFormatter({ shape, error, ctx }) {
    // Validation failures never expose the serialized Zod issue list (English, regexes, paths).
    const validation = error.code === "BAD_REQUEST" ? friendlyValidationMessage(error.cause) : null;
    const data = { ...shape.data, creditShortfall: creditShortfallData(error.cause, ctx?.user?.role) };
    if (validation && "stack" in data) delete (data as { stack?: unknown }).stack;
    return { ...shape, message: validation ?? shape.message, data };
  },
});

export const router = t.router;
export const publicProcedure = t.procedure;

const requireUser = t.middleware(async opts => {
  const { ctx, next } = opts;

  if (!ctx.user || !ctx.identity) {
    throw new TRPCError({ code: "UNAUTHORIZED", message: UNAUTHED_ERR_MSG });
  }

  return next({
    ctx: {
      ...ctx,
      user: ctx.user,
      identity: ctx.identity as AuthIdentity,
    },
  });
});

export const protectedProcedure = t.procedure.use(requireUser);

export const adminProcedure = t.procedure.use(
  t.middleware(async opts => {
    const { ctx, next } = opts;

    if (!ctx.user || !ctx.identity || ctx.user.role !== 'admin') {
      throw new TRPCError({ code: "FORBIDDEN", message: NOT_ADMIN_ERR_MSG });
    }

    return next({
      ctx: {
        ...ctx,
        user: ctx.user,
        identity: ctx.identity as AuthIdentity,
      },
    });
  }),
);
