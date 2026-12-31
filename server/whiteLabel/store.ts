import { and, desc, eq, gte, inArray, lt, not, or, isNull, sql } from "drizzle-orm";
import { creditPurchases, creditsLedger, projects, tenantDomains, tenants, users, type Tenant, type User } from "../../drizzle/schema";
import { getDb } from "../db";
import { publicHost } from "../_core/origin";
import { startsWith } from "../_core/sqlDialect";
import {
  WL_RESERVED_SLUGS,
  WL_SLUG_PATTERN,
  defaultWlSettings,
  effectiveEngines,
  getWlPlan,
  tenantOpenId,
  tenantOutputLocale,
  wlSettingsSchema,
  type PublicTenant,
  type WlCurrency,
  type WlPlanId,
  type WlSettings,
} from "../../shared/whiteLabel";
import { WL_MESSAGES_EN, sanitizeWlMessages } from "../../shared/whiteLabelMessages";

export class WhiteLabelError extends Error {
  constructor(message: string, readonly code: "NOT_FOUND" | "BAD_REQUEST" | "FORBIDDEN" | "CONFLICT" = "BAD_REQUEST") {
    super(message);
  }
}

async function db() {
  const instance = await getDb();
  if (!instance) throw new Error("Database is not available");
  return instance;
}

export function parseTenantSettings(row: Pick<Tenant, "settings" | "slug">): WlSettings {
  const parsed = wlSettingsSchema.safeParse(row.settings);
  return parsed.success ? parsed.data : defaultWlSettings(row.slug);
}

export function normalizeHost(raw: string | null | undefined): string {
  return String(raw ?? "").split(",")[0].trim().toLowerCase().replace(/:\d+$/, "").replace(/\.$/, "");
}

const MAIN_HOSTS = new Set(["amplify.is", "www.amplify.is", "smidur-ontgpr4b.manus.space", "localhost", "127.0.0.1"]);
/** "trial" tenants are served (builds work, sales are off); "suspended" ones are not. */
export function isServedStatus(status: string): boolean {
  return status === "active" || status === "trial";
}

export function isMainHost(host: string): boolean {
  return MAIN_HOSTS.has(host) || host === publicHost() || /\.manus\.computer$/.test(host) || /\.manus\.space$/.test(host) || /\.apps\.whop\.com$/.test(host);
}

// ---------------------------------------------------------------------------
// Resolution (cached; tenants change rarely)
// ---------------------------------------------------------------------------
type CacheEntry = { tenant: Tenant | null; at: number };
const CACHE_MS = 30_000;
const hostCache = new Map<string, CacheEntry>();
const slugCache = new Map<string, CacheEntry>();

export function clearTenantCache() {
  hostCache.clear();
  slugCache.clear();
  userCache.clear();
}

export async function findTenantByHost(host: string): Promise<Tenant | null> {
  if (!host || isMainHost(host)) return null;
  const hit = hostCache.get(host);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.tenant;
  const d = await db();
  const [row] = await d.select({ tenant: tenants }).from(tenantDomains).innerJoin(tenants, eq(tenantDomains.tenantId, tenants.id)).where(eq(tenantDomains.host, host)).limit(1);
  const tenant = row?.tenant && isServedStatus(row.tenant.status) ? row.tenant : null;
  hostCache.set(host, { tenant, at: Date.now() });
  return tenant;
}

export async function findTenantBySlug(slug: string): Promise<Tenant | null> {
  if (!WL_SLUG_PATTERN.test(slug)) return null;
  const hit = slugCache.get(slug);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.tenant;
  const d = await db();
  const [row] = await d.select().from(tenants).where(eq(tenants.slug, slug)).limit(1);
  const tenant = row && isServedStatus(row.status) ? row : null;
  slugCache.set(slug, { tenant, at: Date.now() });
  return tenant;
}

/** Host match wins; the slug header is only honoured on Amplify's own hosts (amplify.is/w/<slug>). */
export async function resolveRequestTenant(headers: Record<string, string | string[] | undefined>): Promise<{ tenant: Tenant; basePath: string } | null> {
  const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) ?? "";
  const host = normalizeHost(first(headers["x-forwarded-host"]) || first(headers.host));
  const byHost = await findTenantByHost(host);
  if (byHost) return { tenant: byHost, basePath: "" };
  if (!isMainHost(host)) return null;
  const slug = first(headers["x-amplify-tenant"]).trim().toLowerCase();
  if (!slug) return null;
  const bySlug = await findTenantBySlug(slug);
  return bySlug ? { tenant: bySlug, basePath: `/w/${bySlug.slug}` } : null;
}

export function toPublicTenant(tenant: Tenant, basePath: string): PublicTenant {
  const settings = parseTenantSettings(tenant);
  const plan = getWlPlan(tenant.plan);
  const translated = tenant.messagesLocale === settings.locale ? sanitizeWlMessages(tenant.messages) : {};
  return {
    id: tenant.id,
    slug: tenant.slug,
    branding: settings.branding,
    engines: effectiveEngines(settings, plan),
    locale: settings.locale,
    languageName: settings.languageName,
    outputLocale: tenantOutputLocale(settings.locale),
    currency: settings.currency,
    packs: settings.packs,
    messages: { ...WL_MESSAGES_EN, ...translated },
    showBadge: !(plan.removableBadge && settings.branding.hideBadge),
    basePath,
  };
}

