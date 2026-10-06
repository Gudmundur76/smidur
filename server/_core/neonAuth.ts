import { createRemoteJWKSet, jwtVerify } from "jose";
import type { Request } from "express";
import type { User } from "../../drizzle/schema";
import { getUserByAuthIdentity } from "../db";
import { ENV } from "./env";

let cachedJwks: ReturnType<typeof createRemoteJWKSet> | null = null;
let cachedJwksUrl = "";

export function extractBearerToken(request: Pick<Request, "headers">): string | null {
  const value = request.headers.authorization;
  if (!value || !/^Bearer\s+/i.test(value)) return null;
  const token = value.replace(/^Bearer\s+/i, "").trim();
  return token || null;
}

function getJwks() {
  if (!ENV.neonAuthJwksUrl) return null;
  if (!cachedJwks || cachedJwksUrl !== ENV.neonAuthJwksUrl) {
    cachedJwks = createRemoteJWKSet(new URL(ENV.neonAuthJwksUrl));
    cachedJwksUrl = ENV.neonAuthJwksUrl;
  }
  return cachedJwks;
}

/**
 * Optional Neon Managed Auth boundary. It returns null when Neon Auth is not
 * configured or when a valid JWT has no explicitly linked local identity.
 */
export async function authenticateNeonRequest(request: Pick<Request, "headers">): Promise<User | null> {
  const token = extractBearerToken(request);
  const jwks = getJwks();
  if (!token || !jwks || !ENV.neonAuthBaseUrl) return null;

  try {
    const issuer = new URL(ENV.neonAuthBaseUrl).origin;
    const { payload } = await jwtVerify(token, jwks, { issuer });
    if (typeof payload.sub !== "string" || payload.sub.length === 0) return null;
    return (await getUserByAuthIdentity("neon", payload.sub)) ?? null;
  } catch {
    return null;
  }
}
