import { sql } from "drizzle-orm";
import { boolean, check, date, doublePrecision, index, integer, jsonb, pgEnum, primaryKey, serial, text, timestamp, uniqueIndex, varchar } from "drizzle-orm/pg-core";
import { pgTable } from "./table";

export const userRoleEnum = pgEnum("user_role", ["user", "admin"]);
export const authProviderEnum = pgEnum("auth_provider", ["manus", "neon", "telegram"]);
export const projectStatusEnum = pgEnum("project_status", ["draft", "ready"]);
export const projectMemberRoleEnum = pgEnum("project_member_role", ["owner", "editor", "viewer"]);
export const projectInviteStatusEnum = pgEnum("project_invite_status", ["pending", "accepted", "revoked"]);
export const feedbackCategoryEnum = pgEnum("feedback_category", ["bug", "idea", "question", "other"]);
export const feedbackStatusEnum = pgEnum("feedback_status", ["new", "reviewed"]);
export const projectBuildStatusEnum = pgEnum("project_build_status", ["running", "succeeded", "failed"]);
export const projectBuildKindEnum = pgEnum("project_build_kind", ["create", "edit", "fix", "manual"]);
export const aiUsageEventCategoryEnum = pgEnum("ai_usage_event_category", [
  "suggestion",
  "design_plan",
  "architect",
  "codegen",
  "visual",
  "marketing_copy",
]);

export const users = pgTable("users", {
  id: serial("id").primaryKey(),
  openId: varchar("openId", { length: 64 }).notNull().unique(),
  name: text("name"),
  email: varchar("email", { length: 320 }),
  loginMethod: varchar("loginMethod", { length: 64 }),
  role: userRoleEnum("role").default("user").notNull(),
  createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updatedAt", { withTimezone: true }).defaultNow().notNull(),
  lastSignedIn: timestamp("lastSignedIn", { withTimezone: true }).defaultNow().notNull(),
  /** Phase 84: white-label tenant this namespaced user belongs to (null = amplify.is). */
  tenantId: integer("tenantId"),
});

export const authIdentities = pgTable("auth_identities", {
  id: serial("id").primaryKey(),
  userId: integer("userId").notNull().references(() => users.id, { onDelete: "cascade" }),
  provider: authProviderEnum("provider").notNull(),
  providerSubject: varchar("providerSubject", { length: 255 }).notNull(),
  email: varchar("email", { length: 320 }),
  createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
  lastSeenAt: timestamp("lastSeenAt", { withTimezone: true }).defaultNow().notNull(),
}, table => ({
  providerSubjectUnique: uniqueIndex("auth_identities_provider_subject_unique").on(table.provider, table.providerSubject),
  userProviderUnique: uniqueIndex("auth_identities_user_provider_unique").on(table.userId, table.provider),
  userIndex: index("auth_identities_user_idx").on(table.userId),
}));

export const projects = pgTable("projects", {
  id: serial("id").primaryKey(),
  ownerOpenId: varchar("ownerOpenId", { length: 64 }).notNull().references(() => users.openId, { onDelete: "cascade" }),
  idempotencyKey: varchar("idempotencyKey", { length: 64 }).notNull(),
  name: varchar("name", { length: 160 }).notNull(),
  prompt: text("prompt").notNull(),
  suggestion: text("suggestion"),
  /** Visitor-facing language and market context for generated content (Phase 41). */
  locale: varchar("locale", { length: 16 }).default("is-IS").notNull(),
  market: varchar("market", { length: 32 }).default("iceland").notNull(),
  currentVersion: integer("currentVersion").default(1).notNull(),
  publicSlug: varchar("publicSlug", { length: 80 }).unique(),
  /** Owner settings for the public per-project MCP endpoint; null = defaults (on, all read-only tools). */
  mcp: jsonb("mcp").$type<{ enabled: boolean; tools: string[] } | null>(),
  publishedVersion: integer("publishedVersion"),
  publishedAt: timestamp("publishedAt", { withTimezone: true }),
  /** Phase 80: public English game listing for SEO/GEO (shared/gameListing.ts); null for websites. */
  listing: jsonb("listing"),
  status: projectStatusEnum("status").default("draft").notNull(),
  createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updatedAt", { withTimezone: true }).defaultNow().notNull(),
}, table => ({
  idempotencyKeyUnique: uniqueIndex("projects_idempotency_key_unique").on(table.idempotencyKey),
  ownerIndex: index("projects_owner_idx").on(table.ownerOpenId),
}));

export const projectMemberships = pgTable("project_memberships", {
  id: serial("id").primaryKey(),
  projectId: integer("projectId").notNull().references(() => projects.id, { onDelete: "cascade" }),
  userOpenId: varchar("userOpenId", { length: 64 }).notNull().references(() => users.openId, { onDelete: "cascade" }),
  role: projectMemberRoleEnum("role").notNull().default("viewer"),
  createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updatedAt", { withTimezone: true }).defaultNow().notNull(),
}, table => ({
  projectUserUnique: uniqueIndex("project_memberships_project_user_unique").on(table.projectId, table.userOpenId),
  projectIndex: index("project_memberships_project_idx").on(table.projectId),
  userIndex: index("project_memberships_user_idx").on(table.userOpenId),
}));

export const projectInvites = pgTable("project_invites", {
  id: serial("id").primaryKey(),
  projectId: integer("projectId").notNull().references(() => projects.id, { onDelete: "cascade" }),
  email: varchar("email", { length: 320 }).notNull(),
  role: projectMemberRoleEnum("role").notNull().default("viewer"),
  tokenHash: varchar("tokenHash", { length: 64 }).notNull().unique(),
  invitedByOpenId: varchar("invitedByOpenId", { length: 64 }).notNull().references(() => users.openId, { onDelete: "cascade" }),
  status: projectInviteStatusEnum("status").notNull().default("pending"),
  expiresAt: timestamp("expiresAt", { withTimezone: true }).notNull(),
  acceptedAt: timestamp("acceptedAt", { withTimezone: true }),
  createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
}, table => ({
  projectStatusIndex: index("project_invites_project_status_idx").on(table.projectId, table.status),
  emailIndex: index("project_invites_email_idx").on(table.email),
}));

export const projectVersions = pgTable("project_versions", {
  id: serial("id").primaryKey(),
  projectId: integer("projectId").notNull().references(() => projects.id, { onDelete: "cascade" }),
  ownerOpenId: varchar("ownerOpenId", { length: 64 }).notNull().references(() => users.openId, { onDelete: "cascade" }),
  version: integer("version").notNull(),
  prompt: text("prompt").notNull(),
  suggestion: text("suggestion").notNull(),
  appType: varchar("appType", { length: 40 }).notNull(),
  spec: jsonb("spec").$type<Record<string, unknown>>().notNull(),
  kind: varchar("kind", { length: 16 }).default("spec").notNull(),
  files: jsonb("files").$type<Array<{ path: string; content: string }>>(),
  bundle: text("bundle"),
  css: text("css"),
  createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
}, table => ({
  projectVersionUnique: uniqueIndex("project_versions_project_version_unique").on(table.projectId, table.version),
  projectIndex: index("project_versions_project_idx").on(table.projectId),
  ownerIndex: index("project_versions_owner_idx").on(table.ownerOpenId),
}));

