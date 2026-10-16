/**
 * Phase 121 — verifies the short-lived JWT Whop sends in `x-whop-user-token`.
 *
 * UNVERIFIED (Whop docs do not publish them for Node): the signing key and the claim names. This
 * module therefore takes the key from the environment and only trusts `aud` and `sub`:
 *   WHOP_JWKS_URL        remote JWKS (preferred if Whop provides one)
 *   WHOP_JWT_PUBLIC_KEY  SPKI PEM public key
 *   WHOP_JWT_ALG         algorithm for WHOP_JWT_PUBLIC_KEY (default ES256)
 *   WHOP_APP_ID          expected `aud`
 * With neither key set, every token is rejected.
 */
import { createRemoteJWKSet, importSPKI, jwtVerify, type JWTVerifyGetKey, type CryptoKey } from "jose";
import { whopOpenId } from "@shared/whop";

export type WhopTokenConfig = { appId: string; key: CryptoKey | Uint8Array | JWTVerifyGetKey | null; alg?: string[] };
export type WhopIdentity = { whopUserId: string; openId: string };

export function whopEnabled(env: NodeJS.ProcessEnv = process.env) {
  return env.WHOP_ENABLED === "true" && !!env.WHOP_APP_ID;
}

let cached: { sig: string; config: WhopTokenConfig } | null = null;
export async function whopTokenConfigFromEnv(env: NodeJS.ProcessEnv = process.env): Promise<WhopTokenConfig> {
  const appId = env.WHOP_APP_ID ?? "";
  const sig = [appId, env.WHOP_JWKS_URL, env.WHOP_JWT_PUBLIC_KEY, env.WHOP_JWT_ALG].join("|");
  if (cached?.sig === sig) return cached.config;
  let key: WhopTokenConfig["key"] = null;
  let alg: string[] | undefined;
  if (env.WHOP_JWKS_URL) key = createRemoteJWKSet(new URL(env.WHOP_JWKS_URL));
  else if (env.WHOP_JWT_PUBLIC_KEY) {
    const a = env.WHOP_JWT_ALG || "ES256";
    key = await importSPKI(env.WHOP_JWT_PUBLIC_KEY, a);
    alg = [a];
  }
  const config = { appId, key, alg };
  cached = { sig, config };
  return config;
}

/** Returns the verified Whop user, or null for a missing/invalid/expired/wrong-audience token. */
export async function verifyWhopUserToken(token: string | undefined | null, config: WhopTokenConfig): Promise<WhopIdentity | null> {
  if (!token || !config.appId || !config.key) return null;
  try {
    const { payload } = await jwtVerify(token, config.key as CryptoKey, { audience: config.appId, algorithms: config.alg });
    const sub = typeof payload.sub === "string" ? payload.sub : "";
    return { whopUserId: sub, openId: whopOpenId(sub) };
  } catch {
    return null;
  }
}
