/**
 * Phase 69 — host-side session for generated apps. The bearer token for an app user lives here on the
 * Amplify origin (per app key), never inside the sandboxed frame: the frame asks the host to call
 * /api/app/:app/... and only receives the JSON result with the token removed.
 */
import { isAppApiCall } from "@shared/appAccess";
import { getLang } from "./i18n";

const storageKey = (appKey: string) => `amplify:app-token:${appKey}`;

/** Non-React helper: module-level bilingual strings follow the current UI language. */
const msg = (text: { is: string; en: string }) => (getLang() === "en" ? text.en : text.is);

function readToken(appKey: string) {
  try {
    return window.localStorage.getItem(storageKey(appKey));
  } catch {
    return null;
  }
}
function writeToken(appKey: string, token: string | null) {
  try {
    if (token) window.localStorage.setItem(storageKey(appKey), token);
    else window.localStorage.removeItem(storageKey(appKey));
  } catch {
    // Storage blocked (private mode): the session lasts for this page view only.
  }
}

export type AppApiResult = { status: number; body: Record<string, unknown>; authChanged: boolean };

export async function appApiRequest(appKey: string, method: unknown, path: unknown, body: unknown): Promise<AppApiResult> {
  if (!/^(p\d{1,10}|[a-z0-9-]{3,80})$/.test(appKey) || !isAppApiCall(method, path)) {
    return { status: 400, body: { ok: false, error: msg({ is: "Ógild beiðni frá appinu.", en: "Invalid request from the app." }) }, authChanged: false };
  }
  const token = readToken(appKey);
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  const payload = method === "GET" || method === "DELETE" ? undefined : JSON.stringify(body && typeof body === "object" ? body : {});
  if (payload) headers["Content-Type"] = "application/json";
  if (payload && payload.length > 90_000) return { status: 413, body: { ok: false, error: msg({ is: "Gögnin eru of stór.", en: "The payload is too large." }) }, authChanged: false };
  let response: Response;
  try {
    response = await fetch(`/api/app/${appKey}${path}`, { method, headers, body: payload, credentials: "same-origin" });
  } catch {
    return { status: 0, body: { ok: false, error: msg({ is: "Engin tenging við þjóninn. Reyndu aftur.", en: "Could not reach the server. Try again." }) }, authChanged: false };
  }
  let json: Record<string, unknown> = {};
  try {
    json = (await response.json()) as Record<string, unknown>;
  } catch {
    json = { ok: false, error: msg({ is: "Óvænt svar frá þjóninum.", en: "Unexpected response from the server." }) };
  }
  let authChanged = false;
  if (typeof json.token === "string") {
    writeToken(appKey, json.token);
    authChanged = true;
  }
  if (json.signedOut === true || (response.status === 401 && token && path === "/auth/me")) {
    writeToken(appKey, null);
    authChanged = true;
  }
  const { token: _secret, ...safe } = json;
  return { status: response.status, body: safe, authChanged };
}

export async function currentAppUser(appKey: string) {
  if (!readToken(appKey)) return null;
  const result = await appApiRequest(appKey, "GET", "/auth/me", null);
  return result.body.user && typeof result.body.user === "object" ? result.body.user : null;
}