/** Phase 69: end users of a generated app (separate from Amplify accounts; scoped to one project). */
export const appUsers = pgTable("app_users", {
  id: serial("id").primaryKey(),
  projectId: integer("projectId").notNull().references(() => projects.id, { onDelete: "cascade" }),
  email: varchar("email", { length: 200 }).notNull(),
  name: varchar("name", { length: 120 }),
  passwordHash: varchar("passwordHash", { length: 200 }).notNull(),
  role: varchar("role", { length: 16 }).$type<"member" | "staff" | "admin">().notNull().default("member"),
  disabled: boolean("disabled").notNull().default(false),
  createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
  lastSignedInAt: timestamp("lastSignedInAt", { withTimezone: true }),
}, table => ({
  projectEmailUnique: uniqueIndex("app_users_project_email_unique").on(table.projectId, table.email),
}));
/** Phase 69: bearer sessions for app users; only the SHA-256 of the token is stored. */
export const appSessions = pgTable("app_sessions", {
  id: serial("id").primaryKey(),
  tokenHash: varchar("tokenHash", { length: 64 }).notNull(),
  appUserId: integer("appUserId").notNull().references(() => appUsers.id, { onDelete: "cascade" }),
  projectId: integer("projectId").notNull().references(() => projects.id, { onDelete: "cascade" }),
  expiresAt: timestamp("expiresAt", { withTimezone: true }).notNull(),
  createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
}, table => ({
  tokenUnique: uniqueIndex("app_sessions_token_unique").on(table.tokenHash),
  userIndex: index("app_sessions_user_idx").on(table.appUserId),
}));
export const projectEntityRecords = pgTable("project_entity_records", {
  id: serial("id").primaryKey(),
  projectId: integer("projectId").notNull().references(() => projects.id, { onDelete: "cascade" }),
  ownerOpenId: varchar("ownerOpenId", { length: 64 }).notNull().references(() => users.openId, { onDelete: "cascade" }),
  entityId: varchar("entityId", { length: 64 }).notNull(),
  /** Phase 69: the app user who created the record (null = anonymous submit or owner-created). */
  authorAppUserId: integer("authorAppUserId").references(() => appUsers.id, { onDelete: "set null" }),
  data: jsonb("data").$type<Record<string, unknown>>().notNull(),
  createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updatedAt", { withTimezone: true }).defaultNow().notNull(),
}, table => ({
  projectEntityIndex: index("project_entity_records_project_entity_idx").on(table.projectId, table.entityId),
  ownerIndex: index("project_entity_records_owner_idx").on(table.ownerOpenId),
  authorIndex: index("project_entity_records_author_idx").on(table.projectId, table.entityId, table.authorAppUserId),
}));

export const auditEvents = pgTable("audit_events", {
  id: serial("id").primaryKey(),
  projectId: integer("projectId").references(() => projects.id, { onDelete: "cascade" }),
  actorOpenId: varchar("actorOpenId", { length: 64 }).notNull().references(() => users.openId, { onDelete: "cascade" }),
  eventType: varchar("eventType", { length: 64 }).notNull(),
  entityType: varchar("entityType", { length: 64 }),
  entityId: varchar("entityId", { length: 128 }),
  metadata: jsonb("metadata").$type<Record<string, unknown>>().default({}).notNull(),
  createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
}, table => ({
  projectCreatedIndex: index("audit_events_project_created_idx").on(table.projectId, table.createdAt),
  actorCreatedIndex: index("audit_events_actor_created_idx").on(table.actorOpenId, table.createdAt),
  typeIndex: index("audit_events_type_idx").on(table.eventType),
}));

export const creditsLedger = pgTable("credits_ledger", {
  id: serial("id").primaryKey(),
  ownerOpenId: varchar("ownerOpenId", { length: 64 }).notNull().references(() => users.openId, { onDelete: "cascade" }),
  projectId: integer("projectId").references(() => projects.id, { onDelete: "set null" }),
  amount: integer("amount").notNull(),
  idempotencyKey: varchar("idempotencyKey", { length: 128 }),
  reason: varchar("reason", { length: 120 }).notNull(),
  createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
}, table => ({
  ownerIndex: index("credits_owner_idx").on(table.ownerOpenId),
  projectIndex: index("credits_project_idx").on(table.projectId),
  idempotencyUnique: uniqueIndex("credits_owner_idempotency_unique").on(table.ownerOpenId, table.idempotencyKey),
  amountNonZero: check("credits_amount_nonzero", sql`${table.amount} <> 0`),
}));

export const betaFeedback = pgTable("beta_feedback", {
  id: serial("id").primaryKey(),
  userOpenId: varchar("userOpenId", { length: 64 }).notNull().references(() => users.openId, { onDelete: "cascade" }),
  projectId: integer("projectId").references(() => projects.id, { onDelete: "set null" }),
  category: feedbackCategoryEnum("category").notNull(),
  message: text("message").notNull(),
  pagePath: varchar("pagePath", { length: 200 }),
  status: feedbackStatusEnum("status").default("new").notNull(),
  createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
}, table => ({
  createdIndex: index("beta_feedback_created_idx").on(table.createdAt),
  userIndex: index("beta_feedback_user_idx").on(table.userOpenId),
  messageLength: check("beta_feedback_message_length", sql`char_length(${table.message}) between 5 and 2000`),
}));

export const projectBuilds = pgTable("project_builds", {
  id: serial("id").primaryKey(),
  projectId: integer("projectId").notNull().references(() => projects.id, { onDelete: "cascade" }),
  ownerOpenId: varchar("ownerOpenId", { length: 64 }).notNull().references(() => users.openId, { onDelete: "cascade" }),
  requestedBy: varchar("requestedBy", { length: 64 }).notNull().references(() => users.openId, { onDelete: "cascade" }),
  kind: projectBuildKindEnum("kind").notNull(),
  status: projectBuildStatusEnum("status").default("running").notNull(),
  stage: varchar("stage", { length: 40 }).default("queued").notNull(),
  request: text("request").notNull(),
  baseVersion: integer("baseVersion"),
  resultVersion: integer("resultVersion"),
  creditsCharged: integer("creditsCharged").default(0).notNull(),
  model: varchar("model", { length: 128 }),
  /** Model the user picked (shared/aiModels MODEL_CHOICE_IDS); null = automatic chain. */
  modelChoice: varchar("modelChoice", { length: 24 }),
  summary: text("summary"),
  error: text("error"),
  /** Live progress while running (plan + files being written), see server/codegen/progress.ts. */
  progress: jsonb("progress"),
  /** Phase 34: website the build recreates (site_imports.id), only for builds started from a URL. */
  sourceImportId: integer("sourceImportId").references(() => siteImports.id, { onDelete: "set null" }),
  /** LLM usage over every model call of the build (including failed attempts that returned a reply). */
  llmCalls: integer("llmCalls").default(0).notNull(),
  promptTokens: integer("promptTokens").default(0).notNull(),
  completionTokens: integer("completionTokens").default(0).notNull(),
  /** Provider-reported cost in micro-USD (OpenRouter). Calls without a reported cost are counted in unpricedCalls. */
  costMicroUsd: integer("costMicroUsd").default(0).notNull(),
  unpricedCalls: integer("unpricedCalls").default(0).notNull(),
  createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updatedAt", { withTimezone: true }).defaultNow().notNull().$onUpdate(() => new Date()),
  finishedAt: timestamp("finishedAt", { withTimezone: true }),
}, table => ({
  projectIndex: index("project_builds_project_idx").on(table.projectId, table.createdAt),
  ownerIndex: index("project_builds_owner_idx").on(table.ownerOpenId),
  runningUnique: uniqueIndex("project_builds_one_running").on(table.projectId).where(sql`${table.status} = 'running'`),
}));
/**
 * Phase 38: one row per AI provider call. Unlike the aggregate fields on project_builds this
 * keeps the model/provider of every attempt, so mixed OpenRouter + Manus builds are costed correctly.
 * Prompts and replies are deliberately not stored.
 */
