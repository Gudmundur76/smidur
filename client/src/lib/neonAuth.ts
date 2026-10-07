import { createAuthClient } from "@neondatabase/neon-js/auth";

const authUrl = import.meta.env.VITE_NEON_AUTH_URL?.trim();

/** Optional client: current Manus OAuth remains the default when this is absent. */
export const neonAuthClient = authUrl ? createAuthClient(authUrl) : null;

/**
 * Every tRPC request asks for a Neon bearer token. Without a cache each request first made a
 * round trip to Neon Auth (a 401 for users without a Neon session), which delayed every page
 * load. Tokens are reused until shortly before their JWT expiry; "no session" is reused briefly.
 */
const NO_SESSION_TTL_MS = 30_000;
const MAX_TOKEN_TTL_MS = 5 * 60_000;
const EXPIRY_MARGIN_MS = 30_000;
const UNKNOWN_EXPIRY_TTL_MS = 60_000;
/** Neon Auth answered a missing session with a 401 only after ~5 s, which held back every page. */
const UNKNOWN_SESSION_WAIT_MS = 1_500;
const KNOWN_SESSION_WAIT_MS = 4_000;
const HINT_KEY = "amplify.neonSessionHint";

type SessionHint = "none" | "session";

function readHint(): SessionHint | null {
  try {
    const value = globalThis.localStorage?.getItem(HINT_KEY);
    return value === "none" || value === "session" ? value : null;
  } catch {
    return null;
  }
}

function writeHint(hint: SessionHint | null) {
  try {
    if (hint) globalThis.localStorage?.setItem(HINT_KEY, hint);
    else globalThis.localStorage?.removeItem(HINT_KEY);
  } catch {
    // Storage unavailable: requests simply use the default wait.
  }
}

/**
 * How long an ordinary request waits for the Neon token: not at all when this browser last had no
 * Neon session (the answer still refreshes in the background), longer when it had one.
 */
export function neonWaitBudgetMs(): number {
  const hint = readHint();
  if (hint === "none") return 0;
  return hint === "session" ? KNOWN_SESSION_WAIT_MS : UNKNOWN_SESSION_WAIT_MS;
}

let cached: { token: string | null; expiresAt: number } | null = null;
let inFlight: Promise<string | null> | null = null;
let generation = 0;

/** When the cached token stops being reused: before the JWT `exp`, capped at five minutes. */
export function neonTokenCacheUntil(token: string | null, now: number): number {
  if (!token) return now + NO_SESSION_TTL_MS;
  try {
    const payload = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))) as { exp?: unknown };
    if (typeof payload.exp === "number") {
      return Math.min(payload.exp * 1000 - EXPIRY_MARGIN_MS, now + MAX_TOKEN_TTL_MS);
    }
  } catch {
    // Not a readable JWT: fall through to a short default.
  }
  return now + UNKNOWN_EXPIRY_TTL_MS;
}

/** Forget the cached token, e.g. right after a Neon sign-in, sign-up or sign-out. */
export function invalidateNeonToken() {
  generation += 1;
  cached = null;
  inFlight = null;
  writeHint(null);
}

/**
 * `fresh` always asks Neon and waits for the answer (used right after a Neon sign-in).
 * `maxWaitMs` returns `null` once the budget is spent; the request keeps running and its answer
 * is cached for the following requests.
 */
export async function getNeonBearerToken(options: { fresh?: boolean; maxWaitMs?: number } = {}): Promise<string | null> {
  const client = neonAuthClient;
  if (!client) return null;
  if (options.fresh) invalidateNeonToken();
  else if (cached && cached.expiresAt > Date.now()) return cached.token;
  if (!inFlight) {
    const requestGeneration = generation;
    inFlight = (async () => {
      try {
        const result = await client.token();
        return result.data?.token ?? null;
      } catch {
        return null;
      }
    })().then(token => {
      // A sign-in or sign-out while this request ran makes its answer stale: do not store it.
      if (requestGeneration === generation) {
        cached = { token, expiresAt: neonTokenCacheUntil(token, Date.now()) };
        inFlight = null;
        writeHint(token ? "session" : "none");
      }
      return token;
    });
  }
  const request = inFlight;
  const maxWaitMs = options.fresh ? undefined : options.maxWaitMs;
  if (maxWaitMs === undefined) return request;
  if (maxWaitMs <= 0) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const budget = new Promise<null>(resolve => {
    timer = setTimeout(() => resolve(null), maxWaitMs);
  });
  try {
    return await Promise.race([request, budget]);
  } finally {
    clearTimeout(timer);
  }
}
