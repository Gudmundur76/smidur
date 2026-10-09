import { createHash } from "node:crypto";
import { requireProjectAccess, getProjectCodeVersion } from "../db";
import { amplifySubmitBase, buildStaticExport } from "../exportStatic";
import { deleteConnection, DeployRateLimitError, enforceDeployRateLimit, getConnection, getSiteDeployment, markConnectionInvalid, openConnectionToken, resetDeployRateLimits, saveConnection, saveSiteDeployment, setDeploymentState } from "./store";
import { NetlifyClient, NetlifyError, normalizeCustomDomain, normalizeNetlifyToken, normalizeSiteName } from "./netlify";

/** Phase 36 — deploy service: connect a Netlify token, export the current code version, deploy it and attach a custom domain. */

export class DeployNotConnectedError extends Error {
  constructor() {
    super("Tengdu Netlify reikninginn fyrst (token úr app.netlify.com/user/settings#oauth).");
    this.name = "DeployNotConnectedError";
  }
}

export class NoExportError extends Error {
  constructor() {
    super("Verkefnið hefur enga þýdda kóðaútgáfu sem má flytja út.");
    this.name = "NoExportError";
  }
}

export function deploySiteNameFor(projectId: number, projectName: string) {
  const slug = projectName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32);
  const hash = createHash("sha256").update(`${projectId}:${projectName}`).digest("hex").slice(0, 6);
  return normalizeSiteName(`${slug || "amplify"}-${hash}`) ?? normalizeSiteName(`amplify-${hash}`) ?? "amplify-site";
}

async function requireClient(ownerOpenId: string) {
  const connection = await getConnection(ownerOpenId);
  if (!connection || connection.status === "invalid") throw new DeployNotConnectedError();
  const token = await openConnectionToken(connection);
  return { connection, client: new NetlifyClient(token) };
}

/** Validates the token against Netlify and stores it sealed. */
export async function connectDeployToken(input: { ownerOpenId: string; token: string }) {
  enforceDeployRateLimit(input.ownerOpenId, "connect");
  const token = normalizeNetlifyToken(input.token);
  if (!token) return { ok: false as const, error: "Netlify token virkar ekki. afritaðu hann úr app.netlify.com (byrjar á nfp_)." };
  const client = new NetlifyClient(token);
  let accountName = "";
  try {
    const me = await client.me();
    accountName = (me.name || me.email || "Netlify").slice(0, 200);
  } catch (error) {
    if (error instanceof NetlifyError && error.code === "unauthorized") {
      return { ok: false as const, error: error.message };
    }
    throw error;
  }
  await saveConnection({ ownerOpenId: input.ownerOpenId, accountName, token });
  return { ok: true as const, accountName };
}

export async function disconnectDeploy(ownerOpenId: string) {
  const removed = await deleteConnection(ownerOpenId);
  return { ok: removed };
}

export type DeployResult = { ok: true; siteName: string; url: string; state: string; created: boolean; version: number } | { ok: false; error: string; code: "not_connected" | "no_export" | "netlify" | "rate_limited" };

/** Builds the static export and pushes it to the project's Netlify site (creating it on first deploy). */
export async function deployProjectToNetlify(input: { ownerOpenId: string; projectId: number }) {
  enforceDeployRateLimit(input.ownerOpenId, "deploy");
  const db = await requireDb();
  const access = await requireProjectAccess(db, input.ownerOpenId, input.projectId, "editor");
  const version = await getProjectCodeVersion(input.ownerOpenId, input.projectId);
  if (version.kind !== "code" || !version.bundle) throw new NoExportError();
  const { connection, client } = await requireClient(input.ownerOpenId);
  const siteName = deploySiteNameFor(input.projectId, access.project.name);
  try {
    const existing = await getSiteDeployment(input.projectId);
    let siteId = existing?.siteId ?? "";
    let siteUrl = existing?.deployUrl ?? "";
    let created = false;
    if (!siteId) {
      const site = await client.createSite(siteName);
      siteId = site.id;
      siteUrl = site.url;
      created = true;
    }
    const deploy = await client.deployZip(siteId, (await buildStaticExport({ title: access.project.name, bundle: version.bundle, css: version.css ?? "", submitBase: amplifySubmitBase() })).zip);
    await saveSiteDeployment({ projectId: input.projectId, ownerOpenId: input.ownerOpenId, siteId, siteName: existing?.siteName ?? siteName, deployUrl: siteUrl, state: deploy.state === "ready" ? "ready" : "building", lastVersion: version.version });
    return { ok: true as const, siteName, url: siteUrl, state: deploy.state, created, version: version.version };
  } catch (error) {
    if (error instanceof NetlifyError) {
      if (error.code === "unauthorized") await markConnectionInvalid(connection.id);
      return { ok: false as const, error: error.message, code: "netlify" as const };
    }
    throw error;
  }
}

/** Refreshes the deploy state from Netlify (cheap single GET). */
export async function refreshDeployState(input: { ownerOpenId: string; projectId: number }) {
  await requireProjectAccess(await requireDb(), input.ownerOpenId, input.projectId, "viewer");
  const { connection, client } = await requireClient(input.ownerOpenId);
  const deployment = await getSiteDeployment(input.projectId);
  if (!deployment) throw new NoExportError();
  try {
    const state = await client.latestDeployState(deployment.siteId);
    const normalized = state === "ready" ? "ready" : state === "error" ? "error" : "building";
    await setDeploymentState(input.projectId, normalized);
    return { ok: true as const, state: normalized };
  } catch (error) {
    if (error instanceof NetlifyError) {
      if (error.code === "unauthorized") await markConnectionInvalid(connection.id);
      return { ok: false as const, error: error.message };
    }
    return { ok: false as const, error: "Gat ekki sótt stöðu útsetningar hjá Netlify. Reyndu aftur." };
  }
}

/** Attaches (or re-attaches) the user's own domain; DNS must be pointed by the user. */
export async function attachCustomDomain(input: { ownerOpenId: string; projectId: number; domain: string }) {
  enforceDeployRateLimit(input.ownerOpenId, "domain");
  const domain = normalizeCustomDomain(input.domain);
  if (!domain) return { ok: false as const, error: "Lénið virkar ekki (t.d. vefur.is eða app.vefur.is)." };
  await requireProjectAccess(await requireDb(), input.ownerOpenId, input.projectId, "editor");
  const { client } = await requireClient(input.ownerOpenId);
  const deployment = await getSiteDeployment(input.projectId);
  if (!deployment) throw new NoExportError();
  try {
    await client.addDomain(deployment.siteId, domain);
    await saveSiteDeployment({ projectId: input.projectId, ownerOpenId: input.ownerOpenId, siteId: deployment.siteId, siteName: deployment.siteName, deployUrl: deployment.deployUrl, state: deployment.state, customDomain: domain, lastVersion: deployment.lastVersion });
    return { ok: true as const, domain, dnsTarget: `${deployment.siteName}.netlify.app` };
  } catch (error) {
    if (error instanceof NetlifyError) return { ok: false as const, error: error.message, code: "netlify" as const };
    throw error;
  }
}

export function resetDeployRateLimitsForTests() {
  resetDeployRateLimits();
}

export { DeployRateLimitError };

async function requireDb() {
  const { getDb } = await import("../db");
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return db;
}
