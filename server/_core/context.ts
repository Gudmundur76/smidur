import type { CreateExpressContextOptions } from "@trpc/server/adapters/express";
import type { Tenant, User } from "../../drizzle/schema";
import type { AuthIdentity } from "../../shared/auth";
import { sdk } from "./sdk";
import { identityFromManusUser } from "./identity";
import { authenticateNeonRequest } from "./neonAuth";
import { ensureTenantUser, resolveRequestTenant } from "../whiteLabel/store";

export type TenantContext = { row: Tenant; basePath: string };

export type TrpcContext = {
  req: CreateExpressContextOptions["req"];
  res: CreateExpressContextOptions["res"];
  /** Inside a white-label builder this is the tenant-scoped identity (projects/credits isolated per partner). */
  user: User | null;
  identity: AuthIdentity | null;
  /** Phase 84: white-label partner serving this request (custom domain or amplify.is/w/<slug>). */
  tenant?: TenantContext | null;
  /** The signed-in Amplify account behind a tenant-scoped user. */
  baseUser?: User | null;
};

export async function createContext(
  opts: CreateExpressContextOptions
): Promise<TrpcContext> {
  let user: User | null = null;

  user = await authenticateNeonRequest(opts.req);
  if (!user) {
    try {
      user = await sdk.authenticateRequest(opts.req);
    } catch (error) {
      // Authentication is optional for public procedures.
      user = null;
    }
  }

  let tenant: TenantContext | null = null;
  try {
    const resolved = await resolveRequestTenant(opts.req.headers);
    if (resolved) tenant = { row: resolved.tenant, basePath: resolved.basePath };
  } catch (error) {
    console.warn("[WhiteLabel] tenant resolution failed", error instanceof Error ? error.message : "unknown");
  }

  const baseUser = user;
  if (tenant && user) {
    try {
      user = await ensureTenantUser(tenant.row, user);
    } catch (error) {
      console.warn("[WhiteLabel] tenant identity failed", error instanceof Error ? error.message : "unknown");
      user = null;
    }
  }

  return {
    req: opts.req,
    res: opts.res,
    user,
    identity: user ? identityFromManusUser(user) : null,
    tenant,
    baseUser,
  };
}