export const aiUsageEvents = pgTable("ai_usage_events", {
  id: serial("id").primaryKey(),
  ownerOpenId: varchar("ownerOpenId", { length: 64 }).notNull().references(() => users.openId, { onDelete: "cascade" }),
  projectId: integer("projectId").references(() => projects.id, { onDelete: "cascade" }),
  projectBuildId: integer("projectBuildId").references(() => projectBuilds.id, { onDelete: "cascade" }),
  category: aiUsageEventCategoryEnum("category").notNull(),
  provider: varchar("provider", { length: 16 }).notNull(),
  model: varchar("model", { length: 128 }).notNull(),
  promptTokens: integer("promptTokens").default(0).notNull(),
  completionTokens: integer("completionTokens").default(0).notNull(),
  /** Provider-reported cost in micro-USD; null when the provider reports no cost and it must be estimated. */
  costMicroUsd: integer("costMicroUsd"),
  /** True when costMicroUsd is an estimate (for example a Manus list-price estimate). */
  estimated: boolean("estimated").default(false).notNull(),
  durationMs: integer("durationMs").default(0).notNull(),
  createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
}, table => ({
  createdIndex: index("ai_usage_events_created_idx").on(table.createdAt),
  buildIndex: index("ai_usage_events_build_idx").on(table.projectBuildId, table.createdAt),
  projectIndex: index("ai_usage_events_project_idx").on(table.projectId, table.createdAt),
  ownerIndex: index("ai_usage_events_owner_idx").on(table.ownerOpenId, table.createdAt),
}));
export type AiUsageEvent = typeof aiUsageEvents.$inferSelect;
export type InsertAiUsageEvent = typeof aiUsageEvents.$inferInsert;
export type User = typeof users.$inferSelect;
export type InsertUser = typeof users.$inferInsert;
export type AuthIdentityRecord = typeof authIdentities.$inferSelect;
export type Project = typeof projects.$inferSelect;
export type InsertProject = typeof projects.$inferInsert;
export type ProjectMembership = typeof projectMemberships.$inferSelect;
export type ProjectInvite = typeof projectInvites.$inferSelect;
export type ProjectVersion = typeof projectVersions.$inferSelect;
export type ProjectEntityRecord = typeof projectEntityRecords.$inferSelect;
export type AuditEvent = typeof auditEvents.$inferSelect;
export type CreditLedgerEntry = typeof creditsLedger.$inferSelect;
export type BetaFeedback = typeof betaFeedback.$inferSelect;
export type ProjectBuild = typeof projectBuilds.$inferSelect;

// ---------------------------------------------------------------------------
// Phase 22 — credit purchases through Stripe Checkout.
// Stripe owns the money; these rows store only what the buyer is entitled to
// and the identifiers needed for fulfilment and deduplication.
// ---------------------------------------------------------------------------
export const creditPurchaseStatusEnum = pgEnum("credit_purchase_status", ["pending", "paid", "failed", "expired"]);
export const creditPurchases = pgTable("credit_purchases", {
  id: serial("id").primaryKey(),
  userOpenId: varchar("userOpenId", { length: 64 }).notNull().references(() => users.openId, { onDelete: "cascade" }),
  packId: varchar("packId", { length: 40 }).notNull(),
  credits: integer("credits").notNull(),
  // Cached list price in whole krónur so the purchase history needs no Stripe
  // round-trip per row. Stripe remains the source of truth for the charge.
  amountIsk: integer("amountIsk").notNull(),
  /** Phase 84: white-label sale (null = Amplify's own packs), its currency and Stripe minor amount. */
  tenantId: integer("tenantId"),
  currency: varchar("currency", { length: 3 }).default("isk").notNull(),
  amountMinor: integer("amountMinor"),
  status: creditPurchaseStatusEnum("status").default("pending").notNull(),
  checkoutSessionId: varchar("checkoutSessionId", { length: 255 }).notNull(),
  paymentIntentId: varchar("paymentIntentId", { length: 255 }),
  paidAt: timestamp("paidAt", { withTimezone: true }),
  createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updatedAt", { withTimezone: true }).defaultNow().notNull().$onUpdate(() => new Date()),
}, table => ({
  sessionUnique: uniqueIndex("credit_purchases_session_unique").on(table.checkoutSessionId),
  userCreatedIndex: index("credit_purchases_user_created_idx").on(table.userOpenId, table.createdAt),
  creditsPositive: check("credit_purchases_credits_positive", sql`${table.credits} > 0`),
  amountPositive: check("credit_purchases_amount_positive", sql`${table.amountIsk} > 0`),
}));
export type CreditPurchase = typeof creditPurchases.$inferSelect;

// Processed Stripe webhook event ids, so a redelivered event is a no-op.
export const stripeEvents = pgTable("stripe_events", {
  eventId: varchar("eventId", { length: 255 }).primaryKey(),
  type: varchar("type", { length: 80 }).notNull(),
  processedAt: timestamp("processedAt", { withTimezone: true }).defaultNow().notNull(),
});

// ---- Phase 27: marketing kit -----------------------------------------------------
export const marketingImageJobStatusEnum = pgEnum("marketing_image_job_status", ["running", "succeeded", "failed"]);
/** One campaign = one brief, brand, copy and up to three text-free master photos rendered into channel formats. */
export const marketingCampaigns = pgTable("marketing_campaigns", {
  id: serial("id").primaryKey(),
  projectId: integer("projectId").notNull().references(() => projects.id, { onDelete: "cascade" }),
  createdBy: varchar("createdBy", { length: 64 }).notNull().references(() => users.openId, { onDelete: "cascade" }),
  name: varchar("name", { length: 80 }).notNull(),
  layout: varchar("layout", { length: 16 }).default("overlay").notNull(),
  formats: jsonb("formats").$type<string[]>().notNull(),
  brief: jsonb("brief").notNull(),
  brand: jsonb("brand").notNull(),
  copy: jsonb("copy"),
  visuals: jsonb("visuals").notNull(),
  /** Bumped on every change; previews are cached per revision. */
  revision: integer("revision").default(1).notNull(),
  createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updatedAt", { withTimezone: true }).defaultNow().notNull().$onUpdate(() => new Date()),
}, table => ({
  projectIndex: index("marketing_campaigns_project_idx").on(table.projectId, table.updatedAt),
}));
export const marketingImageJobs = pgTable("marketing_image_jobs", {
  id: serial("id").primaryKey(),
  campaignId: integer("campaignId").notNull().references(() => marketingCampaigns.id, { onDelete: "cascade" }),
  projectId: integer("projectId").notNull().references(() => projects.id, { onDelete: "cascade" }),
  requestedBy: varchar("requestedBy", { length: 64 }).notNull().references(() => users.openId, { onDelete: "cascade" }),
  family: varchar("family", { length: 12 }).notNull(),
  quality: varchar("quality", { length: 12 }).notNull(),
  status: marketingImageJobStatusEnum("status").default("running").notNull(),
  prompt: text("prompt").notNull(),
  creditsCharged: integer("creditsCharged").default(0).notNull(),
  model: varchar("model", { length: 128 }),
  costMicroUsd: integer("costMicroUsd").default(0).notNull(),
  error: text("error"),
  createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updatedAt", { withTimezone: true }).defaultNow().notNull().$onUpdate(() => new Date()),
  finishedAt: timestamp("finishedAt", { withTimezone: true }),
}, table => ({
  campaignIndex: index("marketing_image_jobs_campaign_idx").on(table.campaignId, table.createdAt),
  requesterIndex: index("marketing_image_jobs_requester_idx").on(table.requestedBy, table.status),
  oneRunningPerFamily: uniqueIndex("marketing_image_jobs_one_running").on(table.campaignId, table.family).where(sql`${table.status} = 'running'`),
  creditsNonNegative: check("marketing_image_jobs_credits_nonnegative", sql`${table.creditsCharged} >= 0`),
}));
export type MarketingCampaignRow = typeof marketingCampaigns.$inferSelect;
export type MarketingImageJobRow = typeof marketingImageJobs.$inferSelect;

