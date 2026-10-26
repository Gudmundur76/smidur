/**
 * Amplify MCP: build and publish tools (step 2).
 *
 * They call the same tRPC procedures as the web builder (projects.start / projects.publish), so credits,
 * rate limits, model availability, slug rules and listing generation behave exactly as in the UI.
 * Safety: spending credits and publishing publicly both need `confirm: true` AND a token created with the
 * "build" scope; without `confirm` the tools only preview what would happen.
 */
import { randomUUID } from "node:crypto";
import type { Request } from "express";
import { TRPCError } from "@trpc/server";
import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import { projectBuilds, projects } from "../../drizzle/schema";
import { getCreditBalance, getDb, getUserByOpenId, requireProjectAccess } from "../db";
import { identityFromManusUser } from "../_core/identity";
import { appRouter } from "../routers";
import { sharedRateHit } from "../sharedRateLimit";
import { MODEL_CHOICES, creditsForChoice } from "../../shared/aiModels";
import type { TokenIdentity } from "./tokens";

export const BUILD_SCOPE = "build";
export const CREATES_PER_HOUR = 5;
export const PUBLISHES_PER_HOUR = 10;

/** Engine templates (locked, tested cores) the builder picks automatically from the description. */
export const TEMPLATE_CATALOG = [
  { id: "match3", kind: "game", name: "Match-3 puzzle", say: "match-3 puzzle with cascades and levels" },
  { id: "quiz", kind: "game", name: "Quiz", say: "quiz game with categories, streaks and score" },
  { id: "idle", kind: "game", name: "Idle / incremental", say: "idle clicker with upgrades and offline progress" },
  { id: "td", kind: "game", name: "Tower defense", say: "tower defense with waves and upgrades" },
  { id: "platformer", kind: "game", name: "2D platformer", say: "2D platformer with levels, enemies and coins" },
  { id: "runner", kind: "game", name: "Endless runner", say: "endless runner with obstacles and score" },
  { id: "tafl", kind: "game", name: "Tafl board game", say: "Viking tafl board game against a bot" },
  { id: "custom-game", kind: "game", name: "Custom 2D game", say: "any other 2D browser game (shooter, arcade, adventure ...)" },
  { id: "website", kind: "website", name: "Website or web app", say: "landing page, business site, dashboard or small SaaS" },
] as const;

function ok(structured: Record<string, unknown>) {
  return { content: [{ type: "text" as const, text: JSON.stringify(structured, null, 2) }], structuredContent: structured };
}
function fail(message: string) {
  return { content: [{ type: "text" as const, text: `Error: ${message}` }], isError: true };
}
function why(error: unknown): string {
  if (error instanceof TRPCError) {
    const hint = error.code === "PRECONDITION_FAILED" || /inneign|credit/i.test(error.message) ? " (probably not enough credits: top up at https://amplify.is/inneign)" : "";
    return `${error.message}${hint}`;
  }
  return error instanceof Error ? error.message : "Unknown error";
}
const toStructured = (value: unknown) => JSON.parse(JSON.stringify(value)) as Record<string, unknown>;

export function hasBuildScope(identity: TokenIdentity) { return identity.scopes.includes(BUILD_SCOPE); }
const NEED_SCOPE = "This connection is read-only. Reconnect Amplify and approve “Build and publish”, or create a new key at https://amplify.is/tengingar with “Allow building and publishing” ticked.";

