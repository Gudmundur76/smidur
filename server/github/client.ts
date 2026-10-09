const API_ORIGIN = "https://api.github.com";
const OAUTH_ORIGIN = "https://github.com";
const REQUEST_TIMEOUT_MS = 15_000;
const MAX_RESPONSE_BYTES = 1_500_000;
const USER_AGENT = "Amplify/37 (+https://amplify.is)";

type FetchLike = typeof fetch;

type GithubErrorCode = "unauthorized" | "forbidden" | "not_found" | "conflict" | "rate_limited" | "bad_request" | "unavailable";
export class GithubError extends Error {
  constructor(public readonly code: GithubErrorCode, message: string, public readonly status?: number) {
    super(message);
    this.name = "GithubError";
  }
}

export type GithubUser = { id: number; login: string; name?: string | null; html_url: string };
export type GithubRepo = { id: number; full_name: string; name: string; private: boolean; default_branch: string; html_url: string; permissions?: { push?: boolean; pull?: boolean } };
export type GithubBranch = { name: string; commit: { sha: string } };

type RefResponse = { object: { sha: string; type: string } };
type CommitResponse = { sha: string; tree: { sha: string } };
type TreeResponse = { sha: string };
type BlobResponse = { sha: string };
type GithubTreeResponse = { tree: Array<{ path?: string; type?: string; mode?: string; sha?: string }>; truncated?: boolean };
type GithubBlobResponse = { content?: string; encoding?: string; sha?: string };

function safeMessage(status: number) {
  if (status === 401) return "GitHub-tengingin er útrunnin. Tengdu GitHub aftur.";
  if (status === 403) return "GitHub leyfir ekki þessa aðgerð. Athugaðu aðgang og rate limit.";
  if (status === 404) return "Repository-ið eða branch-inn fannst ekki.";
  if (status === 409 || status === 422) return "GitHub hafnaði breytingunni vegna samkeppnisbreytingar eða ógildrar útgáfu.";
  if (status === 429) return "GitHub rate limit er náð. Reyndu aftur síðar.";
  if (status >= 500) return "GitHub svarar ekki eins og er. Reyndu aftur síðar.";
  return "GitHub-beiðnin tókst ekki.";
}
function errorCode(status: number): GithubErrorCode {
  if (status === 401) return "unauthorized";
  if (status === 403) return "forbidden";
  if (status === 404) return "not_found";
  if (status === 409 || status === 422) return "conflict";
  if (status === 429) return "rate_limited";
  if (status >= 500) return "unavailable";
  return "bad_request";
}
function assertGithubSlug(value: string, label: string) {
  if (!/^[A-Za-z0-9_.-]{1,120}$/.test(value) || value === "." || value === "..") throw new GithubError("bad_request", `Ógilt GitHub ${label}.`);
}
export function splitRepoFullName(fullName: string) {
  const parts = fullName.trim().split("/");
  if (parts.length !== 2) throw new GithubError("bad_request", "Repository þarf að vera á forminu eigandi/heiti.");
  assertGithubSlug(parts[0], "eiganda");
  assertGithubSlug(parts[1], "repository-heiti");
  return { owner: parts[0], repo: parts[1] };
}
export function normalizeGithubPath(path: string) {
  const value = path.trim().replaceAll("\\", "/");
  const segments = value.split("/");
  if (!value || value.startsWith("/") || value.endsWith("/") || segments.some(segment => !segment || segment === "." || segment === ".." || !/^[A-Za-z0-9._-]+$/.test(segment)) || value.length > 240) {
    throw new GithubError("bad_request", "Kóðaskrá hefur ógilda eða óörugga slóð.");
  }
  return value;
}
export function normalizeSourceFiles(files: Array<{ path: string; content: string }> | null | undefined) {
  if (!files?.length || files.length > 300) throw new GithubError("bad_request", "Kóðaútgáfan inniheldur of margar skrár.");
  const seen = new Set<string>();
  let totalBytes = 0;
  return files.map(file => {
    const path = normalizeGithubPath(file.path);
    if (seen.has(path)) throw new GithubError("bad_request", "Kóðaútgáfan inniheldur tvíteknar skráarslóðir.");
    seen.add(path);
    const content = typeof file.content === "string" ? file.content : "";
    const bytes = Buffer.byteLength(content, "utf8");
    if (bytes > 250_000) throw new GithubError("bad_request", "Ein kóðaskrá má ekki vera stærri en 250 KB.");
    totalBytes += bytes;
    if (totalBytes > 5_000_000) throw new GithubError("bad_request", "Kóðaútgáfan má ekki vera stærri en 5 MB.");
    return { path, content };
  });
}

async function readBody(response: Response) {
  const contentLength = Number(response.headers.get("content-length") ?? 0);
  if (contentLength > MAX_RESPONSE_BYTES) throw new GithubError("unavailable", "Svar frá GitHub var of stórt.");
  const reader = response.body?.getReader();
  if (!reader) return await response.text();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const part = await reader.read();
    if (part.done) break;
    total += part.value.byteLength;
    if (total > MAX_RESPONSE_BYTES) {
      await reader.cancel();
      throw new GithubError("unavailable", "Svar frá GitHub var of stórt.");
    }
    chunks.push(part.value);
  }
  return new TextDecoder().decode(Buffer.concat(chunks.map(chunk => Buffer.from(chunk))));
}

export class GithubClient {
  constructor(private readonly token: string, private readonly fetchImpl: FetchLike = fetch) {}

