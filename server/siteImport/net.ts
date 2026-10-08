import dns from "node:dns";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import zlib from "node:zlib";
import type { LookupFunction } from "node:net";
import { normalizeSiteUrl } from "../../shared/siteImport";

/**
 * Outbound fetches of user-supplied website URLs (Phase 34). Defence against SSRF:
 * - only http/https on default ports, no credentials, no IP literals or private names (normalizeSiteUrl);
 * - every DNS answer must be a public unicast address, and the socket connects to exactly the
 *   address that was checked (custom `lookup`, so DNS rebinding cannot swap it afterwards);
 * - redirects are followed manually (max 4) and each target is validated again;
 * - hard limits on time, compressed and decompressed bytes and content type; no cookies are sent.
 */
export type SiteFetchErrorCode =
  | "invalid_url"
  | "blocked_address"
  | "dns"
  | "timeout"
  | "http_status"
  | "unsupported_type"
  | "too_large"
  | "too_many_redirects"
  | "network";
export class SiteFetchError extends Error {
  constructor(public readonly code: SiteFetchErrorCode, message: string, public readonly status?: number) {
    super(message);
    this.name = "SiteFetchError";
  }
}

export const SITE_FETCH_USER_AGENT = "Mozilla/5.0 (compatible; AmplifyBot/1.0; +https://smidur-ontgpr4b.manus.space/)";
const MAX_REDIRECTS = 4;

function ipv4ToInt(address: string): number | null {
  const parts = address.split(".");
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const octet = Number(part);
    if (octet > 255) return null;
    value = value * 256 + octet;
  }
  return value;
}
const V4_BLOCKED: Array<[string, number]> = [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16],
  ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16],
  ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
];
function isPublicIpv4(address: string) {
  const value = ipv4ToInt(address);
  if (value === null) return false;
  return !V4_BLOCKED.some(([base, bits]) => {
    const baseValue = ipv4ToInt(base) as number;
    const size = 2 ** (32 - bits);
    return value >= baseValue && value < baseValue + size;
  });
}
/** Expands an IPv6 address to 8 hextets (embedded IPv4 supported), or null. */
export function parseIpv6(address: string): number[] | null {
  let text = address.toLowerCase();
  if (text.startsWith("[") && text.endsWith("]")) text = text.slice(1, -1);
  const zone = text.indexOf("%");
  if (zone !== -1) text = text.slice(0, zone);
  const lastColon = text.lastIndexOf(":");
  if (lastColon === -1) return null;
  if (text.slice(lastColon + 1).includes(".")) {
    const v4 = ipv4ToInt(text.slice(lastColon + 1));
    if (v4 === null) return null;
    text = `${text.slice(0, lastColon + 1)}${Math.floor(v4 / 65536).toString(16)}:${(v4 % 65536).toString(16)}`;
  }
  const halves = text.split("::");
  if (halves.length > 2) return null;
  const parse = (part: string) => (part ? part.split(":") : []).map(group => (/^[0-9a-f]{1,4}$/.test(group) ? parseInt(group, 16) : NaN));
  const head = parse(halves[0]);
  const rest = halves.length === 2 ? parse(halves[1]) : [];
  if ([...head, ...rest].some(Number.isNaN)) return null;
  if (halves.length === 1) return head.length === 8 ? head : null;
  const fixedCount = head.length + rest.length;
  if (fixedCount > 7) return null;
  return [...head, ...new Array(8 - fixedCount).fill(0), ...rest];
}
function isPublicIpv6(address: string) {
  const groups = parseIpv6(address);
  if (!groups) return false;
  const [g0, g1] = groups;
  // IPv4-mapped (::ffff:a.b.c.d): judge the embedded IPv4 address.
  if (groups.slice(0, 5).every(group => group === 0) && groups[5] === 0xffff) {
    return isPublicIpv4(`${groups[6] >> 8}.${groups[6] & 255}.${groups[7] >> 8}.${groups[7] & 255}`);
  }
  // Only global unicast 2000::/3 is reachable; everything else (::, ::1, fc00::/7, fe80::/10, ff00::/8, ...) is blocked.
  if (g0 < 0x2000 || g0 > 0x3fff) return false;
  if (g0 === 0x2001 && g1 < 0x0200) return false; // 2001::/23 IETF protocol assignments (Teredo, ORCHID, ...)
  if (g0 === 0x2001 && g1 === 0x0db8) return false; // documentation
  if (g0 === 0x2002) return false; // 6to4 can embed private IPv4
  if (g0 === 0x3fff && g1 < 0x1000) return false; // 3fff::/20 documentation
  return true;
}
/** True only for publicly routable unicast addresses. */
export function isPublicIp(address: string): boolean {
  const family = net.isIP(address.replace(/^\[|\]$/g, "").split("%")[0]);
  if (family === 4) return isPublicIpv4(address);
  if (family === 6) return isPublicIpv6(address);
  return false;
}