/**
 * Phase 28: visits to a published project, one row per project and UTC day.
 * Counted once per browser session from the public page; no cookies, IP addresses
 * or visitor identifiers are stored.
 */
export const projectDailyViews = pgTable("project_daily_views", {
  projectId: integer("projectId").notNull().references(() => projects.id, { onDelete: "cascade" }),
  day: date("day", { mode: "string" }).notNull(),
  views: integer("views").default(0).notNull(),
  updatedAt: timestamp("updatedAt", { withTimezone: true }).defaultNow().notNull(),
}, table => ({
  pk: primaryKey({ columns: [table.projectId, table.day] }),
  viewsNonNegative: check("project_daily_views_nonnegative", sql`${table.views} >= 0`),
}));

export type ProjectDailyView = typeof projectDailyViews.$inferSelect;
/**
 * Phase 34 — "Endurgera vef úr slóð": a validated snapshot of a public website the user inspected
 * (text, navigation, forms, contacts, image references). Owner-only; referenced by public UUID.
 */
export const siteImports = pgTable("site_imports", {
  id: serial("id").primaryKey(),
  publicId: varchar("publicId", { length: 36 }).notNull(),
  ownerOpenId: varchar("ownerOpenId", { length: 64 }).notNull().references(() => users.openId, { onDelete: "cascade" }),
  url: text("url").notNull(),
  host: varchar("host", { length: 253 }).notNull(),
  snapshot: jsonb("snapshot").notNull(),
  pageCount: integer("pageCount").default(0).notNull(),
  imageCount: integer("imageCount").default(0).notNull(),
  createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
}, table => ({
  publicIdUnique: uniqueIndex("site_imports_public_id_unique").on(table.publicId),
  ownerIndex: index("site_imports_owner_idx").on(table.ownerOpenId, table.createdAt),
}));
export type SiteImportRow = typeof siteImports.$inferSelect;

/**
 * Phase 35 — a user's own Postiz workspace, connected with Postiz OAuth2.
 * The access token is sealed with AES-256-GCM (server/social/crypto.ts) and never leaves the server.
 */
export const socialConnections = pgTable("social_connections", {
  id: serial("id").primaryKey(),
  ownerOpenId: varchar("ownerOpenId", { length: 64 }).notNull().references(() => users.openId, { onDelete: "cascade" }),
  provider: varchar("provider", { length: 16 }).default("postiz").notNull(),
  organizationId: varchar("organizationId", { length: 128 }).notNull(),
  organizationName: varchar("organizationName", { length: 200 }).default("").notNull(),
  accountName: varchar("accountName", { length: 200 }),
  tokenCiphertext: text("tokenCiphertext").notNull(),
  /** oauth (Postiz OAuth app consent) | api_key (the user's own Postiz workspace API key). */
  authMethod: varchar("authMethod", { length: 16 }).default("oauth").notNull(),
  /** active | invalid (token rejected by Postiz; user must reconnect). */
  status: varchar("status", { length: 16 }).default("active").notNull(),
  createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updatedAt", { withTimezone: true }).defaultNow().notNull(),
}, table => ({
  ownerProviderUnique: uniqueIndex("social_connections_owner_provider_unique").on(table.ownerOpenId, table.provider),
}));
export type SocialConnectionRow = typeof socialConnections.$inferSelect;

/** Single-use OAuth `state` values (stored hashed) binding a Postiz consent to the user who started it. */
export const socialOauthStates = pgTable("social_oauth_states", {
  id: serial("id").primaryKey(),
  stateHash: varchar("stateHash", { length: 64 }).notNull(),
  ownerOpenId: varchar("ownerOpenId", { length: 64 }).notNull().references(() => users.openId, { onDelete: "cascade" }),
  returnPath: varchar("returnPath", { length: 300 }).default("/").notNull(),
  expiresAt: timestamp("expiresAt", { withTimezone: true }).notNull(),
  usedAt: timestamp("usedAt", { withTimezone: true }),
  createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
}, table => ({
  stateHashUnique: uniqueIndex("social_oauth_states_hash_unique").on(table.stateHash),
  ownerIndex: index("social_oauth_states_owner_idx").on(table.ownerOpenId, table.createdAt),
}));

/** Images already uploaded to a Postiz workspace, keyed by content hash, so retries do not re-upload. */
export const socialMedia = pgTable("social_media", {
  id: serial("id").primaryKey(),
  connectionId: integer("connectionId").notNull().references(() => socialConnections.id, { onDelete: "cascade" }),
  contentHash: varchar("contentHash", { length: 64 }).notNull(),
  mediaId: varchar("mediaId", { length: 200 }).notNull(),
  path: text("path").notNull(),
  createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
}, table => ({
  connectionHashUnique: uniqueIndex("social_media_connection_hash_unique").on(table.connectionId, table.contentHash),
}));

/**
 * One "Deila" action: a Visual Kit image or campaign creative sent to one or more Postiz channels.
 * `idempotencyKey` (per user) makes a double-click or retry return the same share instead of posting twice.
 */
export const socialShares = pgTable("social_shares", {
  id: serial("id").primaryKey(),
  publicId: varchar("publicId", { length: 36 }).notNull(),
  idempotencyKey: varchar("idempotencyKey", { length: 36 }).notNull(),
  ownerOpenId: varchar("ownerOpenId", { length: 64 }).notNull().references(() => users.openId, { onDelete: "cascade" }),
  projectId: integer("projectId").notNull().references(() => projects.id, { onDelete: "cascade" }),
  connectionId: integer("connectionId").references(() => socialConnections.id, { onDelete: "set null" }),
  source: jsonb("source").notNull(),
  mode: varchar("mode", { length: 12 }).notNull(),
  scheduledAt: timestamp("scheduledAt", { withTimezone: true }),
  content: text("content").notNull(),
  channels: jsonb("channels").default(sql`'[]'::jsonb`).notNull(),
  /** sending | sent | partial | failed | cancelled */
  status: varchar("status", { length: 16 }).default("sending").notNull(),
  error: text("error"),
  createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updatedAt", { withTimezone: true }).defaultNow().notNull(),
}, table => ({
  publicIdUnique: uniqueIndex("social_shares_public_id_unique").on(table.publicId),
  ownerKeyUnique: uniqueIndex("social_shares_owner_key_unique").on(table.ownerOpenId, table.idempotencyKey),
  projectIndex: index("social_shares_project_idx").on(table.projectId, table.createdAt),
}));
export type SocialShareRow = typeof socialShares.$inferSelect;

