import { onSqlite } from "../../drizzle/table";

// Platform values are read at use time. See the Webdev service/authentication skills.
export const ENV = {
  get appId() { return process.env.MANUS_PROJECT_ID ?? ""; },
  get cookieSecret() { return process.env.MANUS_JWT_SECRET ?? ""; },
  get databaseUrl() { return process.env.DATABASE_URL ?? ""; },
  get oAuthServerUrl() { return process.env.MANUS_OAUTH_API_URL ?? ""; },
  get neonAuthBaseUrl() { return process.env.NEON_AUTH_BASE_URL ?? ""; },
  get neonAuthJwksUrl() { return process.env.NEON_AUTH_JWKS_URL ?? ""; },
  // Preserve the legacy hint when supplied; otherwise roles remain application data.
  get ownerOpenId() { return process.env.OWNER_OPEN_ID ?? ""; },
  get isProduction() { return process.env.NODE_ENV === "production"; },
  get forgeApiUrl() { return process.env.MANUS_API_URL ?? ""; },
  get forgeApiKey() { return process.env.MANUS_API_KEY ?? ""; },
};

export function validateRuntimeEnv() {
  if (process.env.NODE_ENV === "test") return;
  // The builder has its own database, and DATABASE_URL is only where the data came from (copyFromPostgres.ts).
  if (onSqlite) return;
  if (!ENV.databaseUrl) {
    throw new Error("DATABASE_URL vantar. Stilltu Neon PostgreSQL connection string áður en serverinn er ræstur.");
  }

  let parsed: URL;
  try {
    parsed = new URL(ENV.databaseUrl);
  } catch {
    throw new Error("DATABASE_URL er ekki gilt URL.");
  }

  if (!/^postgres(?:ql)?:$/.test(parsed.protocol) || !parsed.hostname || !parsed.pathname.slice(1)) {
    throw new Error("DATABASE_URL þarf að vera gilt Neon PostgreSQL URL með host og database.");
  }
}