type Resolver = (hostname: string) => Promise<Array<{ address: string; family: number }>>;
const systemResolver: Resolver = hostname => dns.promises.lookup(hostname, { all: true, verbatim: true });

/** A `lookup` for http(s).request that only ever connects to vetted public addresses. */
export function createSafeLookup(resolve: Resolver = systemResolver, isAllowed: (address: string) => boolean = isPublicIp): LookupFunction {
  return ((hostname: string, options: dns.LookupOptions, callback: (error: NodeJS.ErrnoException | null, address: string | dns.LookupAddress[], family?: number) => void) => {
    resolve(hostname)
      .then(addresses => {
        if (!addresses.length) throw new SiteFetchError("dns", "Lén fannst ekki.");
        if (addresses.some(entry => !isAllowed(entry.address))) throw new SiteFetchError("blocked_address", "Þessi slóð vísar á innra eða frátekið net og er ekki sótt.");
        const wanted = options?.family === 4 || options?.family === 6 ? addresses.filter(entry => entry.family === options.family) : addresses;
        const usable = wanted.length ? wanted : addresses;
        if (options?.all) callback(null, usable.map(entry => ({ address: entry.address, family: entry.family })));
        else callback(null, usable[0].address, usable[0].family);
      })
      .catch(error => callback(error instanceof SiteFetchError ? (error as unknown as NodeJS.ErrnoException) : Object.assign(new SiteFetchError("dns", "Lén fannst ekki."), { cause: error }) as unknown as NodeJS.ErrnoException, ""));
  }) as LookupFunction;
}

/** Validates a URL for outbound fetching (normalised http(s), public name). Throws SiteFetchError. */
export function assertFetchableUrl(input: string): URL {
  const normalized = normalizeSiteUrl(input);
  if (!normalized) throw new SiteFetchError("invalid_url", "Slóðin er ekki gild vefslóð (t.d. haf-afl.is).");
  return new URL(normalized);
}

export type SafeFetchKind = "html" | "image" | "text";
export type SafeFetchOptions = {
  kind: SafeFetchKind;
  maxBytes: number;
  timeoutMs: number;
  signal?: AbortSignal;
  /** Test seam: replaces DNS resolution/validation (production always uses the safe default). */
  lookup?: LookupFunction;
};
export type SafeFetchResult = { url: string; status: number; contentType: string; charset?: string; body: Buffer };

const TYPE_RULES: Record<SafeFetchKind, RegExp> = {
  html: /^(text\/html|application\/xhtml\+xml)$/i,
  image: /^image\/(jpeg|jpg|pjpeg|png|webp|avif|gif)$/i,
  text: /^text\/plain$/i,
};
const ACCEPT: Record<SafeFetchKind, string> = {
  html: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.1",
  image: "image/avif,image/webp,image/png,image/jpeg,image/gif;q=0.9",
  text: "text/plain,*/*;q=0.1",
};

