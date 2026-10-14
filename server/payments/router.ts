import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { appProductInputSchema, PRODUCT_SLUG } from "../../shared/appPayments";
import { protectedProcedure, router } from "../_core/trpc";
import {
  deleteOwnerProduct,
  getPayoutStatus,
  listOwnerOrders,
  listOwnerProducts,
  PAYOUT_COUNTRIES,
  PaymentsUnavailableError,
  payoutDashboardLink,
  saveOwnerProduct,
  startPayoutOnboarding,
} from "../appPayments";
import { getProjectById } from "../db";

async function ownedProject(openId: string, projectId: number) {
  const project = await getProjectById(openId, projectId);
  if (!project) throw new TRPCError({ code: "NOT_FOUND", message: "Verkefnið fannst ekki." });
  return project;
}

function wrap<T>(work: () => Promise<T>): Promise<T> {
  return work().catch(error => {
    if (error instanceof TRPCError) throw error;
    if (error instanceof PaymentsUnavailableError) throw new TRPCError({ code: "PRECONDITION_FAILED", message: error.message });
    console.error("[payments] router", error instanceof Error ? error.message : error);
    throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Greiðsluþjónustan svaraði ekki. Reyndu aftur." });
  });
}

const projectInput = z.object({ projectId: z.number().int().positive() });

export const paymentsRouter = router({
  status: protectedProcedure.input(z.object({ refresh: z.boolean().default(false) }).optional()).query(({ ctx, input }) =>
    wrap(async () => ({ ...(await getPayoutStatus(ctx.user.openId, input?.refresh ?? false)), countries: [...PAYOUT_COUNTRIES] }))),
  onboard: protectedProcedure
    .input(z.object({ country: z.enum(PAYOUT_COUNTRIES), returnPath: z.string().max(200).regex(/^\/[A-Za-z0-9/_\-?=&.]*$/).default("/greidslur") }))
    .mutation(({ ctx, input }) => wrap(() => startPayoutOnboarding({ ownerOpenId: ctx.user.openId, email: ctx.user.email ?? null, country: input.country, returnPath: input.returnPath }))),
  dashboard: protectedProcedure.mutation(({ ctx }) => wrap(() => payoutDashboardLink(ctx.user.openId))),
  products: protectedProcedure.input(projectInput).query(({ ctx, input }) =>
    wrap(async () => { await ownedProject(ctx.user.openId, input.projectId); return listOwnerProducts(input.projectId); })),
  saveProduct: protectedProcedure.input(z.object({ projectId: z.number().int().positive(), product: appProductInputSchema })).mutation(({ ctx, input }) =>
    wrap(async () => { await ownedProject(ctx.user.openId, input.projectId); return saveOwnerProduct(input.projectId, input.product); })),
  deleteProduct: protectedProcedure.input(z.object({ projectId: z.number().int().positive(), slug: z.string().regex(PRODUCT_SLUG) })).mutation(({ ctx, input }) =>
    wrap(async () => { await ownedProject(ctx.user.openId, input.projectId); return { deleted: await deleteOwnerProduct(input.projectId, input.slug) }; })),
  orders: protectedProcedure.input(projectInput).query(({ ctx, input }) =>
    wrap(async () => { await ownedProject(ctx.user.openId, input.projectId); return listOwnerOrders(input.projectId); })),
});
