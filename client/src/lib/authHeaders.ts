import { COOKIE_NAME } from "@shared/const";
import { tenantHeader } from "../whiteLabel/tenantEnv";
import { getNeonBearerToken, neonWaitBudgetMs } from "./neonAuth";

/**
 * Authorization header shared by tRPC and plain fetch routes (uploads, downloads).
 *
 * Preview auto-login fallback: when the browser blocks iframe cookies (Safari ITP,
 * private browsing, WebView) the runtime mirrors the session into sessionStorage,
 * so it is forwarded as a Bearer token. The cookie flow still takes priority on the
 * server. Neon Auth is a secondary identity and never holds a request back for long.
 */
export async function authHeaders(): Promise<Record<string, string>> {
  const tenant = tenantHeader();
  try {
    const raw = sessionStorage.getItem("manus-cookie");
    if (raw) {
      const prefix = `${COOKIE_NAME}=`;
      const pair = raw.split(";").find(part => part.trim().startsWith(prefix));
      const token = pair?.trim().slice(prefix.length);
      if (token) return { ...tenant, Authorization: `Bearer ${token}` };
    }
  } catch {
    // sessionStorage unavailable
  }
  const neonToken = await getNeonBearerToken({ maxWaitMs: neonWaitBudgetMs() });
  return neonToken ? { ...tenant, Authorization: `Bearer ${neonToken}` } : tenant;
}