// ---------------------------------------------------------------------------
// Tenant-scoped identities
// ---------------------------------------------------------------------------
const userCache = new Map<string, { user: User; at: number }>();

export async function ensureTenantUser(tenant: Tenant, base: User): Promise<User> {
  const openId = tenantOpenId(tenant.id, base.openId);
  const hit = userCache.get(openId);
  if (hit && Date.now() - hit.at < 60_000) return hit.user;
  const d = await db();
  const settings = parseTenantSettings(tenant);
  const user = await d.transaction(async tx => {
    const inserted = await tx.insert(users).values({
      openId,
      name: base.name,
      email: base.email,
      loginMethod: base.loginMethod,
      role: "user",
      tenantId: tenant.id,
      lastSignedIn: new Date(),
    }).onConflictDoNothing({ target: users.openId }).returning();
    if (inserted.length > 0 && settings.signupCredits > 0) {
      await tx.insert(creditsLedger).values({ ownerOpenId: openId, amount: settings.signupCredits, idempotencyKey: "wl-signup", reason: "Welcome credits" }).onConflictDoNothing();
    }
    if (inserted[0]) return inserted[0];
    const [updated] = await tx.update(users).set({ name: base.name, email: base.email, lastSignedIn: new Date() }).where(eq(users.openId, openId)).returning();
    return updated;
  });
  // A namespaced identity is never an administrator, whatever the base account is.
  const safe = { ...user, role: "user" as const };
  userCache.set(openId, { user: safe, at: Date.now() });
  return safe;
}

// ---------------------------------------------------------------------------
// Owner / admin management
// ---------------------------------------------------------------------------
export async function createTenant(input: { slug: string; name: string; ownerOpenId: string; plan: WlPlanId }): Promise<Tenant> {
  const slug = input.slug.trim().toLowerCase();
  if (!WL_SLUG_PATTERN.test(slug) || WL_RESERVED_SLUGS.has(slug)) throw new WhiteLabelError("Slóðin þarf að vera 3–40 lágstafir, tölur eða bandstrik og má ekki vera frátekin.");
  const d = await db();
  const settings = defaultWlSettings(input.name.trim());
  const plan = getWlPlan(input.plan);
  settings.engines = [...plan.engines];
  const [row] = await d.insert(tenants).values({ slug, ownerOpenId: input.ownerOpenId, plan: plan.id, status: "trial", settings }).onConflictDoNothing({ target: tenants.slug }).returning();
  if (!row) throw new WhiteLabelError("Þessi slóð er þegar í notkun.", "CONFLICT");
  clearTenantCache();
  return row;
}

export async function listTenantsForOwner(ownerOpenId: string, all = false) {
  const d = await db();
  const rows = all ? await d.select().from(tenants).orderBy(desc(tenants.createdAt)) : await d.select().from(tenants).where(eq(tenants.ownerOpenId, ownerOpenId)).orderBy(desc(tenants.createdAt));
  if (!rows.length) return [];
  const domains = await d.select().from(tenantDomains).where(inArray(tenantDomains.tenantId, rows.map(row => row.id)));
  return rows.map(row => ({ ...row, settings: parseTenantSettings(row), domains: domains.filter(domain => domain.tenantId === row.id).map(domain => domain.host) }));
}

export async function getManagedTenant(actor: Pick<User, "openId" | "role">, tenantId: number): Promise<Tenant> {
  const d = await db();
  const [row] = await d.select().from(tenants).where(eq(tenants.id, tenantId)).limit(1);
  if (!row) throw new WhiteLabelError("White-label síðan fannst ekki.", "NOT_FOUND");
  if (row.ownerOpenId !== actor.openId && actor.role !== "admin") throw new WhiteLabelError("Þú hefur ekki aðgang að þessari síðu.", "FORBIDDEN");
  return row;
}

export async function updateTenantSettings(tenant: Tenant, next: WlSettings): Promise<Tenant> {
  const plan = getWlPlan(tenant.plan);
  const settings = { ...next, engines: effectiveEngines(next, plan) };
  if (!plan.removableBadge) settings.branding = { ...settings.branding, hideBadge: false };
  const d = await db();
  const [row] = await d.update(tenants).set({ settings }).where(eq(tenants.id, tenant.id)).returning();
  clearTenantCache();
  return row;
}

export async function adminUpdateTenant(tenantId: number, patch: { plan?: WlPlanId; status?: "trial" | "active" | "suspended" }): Promise<Tenant> {
  const d = await db();
  const [row] = await d.update(tenants).set({ ...(patch.plan ? { plan: patch.plan } : {}), ...(patch.status ? { status: patch.status } : {}) }).where(eq(tenants.id, tenantId)).returning();
  if (!row) throw new WhiteLabelError("White-label síðan fannst ekki.", "NOT_FOUND");
  clearTenantCache();
  return row;
}

