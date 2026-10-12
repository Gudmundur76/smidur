import { getProjectCodeFiles, getDb, requireProjectAccess } from "../db";
import { GithubClient, GithubError, githubOAuthConfig, normalizeSourceFiles, splitRepoFullName } from "./client";
import { deleteGithubConnection, getGithubConnection, getGithubProjectLink, getGithubSyncByKey, getGithubSyncEvents, insertGithubSyncEvent, markGithubConnectionInvalid, openGithubToken, saveGithubProjectLink, updateGithubProjectSha, updateGithubSyncEvent } from "./store";
import { CODE_LIMITS, CODE_PATH } from "../codegen/files";
import { enforceManualSaveRateLimit, saveManualCode } from "../codegen/manualSave";

const WINDOW_MS = 60_000;
const MAX_PER_WINDOW = 6;
const hits = new Map<string, { started: number; count: number }>();
export class GithubRateLimitError extends Error {
  constructor() {
    super("Of margar GitHub-aðgerðir á örstuttum tíma. Reyndu aftur í smástund.");
    this.name = "GithubRateLimitError";
  }
}
export function enforceGithubRateLimit(ownerOpenId: string, action: string, now = Date.now()) {
  const key = `${ownerOpenId}:${action}`;
  const current = hits.get(key);
  if (!current || now - current.started >= WINDOW_MS) {
    hits.set(key, { started: now, count: 1 });
    if (hits.size > 10_000) for (const [hit, value] of hits) if (now - value.started >= WINDOW_MS) hits.delete(hit);
    return;
  }
  if (current.count >= MAX_PER_WINDOW) throw new GithubRateLimitError();
  current.count += 1;
}
export function resetGithubRateLimits() { hits.clear(); }

export class GithubNotConnectedError extends Error {
  constructor() { super("Tengdu GitHub-reikninginn fyrst."); this.name = "GithubNotConnectedError"; }
}
export class GithubNotConfiguredError extends Error {
  constructor() { super("GitHub-tenging er ekki stillt fyrir Amplify enn."); this.name = "GithubNotConfiguredError"; }
}
export class GithubProjectNotLinkedError extends Error {
  constructor() { super("Veldu GitHub-repository og branch fyrir verkefnið fyrst."); this.name = "GithubProjectNotLinkedError"; }
}

async function connectionClient(ownerOpenId: string) {
  if (!githubOAuthConfig()) throw new GithubNotConfiguredError();
  const connection = await getGithubConnection(ownerOpenId);
  if (!connection || connection.status === "invalid") throw new GithubNotConnectedError();
  return { connection, client: new GithubClient(await openGithubToken(connection)) };
}
function safeLogin(value: string) { return value.replace(/[^A-Za-z0-9_.-]/g, "").slice(0, 120) || "GitHub"; }
function safeCommitMessage(value: string) {
  const message = value.trim().replace(/[\r\n]+/g, " ").replace(/\s+/g, " ");
  if (message.length < 3) throw new GithubError("bad_request", "Commit-message þarf að vera að minnsta kosti 3 stafir.");
  return message.slice(0, 160);
}
export function githubReturnPath(path: string | undefined) {
  if (!path || !path.startsWith("/") || path.startsWith("//") || path.includes("\\") || path.length > 300) return "/";
  return path;
}

