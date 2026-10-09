import { z } from "zod";

/**
 * Phase 36 — minimal Netlify API client (https://docs.netlify.com/api/get-started-with-api/).
 *
 * The base URL always comes from server configuration so calls cannot be pointed elsewhere,
 * redirects are refused (a deploy token must never follow one), responses are size-capped and
 * validated, and errors are reduced to a small set of codes whose Icelandic messages are safe to show.
 */

export type NetlifyErrorCode = "unauthorized" | "rate_limited" | "bad_request" | "too_large" | "unavailable";

const ERROR_MESSAGES: Record<NetlifyErrorCode, string> = {
  unauthorized: "Netlify hafnaði aðgerðinni. Tengdu Netlify aftur með nýjum lykli.",
  rate_limited: "Netlify tekur ekki við fleiri aðgerðum í bili. Prófaðu aftur síðar.",
  bad_request: "Netlify hafnaði færslunni. Athugaðu stillingarnar og reyndu aftur.",
  too_large: "Útflutningurinn er of stór fyrir Netlify.",
  unavailable: "Ekki náðist samband við Netlify. Reyndu aftur eftir smástund.",
};

export class NetlifyError extends Error {
  constructor(public code: NetlifyErrorCode, public status = 0, public detail = "") {
    super(ERROR_MESSAGES[code]);
    this.name = "NetlifyError";
  }
}

/** Deploy tokens are pasted by users: printable ASCII, no whitespace, bounded length. */
export function normalizeNetlifyToken(value: string) {
  const token = value.trim();
  return /^[\x21-\x7e]{16,300}$/.test(token) ? token : null;
}

export const NETLIFY_API_BASE = "https://api.netlify.com/api/v1";

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** Domain names accepted for a site's custom domain: ASCII/punycode, no path, at most 253 chars. */
export function normalizeCustomDomain(value: string) {
  const domain = value.trim().toLowerCase().replace(/\.+$/, "").replace(/^https?:\/\//, "").split("/")[0];
  if (!domain || domain.length > 253 || domain.includes("..")) return null;
  const labels = domain.split(".");
  if (labels.length < 2 || labels.some(label => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) return null;
  return domain;
}

/** Site names Netlify accepts: lowercase alphanumerics and hyphens, 3–63 chars. */
export function normalizeSiteName(value: string) {
  const name = value.trim().toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 50);
  return /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$|^[a-z0-9]{2}$/.test(name) ? name : null;
}

function codeForStatus(status: number): NetlifyErrorCode {
  if (status === 401 || status === 403) return "unauthorized";
  if (status === 413) return "too_large";
  if (status === 429) return "rate_limited";
  if (status >= 400 && status < 500) return "bad_request";
  return "unavailable";
}

function parse<T>(schema: z.ZodType<T>, value: unknown, what: string): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new NetlifyError("unavailable", 200, `unexpected ${what} response`);
  return result.data;
}

const short = (max: number) => z.string().max(max);

export class NetlifyClient {
  constructor(private token: string, private fetchImpl: FetchLike = fetch) {}

  private async call<T>(path: string, init: RequestInit | undefined, schema: z.ZodType<T>, what: string, timeoutMs = 30_000) {
    let response: Response;
    try {
      response = await this.fetchImpl(`${NETLIFY_API_BASE}${path}`, {
        ...init,
        headers: { Authorization: `Bearer ${this.token}`, ...(init?.headers as Record<string, string> | undefined) },
        redirect: "error",
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      throw new NetlifyError("unavailable", 0, error instanceof Error ? error.message : "network");
    }
    if (!response.ok) throw new NetlifyError(codeForStatus(response.status), response.status, (await response.text().catch(() => "")).slice(0, 200));
    let value: unknown = null;
    if (response.status !== 204) {
      const text = await response.text();
      if (text.length > 1_000_000) throw new NetlifyError("unavailable", response.status, "response too large");
      try {
        value = text ? JSON.parse(text) : null;
      } catch {
        throw new NetlifyError("unavailable", response.status, "invalid json");
      }
    }
    return parse(schema, value, what);
  }

  /** Identity of the token owner (used to confirm the connection works). */
  async me() {
    const schema = z.object({
      name: z.string().max(300).nullish(),
      email: z.string().max(320).nullish(),
    }).passthrough();
    const value = await this.call("/user", undefined, schema, "user");
    return { name: (value.name ?? "").slice(0, 200), email: (value.email ?? "").slice(0, 200) };
  }

  /** Creates (or reuses) a site by name; Netlify returns 422 when the name is taken by someone else. */
  async createSite(name: string) {
    const schema = z.object({
      id: short(128),
      url: z.string().max(400).nullish(),
      ssl_url: z.string().max(400).nullish(),
    }).passthrough();
    const value = await this.call("/sites", { method: "POST", body: JSON.stringify({ name }), headers: { "Content-Type": "application/json" } }, schema, "site");
    return { id: value.id, url: value.ssl_url || value.url || "" };
  }

  /** Deploys a static zip; returns the deploy id and state so the UI can poll. */
  async deployZip(siteId: string, zip: Uint8Array) {
    const schema = z.object({ id: short(200), state: short(40).nullish() }).passthrough();
    const form = new FormData();
    form.append("file", new Blob([new Uint8Array(zip)], { type: "application/zip" }), "amplify-export.zip");
    const value = await this.call(`/sites/${encodeURIComponent(siteId)}/deploys`, { method: "POST", body: form, headers: { "Content-Type": "application/zip" } }, schema, "deploy", 60_000);
    return { deployId: value.id, state: value.state ?? "queued" };
  }

  /** Latest deploy state of a site. */
  async latestDeployState(siteId: string) {
    const schema = z.object({ state: short(40).nullish() }).passthrough();
    const value = await this.call(`/sites/${encodeURIComponent(siteId)}`, undefined, schema, "site", 15_000);
    return value.state ?? "";
  }

  /** Adds a custom domain to a site. The DNS record must point at the host by the user. */
  async addDomain(siteId: string, domain: string) {
    const schema = z.object({ name: z.string().max(253) }).passthrough();
    try {
      await this.call(`/sites/${encodeURIComponent(siteId)}/domains`, {
        method: "POST",
        body: JSON.stringify({ name: domain }),
        headers: { "Content-Type": "application/json" },
      }, schema, "domain");
    } catch (error) {
      // Netlify answers 422 when the domain is already attached — that is the wanted outcome.
      if (error instanceof NetlifyError && error.status === 422) return;
      throw error;
    }
  }
}