function requestOnce(url: URL, options: SafeFetchOptions, lookup: LookupFunction, deadline: number): Promise<SafeFetchResult & { location?: string }> {
  return new Promise((resolve, reject) => {
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      reject(new SiteFetchError("timeout", "Vefurinn svaraði ekki í tæka tíð."));
      return;
    }
    const transport = url.protocol === "https:" ? https : http;
    const request = transport.request(url, {
      method: "GET",
      agent: false,
      lookup,
      headers: {
        "User-Agent": SITE_FETCH_USER_AGENT,
        Accept: ACCEPT[options.kind],
        "Accept-Language": "is,en;q=0.7",
        "Accept-Encoding": "gzip, deflate, br",
      },
    });
    let settled = false;
    const fail = (error: SiteFetchError) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", onAbort);
      request.destroy();
      reject(error);
    };
    const timer = setTimeout(() => fail(new SiteFetchError("timeout", "Vefurinn svaraði ekki í tæka tíð.")), remaining);
    const onAbort = () => fail(new SiteFetchError("timeout", "Hætt var við að sækja vefinn."));
    options.signal?.addEventListener("abort", onAbort, { once: true });
    request.on("error", error => fail(error instanceof SiteFetchError ? error : new SiteFetchError("network", "Ekki náðist samband við vefinn.")));
    request.on("response", response => {
      const status = response.statusCode ?? 0;
      if (status >= 300 && status < 400 && response.headers.location) {
        response.resume();
        settled = true;
        clearTimeout(timer);
        options.signal?.removeEventListener("abort", onAbort);
        resolve({ url: url.toString(), status, contentType: "", body: Buffer.alloc(0), location: String(response.headers.location) });
        return;
      }
      if (status < 200 || status >= 300) {
        response.resume();
        fail(new SiteFetchError("http_status", `Vefurinn svaraði með stöðu ${status}.`, status));
        return;
      }
      const rawType = String(response.headers["content-type"] ?? "");
      const contentType = rawType.split(";")[0].trim().toLowerCase();
      const charset = rawType.match(/charset\s*=\s*"?([A-Za-z0-9._-]{1,40})/i)?.[1]?.toLowerCase();
      if (!TYPE_RULES[options.kind].test(contentType)) {
        response.resume();
        fail(new SiteFetchError("unsupported_type", options.kind === "html" ? "Slóðin vísar ekki á vefsíðu (HTML)." : "Skráin er ekki studd myndgerð.", status));
        return;
      }
      const declared = Number(response.headers["content-length"] ?? 0);
      if (declared > options.maxBytes) {
        response.resume();
        fail(new SiteFetchError("too_large", "Síðan er of stór til að lesa."));
        return;
      }
      const encoding = String(response.headers["content-encoding"] ?? "").toLowerCase().trim();
      const limit = { maxOutputLength: options.maxBytes };
      const stream = encoding === "gzip" || encoding === "x-gzip" ? response.pipe(zlib.createGunzip(limit))
        : encoding === "deflate" ? response.pipe(zlib.createInflate(limit))
        : encoding === "br" ? response.pipe(zlib.createBrotliDecompress(limit))
        : response;
      const chunks: Buffer[] = [];
      let received = 0;
      let raw = 0;
      response.on("data", (chunk: Buffer) => {
        raw += chunk.length;
        if (raw > options.maxBytes) fail(new SiteFetchError("too_large", "Síðan er of stór til að lesa."));
      });
      stream.on("data", (chunk: Buffer) => {
        received += chunk.length;
        if (received > options.maxBytes) {
          fail(new SiteFetchError("too_large", "Síðan er of stór til að lesa."));
          return;
        }
        chunks.push(chunk);
      });
      stream.on("error", error => fail(error instanceof SiteFetchError ? error : (error as NodeJS.ErrnoException).code === "ERR_BUFFER_TOO_LARGE" ? new SiteFetchError("too_large", "Síðan er of stór til að lesa.") : new SiteFetchError("network", "Ekki tókst að lesa svar vefsins.")));
      stream.on("end", () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        options.signal?.removeEventListener("abort", onAbort);
        resolve({ url: url.toString(), status, contentType, ...(charset ? { charset } : {}), body: Buffer.concat(chunks) });
      });
    });
    request.end();
  });
}

/** GETs a public URL with every safeguard above. Follows at most four validated redirects. */
export async function safeFetch(input: string, options: SafeFetchOptions): Promise<SafeFetchResult> {
  const lookup = options.lookup ?? createSafeLookup();
  const deadline = Date.now() + options.timeoutMs;
  let url = assertFetchableUrl(input);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const result = await requestOnce(url, options, lookup, deadline);
    if (!result.location) return result;
    let next: URL;
    try {
      next = new URL(result.location, url);
    } catch {
      throw new SiteFetchError("invalid_url", "Vefurinn vísaði á ógilda slóð.");
    }
    url = assertFetchableUrl(next.toString());
  }
  throw new SiteFetchError("too_many_redirects", "Vefurinn vísar of oft áfram á aðra slóð.");
}
