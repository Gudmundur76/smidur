import { publicHost, secureOrigin } from "./origin";

// Only these public values may reach the browser. Never serialize process.env.
export function publicPlatformConfig(env: NodeJS.ProcessEnv = process.env) {
  return {
    projectId: env.MANUS_PROJECT_ID ?? "",
    oauthPortalUrl: env.MANUS_OAUTH_PORTAL_URL ?? "",
    apiUrl: env.MANUS_API_URL ?? "",
    apiBrowserKey: env.MANUS_API_BROWSER_KEY ?? "",
    // Local developer mode only (never in production): the client signs in via /api/dev/login.
    devLogin: env.NODE_ENV !== "production" && env.AMPLIFY_DEV_MODE === "1",
    // Sign in with the account on app.amplify.is instead of Manus (server/_core/amplifyLogin.ts).
    amplifyLogin: secureOrigin(env.AMPLIFY_LOGIN_ISSUER) !== null,
    publicHost: publicHost(env),
  };
}

export function publicPlatformScript(env: NodeJS.ProcessEnv = process.env): string {
  const json = JSON.stringify(publicPlatformConfig(env)).replaceAll("<", "\\u003c");
  return `window.__MANUS_CONFIG__=${json};`;
}