/** Phase 36 — Netlify deploy token (sealed per user) so Amplify can push static exports. */
export const deployConnections = pgTable("deploy_connections", {
  id: serial("id").primaryKey(),
  ownerOpenId: varchar("ownerOpenId", { length: 64 }).notNull().references(() => users.openId, { onDelete: "cascade" }),
  provider: varchar("provider", { length: 16 }).default("netlify").notNull(),
  accountName: varchar("accountName", { length: 200 }).default("").notNull(),
  tokenCiphertext: text("tokenCiphertext").notNull(),
  /** active | invalid (token rejected by Netlify; user must reconnect). */
  status: varchar("status", { length: 16 }).default("active").notNull(),
  createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updatedAt", { withTimezone: true }).defaultNow().notNull(),
}, table => ({
  ownerProviderUnique: uniqueIndex("deploy_connections_owner_provider_unique").on(table.ownerOpenId, table.provider),
}));
export type DeployConnectionRow = typeof deployConnections.$inferSelect;

/** One Netlify site (or generic static host record) deployed from an Amplify project. */
export const siteDeployments = pgTable("site_deployments", {
  id: serial("id").primaryKey(),
  projectId: integer("projectId").notNull().references(() => projects.id, { onDelete: "cascade" }),
  ownerOpenId: varchar("ownerOpenId", { length: 64 }).notNull().references(() => users.openId, { onDelete: "cascade" }),
  provider: varchar("provider", { length: 16 }).default("netlify").notNull(),
  siteId: varchar("siteId", { length: 128 }).notNull(),
  siteName: varchar("siteName", { length: 120 }).notNull(),
  deployUrl: varchar("deployUrl", { length: 400 }).default("").notNull(),
  /** state of the latest deploy: queued | building | ready | error (Netlify vocabulary). */
  state: varchar("state", { length: 16 }).default("queued").notNull(),
  customDomain: varchar("customDomain", { length: 200 }),
  sslOk: boolean("sslOk").default(false).notNull(),
  lastVersion: integer("lastVersion"),
  createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updatedAt", { withTimezone: true }).defaultNow().notNull(),
}, table => ({
  projectUnique: uniqueIndex("site_deployments_project_unique").on(table.projectId, table.provider),
  ownerIndex: index("site_deployments_owner_idx").on(table.ownerOpenId, table.updatedAt),
}));
export type SiteDeploymentRow = typeof siteDeployments.$inferSelect;

// ---- Phase 37: GitHub sync ----------------------------------------------------------
/** One encrypted GitHub user token per Amplify user. The token never leaves the server. */
export const githubConnections = pgTable("github_connections", {
  id: serial("id").primaryKey(),
  ownerOpenId: varchar("ownerOpenId", { length: 64 }).notNull().references(() => users.openId, { onDelete: "cascade" }),
  githubUserId: varchar("githubUserId", { length: 64 }).notNull(),
  githubLogin: varchar("githubLogin", { length: 120 }).notNull(),
  tokenCiphertext: text("tokenCiphertext").notNull(),
  scopes: varchar("scopes", { length: 500 }).default("").notNull(),
  status: varchar("status", { length: 16 }).default("active").notNull(),
  createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updatedAt", { withTimezone: true }).defaultNow().notNull(),
}, table => ({
  ownerUnique: uniqueIndex("github_connections_owner_unique").on(table.ownerOpenId),
  githubUserIndex: index("github_connections_github_user_idx").on(table.githubUserId),
}));
export type GithubConnectionRow = typeof githubConnections.$inferSelect;

/** Short-lived OAuth state; only the hash is persisted. */
export const githubOauthStates = pgTable("github_oauth_states", {
  id: serial("id").primaryKey(),
  stateHash: varchar("stateHash", { length: 64 }).notNull().unique(),
  ownerOpenId: varchar("ownerOpenId", { length: 64 }).notNull().references(() => users.openId, { onDelete: "cascade" }),
  returnPath: varchar("returnPath", { length: 300 }).notNull().default("/"),
  expiresAt: timestamp("expiresAt", { withTimezone: true }).notNull(),
  createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
}, table => ({
  ownerExpiryIndex: index("github_oauth_states_owner_expiry_idx").on(table.ownerOpenId, table.expiresAt),
}));
export type GithubOauthStateRow = typeof githubOauthStates.$inferSelect;

/** Project-level repository/branch binding. One project can have one active GitHub target. */
export const githubProjectLinks = pgTable("github_project_links", {
  id: serial("id").primaryKey(),
  projectId: integer("projectId").notNull().references(() => projects.id, { onDelete: "cascade" }),
  ownerOpenId: varchar("ownerOpenId", { length: 64 }).notNull().references(() => users.openId, { onDelete: "cascade" }),
  githubRepoId: varchar("githubRepoId", { length: 64 }).notNull(),
  repoFullName: varchar("repoFullName", { length: 200 }).notNull(),
  branch: varchar("branch", { length: 200 }).notNull(),
  lastRemoteSha: varchar("lastRemoteSha", { length: 64 }),
  lastAmplifyVersion: integer("lastAmplifyVersion"),
  syncMode: varchar("syncMode", { length: 16 }).default("manual").notNull(),
  createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updatedAt", { withTimezone: true }).defaultNow().notNull(),
}, table => ({
  projectUnique: uniqueIndex("github_project_links_project_unique").on(table.projectId),
  ownerProjectIndex: index("github_project_links_owner_project_idx").on(table.ownerOpenId, table.projectId),
  repoIndex: index("github_project_links_repo_idx").on(table.repoFullName),
}));
export type GithubProjectLinkRow = typeof githubProjectLinks.$inferSelect;

/** Audit trail for explicit sync actions; provider tokens and source contents are never stored here. */
export const githubSyncEvents = pgTable("github_sync_events", {
  id: serial("id").primaryKey(),
  projectId: integer("projectId").notNull().references(() => projects.id, { onDelete: "cascade" }),
  ownerOpenId: varchar("ownerOpenId", { length: 64 }).notNull().references(() => users.openId, { onDelete: "cascade" }),
  direction: varchar("direction", { length: 8 }).notNull(),
  status: varchar("status", { length: 16 }).notNull(),
  branch: varchar("branch", { length: 200 }).notNull(),
  commitSha: varchar("commitSha", { length: 64 }),
  idempotencyKey: varchar("idempotencyKey", { length: 64 }).notNull(),
  message: varchar("message", { length: 160 }).notNull(),
  error: varchar("error", { length: 500 }),
  createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
}, table => ({
  ownerKeyUnique: uniqueIndex("github_sync_events_owner_key_unique").on(table.ownerOpenId, table.idempotencyKey),
  projectCreatedIndex: index("github_sync_events_project_created_idx").on(table.projectId, table.createdAt),
}));
export type GithubSyncEventRow = typeof githubSyncEvents.$inferSelect;