export function githubConfigured() { return Boolean(githubOAuthConfig()); }
export async function githubStatus(ownerOpenId: string, projectId: number) {
  await requireProjectAccess(await getDbOrThrow(), ownerOpenId, projectId, "viewer");
  const connection = await getGithubConnection(ownerOpenId);
  const link = await getGithubProjectLink(projectId);
  return {
    configured: githubConfigured(),
    connected: Boolean(connection && connection.status === "active"),
    login: connection?.status === "active" ? safeLogin(connection.githubLogin) : null,
    invalid: connection?.status === "invalid",
    link: link ? { repoFullName: link.repoFullName, branch: link.branch, lastRemoteSha: link.lastRemoteSha, lastAmplifyVersion: link.lastAmplifyVersion } : null,
    events: await getGithubSyncEvents(projectId),
  };
}
export async function listGithubRepositories(ownerOpenId: string) {
  enforceGithubRateLimit(ownerOpenId, "repositories");
  const { connection, client } = await connectionClient(ownerOpenId);
  try {
    const repos = await client.repositories();
    return repos.filter(repo => repo.permissions?.push !== false).map(repo => ({ id: String(repo.id), fullName: repo.full_name, name: repo.name, private: repo.private, defaultBranch: repo.default_branch, url: repo.html_url }));
  } catch (error) {
    if (error instanceof GithubError && error.code === "unauthorized") await markGithubConnectionInvalid(connection.id);
    throw error;
  }
}
export async function listGithubBranches(ownerOpenId: string, repoFullName: string) {
  enforceGithubRateLimit(ownerOpenId, "branches");
  const { connection, client } = await connectionClient(ownerOpenId);
  try {
    splitRepoFullName(repoFullName);
    const branches = await client.branches(repoFullName);
    return branches.map(branch => ({ name: branch.name, sha: branch.commit.sha }));
  } catch (error) {
    if (error instanceof GithubError && error.code === "unauthorized") await markGithubConnectionInvalid(connection.id);
    throw error;
  }
}
export async function linkGithubProject(input: { ownerOpenId: string; projectId: number; repoId: string; repoFullName: string; branch: string }) {
  enforceGithubRateLimit(input.ownerOpenId, "link");
  await requireProjectAccess(await getDbOrThrow(), input.ownerOpenId, input.projectId, "editor");
  if (!/^\d{1,24}$/.test(input.repoId)) throw new GithubError("bad_request", "Ógilt repository-auðkenni.");
  if (input.branch.length > 200 || !/^[A-Za-z0-9_.-]{1,120}(?:\/[A-Za-z0-9_.-]{1,120})*$/.test(input.branch) || input.branch.includes("..")) throw new GithubError("bad_request", "Ógildur branch.");
  const branches = await listGithubBranches(input.ownerOpenId, input.repoFullName);
  const branch = branches.find(candidate => candidate.name === input.branch);
  if (!branch) throw new GithubError("not_found", "Branch-inn fannst ekki í repository-inu.");
  await saveGithubProjectLink({ projectId: input.projectId, ownerOpenId: input.ownerOpenId, githubRepoId: input.repoId, repoFullName: input.repoFullName, branch: input.branch });
  return { ok: true as const, repoFullName: input.repoFullName, branch: input.branch, sha: branch.sha };
}

