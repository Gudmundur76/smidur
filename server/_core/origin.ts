/**
 * Browser-origin checks shared by every state-changing route (tRPC mutations,
 * marketing uploads) and by Stripe return URLs.
 *
 * Suffix matching such as `*.manus.space` would also trust unrelated sites on
 * the same shared hosting, so production accepts only exact origins.
 */

/** Exact origins Amplify is served from in production. */
export const PRODUCTION_ORIGINS = ["https://amplify.is", "https://www.amplify.is", "https://smidur-ontgpr4b.manus.space"];

/** Cloud Preview host shape: <port>-<sandbox>-<suffix>.<region>.manus.computer */
export const PREVIEW_HOST = /^\d{4,5}-[a-z0-9]+-[a-z0-9]+\.[a-z0-9-]+\.manus\.computer$/;

type ParsedOrigin = { origin: string; host: string; hostname: string; url: URL };

/** Lower-cases the host, strips a trailing dot and rejects non-http(s) or credentialed URLs. */
export function parseOrigin(candidate: string): ParsedOrigin | null {
  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    return null;
  }
  if ((url.protocol !== "https:" && url.protocol !== "http:") || url.username || url.password) return null;
  const hostname = url.hostname.replace(/\.$/, "").toLowerCase();
  const host = `${hostname}${url.port ? `:${url.port}` : ""}`;
  return { origin: `${url.protocol}//${host}`, host, hostname, url };
}

/** Production origins, the public origin and any extra exact origins from APP_PUBLIC_ORIGINS (comma separated). */
export function configuredOrigins(env: NodeJS.ProcessEnv = process.env): Set<string> {
  const extra = (env.APP_PUBLIC_ORIGINS ?? "")
    .split(",")
    .map(value => parseOrigin(value.trim())?.origin)
    .filter((value): value is string => Boolean(value));
  return new Set([...PRODUCTION_ORIGINS, publicOrigin(env), ...extra]);
}

/** Origin of an https address, or of an http address on this machine. Null for anything else. */
export function secureOrigin(value: string | undefined): string | null {
  const parsed = parseOrigin((value ?? "").trim());
  const local = parsed?.hostname === "localhost" || parsed?.hostname === "127.0.0.1";
  return parsed && (parsed.url.protocol === "https:" || local) ? parsed.origin : null;
}

/** The address visitors use: https://amplify.is unless AMPLIFY_PUBLIC_ORIGIN names another one (cloudflare/README.md). */
export function publicOrigin(env: NodeJS.ProcessEnv = process.env): string {
  return secureOrigin(env.AMPLIFY_PUBLIC_ORIGIN) ?? PRODUCTION_ORIGINS[0];
}

/** Host name of publicOrigin(): this app itself, as opposed to a partner's own domain. */
export function publicHost(env: NodeJS.ProcessEnv = process.env): string {
  return new URL(publicOrigin(env)).hostname;
}

function normalizeHost(value: string | undefined) {
  return (value ?? "").split(",")[0].trim().replace(/\.$/, "").toLowerCase();
}

export type OriginRequest = {
  /** Host header of the request. */
  host?: string;
  /** X-Forwarded-Host set by the hosting proxy, when present. */
  forwardedHost?: string;
  /** Defaults to NODE_ENV === "production". */
  production?: boolean;
  env?: NodeJS.ProcessEnv;
};

/**
 * True when a browser request may change state. A missing Origin header is
 * allowed: browsers always send Origin on cross-site POSTs, so its absence
 * means a same-origin navigation or a non-browser client that must still
 * authenticate.
 */
export function isTrustedBrowserOrigin(origin: string | undefined | null, request: OriginRequest = {}) {
  if (!origin) return true;
  const parsed = parseOrigin(origin);
  if (!parsed) return false;
  if (configuredOrigins(request.env).has(parsed.origin)) return true;
  const hosts = [normalizeHost(request.host), normalizeHost(request.forwardedHost)].filter(Boolean);
  if (hosts.includes(parsed.host)) return true;
  const production = request.production ?? process.env.NODE_ENV === "production";
  if (production) return false;
  if (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1") return true;
  return parsed.url.protocol === "https:" && !parsed.url.port && PREVIEW_HOST.test(parsed.hostname);
}