/** Phase 64 — beta: áhugasemdir safnaðar á opinberu forsíðunni (einstakt netfang). */
export const betaSignups = pgTable("beta_signups", {
  id: serial("id").primaryKey(),
  name: varchar("name", { length: 120 }).notNull(),
  email: varchar("email", { length: 200 }).notNull(),
  note: varchar("note", { length: 500 }),
  createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
}, table => ({
  emailUnique: uniqueIndex("beta_signups_email_unique").on(table.email),
}));

/** Phase 64 — beta: inngangskóðar; eitt openId má ekki halda mörgum kóðum. */
export const betaCodes = pgTable("beta_codes", {
  id: serial("id").primaryKey(),
  code: varchar("code", { length: 24 }).notNull(),
  label: varchar("label", { length: 80 }),
  usedByOpenId: varchar("usedByOpenId", { length: 64 }),
  usedAt: timestamp("usedAt", { withTimezone: true }),
  createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
}, table => ({
  codeUnique: uniqueIndex("beta_codes_code_unique").on(table.code),
  usedByIndex: uniqueIndex("beta_codes_used_by_unique").on(table.usedByOpenId),
}));

/**
 * Phase 75: best-of-two automatic design fixes. A free visual fix of a website generates two
 * alternative edits of the same base version; the first becomes the build's result version, the
 * second waits here until the builder has screenshotted and reviewed it. Adopting it creates a
 * new version; rows are short-lived (deleted on adoption or after a day).
 */
export const buildCandidates = pgTable("build_candidates", {
  id: serial("id").primaryKey(),
  buildId: integer("buildId").notNull().references(() => projectBuilds.id, { onDelete: "cascade" }),
  projectId: integer("projectId").notNull().references(() => projects.id, { onDelete: "cascade" }),
  files: jsonb("files").$type<Array<{ path: string; content: string }>>().notNull(),
  bundle: text("bundle").notNull(),
  css: text("css").notNull(),
  summary: text("summary"),
  model: varchar("model", { length: 128 }),
  createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
}, table => ({
  buildIndex: uniqueIndex("build_candidates_build_unique").on(table.buildId),
  projectIndex: index("build_candidates_project_idx").on(table.projectId),
}));

/** Phase 83: personal API tokens for the Amplify MCP server (sha256 hash only; the token is shown once). */
export const apiTokens = pgTable("api_tokens", {
  id: serial("id").primaryKey(),
  userOpenId: varchar("userOpenId", { length: 64 }).notNull().references(() => users.openId, { onDelete: "cascade" }),
  name: varchar("name", { length: 80 }).notNull(),
  tokenHash: varchar("tokenHash", { length: 64 }).notNull(),
  prefix: varchar("prefix", { length: 16 }).notNull(),
  scopes: varchar("scopes", { length: 120 }).default("read,export").notNull(),
  lastUsedAt: timestamp("lastUsedAt", { withTimezone: true }),
  expiresAt: timestamp("expiresAt", { withTimezone: true }),
  revokedAt: timestamp("revokedAt", { withTimezone: true }),
  createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
}, table => ({
  tokenHashUnique: uniqueIndex("api_tokens_hash_unique").on(table.tokenHash),
  userIndex: index("api_tokens_user_idx").on(table.userOpenId),
}));


/** Phase 84: white-label partners. Settings JSON follows shared/whiteLabel.ts wlSettingsSchema. */
export const tenants = pgTable("tenants", {
  id: serial("id").primaryKey(),
  slug: varchar("slug", { length: 40 }).notNull().unique(),
  ownerOpenId: varchar("ownerOpenId", { length: 64 }).notNull().references(() => users.openId, { onDelete: "restrict" }),
  status: varchar("status", { length: 16 }).default("active").notNull(),
  plan: varchar("plan", { length: 16 }).default("studio").notNull(),
  settings: jsonb("settings").notNull(),
  /** Machine-translated interface strings (key -> text) for settings.locale. */
  messages: jsonb("messages"),
  messagesLocale: varchar("messagesLocale", { length: 35 }),
  createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updatedAt", { withTimezone: true }).defaultNow().notNull().$onUpdate(() => new Date()),
}, table => ({
  ownerIndex: index("tenants_owner_idx").on(table.ownerOpenId),
}));
export type Tenant = typeof tenants.$inferSelect;

export const tenantDomains = pgTable("tenant_domains", {
  id: serial("id").primaryKey(),
  tenantId: integer("tenantId").notNull().references(() => tenants.id, { onDelete: "cascade" }),
  host: varchar("host", { length: 253 }).notNull().unique(),
  createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
}, table => ({
  tenantIndex: index("tenant_domains_tenant_idx").on(table.tenantId),
}));
export type TenantDomain = typeof tenantDomains.$inferSelect;

/** Phase 88: an Amplify user's Stripe Connect (Express) account that receives their apps' sales. */
export const payoutAccounts = pgTable("payout_accounts", {
  id: serial("id").primaryKey(),
  ownerOpenId: varchar("ownerOpenId", { length: 64 }).notNull().references(() => users.openId, { onDelete: "cascade" }),
  provider: varchar("provider", { length: 16 }).notNull().default("stripe"),
  stripeAccountId: varchar("stripeAccountId", { length: 64 }).notNull(),
  country: varchar("country", { length: 2 }).notNull(),
  chargesEnabled: boolean("chargesEnabled").notNull().default(false),
  payoutsEnabled: boolean("payoutsEnabled").notNull().default(false),
  detailsSubmitted: boolean("detailsSubmitted").notNull().default(false),
  createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updatedAt", { withTimezone: true }).defaultNow().notNull(),
}, table => ({
  ownerUnique: uniqueIndex("payout_accounts_owner_unique").on(table.ownerOpenId),
  stripeUnique: uniqueIndex("payout_accounts_stripe_unique").on(table.stripeAccountId),
}));

/** Phase 88: products/prices an app owner sells inside one generated app. */
export const appProducts = pgTable("app_products", {
  id: serial("id").primaryKey(),
  projectId: integer("projectId").notNull().references(() => projects.id, { onDelete: "cascade" }),
  slug: varchar("slug", { length: 48 }).notNull(),
  name: varchar("name", { length: 120 }).notNull(),
  description: varchar("description", { length: 500 }).notNull().default(""),
  /** Stripe minor units (ISK is sent ×100). */
  amount: integer("amount").notNull(),
  currency: varchar("currency", { length: 3 }).notNull(),
  active: boolean("active").notNull().default(true),
  createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updatedAt", { withTimezone: true }).defaultNow().notNull(),
}, table => ({
  projectSlugUnique: uniqueIndex("app_products_project_slug_unique").on(table.projectId, table.slug),
}));