export async function pushGithubProject(input: { ownerOpenId: string; projectId: number; message: string; idempotencyKey: string }) {
  enforceGithubRateLimit(input.ownerOpenId, "push");
  const db = await getDbOrThrow();
  const access = await requireProjectAccess(db, input.ownerOpenId, input.projectId, "editor");
  const link = await getGithubProjectLink(input.projectId);
  if (!link) throw new GithubProjectNotLinkedError();
  const message = safeCommitMessage(input.message);
  const prior = await getGithubSyncByKey(input.ownerOpenId, input.idempotencyKey);
  if (prior?.status === "succeeded") return { ok: true as const, sha: prior.commitSha, url: null, version: link.lastAmplifyVersion ?? null, duplicate: true };
  if (prior?.status === "sending") throw new GithubError("conflict", "Þessi GitHub-aðgerð er þegar í gangi.");
  const source = await getProjectCodeFiles(input.ownerOpenId, input.projectId);
  if (!source || source.kind !== "code") throw new GithubError("bad_request", "Verkefnið hefur enga kóðaútgáfu til að push-a.");
  const files = normalizeSourceFiles(source.files);
  const { connection, client } = await connectionClient(input.ownerOpenId);
  const event = await insertGithubSyncEvent({ projectId: input.projectId, ownerOpenId: input.ownerOpenId, direction: "push", status: "sending", branch: link.branch, idempotencyKey: input.idempotencyKey, message });
  try {
    const baseRef = await client.ref(link.repoFullName, link.branch);
    if (link.lastRemoteSha && link.lastRemoteSha !== baseRef.object.sha) {
      await updateGithubSyncEvent(event.id, { status: "conflict", error: "GitHub branch hefur breyst síðan síðasta sync." });
      return { ok: false as const, code: "conflict" as const, error: "GitHub branch hefur breyst síðan síðasta sync. Sæktu nýjustu stöðuna og skoðaðu diff áður en þú push-ar." };
    }
    const baseCommit = await client.commit(link.repoFullName, baseRef.object.sha);
    const tree: Array<{ path: string; mode: "100644"; type: "blob"; sha: string | null }> = [];
    const existingTree = await client.tree(link.repoFullName, baseCommit.tree.sha);
    if (existingTree.truncated) throw new GithubError("bad_request", "GitHub repository-ið er of stórt til að uppfæra örugglega.");
    const localPaths = new Set(files.map(file => file.path));
    for (const entry of existingTree.tree) {
      if (entry.type === "blob" && entry.path && entry.sha && CODE_PATH.test(entry.path) && !localPaths.has(entry.path)) {
        tree.push({ path: entry.path, mode: "100644", type: "blob", sha: null });
      }
    }
    for (const file of files) {
      const blob = await client.createBlob(link.repoFullName, file.content);
      tree.push({ path: file.path, mode: "100644" as const, type: "blob" as const, sha: blob.sha });
    }
    const newTree = await client.createTree(link.repoFullName, baseCommit.tree.sha, tree);
    const newCommit = await client.createCommit(link.repoFullName, message, newTree.sha, baseRef.object.sha);
    const updated = await client.updateRef(link.repoFullName, link.branch, newCommit.sha);
    const sha = updated.object.sha || newCommit.sha;
    await updateGithubProjectSha(input.projectId, sha, source.version);
    await updateGithubSyncEvent(event.id, { status: "succeeded", commitSha: sha });
    return { ok: true as const, sha, url: newCommit.html_url, version: source.version, duplicate: false, repository: link.repoFullName, branch: link.branch, project: access.project.name };
  } catch (error) {
    const safe = error instanceof GithubError ? error.message : "GitHub push tókst ekki.";
    await updateGithubSyncEvent(event.id, { status: error instanceof GithubError && error.code === "conflict" ? "conflict" : "failed", error: safe });
    if (error instanceof GithubError && error.code === "unauthorized") await markGithubConnectionInvalid(connection.id);
    throw error;
  }
}

async function getDbOrThrow() {
  const db = await getDb();
  if (!db) throw new Error("Database is not available");
  return db;
}

export { deleteGithubConnection };

