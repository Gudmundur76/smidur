import { z } from "zod";

/**
 * Phase 35 — minimal Postiz Public API client (https://docs.postiz.com/public-api).
 *
 * Every base URL comes from server configuration, never from users, so these calls cannot
 * be pointed at internal addresses. Redirects are refused (a token must never follow one),
 * responses are size-capped and validated, and errors are reduced to a small set of codes
 * whose Icelandic messages are safe to show.
 */

/** API endpoints; always available (Postiz Cloud by default) so users can connect with an API key. */
export type PostizEndpoints = { apiBase: string; appUrl: string };

/** OAuth app registration; only present once the owner has registered Amplify with Postiz. */
export type PostizConfig = PostizEndpoints & {
  authorizeUrl: string;
  tokenUrl: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
};

export const DEFAULT_POSTIZ_REDIRECT_URI = "https://smidur-ontgpr4b.manus.space/api/social/postiz/callback";

function configuredUrl(value: string | undefined, fallback: string, production: boolean) {
  const candidate = (value ?? "").trim() || fallback;
  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    return null;
  }
  if (url.username || url.password || url.hash) return null;
  const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  if (url.protocol !== "https:" && !(url.protocol === "http:" && local && !production)) return null;
  return url.toString().replace(/\/$/, "");
}

export function postizEndpoints(env: NodeJS.ProcessEnv = process.env): PostizEndpoints | null {
  const production = env.NODE_ENV === "production";
  const apiBase = configuredUrl(env.POSTIZ_API_URL, "https://api.postiz.com/public/v1", production);
  const appUrl = configuredUrl(env.POSTIZ_APP_URL, "https://platform.postiz.com", production);
  return apiBase && appUrl ? { apiBase, appUrl } : null;
}

/** Null until the owner has registered Amplify as a Postiz OAuth app (client id + secret). */
export function postizConfig(env: NodeJS.ProcessEnv = process.env): PostizConfig | null {
  const clientId = (env.POSTIZ_CLIENT_ID ?? "").trim();
  const clientSecret = (env.POSTIZ_CLIENT_SECRET ?? "").trim();
  const endpoints = postizEndpoints(env);
  if (!clientId || !clientSecret || !endpoints) return null;
  const production = env.NODE_ENV === "production";
  const authorizeUrl = configuredUrl(env.POSTIZ_AUTHORIZE_URL, "https://platform.postiz.com/oauth/authorize", production);
  const tokenUrl = configuredUrl(env.POSTIZ_TOKEN_URL, "https://api.postiz.com/oauth/token", production);
  const redirectUri = configuredUrl(env.POSTIZ_REDIRECT_URI, DEFAULT_POSTIZ_REDIRECT_URI, production);
  if (!authorizeUrl || !tokenUrl || !redirectUri) return null;
  return { ...endpoints, authorizeUrl, tokenUrl, clientId, clientSecret, redirectUri };
}

/** API keys are pasted by users: printable ASCII, no whitespace, bounded length. */
export function normalizeApiKey(value: string) {
  const key = value.trim();
  return /^[\x21-\x7e]{16,300}$/.test(key) ? key : null;
}

export function authorizeUrlFor(config: PostizConfig, state: string, redirectUri = config.redirectUri) {
  const url = new URL(config.authorizeUrl);
  url.searchParams.set("client_id", config.clientId);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("state", state);
  return url.toString();
}

export type PostizErrorCode = "unauthorized" | "rate_limited" | "not_found" | "bad_request" | "too_large" | "unavailable";

const ERROR_MESSAGES: Record<PostizErrorCode, string> = {
  unauthorized: "Postiz hafnaði tengingunni. Tengdu Postiz aftur.",
  rate_limited: "Postiz tekur ekki við fleiri færslum í bili (hámark á klukkustund). Prófaðu aftur síðar.",
  not_found: "Postiz fann ekki þessa rás eða færslu.",
  bad_request: "Postiz hafnaði færslunni. Athugaðu rásirnar og textann og reyndu aftur.",
  too_large: "Myndin er of stór fyrir Postiz.",
  unavailable: "Ekki náðist samband við Postiz. Reyndu aftur eftir smástund.",
};

export class PostizError extends Error {
  constructor(public code: PostizErrorCode, public status = 0, public detail = "") {
    super(ERROR_MESSAGES[code]);
  }
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

type CallOptions = {
  method?: "GET" | "POST" | "DELETE";
  json?: unknown;
  form?: FormData;
  query?: Record<string, string>;
  timeoutMs?: number;
  maxBytes?: number;
  fetchImpl?: FetchLike;
};

async function readCapped(response: Response, maxBytes: number) {
  const reader = response.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new PostizError("unavailable", response.status, "response too large");
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks.map(chunk => Buffer.from(chunk))).toString("utf8");
}

function codeForStatus(status: number): PostizErrorCode {
  if (status === 401 || status === 403) return "unauthorized";
  if (status === 404) return "not_found";
  if (status === 413) return "too_large";
  if (status === 429) return "rate_limited";
  if (status >= 400 && status < 500) return "bad_request";
  return "unavailable";
}

async function request(url: string, authorization: string | null, options: CallOptions = {}) {
  const fetchImpl = options.fetchImpl ?? fetch;
  const target = new URL(url);
  for (const [key, value] of Object.entries(options.query ?? {})) target.searchParams.set(key, value);
  const headers: Record<string, string> = { Accept: "application/json" };
  if (authorization) headers.Authorization = authorization;
  let body: BodyInit | undefined;
  if (options.form) body = options.form;
  else if (options.json !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(options.json);
  }
  let response: Response;
  try {
    response = await fetchImpl(target.toString(), {
      method: options.method ?? "GET",
      headers,
      body,
      redirect: "error",
      signal: AbortSignal.timeout(options.timeoutMs ?? 20_000),
    });
  } catch (error) {
    throw new PostizError("unavailable", 0, error instanceof Error ? error.message : "network");
  }
  const text = await readCapped(response, options.maxBytes ?? 1_000_000);
  if (!response.ok) throw new PostizError(codeForStatus(response.status), response.status, text.slice(0, 300));
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new PostizError("unavailable", response.status, "invalid json");
  }
}