/** Phase 88: one Stripe Checkout purchase made inside a generated app. */
export const appOrders = pgTable("app_orders", {
  id: serial("id").primaryKey(),
  projectId: integer("projectId").notNull().references(() => projects.id, { onDelete: "cascade" }),
  productId: integer("productId").references(() => appProducts.id, { onDelete: "set null" }),
  productSlug: varchar("productSlug", { length: 48 }).notNull(),
  productName: varchar("productName", { length: 120 }).notNull(),
  quantity: integer("quantity").notNull().default(1),
  amount: integer("amount").notNull(),
  currency: varchar("currency", { length: 3 }).notNull(),
  feeAmount: integer("feeAmount").notNull().default(0),
  status: varchar("status", { length: 16 }).$type<"pending" | "paid" | "expired" | "refunded">().notNull().default("pending"),
  appUserId: integer("appUserId").references(() => appUsers.id, { onDelete: "set null" }),
  customerEmail: varchar("customerEmail", { length: 200 }),
  stripeAccountId: varchar("stripeAccountId", { length: 64 }).notNull(),
  stripeSessionId: varchar("stripeSessionId", { length: 255 }),
  stripePaymentIntentId: varchar("stripePaymentIntentId", { length: 255 }),
  livemode: boolean("livemode").notNull().default(false),
  createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
  paidAt: timestamp("paidAt", { withTimezone: true }),
}, table => ({
  sessionUnique: uniqueIndex("app_orders_session_unique").on(table.stripeSessionId),
  projectIndex: index("app_orders_project_idx").on(table.projectId, table.createdAt),
  userIndex: index("app_orders_user_idx").on(table.projectId, table.appUserId),
}));

/** Phase 93 — shared fixed-window rate limits (works across all server instances). */
export const rateWindows = pgTable("rate_windows", {
  key: varchar("key", { length: 160 }).primaryKey(),
  windowStart: timestamp("windowStart", { withTimezone: true }).defaultNow().notNull(),
  count: integer("count").default(0).notNull(),
});

/** Phase 106: one Telegram Stars purchase made inside a published game opened as a Telegram Mini App. */
export const telegramPurchases = pgTable("telegram_purchases", {
  id: serial("id").primaryKey(),
  projectId: integer("projectId").notNull().references(() => projects.id, { onDelete: "cascade" }),
  itemId: varchar("itemId", { length: 48 }).notNull(),
  title: varchar("title", { length: 64 }).notNull(),
  stars: integer("stars").notNull(),
  consumable: boolean("consumable").notNull().default(true),
  /** Telegram user ids exceed 2^31, so they are stored as decimal strings. */
  telegramUserId: varchar("telegramUserId", { length: 24 }).notNull(),
  status: varchar("status", { length: 16 }).$type<"pending" | "paid" | "failed" | "refunded">().notNull().default("pending"),
  chargeId: varchar("chargeId", { length: 255 }),
  createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
  paidAt: timestamp("paidAt", { withTimezone: true }),
  /** Set when a consumable item (Second Wind, Surge) has been used in the game; unused paid rows are the player's stock. */
  consumedAt: timestamp("consumedAt", { withTimezone: true }),
}, table => ({
  chargeUnique: uniqueIndex("telegram_purchases_charge_unique").on(table.chargeId),
  userIndex: index("telegram_purchases_user_idx").on(table.projectId, table.telegramUserId),
}));

/**
 * Phase 108: Amplify Game Studio credit packs bought with Telegram Stars (XTR).
 * successful_payment marks a row paid exactly once (unique charge id) and grants the credits in
 * the same transaction; a refund marks it refunded and removes the credits again.
 */
export const telegramCreditPurchases = pgTable("telegram_credit_purchases", {
  id: serial("id").primaryKey(),
  ownerOpenId: varchar("ownerOpenId", { length: 64 }).notNull().references(() => users.openId, { onDelete: "cascade" }),
  telegramUserId: varchar("telegramUserId", { length: 24 }).notNull(),
  packId: varchar("packId", { length: 32 }).notNull(),
  credits: integer("credits").notNull(),
  stars: integer("stars").notNull(),
  status: varchar("status", { length: 16 }).$type<"pending" | "paid" | "failed" | "refunded">().notNull().default("pending"),
  chargeId: varchar("chargeId", { length: 255 }),
  createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
  paidAt: timestamp("paidAt", { withTimezone: true }),
}, table => ({
  chargeUnique: uniqueIndex("telegram_credit_purchases_charge_unique").on(table.chargeId),
  ownerIndex: index("telegram_credit_purchases_owner_idx").on(table.ownerOpenId, table.createdAt),
}));

/** Phase 122: Whop pack purchases. Created `pending` at checkout, paid exactly once by the verified payment.succeeded webhook. */
export const whopCreditPurchases = pgTable("whop_credit_purchases", {
  id: serial("id").primaryKey(),
  ownerOpenId: varchar("ownerOpenId", { length: 64 }).notNull().references(() => users.openId, { onDelete: "cascade" }),
  packId: varchar("packId", { length: 32 }).notNull(),
  credits: integer("credits").notNull(),
  priceCents: integer("priceCents").notNull(),
  status: varchar("status", { length: 16 }).$type<"pending" | "paid" | "failed" | "refunded">().notNull().default("pending"),
  checkoutConfigId: varchar("checkoutConfigId", { length: 64 }),
  paymentId: varchar("paymentId", { length: 64 }),
  createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
  paidAt: timestamp("paidAt", { withTimezone: true }),
}, table => ({
  paymentUnique: uniqueIndex("whop_credit_purchases_payment_unique").on(table.paymentId),
  ownerIndex: index("whop_credit_purchases_owner_idx").on(table.ownerOpenId, table.createdAt),
}));

/**
 * Phase 110: Telegram referrals. First touch wins (one row per invitee). The inviter earns
 * TELEGRAM_REFERRAL_BONUS credits once, when the invitee first buys a Studio pack.
 */
export const telegramReferrals = pgTable("telegram_referrals", {
  id: serial("id").primaryKey(),
  inviteeTelegramId: varchar("inviteeTelegramId", { length: 32 }).notNull().unique(),
  inviterTelegramId: varchar("inviterTelegramId", { length: 32 }).notNull(),
  slug: varchar("slug", { length: 80 }),
  source: varchar("source", { length: 16 }).notNull(),
  createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
  qualifiedAt: timestamp("qualifiedAt", { withTimezone: true }),
  rewardedAt: timestamp("rewardedAt", { withTimezone: true }),
}, table => ({
  inviterIdx: index("telegram_referrals_inviter_idx").on(table.inviterTelegramId),
}));
export type TelegramReferral = typeof telegramReferrals.$inferSelect;

/** Phase 111: per-chat game boards — best score per player in the chat a Mini App was opened from (chat_instance). */
export const telegramChatScores = pgTable("telegram_chat_scores", {
  id: serial("id").primaryKey(),
  slug: varchar("slug", { length: 80 }).notNull(),
  chatInstance: varchar("chatInstance", { length: 32 }).notNull(),
  telegramUserId: varchar("telegramUserId", { length: 32 }).notNull(),
  name: varchar("name", { length: 40 }).notNull(),
  bestScore: integer("bestScore").notNull(),
  plays: integer("plays").default(1).notNull(),
  updatedAt: timestamp("updatedAt", { withTimezone: true }).defaultNow().notNull(),
}, table => ({
  playerIdx: uniqueIndex("telegram_chat_scores_player_idx").on(table.slug, table.chatInstance, table.telegramUserId),
  boardIdx: index("telegram_chat_scores_board_idx").on(table.slug, table.chatInstance, table.bestScore),
}));
export type TelegramChatScore = typeof telegramChatScores.$inferSelect;