type GithubDiffFile = { path: string; status: "added" | "modified" | "deleted"; content?: string };
async function remoteSourceFiles(client: GithubClient, link: NonNullable<Awaited<ReturnType<typeof getGithubProjectLink>>>, refSha: string) {
  const commit = await client.commit(link.repoFullName, refSha);
  const tree = await client.tree(link.repoFullName, commit.tree.sha);
  if (tree.truncated) throw new GithubError("bad_request", "GitHub repository-ið er of stórt til að lesa í einni pull-aðgerð.");
  const entries = tree.tree.filter(entry => entry.type === "blob" && entry.path && entry.sha && CODE_PATH.test(entry.path));
  if (!entries.length || entries.length > CODE_LIMITS.maxFiles) throw new GithubError("bad_request", `GitHub branch þarf að innihalda 1–${CODE_LIMITS.maxFiles} leyfilegar source-skrár.`);
  const files: Array<{ path: string; content: string }> = [];
  for (const entry of entries) {
    const blob = await client.blob(link.repoFullName, entry.sha!);
    if (blob.encoding !== "base64" || !blob.content) throw new GithubError("bad_request", `Ekki tókst að lesa ${entry.path} úr GitHub.`);
    const content = Buffer.from(blob.content.replace(/\s/g, ""), "base64").toString("utf8");
    files.push({ path: entry.path!, content });
  }
  return normalizeSourceFiles(files);
}
export async function githubDiff(ownerOpenId: string, projectId: number) {
  enforceGithubRateLimit(ownerOpenId, "diff");
  const db = await getDbOrThrow();
  await requireProjectAccess(db, ownerOpenId, projectId, "editor");
  const link = await getGithubProjectLink(projectId);
  if (!link) throw new GithubProjectNotLinkedError();
  const source = await getProjectCodeFiles(ownerOpenId, projectId);
  if (!source || source.kind !== "code") throw new GithubError("bad_request", "Verkefnið hefur enga kóðaútgáfu til að bera saman.");
  const { client } = await connectionClient(ownerOpenId);
  const currentRef = await client.ref(link.repoFullName, link.branch);
  const remote = await remoteSourceFiles(client, link, currentRef.object.sha);
  const local = new Map((source.files ?? []).map(file => [file.path, file.content]));
  const remoteMap = new Map(remote.map(file => [file.path, file.content]));
  const files: GithubDiffFile[] = [];
  for (const [path, content] of remoteMap) {
    if (!local.has(path)) files.push({ path, status: "added", content });
    else if (local.get(path) !== content) files.push({ path, status: "modified", content });
  }
  for (const path of local.keys()) if (!remoteMap.has(path)) files.push({ path, status: "deleted" });
  return { ok: true as const, baseSha: currentRef.object.sha, unchanged: files.length === 0, files: files.sort((a, b) => a.path.localeCompare(b.path)), remoteFileCount: remote.length, localVersion: source.version };
}
export async function pullGithubProject(input: { ownerOpenId: string; projectId: number; baseSha: string; idempotencyKey: string }) {
  enforceGithubRateLimit(input.ownerOpenId, "pull");
  enforceManualSaveRateLimit(input.ownerOpenId);
  const db = await getDbOrThrow();
  await requireProjectAccess(db, input.ownerOpenId, input.projectId, "editor");
  const link = await getGithubProjectLink(input.projectId);
  if (!link) throw new GithubProjectNotLinkedError();
  if (!/^[a-f0-9]{40}$/i.test(input.baseSha)) throw new GithubError("bad_request", "Ógilt GitHub SHA.");
  const prior = await getGithubSyncByKey(input.ownerOpenId, input.idempotencyKey);
  if (prior?.status === "succeeded") return { ok: true as const, duplicate: true, version: link.lastAmplifyVersion ?? null, sha: prior.commitSha ?? input.baseSha, changed: 0, warnings: [] };
  if (prior?.status === "sending") throw new GithubError("conflict", "Þessi GitHub-aðgerð er þegar í gangi.");
  const source = await getProjectCodeFiles(input.ownerOpenId, input.projectId);
  if (!source || source.kind !== "code") throw new GithubError("bad_request", "Verkefnið hefur enga kóðaútgáfu til að uppfæra.");
  const { connection, client } = await connectionClient(input.ownerOpenId);
  const event = await insertGithubSyncEvent({ projectId: input.projectId, ownerOpenId: input.ownerOpenId, direction: "pull", status: "sending", branch: link.branch, idempotencyKey: input.idempotencyKey, message: "Sækja breytingar úr GitHub" });
  try {
    const currentRef = await client.ref(link.repoFullName, link.branch);
    if (currentRef.object.sha !== input.baseSha) {
      await updateGithubSyncEvent(event.id, { status: "conflict", error: "GitHub branch breyttist eftir diff-skoðun." });
      return { ok: false as const, code: "conflict" as const, error: "GitHub branch breyttist eftir diff-skoðun. Sæktu diff aftur." };
    }
    const remote = await remoteSourceFiles(client, link, input.baseSha);
    const saved = await saveManualCode(input.ownerOpenId, { projectId: input.projectId, baseVersion: source.version, files: remote, summary: "Sótt samþykktar breytingar úr GitHub." });
    if (!saved.ok) {
      await updateGithubSyncEvent(event.id, { status: "failed", error: saved.errors[0] ?? "GitHub pull varð ekki vistuð." });
      return { ok: false as const, code: "validation" as const, error: saved.errors[0] ?? "GitHub pull varð ekki vistuð.", errors: saved.errors };
    }
    await updateGithubProjectSha(input.projectId, input.baseSha, saved.version);
    await updateGithubSyncEvent(event.id, { status: "succeeded", commitSha: input.baseSha });
    return { ok: true as const, duplicate: false, version: saved.version, sha: input.baseSha, changed: saved.changed, warnings: saved.warnings };
  } catch (error) {
    const safe = error instanceof GithubError ? error.message : "GitHub pull tókst ekki.";
    await updateGithubSyncEvent(event.id, { status: error instanceof GithubError && error.code === "conflict" ? "conflict" : "failed", error: safe });
    if (error instanceof GithubError && error.code === "unauthorized") await markGithubConnectionInvalid(connection.id);
    throw error;
  }
}
