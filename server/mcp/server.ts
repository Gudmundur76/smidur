/**
 * Phase 83 — Amplify MCP server (Streamable HTTP, stateless JSON).
 *
 * Endpoint: POST /api/mcp with `Authorization: Bearer amp_…` (personal token from /tengingar).
 * Tools let any MCP client (Manus, Claude, Cursor …) list the user's Amplify projects, inspect
 * versions/builds and export a compiled version as a standalone static site (ZIP download URL or
 * single files) that can be deployed to any host under the user's own domain.
 */
import { randomBytes } from "node:crypto";
import type { Express, Request, Response } from "express";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { and, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { projectBuilds, projectVersions } from "../../drizzle/schema";
import { getDb, getProjectCodeVersion, listProjects, listProjectVersions, requireProjectAccess } from "../db";
import { amplifySubmitBase, buildStaticExport, type StaticExportResult } from "../exportStatic";
import { buildNativeExport } from "../nativeExport";
import { storageGetSignedUrl, storagePut } from "../storage";
import { isGameSpec, gameDimensionOfSpec } from "../../shared/gameListing";
import { registerPlatformTools } from "./platformTools";
import { bearerToken, isApiTokenActive, verifyApiToken, type TokenIdentity } from "./tokens";
import { clientIp, sharedRateBlocked, sharedRateHit } from "../sharedRateLimit";

import { origin, platformResourceMetadataUrl } from "./platformOauth";
export const MCP_PATH = "/api/mcp";
export const MCP_DOWNLOAD_PREFIX = "/api/mcp/download/";
const SERVER_NAME = "amplify-mcp-server";
const SERVER_VERSION = "1.0.0";
const DOWNLOAD_TTL_MS = 60 * 60 * 1000;
const MAX_FILE_BYTES = 4 * 1024 * 1024;
const TEXT_FILE = /\.(?:html?|css|js|mjs|json|txt|svg|xml|md)$/i;
const CALLS_PER_MINUTE = 60;
const EXPORTS_PER_MINUTE = 6;
/** Pre-auth budget per client IP (all requests) and failed-auth lockout per IP. */
const IP_REQUESTS_PER_MINUTE = 240;
const AUTH_FAILURES_PER_MINUTE = 10;

type ProjectType = "website" | "game";

// ---------------------------------------------------------------- rate limits (per token)
const windows = new Map<string, number[]>();
export class McpRateLimitError extends Error {}
export function enforceMcpRateLimit(key: string, limit: number, now = Date.now()) {
  const recent = (windows.get(key) ?? []).filter(at => now - at < 60_000);
  if (recent.length >= limit) throw new McpRateLimitError(`Rate limit: at most ${limit} requests per minute. Wait a moment and retry.`);
  recent.push(now);
  windows.set(key, recent);
  if (windows.size > 5000) windows.clear();
}

/** Global (all instances) limit; throws McpRateLimitError when exceeded. */
export async function enforceSharedMcpLimit(key: string, limit: number) {
  const hit = await sharedRateHit(`mcp:${key}`, limit);
  if (!hit.ok) throw new McpRateLimitError(`Rate limit: at most ${limit} requests per minute. Retry in ${hit.retryAfterSec}s.`);
  enforceMcpRateLimit(key, limit);
}

// ---------------------------------------------------------------- helpers
function publicOrigin(req?: Request) {
  const configured = amplifySubmitBase();
  if (configured) return configured;
  const host = req?.get("x-forwarded-host") ?? req?.get("host");
  return host ? `${req?.get("x-forwarded-proto") ?? "http"}://${host}` : "https://amplify.is";
}

function ok(structured: Record<string, unknown>, text?: string) {
  return {
    content: [{ type: "text" as const, text: text ?? JSON.stringify(structured, null, 2) }],
    structuredContent: structured,
  };
}

function fail(message: string) {
  return { content: [{ type: "text" as const, text: `Error: ${message}` }], isError: true };
}

function errorMessage(error: unknown) {
  if (error instanceof McpRateLimitError) return error.message;
  if (error instanceof Error) {
    if (error.message === "Project not found" || error.message === "Project access denied") {
      return "Project not found or you do not have access. Use amplify_list_projects to see valid project ids.";
    }
    if (/runtime/i.test(error.message)) return "Export runtime files are missing on the server. Try again later.";
  }
  return "Unexpected server error. Try again; if it persists, export from the Amplify web app.";
}

/** Project type (website/game) and 2D/3D per project from each current version's spec. */
async function projectTypes(rows: Array<{ id: number; currentVersion: number }>) {
  const types = new Map<number, { type: ProjectType; dimension: "2d" | "3d" | null }>();
  if (!rows.length) return types;
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  const specs = await db.select({ projectId: projectVersions.projectId, version: projectVersions.version, spec: projectVersions.spec })
    .from(projectVersions).where(inArray(projectVersions.projectId, rows.map(row => row.id)));
  const current = new Map(rows.map(row => [row.id, row.currentVersion]));
  for (const row of specs) {
    if (current.get(row.projectId) !== row.version) continue;
    const game = isGameSpec(row.spec);
    types.set(row.projectId, { type: game ? "game" : "website", dimension: game ? gameDimensionOfSpec(row.spec) : null });
  }
  return types;
}

// ---------------------------------------------------------------- export cache + download
type CachedExport = { at: number; projectId: number; version: number; result: StaticExportResult };
const exportCache = new Map<string, CachedExport>();
const EXPORT_CACHE_MS = 10 * 60 * 1000;

async function buildExport(identity: TokenIdentity, projectId: number, versionNumber?: number, target: "web" | "native" = "web") {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  // Access is checked on every call (also cache hits) so a removed collaborator loses access at once.
  const access = await requireProjectAccess(db, identity.openId, projectId, "editor");
  const key = `${identity.openId}:${projectId}:${versionNumber ?? "current"}:${target}`;
  const cached = exportCache.get(key);
  if (cached && Date.now() - cached.at < EXPORT_CACHE_MS) return cached;
  await enforceSharedMcpLimit(`export:${identity.tokenId}`, EXPORTS_PER_MINUTE);
  const version = await getProjectCodeVersion(identity.openId, projectId, versionNumber);
  if (!version || version.kind !== "code" || !version.bundle) {
    throw new UserFacingError(versionNumber
      ? `Version ${versionNumber} has no compiled code. Use amplify_get_project to list code versions.`
      : "This project has no compiled code version yet. Build it in Amplify first.");
  }
  const [spec] = await db.select({ spec: projectVersions.spec }).from(projectVersions)
    .where(and(eq(projectVersions.projectId, projectId), eq(projectVersions.version, version.version))).limit(1);
  const isGame = isGameSpec(spec?.spec);
  const common = {
    title: access.project.name,
    bundle: version.bundle,
    css: version.css ?? "",
    submitBase: amplifySubmitBase(),
    publicSlug: access.project.publicSlug ?? null,
    lang: isGame ? "en" : "is",
  };
  const result: StaticExportResult = target === "native"
    ? await buildNativeExport({ ...common, projectId, isGame })
    : await buildStaticExport(common);
  const entry: CachedExport = { at: Date.now(), projectId, version: version.version, result };
  exportCache.set(key, entry);
  if (exportCache.size > 6) exportCache.delete(exportCache.keys().next().value as string);
  return entry;
}

class UserFacingError extends Error {}

/**
 * Download names embed their expiry and the issuing token id; the random part (192 bits) is the
 * capability. The download route re-checks that the token is still active, so revoking a token
 * kills its links immediately instead of after the 1 h TTL.
 */
export function downloadName(tokenId: number, now = Date.now()) {
  return `${now + DOWNLOAD_TTL_MS}-${tokenId}-${randomBytes(24).toString("base64url")}.zip`;
}

export function parseDownloadName(name: string, now = Date.now()) {
  const match = /^(\d{13})-(\d{1,10})-([A-Za-z0-9_-]{32})(?:_[0-9a-f]{8})?\.zip$/.exec(name);
  if (!match) return null;
  if (Number(match[1]) <= now) return "expired" as const;
  return { name, tokenId: Number(match[2]) };
}

// ---------------------------------------------------------------- MCP server
export function createAmplifyMcpServer(identity: TokenIdentity, req?: Request) {
  const server = new McpServer({ name: SERVER_NAME, version: SERVER_VERSION });
  const origin = publicOrigin(req);

  server.registerTool("amplify_list_projects", {
    title: "List Amplify projects",
    description: [
      "List the authenticated user's Amplify projects (websites, apps and games), newest first.",
      "Returns id, name, type (website|game), dimension for games (2d|3d), current version, publish state and public share URL.",
      "Use the id with amplify_get_project or amplify_export_project.",
    ].join(" "),
    inputSchema: {
      type: z.enum(["all", "website", "game"]).default("all").describe("Filter by project type"),
      limit: z.number().int().min(1).max(50).default(20).describe("Max results (1-50)"),
      offset: z.number().int().min(0).default(0).describe("Results to skip for pagination"),
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async ({ type, limit, offset }) => {
    try {
      const all = await listProjects(identity.openId);
      const types = await projectTypes(all);
      const filtered = all.filter(project => type === "all" || (types.get(project.id)?.type ?? "website") === type);
      const page = filtered.slice(offset, offset + limit);
      const projects = page.map(project => ({
        id: project.id,
        name: project.name,
        type: types.get(project.id)?.type ?? "website",
        dimension: types.get(project.id)?.dimension ?? null,
        currentVersion: project.currentVersion,
        published: Boolean(project.publicSlug && project.publishedVersion),
        publishedVersion: project.publishedVersion,
        shareUrl: project.publicSlug ? `${origin}/share/${project.publicSlug}` : null,
        updatedAt: project.updatedAt.toISOString(),
      }));
      return ok({ total: filtered.length, count: projects.length, offset, has_more: offset + projects.length < filtered.length, next_offset: offset + projects.length < filtered.length ? offset + projects.length : null, projects });
    } catch (error) {
      return fail(errorMessage(error));
    }
  });

  server.registerTool("amplify_get_project", {
    title: "Get an Amplify project",
    description: "Details for one project: name, type, prompt summary, versions (newest 15, with which ones contain compiled code), publish state, share URL and the latest builds.",
    inputSchema: { projectId: z.number().int().positive().describe("Project id from amplify_list_projects") },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async ({ projectId }) => {
    try {
      const db = await getDb();
      if (!db) throw new Error("Database is not available");
      const { project, role } = await requireProjectAccess(db, identity.openId, projectId);
      const versions = await listProjectVersions(identity.openId, projectId);
      const types = await projectTypes([project]);
      const builds = await db.select({ id: projectBuilds.id, kind: projectBuilds.kind, status: projectBuilds.status, stage: projectBuilds.stage, resultVersion: projectBuilds.resultVersion, createdAt: projectBuilds.createdAt, finishedAt: projectBuilds.finishedAt })
        .from(projectBuilds).where(eq(projectBuilds.projectId, projectId)).orderBy(desc(projectBuilds.createdAt)).limit(3);
      return ok({
        id: project.id,
        name: project.name,
        role,
        type: types.get(project.id)?.type ?? "website",
        dimension: types.get(project.id)?.dimension ?? null,
        prompt: project.prompt.slice(0, 600),
        currentVersion: project.currentVersion,
        publishedVersion: project.publishedVersion,
        shareUrl: project.publicSlug ? `${origin}/share/${project.publicSlug}` : null,
        exportable: versions.some(version => version.kind === "code"),
        versions: versions.slice(0, 15).map(version => ({ version: version.version, kind: version.kind, hasCode: version.kind === "code", createdAt: version.createdAt.toISOString() })),
        latestBuilds: builds.map(build => ({ ...build, createdAt: build.createdAt.toISOString(), finishedAt: build.finishedAt?.toISOString() ?? null })),
      });
    } catch (error) {
      return fail(errorMessage(error));
    }
  });

  server.registerTool("amplify_export_project", {
    title: "Export a project as a static site",
    description: [
      "Export a compiled project version as a standalone static site (index.html + runtime/ + fonts/ + assets/).",
      "Returns a ZIP download URL valid for 1 hour and the file manifest. Deploy by extracting the ZIP into the web root",
      "(e.g. public_html) of any static host (Hostinger, Netlify, Cloudflare Pages, S3) and pointing the domain there; all paths are relative.",
      "Forms and game leaderboards keep working through Amplify. Requires editor access.",
    ].join(" "),
    inputSchema: {
      projectId: z.number().int().positive().describe("Project id"),
      version: z.number().int().positive().optional().describe("Version number; defaults to the current version"),
      target: z.enum(["web", "native"]).optional().describe("web (default): static site. native: Capacitor 8 project for Android + iOS (www/ + capacitor.config.json + GitHub Actions that build an APK); see its README.md"),
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async ({ projectId, version, target }) => {
    try {
      const built = await buildExport(identity, projectId, version, target ?? "web");
      const stored = await storagePut(`mcp-exports/${downloadName(identity.tokenId)}`, Buffer.from(built.result.zip), "application/zip");
      // storagePut appends `_<hash8>` before the extension; the stored basename is the download name.
      const name = stored.key.slice(stored.key.lastIndexOf("/") + 1);
      const files = Object.entries(built.result.files).map(([path, bytes]) => ({ path, bytes: bytes.byteLength }));
      return ok({
        projectId,
        version: built.version,
        fileName: built.result.fileName,
        downloadUrl: `${origin}${MCP_DOWNLOAD_PREFIX}${name}`,
        expiresAt: new Date(Number(name.slice(0, 13))).toISOString(),
        zipBytes: built.result.zip.byteLength,
        entry: "index.html",
        files,
        notes: built.result.notes,
        deploy: target === "native"
          ? "Native project: run `npm install && npm run native:setup && npm run android:debug`, or push to GitHub and download the APK artifact from the Android workflow. See README.md."
          : "Extract the ZIP into the site's web root so index.html is at the domain root. No build step or server is needed.",
      });
    } catch (error) {
      return fail(error instanceof UserFacingError ? error.message : errorMessage(error));
    }
  });

  server.registerTool("amplify_read_export_file", {
    title: "Read one file of a static export",
    description: "Return one file from a project's static export (same files as amplify_export_project), for clients that upload files individually. Text files are returned as UTF-8, binary files as base64. Max 4 MB per file.",
    inputSchema: {
      projectId: z.number().int().positive().describe("Project id"),
      path: z.string().min(1).max(200).describe("File path from the export manifest, e.g. 'index.html' or 'assets/hero_1a2b3c4d.png'"),
      version: z.number().int().positive().optional().describe("Version number; defaults to the current version"),
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async ({ projectId, path, version }) => {
    try {
      const key = path.replace(/^\/+/, "");
      // Exports live in memory (no filesystem), so traversal cannot escape; still only accept
      // plain manifest paths and own properties (never prototype keys like __proto__).
      if (!/^[A-Za-z0-9._\/-]+$/.test(key) || key.split("/").some(part => part === ".." || part === ".")) {
        return fail(`Invalid path '${path.slice(0, 200)}'. Use a path from the export manifest, e.g. 'index.html'.`);
      }
      const built = await buildExport(identity, projectId, version);
      const bytes = Object.hasOwn(built.result.files, key) ? built.result.files[key] : undefined;
      if (!(bytes instanceof Uint8Array)) return fail(`No file '${path}' in this export. Call amplify_export_project to get the file manifest.`);
      if (bytes.byteLength > MAX_FILE_BYTES) return fail(`'${path}' is ${bytes.byteLength} bytes (max ${MAX_FILE_BYTES}). Use the ZIP downloadUrl from amplify_export_project instead.`);
      const text = TEXT_FILE.test(path);
      const content = text ? Buffer.from(bytes).toString("utf8") : Buffer.from(bytes).toString("base64");
      return {
        content: [{ type: "text" as const, text: text ? content : `base64 (${bytes.byteLength} bytes) — see structuredContent.content` }],
        structuredContent: { path, version: built.version, encoding: text ? "utf8" : "base64", bytes: bytes.byteLength, content },
      };
    } catch (error) {
      return fail(error instanceof UserFacingError ? error.message : errorMessage(error));
    }
  });

  server.registerTool("amplify_get_build_status", {
    title: "Get build status",
    description: "Status of the latest builds for a project (running/succeeded/failed, stage, resulting version). Use after starting a build in Amplify to know when a new version can be exported.",
    inputSchema: {
      projectId: z.number().int().positive().describe("Project id"),
      limit: z.number().int().min(1).max(10).default(3).describe("How many recent builds"),
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async ({ projectId, limit }) => {
    try {
      const db = await getDb();
      if (!db) throw new Error("Database is not available");
      await requireProjectAccess(db, identity.openId, projectId);
      const builds = await db.select({ id: projectBuilds.id, kind: projectBuilds.kind, status: projectBuilds.status, stage: projectBuilds.stage, baseVersion: projectBuilds.baseVersion, resultVersion: projectBuilds.resultVersion, summary: projectBuilds.summary, error: projectBuilds.error, createdAt: projectBuilds.createdAt, updatedAt: projectBuilds.updatedAt, finishedAt: projectBuilds.finishedAt })
        .from(projectBuilds).where(eq(projectBuilds.projectId, projectId)).orderBy(desc(projectBuilds.createdAt)).limit(limit);
      return ok({
        projectId,
        running: builds.some(build => build.status === "running"),
        builds: builds.map(build => ({ ...build, summary: build.summary?.slice(0, 400) ?? null, createdAt: build.createdAt.toISOString(), updatedAt: build.updatedAt.toISOString(), finishedAt: build.finishedAt?.toISOString() ?? null })),
      });
    } catch (error) {
      return fail(errorMessage(error));
    }
  });

  registerPlatformTools(server, identity, req, publicOrigin(req));
  return server;
}

// ---------------------------------------------------------------- HTTP routes
function cors(res: Response) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type, Mcp-Session-Id, Mcp-Protocol-Version");
  res.setHeader("Access-Control-Allow-Methods", "POST, GET, DELETE, OPTIONS");
  res.setHeader("Access-Control-Expose-Headers", "Mcp-Session-Id, WWW-Authenticate");
}

function jsonRpcError(res: Response, status: number, code: number, message: string) {
  res.status(status).json({ jsonrpc: "2.0", error: { code, message }, id: null });
}

export function registerMcpRoutes(app: Express) {
  app.options(MCP_PATH, (_req, res) => { cors(res); res.status(204).end(); });
  app.post(MCP_PATH, async (req, res) => {
    cors(res);
    res.setHeader("Cache-Control", "no-store");
    const ip = clientIp(req);
    const tooMany = (retry: number, message: string) => {
      res.setHeader("Retry-After", String(retry));
      return jsonRpcError(res, 429, -32002, message);
    };
    if (await sharedRateBlocked(`mcp:authfail:${ip}`, AUTH_FAILURES_PER_MINUTE)) {
      return tooMany(60, "Too many failed authentication attempts from this address. Wait a minute and retry.");
    }
    const ipHit = await sharedRateHit(`mcp:ip:${ip}`, IP_REQUESTS_PER_MINUTE);
    if (!ipHit.ok) return tooMany(ipHit.retryAfterSec, `Rate limit: at most ${IP_REQUESTS_PER_MINUTE} requests per minute per address.`);
    const authFailed = () => sharedRateHit(`mcp:authfail:${ip}`, AUTH_FAILURES_PER_MINUTE);
    const token = bearerToken(req.get("authorization"));
    if (!token) {
      await authFailed();
      res.setHeader("WWW-Authenticate", `Bearer realm="amplify", resource_metadata="${platformResourceMetadataUrl(origin(req))}"`);
      return jsonRpcError(res, 401, -32001, "Authentication required. Connect via OAuth (clients that support MCP authorization do this automatically) or create a personal key at https://amplify.is/tengingar and send 'Authorization: Bearer amp_…'.");
    }
    let identity: TokenIdentity | null = null;
    try {
      identity = await verifyApiToken(token);
    } catch (error) {
      console.error("[MCP] token check failed", error instanceof Error ? error.message : error);
      return jsonRpcError(res, 503, -32603, "Token check unavailable. Try again shortly.");
    }
    if (!identity) {
      await authFailed();
      res.setHeader("WWW-Authenticate", `Bearer realm="amplify", error="invalid_token", resource_metadata="${platformResourceMetadataUrl(origin(req))}"`);
      return jsonRpcError(res, 401, -32001, "Token is invalid, expired or revoked. Create a new one at https://amplify.is/tengingar.");
    }
    try {
      await enforceSharedMcpLimit(`calls:${identity.tokenId}`, CALLS_PER_MINUTE);
    } catch (error) {
      return tooMany(60, (error as Error).message);
    }
    try {
      const server = createAmplifyMcpServer(identity, req);
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
      res.on("close", () => { void transport.close(); void server.close(); });
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (error) {
      console.error("[MCP] request failed", error instanceof Error ? error.message : error);
      if (!res.headersSent) jsonRpcError(res, 500, -32603, "Internal server error");
    }
  });
  // Stateless server: no SSE stream or sessions to resume/delete.
  const notAllowed = (_req: Request, res: Response) => { cors(res); jsonRpcError(res, 405, -32000, "Method not allowed. Use POST (stateless Streamable HTTP)."); };
  app.get(MCP_PATH, notAllowed);
  app.delete(MCP_PATH, notAllowed);

  app.get(`${MCP_DOWNLOAD_PREFIX}:name`, async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const parsed = parseDownloadName(String(req.params.name ?? ""));
    if (!parsed) return void res.status(404).end();
    if (parsed === "expired") return void res.status(410).json({ ok: false, error: "This download link has expired. Call amplify_export_project again." });
    try {
      if (!(await isApiTokenActive(parsed.tokenId))) {
        return void res.status(410).json({ ok: false, error: "The token that created this link was revoked or expired." });
      }
      const signed = await storageGetSignedUrl(`mcp-exports/${parsed.name}`);
      const upstream = await fetch(signed, { signal: AbortSignal.timeout(30_000) });
      if (!upstream.ok) return void res.status(404).end();
      const bytes = Buffer.from(await upstream.arrayBuffer());
      res.setHeader("Content-Type", "application/zip");
      res.setHeader("Content-Disposition", 'attachment; filename="amplify-export.zip"');
      res.setHeader("Content-Length", String(bytes.length));
      res.send(bytes);
    } catch (error) {
      console.error("[MCP] download failed", error instanceof Error ? error.message : error);
      res.status(502).end();
    }
  });
}