// ---- Phase 131: asset pipeline (style memory + provenance) -------------------------
/** One style memory per project: palette, fonts, art style, tone, banned elements. Sent with generations (only the needed parts). */
export const projectStyles = pgTable("project_styles", {
  projectId: integer("projectId").primaryKey().references(() => projects.id, { onDelete: "cascade" }),
  style: jsonb("style").notNull(),
  updatedAt: timestamp("updatedAt", { withTimezone: true }).defaultNow().notNull().$onUpdate(() => new Date()),
});
/** Every AI-generated asset: what was asked, which model answered, what it cost, whether a human reviewed it. */
export const assetProvenance = pgTable("asset_provenance", {
  id: serial("id").primaryKey(),
  projectId: integer("projectId").references(() => projects.id, { onDelete: "cascade" }),
  kind: varchar("kind", { length: 32 }).notNull(),
  label: varchar("label", { length: 160 }),
  prompt: text("prompt").notNull(),
  model: varchar("model", { length: 120 }).notNull(),
  seed: varchar("seed", { length: 64 }),
  aspect: varchar("aspect", { length: 16 }),
  costUsd: doublePrecision("costUsd"),
  durationMs: integer("durationMs"),
  assetRef: varchar("assetRef", { length: 300 }),
  reviewStatus: varchar("reviewStatus", { length: 16 }).default("unreviewed").notNull(),
  createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
}, table => ({
  projectIndex: index("asset_provenance_project_idx").on(table.projectId, table.createdAt),
}));

/** Old public slugs after a rename: /share/<oldSlug> 301-redirects to the project's current slug (SEO-safe). */
export const slugRedirects = pgTable("slug_redirects", {
  oldSlug: varchar("oldSlug", { length: 80 }).primaryKey(),
  projectId: integer("projectId").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

/** Daily call counts per public project MCP endpoint and tool (no IPs, no arguments are stored). */
export const projectMcpUsage = pgTable("project_mcp_usage", {
  projectId: integer("projectId").notNull().references(() => projects.id, { onDelete: "cascade" }),
  day: date("day").notNull(),
  tool: varchar("tool", { length: 60 }).notNull(),
  calls: integer("calls").default(0).notNull(),
}, table => ({
  pk: primaryKey({ columns: [table.projectId, table.day, table.tool] }),
}));

/** OAuth 2.1 (public clients, PKCE) for a project's MCP endpoint: dynamically registered clients. */
export const mcpOauthClients = pgTable("mcp_oauth_clients", {
  clientId: varchar("clientId", { length: 64 }).primaryKey(),
  projectId: integer("projectId").references(() => projects.id, { onDelete: "cascade" }),
  name: varchar("name", { length: 120 }).notNull(),
  redirectUris: jsonb("redirectUris").$type<string[]>().notNull(),
  createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
}, table => ({
  projectIndex: index("mcp_oauth_clients_project_idx").on(table.projectId),
}));
/** One row per user consent: holds the one-time code, then the hashed access/refresh tokens (never the raw values). */
export const mcpOauthGrants = pgTable("mcp_oauth_grants", {
  id: serial("id").primaryKey(),
  projectId: integer("projectId").notNull().references(() => projects.id, { onDelete: "cascade" }),
  clientId: varchar("clientId", { length: 64 }).notNull().references(() => mcpOauthClients.clientId, { onDelete: "cascade" }),
  appUserId: integer("appUserId").notNull().references(() => appUsers.id, { onDelete: "cascade" }),
  scope: varchar("scope", { length: 80 }).notNull(),
  redirectUri: text("redirectUri").notNull(),
  codeHash: varchar("codeHash", { length: 64 }),
  codeChallenge: varchar("codeChallenge", { length: 128 }),
  codeExpiresAt: timestamp("codeExpiresAt", { withTimezone: true }),
  accessHash: varchar("accessHash", { length: 64 }),
  accessExpiresAt: timestamp("accessExpiresAt", { withTimezone: true }),
  refreshHash: varchar("refreshHash", { length: 64 }),
  refreshExpiresAt: timestamp("refreshExpiresAt", { withTimezone: true }),
  createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
}, table => ({
  codeUnique: uniqueIndex("mcp_oauth_grants_code_unique").on(table.codeHash),
  accessIndex: index("mcp_oauth_grants_access_idx").on(table.accessHash),
  refreshIndex: index("mcp_oauth_grants_refresh_idx").on(table.refreshHash),
  userIndex: index("mcp_oauth_grants_user_idx").on(table.appUserId),
}));

/** OAuth 2.1 for the Amplify platform MCP (amplify.is/api/mcp). A pending row (pendingId) becomes a code, then a refresh grant; each access token is a short-lived api_tokens row. */
export const platformOauthGrants = pgTable("platform_oauth_grants", {
  id: serial("id").primaryKey(),
  pendingId: varchar("pendingId", { length: 40 }),
  clientId: varchar("clientId", { length: 64 }).notNull().references(() => mcpOauthClients.clientId, { onDelete: "cascade" }),
  userOpenId: varchar("userOpenId", { length: 64 }).references(() => users.openId, { onDelete: "cascade" }),
  scope: varchar("scope", { length: 80 }).notNull(),
  redirectUri: text("redirectUri").notNull(),
  state: text("state").default("").notNull(),
  codeChallenge: varchar("codeChallenge", { length: 128 }),
  codeHash: varchar("codeHash", { length: 64 }),
  expiresAt: timestamp("expiresAt", { withTimezone: true }),
  accessTokenId: integer("accessTokenId"),
  refreshHash: varchar("refreshHash", { length: 64 }),
  refreshExpiresAt: timestamp("refreshExpiresAt", { withTimezone: true }),
  createdAt: timestamp("createdAt", { withTimezone: true }).defaultNow().notNull(),
}, table => ({
  pendingUnique: uniqueIndex("platform_oauth_grants_pending_unique").on(table.pendingId),
  codeUnique: uniqueIndex("platform_oauth_grants_code_unique").on(table.codeHash),
  refreshIndex: index("platform_oauth_grants_refresh_idx").on(table.refreshHash),
  userIndex: index("platform_oauth_grants_user_idx").on(table.userOpenId),
}));

/** Web play scores for published games (self-reported by the game runtime, one row per visitor per UTC day). Anonymous: visitorId is a random browser id, never an account. */
export const gameScores = pgTable("game_scores", {
  id: serial("id").primaryKey(),
  slug: varchar("slug", { length: 80 }).notNull(),
  visitorId: varchar("visitorId", { length: 40 }).notNull(),
  day: varchar("day", { length: 10 }).notNull(),
  nick: varchar("nick", { length: 24 }).notNull(),
  bestScore: integer("bestScore").notNull(),
  plays: integer("plays").default(1).notNull(),
  updatedAt: timestamp("updatedAt", { withTimezone: true }).defaultNow().notNull(),
}, table => ({
  visitorDayIdx: uniqueIndex("game_scores_visitor_day_idx").on(table.slug, table.visitorId, table.day),
  boardIdx: index("game_scores_board_idx").on(table.slug, table.day, table.bestScore),
}));
export type GameScore = typeof gameScores.$inferSelect;