export async function setTenantMessages(tenantId: number, locale: string, messages: Record<string, string>) {
  const d = await db();
  await d.update(tenants).set({ messages, messagesLocale: locale }).where(eq(tenants.id, tenantId));
  clearTenantCache();
}

export async function listTenantDomains(tenantId: number): Promise<string[]> {
  const d = await db();
  const rows = await d.select().from(tenantDomains).where(eq(tenantDomains.tenantId, tenantId));
  return rows.map(row => row.host);
}

export async function addTenantDomain(tenant: Tenant, rawHost: string): Promise<string[]> {
  const host = normalizeHost(rawHost.replace(/^https?:\/\//i, "").split("/")[0]);
  const { WL_HOST_PATTERN } = await import("../../shared/whiteLabel");
  if (!WL_HOST_PATTERN.test(host) || isMainHost(host)) throw new WhiteLabelError("Sláðu inn gilt lén, t.d. builder.dæmi.is (án https://).");
  const current = await listTenantDomains(tenant.id);
  if (current.includes(host)) return current;
  const plan = getWlPlan(tenant.plan);
  if (current.length >= plan.maxDomains) throw new WhiteLabelError(`${plan.name}-leiðin leyfir að hámarki ${plan.maxDomains} lén.`);
  const d = await db();
  const inserted = await d.insert(tenantDomains).values({ tenantId: tenant.id, host }).onConflictDoNothing({ target: tenantDomains.host }).returning();
  if (!inserted.length) throw new WhiteLabelError("Lénið er þegar tengt annarri síðu.", "CONFLICT");
  clearTenantCache();
  return [...current, host];
}

export async function removeTenantDomain(tenant: Tenant, host: string): Promise<string[]> {
  const d = await db();
  await d.delete(tenantDomains).where(and(eq(tenantDomains.tenantId, tenant.id), eq(tenantDomains.host, normalizeHost(host))));
  clearTenantCache();
  return listTenantDomains(tenant.id);
}

/** Origins Stripe may redirect a tenant buyer back to. */
export async function tenantReturnOrigins(tenantId: number): Promise<string[]> {
  return (await listTenantDomains(tenantId)).map(host => `https://${host}`);
}

// ---------------------------------------------------------------------------
// Statement data
// ---------------------------------------------------------------------------
export type TenantPeriodFacts = {
  customers: number;
  projects: number;
  purchases: number;
  grossMinor: number;
  grossIsk: number;
  currency: WlCurrency | "mixed";
  creditsConsumed: number;
};

export async function tenantPeriodFacts(tenantId: number, from: Date, to: Date): Promise<TenantPeriodFacts> {
  const d = await db();
  const prefix = `t${tenantId}:`;
  const [customers] = await d.select({ n: sql<number>`count(*)` }).from(users).where(eq(users.tenantId, tenantId));
  const [projectCount] = await d.select({ n: sql<number>`count(*)` }).from(projects).where(startsWith(projects.ownerOpenId, prefix));
  const sales = await d.select({ currency: creditPurchases.currency, minor: sql<number>`coalesce(sum(${creditPurchases.amountMinor}),0)`, isk: sql<number>`coalesce(sum(${creditPurchases.amountIsk}),0)`, n: sql<number>`count(*)` })
    .from(creditPurchases)
    .where(and(eq(creditPurchases.tenantId, tenantId), eq(creditPurchases.status, "paid"), gte(creditPurchases.paidAt, from), lt(creditPurchases.paidAt, to)))
    .groupBy(creditPurchases.currency);
  // Charges and their refunds; purchases, grants and welcome credits are not consumption.
  const [consumed] = await d.select({ total: sql<number>`coalesce(-sum(${creditsLedger.amount}),0)` }).from(creditsLedger).where(and(
    startsWith(creditsLedger.ownerOpenId, prefix),
    gte(creditsLedger.createdAt, from),
    lt(creditsLedger.createdAt, to),
    or(isNull(creditsLedger.idempotencyKey), and(...["stripe:", "admin-grant:", "wl-signup"].map(source => not(startsWith(creditsLedger.idempotencyKey, source))))),
    or(sql`${creditsLedger.amount} < 0`, sql`${creditsLedger.idempotencyKey} is not null`),
  ));
  const currencies = [...new Set(sales.map(row => row.currency))];
  return {
    customers: Number(customers?.n ?? 0),
    projects: Number(projectCount?.n ?? 0),
    purchases: sales.reduce((sum, row) => sum + Number(row.n), 0),
    grossMinor: sales.reduce((sum, row) => sum + Number(row.minor), 0),
    grossIsk: sales.reduce((sum, row) => sum + Number(row.isk), 0),
    currency: currencies.length === 1 ? (currencies[0] as WlCurrency) : currencies.length === 0 ? "isk" : "mixed",
    creditsConsumed: Math.max(0, Number(consumed?.total ?? 0)),
  };
}
