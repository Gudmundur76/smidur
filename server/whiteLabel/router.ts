import { randomUUID } from "node:crypto";
import { TRPCError } from "@trpc/server";
import { SignJWT, jwtVerify } from "jose";
import { z } from "zod";
import type { Tenant } from "../../drizzle/schema";
import { adminProcedure, protectedProcedure, publicProcedure, router } from "../_core/trpc";
import { ENV } from "../_core/env";
import { createTenantCheckout, enforceCheckoutRateLimit, isBillingConfigured } from "../billing";
import {
  WL_PLANS,
  WL_PLAN_IDS,
  computeWlStatement,
  effectiveEngines,
  getWlPlan,
  isTenantOpenId,
  wlSettingsSchema,
  type WlEngine,
} from "../../shared/whiteLabel";
import {
  WhiteLabelError,
  addTenantDomain,
  adminUpdateTenant,
  createTenant,
  findTenantBySlug,
  getManagedTenant,
  listTenantDomains,
  listTenantsForOwner,
  parseTenantSettings,
  removeTenantDomain,
  setTenantMessages,
  tenantPeriodFacts,
  tenantReturnOrigins,
  toPublicTenant,
  updateTenantSettings,
} from "./store";
import { translateWlMessages } from "./translate";

function toTrpc(error: unknown): never {
  if (error instanceof TRPCError) throw error;
  if (error instanceof WhiteLabelError) throw new TRPCError({ code: error.code, message: error.message });
  throw error;
}

/** Throws when the tenant does not offer the requested engine (used by projects.start). */
export function assertTenantEngine(tenant: Tenant, engine: WlEngine) {
  const engines = effectiveEngines(parseTenantSettings(tenant), getWlPlan(tenant.plan));
  const ok = engine === "game" ? engines.includes("game") : engines.includes("web") || engines.includes("app");
  if (!ok) throw new TRPCError({ code: "FORBIDDEN", message: "This builder does not offer that project type." });
}

// ---------------------------------------------------------------------------
// Cross-domain sign-in handoff (amplify.is → partner domain), one-time, 2 minutes.
// ---------------------------------------------------------------------------
const HANDOFF_AUDIENCE = "amplify-wl-handoff";
const usedHandoffs = new Map<string, number>();

function handoffSecret() {
  if (!ENV.cookieSecret) throw new Error("MANUS_JWT_SECRET is unavailable");
  return new TextEncoder().encode(`${ENV.cookieSecret}:wl-handoff`);
}

export async function signHandoff(input: { openId: string; tenantId: number; host: string }) {
  return new SignJWT({ tid: input.tenantId, host: input.host })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setSubject(input.openId)
    .setAudience(HANDOFF_AUDIENCE)
    .setJti(randomUUID())
    .setIssuedAt()
    .setExpirationTime("2m")
    .sign(handoffSecret());
}

/** Verifies and consumes a handoff code for `host`. Returns the base Amplify openId. */
export async function consumeHandoff(code: string, host: string, tenantId: number, now = Date.now()): Promise<string | null> {
  try {
    const { payload } = await jwtVerify(code, handoffSecret(), { audience: HANDOFF_AUDIENCE, algorithms: ["HS256"] });
    if (payload.host !== host || payload.tid !== tenantId || !payload.sub || !payload.jti) return null;
    if (usedHandoffs.has(payload.jti)) return null;
    usedHandoffs.set(payload.jti, now);
    for (const [jti, at] of usedHandoffs) if (now - at > 5 * 60_000) usedHandoffs.delete(jti);
    return payload.sub;
  } catch {
    return null;
  }
}

const settingsInput = wlSettingsSchema;