  private async requestJson<T>(path: string, init: RequestInit = {}) {
    const url = new URL(path, API_ORIGIN);
    if (url.origin !== API_ORIGIN) throw new GithubError("bad_request", "Ógild GitHub API-slóð.");
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const response = await this.fetchImpl(url, {
        ...init,
        signal: controller.signal,
        headers: {
          Accept: "application/vnd.github+json",
          Authorization: `Bearer ${this.token}`,
          "X-GitHub-Api-Version": "2022-11-28",
          "User-Agent": USER_AGENT,
          ...(init.body ? { "Content-Type": "application/json" } : {}),
          ...(init.headers ?? {}),
        },
      });
      const raw = await readBody(response);
      let parsed: unknown = null;
      try { parsed = raw ? JSON.parse(raw) : null; } catch { parsed = null; }
      if (!response.ok) throw new GithubError(errorCode(response.status), safeMessage(response.status), response.status);
      return parsed as T;
    } catch (error) {
      if (error instanceof GithubError) throw error;
      if (error instanceof Error && error.name === "AbortError") throw new GithubError("unavailable", "GitHub svaraði ekki innan tímamarka.");
      throw new GithubError("unavailable", "Ekki tókst að tengjast GitHub.");
    } finally {
      clearTimeout(timer);
    }
  }

  async me() { return this.requestJson<GithubUser>("/user"); }
  async repositories() {
    return this.requestJson<GithubRepo[]>("/user/repos?per_page=100&sort=updated&affiliation=owner,collaborator,organization_member");
  }
  async branches(fullName: string) {
    const { owner, repo } = splitRepoFullName(fullName);
    return this.requestJson<GithubBranch[]>(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/branches?per_page=100`);
  }
  async ref(fullName: string, branch: string) {
    const { owner, repo } = splitRepoFullName(fullName);
    assertGithubSlug(branch.replaceAll("/", "-"), "branch");
    return this.requestJson<RefResponse>(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/ref/heads/${branch.split("/").map(encodeURIComponent).join("/")}`);
  }
  async commit(fullName: string, sha: string) {
    const { owner, repo } = splitRepoFullName(fullName);
    return this.requestJson<CommitResponse>(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/commits/${encodeURIComponent(sha)}`);
  }
  async createBlob(fullName: string, content: string) {
    const { owner, repo } = splitRepoFullName(fullName);
    return this.requestJson<BlobResponse>(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/blobs`, { method: "POST", body: JSON.stringify({ content: Buffer.from(content, "utf8").toString("base64"), encoding: "base64" }) });
  }
  async createTree(fullName: string, baseTree: string, tree: Array<{ path: string; mode: "100644"; type: "blob"; sha: string | null }>) {
    const { owner, repo } = splitRepoFullName(fullName);
    return this.requestJson<TreeResponse>(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/trees`, { method: "POST", body: JSON.stringify({ base_tree: baseTree, tree }) });
  }
  async tree(fullName: string, sha: string) {
    const { owner, repo } = splitRepoFullName(fullName);
    return this.requestJson<GithubTreeResponse>(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/trees/${encodeURIComponent(sha)}?recursive=1`);
  }
  async blob(fullName: string, sha: string) {
    const { owner, repo } = splitRepoFullName(fullName);
    return this.requestJson<GithubBlobResponse>(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/blobs/${encodeURIComponent(sha)}`);
  }
  async createCommit(fullName: string, message: string, tree: string, parent: string) {
    const { owner, repo } = splitRepoFullName(fullName);
    return this.requestJson<{ sha: string; html_url: string }>(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/commits`, { method: "POST", body: JSON.stringify({ message, tree, parents: [parent] }) });
  }
  async updateRef(fullName: string, branch: string, sha: string) {
    const { owner, repo } = splitRepoFullName(fullName);
    return this.requestJson<{ object: { sha: string } }>(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/refs/heads/${branch.split("/").map(encodeURIComponent).join("/")}`, { method: "PATCH", body: JSON.stringify({ sha, force: false }) });
  }
}

export type GithubOAuthConfig = { clientId: string; clientSecret: string };
export function githubOAuthConfig(env: NodeJS.ProcessEnv = process.env): GithubOAuthConfig | null {
  const clientId = (env.GITHUB_CLIENT_ID ?? "").trim();
  const clientSecret = (env.GITHUB_CLIENT_SECRET ?? "").trim();
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}
export function githubAuthorizeUrl(config: GithubOAuthConfig, redirectUri: string, state: string) {
  const url = new URL("/login/oauth/authorize", OAUTH_ORIGIN);
  url.searchParams.set("client_id", config.clientId);
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("scope", "repo,read:user");
  url.searchParams.set("state", state);
  return url.toString();
}
export async function exchangeGithubCode(config: GithubOAuthConfig, code: string, redirectUri: string, fetchImpl: FetchLike = fetch) {
  if (!/^[A-Za-z0-9._-]{10,400}$/.test(code)) throw new GithubError("bad_request", "Ógild GitHub authorization code.");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetchImpl(new URL("/login/oauth/access_token", OAUTH_ORIGIN), {
      method: "POST",
      signal: controller.signal,
      headers: { Accept: "application/json", "Content-Type": "application/json", "User-Agent": USER_AGENT },
      body: JSON.stringify({ client_id: config.clientId, client_secret: config.clientSecret, code, redirect_uri: redirectUri }),
    });
    const raw = await readBody(response);
    const parsed = JSON.parse(raw) as { access_token?: string; scope?: string; error?: string };
    if (!response.ok || !parsed.access_token) throw new GithubError("unauthorized", "GitHub authorization tókst ekki.", response.status);
    return { token: parsed.access_token, scopes: parsed.scope ?? "" };
  } catch (error) {
    if (error instanceof GithubError) throw error;
    throw new GithubError("unavailable", "Ekki tókst að klára GitHub authorization.");
  } finally {
    clearTimeout(timer);
  }
}