export function registerPlatformTools(server: import("@modelcontextprotocol/sdk/server/mcp.js").McpServer, identity: TokenIdentity, req: Request | undefined, origin: string) {
  const caller = async () => {
    const user = await getUserByOpenId(identity.openId);
    if (!user) throw new Error("Account not found");
    return appRouter.createCaller({ req: req as never, res: {} as never, user, identity: identityFromManusUser(user), tenant: null } as never);
  };
  const choices = MODEL_CHOICES.map(c => ({ id: c.id, label: c.label, maker: c.maker, speed: c.speed, tier: c.tier, credits: creditsForChoice(c.id) }));

  server.registerTool("amplify_list_templates", {
    title: "List templates and models",
    description: "What Amplify can build (game engines and website/app) and which AI model choices exist with their credit cost. Call this before amplify_create_project.",
    inputSchema: {},
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async () => {
    const balance = await getCreditBalance(identity.openId).catch(() => null);
    return ok({
      templates: TEMPLATE_CATALOG, modelChoices: choices, yourCreditBalance: balance,
      rules: ["Games are 2D and always in English (3D only as backdrops).", "The builder picks the matching engine template from the description automatically.", "Websites and apps follow the language of the description."],
    });
  });

  server.registerTool("amplify_create_project", {
    title: "Create a project from a description",
    description: "Starts building a game, website or app from a text description. COSTS CREDITS. Call first without confirm to get a preview (cost, balance); call again with confirm=true to start. Poll amplify_get_project_status with the returned projectId (builds take about 3–10 minutes). Requires a key with the build scope.",
    inputSchema: {
      description: z.string().trim().min(20).max(4000).describe("What to build, in a few sentences: genre/purpose, look, key features."),
      kind: z.enum(["game", "website"]).describe("'game' = 2D browser game; 'website' = website, web app or SaaS."),
      modelChoice: z.string().max(40).optional().describe("Model id from amplify_list_templates (default 'auto')."),
      confirm: z.boolean().default(false).describe("Must be true to spend credits and start the build."),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  }, async ({ description, kind, modelChoice, confirm }) => {
    try {
      const choice = MODEL_CHOICES.find(c => c.id === (modelChoice ?? "auto"));
      if (!choice) return fail(`Unknown modelChoice '${modelChoice}'. Valid: ${MODEL_CHOICES.map(c => c.id).join(", ")}.`);
      const credits = creditsForChoice(choice.id);
      const balance = await getCreditBalance(identity.openId);
      if (!confirm) {
        return ok({ preview: true, started: false, kind, model: choice.id, creditsToSpend: credits, yourCreditBalance: balance, enough: balance >= credits, next: "Call again with confirm=true to start the build and spend the credits." });
      }
      if (!hasBuildScope(identity)) return fail(NEED_SCOPE);
      if (balance < credits) return fail(`Not enough credits: this build costs ${credits}, you have ${balance}. Top up at https://amplify.is/inneign.`);
      const hit = await sharedRateHit(`mcp:create:${identity.tokenId}`, CREATES_PER_HOUR, 3_600_000);
      if (!hit.ok) return fail(`At most ${CREATES_PER_HOUR} projects per hour per key. Retry in ${Math.ceil(hit.retryAfterSec / 60)} min.`);
      const started = await (await caller()).projects.start({ prompt: description, idempotencyKey: randomUUID(), modelChoice: choice.id as never, game: kind === "game" });
      return ok({ started: true, projectId: started.projectId, buildId: started.buildId, charged: started.charged, builderUrl: `${origin}/stofa/${started.projectId}`, next: "Poll amplify_get_project_status until build.status is 'succeeded', then amplify_publish_project." });
    } catch (error) {
      return fail(why(error));
    }
  });

  server.registerTool("amplify_get_project_status", {
    title: "Project status",
    description: "Build status, current version, published state and public links of one of your projects.",
    inputSchema: { projectId: z.number().int().positive().describe("Project id from amplify_create_project or amplify_list_projects") },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async ({ projectId }) => {
    try {
      const db = await getDb();
      if (!db) throw new Error("Database is not available");
      await requireProjectAccess(db, identity.openId, projectId);
      const [p] = await db.select({ id: projects.id, name: projects.name, status: projects.status, currentVersion: projects.currentVersion, publicSlug: projects.publicSlug, publishedVersion: projects.publishedVersion, publishedAt: projects.publishedAt }).from(projects).where(eq(projects.id, projectId)).limit(1);
      if (!p) return fail("Project not found.");
      const [b] = await db.select({ id: projectBuilds.id, kind: projectBuilds.kind, status: projectBuilds.status, stage: projectBuilds.stage, resultVersion: projectBuilds.resultVersion, summary: projectBuilds.summary, updatedAt: projectBuilds.updatedAt }).from(projectBuilds).where(eq(projectBuilds.projectId, projectId)).orderBy(desc(projectBuilds.createdAt)).limit(1);
      const published = Boolean(p.publishedVersion && p.publicSlug);
      return ok(toStructured({
        projectId: p.id, name: p.name, projectStatus: p.status, currentVersion: p.currentVersion,
        build: b ? { id: b.id, status: b.status, stage: b.stage, resultVersion: b.resultVersion, summary: b.summary?.slice(0, 300) ?? null, updatedAt: b.updatedAt } : null,
        published, publishedStale: published && p.publishedVersion !== p.currentVersion,
        publicUrl: published ? `${origin}/share/${p.publicSlug}` : null, mcpUrl: published ? `${origin}/share/${p.publicSlug}/mcp` : null,
        builderUrl: `${origin}/stofa/${p.id}`,
        next: b?.status === "running" ? "Build in progress; check again in about a minute." : published ? "Published." : "Build finished; call amplify_publish_project to make it public.",
      }));
    } catch (error) {
      return fail(why(error));
    }
  });

  server.registerTool("amplify_publish_project", {
    title: "Publish a project",
    description: "Publishes the project's latest version to a public URL (amplify.is/share/<slug>) and gives it its own public MCP endpoint. Anyone with the link can see it. Call without confirm for a preview; confirm=true to publish. Requires a key with the build scope.",
    inputSchema: {
      projectId: z.number().int().positive(),
      confirm: z.boolean().default(false).describe("Must be true to make the project public."),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  }, async ({ projectId, confirm }) => {
    try {
      const db = await getDb();
      if (!db) throw new Error("Database is not available");
      await requireProjectAccess(db, identity.openId, projectId);
      if (!confirm) return ok({ preview: true, published: false, next: "Publishing makes the project publicly visible. Call again with confirm=true." });
      if (!hasBuildScope(identity)) return fail(NEED_SCOPE);
      const hit = await sharedRateHit(`mcp:publish:${identity.tokenId}`, PUBLISHES_PER_HOUR, 3_600_000);
      if (!hit.ok) return fail(`At most ${PUBLISHES_PER_HOUR} publishes per hour per key.`);
      const result = await (await caller()).projects.publish({ projectId });
      const slug = (result as { project?: { publicSlug?: string | null } }).project?.publicSlug;
      return ok({ published: true, projectId, publicUrl: slug ? `${origin}/share/${slug}` : null, mcpUrl: slug ? `${origin}/share/${slug}/mcp` : null });
    } catch (error) {
      return fail(why(error));
    }
  });
}