export const whiteLabelRouter = router({
  /** The partner serving this request (null on amplify.is itself). */
  current: publicProcedure.query(({ ctx }) => (ctx.tenant ? { ...toPublicTenant(ctx.tenant.row, ctx.tenant.basePath), status: ctx.tenant.row.status, salesEnabled: ctx.tenant.row.status === "active" && isBillingConfigured() } : null)),

  plans: publicProcedure.query(() => WL_PLANS),

  checkout: protectedProcedure
    .input(z.object({ packId: z.string().trim().min(2).max(24), returnOrigin: z.string().trim().url().max(300) }))
    .mutation(async ({ ctx, input }) => {
      const tenant = ctx.tenant?.row;
      if (!tenant) throw new TRPCError({ code: "BAD_REQUEST", message: "No partner builder on this address." });
      if (tenant.status !== "active") throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Payments are not available yet." });
      const settings = parseTenantSettings(tenant);
      try {
        enforceCheckoutRateLimit(ctx.user.openId);
        return await createTenantCheckout({
          user: { openId: ctx.user.openId, email: ctx.user.email, name: ctx.user.name },
          tenant: { id: tenant.id, name: settings.branding.name, currency: settings.currency, packs: settings.packs, origins: await tenantReturnOrigins(tenant.id), basePath: ctx.tenant?.basePath ?? "" },
          packId: input.packId,
          returnOrigin: input.returnOrigin,
          originContext: { requestOrigin: ctx.req.headers.origin ?? null },
        });
      } catch (error) {
        if (error instanceof Error && error.name === "UnknownPackError") throw new TRPCError({ code: "BAD_REQUEST", message: "Unknown credit pack." });
        if (error instanceof Error && error.name === "BillingUnavailableError") throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Payments are not available yet." });
        if (error instanceof Error && error.name === "CheckoutRateLimitError") throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Too many attempts. Wait a few minutes and try again." });
        throw error;
      }
    }),

  /** Called on amplify.is/w/<slug>/signin: mints a one-time code for the partner's own domain. */
  handoff: protectedProcedure
    .input(z.object({ slug: z.string().trim().max(40), returnUrl: z.string().trim().url().max(500) }))
    .mutation(async ({ ctx, input }) => {
      const tenant = await findTenantBySlug(input.slug);
      if (!tenant) throw new TRPCError({ code: "NOT_FOUND", message: "Unknown builder." });
      const target = new URL(input.returnUrl);
      const domains = await listTenantDomains(tenant.id);
      if (target.protocol !== "https:" || !domains.includes(target.hostname.toLowerCase())) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "That address is not connected to this builder." });
      }
      const base = ctx.baseUser ?? ctx.user;
      if (isTenantOpenId(base.openId)) throw new TRPCError({ code: "BAD_REQUEST", message: "Sign in again." });
      const code = await signHandoff({ openId: base.openId, tenantId: tenant.id, host: target.hostname.toLowerCase() });
      const next = `${target.pathname}${target.search}` || "/";
      return { url: `https://${target.hostname}/api/wl/claim?code=${encodeURIComponent(code)}&next=${encodeURIComponent(next)}` };
    }),

  // -------------------------------------------------------------------------
  // Partner management (Icelandic UI on amplify.is)
  // -------------------------------------------------------------------------
  mine: protectedProcedure.query(async ({ ctx }) => {
    if (ctx.tenant) return [];
    const rows = await listTenantsForOwner(ctx.user.openId, ctx.user.role === "admin");
    return rows.map(row => ({
      id: row.id,
      slug: row.slug,
      plan: row.plan,
      status: row.status,
      settings: row.settings,
      domains: row.domains,
      messagesLocale: row.messagesLocale,
      translatedKeys: row.messages && typeof row.messages === "object" ? Object.keys(row.messages as object).length : 0,
      isOwner: row.ownerOpenId === ctx.user.openId,
      createdAt: row.createdAt.toISOString(),
    }));
  }),

  create: protectedProcedure
    .input(z.object({ slug: z.string().trim().min(3).max(40), name: z.string().trim().min(2).max(60), plan: z.enum(WL_PLAN_IDS) }))
    .mutation(async ({ ctx, input }) => {
      if (ctx.tenant) throw new TRPCError({ code: "FORBIDDEN", message: "Stofnaðu white-label síður á amplify.is." });
      try {
        const existing = await listTenantsForOwner(ctx.user.openId);
        if (existing.length >= 5 && ctx.user.role !== "admin") throw new WhiteLabelError("Hámark 5 white-label síður á hvern aðgang.");
        const row = await createTenant({ ...input, ownerOpenId: ctx.user.openId });
        return { id: row.id, slug: row.slug };
      } catch (error) {
        toTrpc(error);
      }
    }),

  update: protectedProcedure
    .input(z.object({ id: z.number().int().positive(), settings: settingsInput }))
    .mutation(async ({ ctx, input }) => {
      try {
        const tenant = await getManagedTenant(ctx.baseUser ?? ctx.user, input.id);
        const row = await updateTenantSettings(tenant, input.settings);
        return { ok: true, settings: parseTenantSettings(row), stale: row.messagesLocale !== parseTenantSettings(row).locale };
      } catch (error) {
        toTrpc(error);
      }
    }),

  translate: protectedProcedure
    .input(z.object({ id: z.number().int().positive() }))
    .mutation(async ({ ctx, input }) => {
      try {
        const tenant = await getManagedTenant(ctx.baseUser ?? ctx.user, input.id);
        const settings = parseTenantSettings(tenant);
        const result = await translateWlMessages({ locale: settings.locale, languageName: settings.languageName, brandName: settings.branding.name, ownerOpenId: tenant.ownerOpenId });
        await setTenantMessages(tenant.id, settings.locale, result.messages);
        return { translated: result.translated, total: result.total, locale: settings.locale };
      } catch (error) {
        if (error instanceof Error && /not_configured|PlanningLlm/i.test(`${error.name} ${error.message}`)) {
          throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Þýðingarþjónustan svarar ekki núna. Reyndu aftur eftir smá stund." });
        }
        toTrpc(error);
      }
    }),

  addDomain: protectedProcedure
    .input(z.object({ id: z.number().int().positive(), host: z.string().trim().min(4).max(253) }))
    .mutation(async ({ ctx, input }) => {
      try {
        const tenant = await getManagedTenant(ctx.baseUser ?? ctx.user, input.id);
        return { domains: await addTenantDomain(tenant, input.host) };
      } catch (error) {
        toTrpc(error);
      }
    }),

  removeDomain: protectedProcedure
    .input(z.object({ id: z.number().int().positive(), host: z.string().trim().min(4).max(253) }))
    .mutation(async ({ ctx, input }) => {
      try {
        const tenant = await getManagedTenant(ctx.baseUser ?? ctx.user, input.id);
        return { domains: await removeTenantDomain(tenant, input.host) };
      } catch (error) {
        toTrpc(error);
      }
    }),

  statement: protectedProcedure
    .input(z.object({ id: z.number().int().positive(), month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/) }))
    .query(async ({ ctx, input }) => {
      try {
        const tenant = await getManagedTenant(ctx.baseUser ?? ctx.user, input.id);
        const [year, month] = input.month.split("-").map(Number);
        const from = new Date(Date.UTC(year, month - 1, 1));
        const to = new Date(Date.UTC(year, month, 1));
        const facts = await tenantPeriodFacts(tenant.id, from, to);
        const plan = getWlPlan(tenant.plan);
        const settings = parseTenantSettings(tenant);
        const statement = computeWlStatement({ plan, vatRate: settings.vatRate, grossIsk: facts.grossIsk, purchases: facts.purchases, creditsConsumed: facts.creditsConsumed, months: tenant.status === "active" ? 1 : 0 });
        return { month: input.month, plan: { id: plan.id, name: plan.name, wholesaleIsk: plan.wholesaleIsk, monthlyIsk: plan.monthlyIsk }, facts, statement };
      } catch (error) {
        toTrpc(error);
      }
    }),

  adminSet: adminProcedure
    .input(z.object({ id: z.number().int().positive(), plan: z.enum(WL_PLAN_IDS).optional(), status: z.enum(["trial", "active", "suspended"]).optional() }))
    .mutation(async ({ input }) => {
      try {
        const row = await adminUpdateTenant(input.id, { plan: input.plan, status: input.status });
        return { id: row.id, plan: row.plan, status: row.status };
      } catch (error) {
        toTrpc(error);
      }
    }),
});
