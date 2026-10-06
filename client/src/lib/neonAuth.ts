import { createAuthClient } from "@neondatabase/neon-js/auth";

const authUrl = import.meta.env.VITE_NEON_AUTH_URL?.trim();

/** Optional client: current Manus OAuth remains the default when this is absent. */
export const neonAuthClient = authUrl ? createAuthClient(authUrl) : null;

export async function getNeonBearerToken(): Promise<string | null> {
  if (!neonAuthClient) return null;
  try {
    const result = await neonAuthClient.token();
    return result.data?.token ?? null;
  } catch {
    return null;
  }
}