function parse<T>(schema: z.ZodType<T>, value: unknown, what: string): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new PostizError("unavailable", 200, `unexpected ${what} response`);
  return result.data;
}

const short = (max: number) => z.string().max(max);

// ---- OAuth -----------------------------------------------------------------------------

const tokenSchema = z.object({ access_token: z.string().min(8).max(500), id: z.string().min(1).max(128) });

export async function exchangeCode(config: PostizConfig, code: string, fetchImpl?: FetchLike, redirectUri = config.redirectUri) {
  const value = await request(config.tokenUrl, null, {
    method: "POST",
    json: { grant_type: "authorization_code", code, client_id: config.clientId, client_secret: config.clientSecret, redirect_uri: redirectUri },
    fetchImpl,
  });
  const token = parse(tokenSchema, value, "token");
  return { accessToken: token.access_token, organizationId: token.id };
}

// ---- Workspace and channels ------------------------------------------------------------

export class PostizClient {
  constructor(private config: PostizEndpoints, private token: string, private fetchImpl?: FetchLike) {}

  private call(path: string, options: CallOptions = {}) {
    return request(`${this.config.apiBase}${path}`, this.token, { ...options, fetchImpl: this.fetchImpl });
  }

  async me() {
    const schema = z.object({
      organization: z.object({ id: short(128), name: short(400).nullish() }).passthrough(),
      user: z.object({ name: short(400).nullish() }).passthrough().nullish(),
    }).passthrough();
    const value = parse(schema, await this.call("/me"), "me");
    return {
      organizationId: value.organization.id,
      organizationName: (value.organization.name ?? "").slice(0, 200),
      userName: value.user?.name ? value.user.name.slice(0, 200) : null,
    };
  }

  async integrations() {
    const item = z.object({
      id: short(200),
      name: short(400).nullish(),
      identifier: short(60),
      disabled: z.boolean().nullish(),
      profile: short(400).nullish(),
    }).passthrough();
    const value = parse(z.array(item).max(500), await this.call("/integrations"), "integrations");
    return value.map(entry => ({
      id: entry.id,
      name: (entry.name ?? "").slice(0, 120),
      identifier: entry.identifier,
      disabled: Boolean(entry.disabled),
      profile: (entry.profile ?? "").slice(0, 120),
    }));
  }

  /** Caption limit Postiz reports for one connected channel, when available. */
  async maxLength(integrationId: string) {
    const schema = z.object({ output: z.object({ maxLength: z.number().int().positive().max(100_000).nullish() }).passthrough() }).passthrough();
    try {
      const value = parse(schema, await this.call(`/integration-settings/${encodeURIComponent(integrationId)}`, { timeoutMs: 10_000 }), "settings");
      return value.output.maxLength ?? null;
    } catch {
      return null;
    }
  }

  /** OAuth URL of the social network, for adding a new channel to this Postiz workspace. */
  async connectUrl(identifier: string) {
    const value = parse(z.object({ url: z.string().max(4000) }).passthrough(), await this.call(`/social/${encodeURIComponent(identifier)}`), "social");
    let url: URL;
    try {
      url = new URL(value.url);
    } catch {
      throw new PostizError("unavailable", 200, "invalid connect url");
    }
    if (url.protocol !== "https:" || url.username || url.password) throw new PostizError("unavailable", 200, "unsafe connect url");
    return url.toString();
  }

  async uploadImage(bytes: Buffer, fileName: string, mime = "image/jpeg") {
    const form = new FormData();
    form.append("file", new Blob([new Uint8Array(bytes)], { type: mime }), fileName);
    const schema = z.object({ id: short(200), path: z.string().min(1).max(2000) }).passthrough();
    const value = parse(schema, await this.call("/upload", { method: "POST", form, timeoutMs: 45_000 }), "upload");
    return { id: value.id, path: value.path };
  }

  async createPost(body: unknown) {
    const schema = z.array(z.object({ postId: short(200), integration: short(200) }).passthrough()).max(50);
    return parse(schema, await this.call("/posts", { method: "POST", json: body, timeoutMs: 45_000 }), "posts");
  }

  async listPosts(startDate: string, endDate: string) {
    const post = z.object({
      id: short(200),
      state: short(20).nullish(),
      releaseURL: z.string().max(2000).nullish(),
      error: z.string().max(4000).nullish(),
      publishDate: z.string().max(60).nullish(),
    }).passthrough();
    const schema = z.object({ posts: z.array(post).max(2000) }).passthrough();
    const value = parse(schema, await this.call("/posts", { query: { startDate, endDate }, maxBytes: 4_000_000 }), "posts");
    return value.posts;
  }

  /** Deletes a post and every post in its group (Postiz semantics); already gone counts as done. */
  async deletePost(postId: string) {
    try {
      await this.call(`/posts/${encodeURIComponent(postId)}`, { method: "DELETE" });
    } catch (error) {
      if (error instanceof PostizError && error.code === "not_found") return;
      throw error;
    }
  }

  async deleteGroup(group: string) {
    try {
      await this.call(`/posts/group/${encodeURIComponent(group)}`, { method: "DELETE" });
    } catch (error) {
      // Already deleted is the outcome we wanted.
      if (error instanceof PostizError && error.code === "not_found") return;
      throw error;
    }
  }
}
