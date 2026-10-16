/**
 * Phase 121 — verifies the short-lived ES256 JWT Whop sends in `x-whop-user-token`.
 * Verified against Whop's own Python SDK (verify_user_token.py): keys come from
 * https://api.whop.com/.well-known/jwks.json, issuer is `urn:whopcom:exp-proxy`, `sub` is the Whop
 * user id and `aud` must equal our app id (a single string).
 * Env: WHOP_APP_ID (required), WHOP_JWKS_URL (optional override), WHOP_JWT_PUBLIC_KEY (SPKI PEM, tests/override).
 */
import { createRemoteJWKSet, importSPKI, jwtVerify, type JWTVerifyGetKey, type CryptoKey } from "jose";
import { whopOpenId } from "@shared/whop";

export const WHOP_JWKS_URL = "https://api.whop.com/.well-known/jwks.json";
export const WHOP_TOKEN_ISSUER = "urn:whopcom:exp-proxy";
export type WhopTokenConfig = { appId: string; key: CryptoKey | Uint8Array | JWTVerifyGetKey | null; alg?: string[] };
export type WhopIdentity = { whopUserId: string; openId: string };

export function whopEnabled(env: NodeJS.ProcessEnv = process.env) {
  return env.WHOP_ENABLED === "true" && !!env.WHOP_APP_ID;
}

let cached: { sig: string; config: WhopTokenConfig } | null = null;
export async function whopTokenConfigFromEnv(env: NodeJS.ProcessEnv = process.env): Promise<WhopTokenConfig> {
  const appId = env.WHOP_APP_ID ?? "";
  const sig = [appId, env.WHOP_JWKS_URL, env.WHOP_JWT_PUBLIC_KEY].join("|");
  if (cached?.sig === sig) return cached.config;
  let key: WhopTokenConfig["key"];
  if (env.WHOP_JWT_PUBLIC_KEY) key = await importSPKI(env.WHOP_JWT_PUBLIC_KEY, "ES256");
  else key = createRemoteJWKSet(new URL(env.WHOP_JWKS_URL || WHOP_JWKS_URL), { cacheMaxAge: 12 * 60 * 60 * 1000, cooldownDuration: 30_000 });
  const alg = ["ES256"];
  const config = { appId, key, alg };
  cached = { sig, config };
  return config;
}

/** Returns the verified Whop user, or null for a missing/invalid/expired/wrong-audience token. */
export async function verifyWhopUserToken(token: string | undefined | null, config: WhopTokenConfig): Promise<WhopIdentity | null> {
  if (!token || !config.appId || !config.key) return null;
  try {
    const { payload } = await jwtVerify(token, config.key as CryptoKey, { audience: config.appId, issuer: WHOP_TOKEN_ISSUER, algorithms: config.alg ?? ["ES256"] });
    const sub = typeof payload.sub === "string" ? payload.sub : "";
    return { whopUserId: sub, openId: whopOpenId(sub) };
  } catch {
    return null;
  }
}
