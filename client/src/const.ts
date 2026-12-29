import { AMPLIFY_LOGIN_PATH, OAUTH_STATE_COOKIE, encodeOAuthState } from "@shared/const";
import { canonicalOrigin, canonicalUrlFor } from "@shared/canonicalHost";
import { rememberReturnPath } from "./lib/returnPath";

export { COOKIE_NAME, ONE_YEAR_MS } from "@shared/const";

// Start the Manus OAuth login. Call this from an event handler or effect at the
// moment you want to navigate, e.g. `onClick={() => startLogin()}`.
//
// It has SIDE EFFECTS — it mints a one-time nonce, writes the __Host- state
// cookie, and navigates immediately — so the cookie nonce always matches the
// `state` it sends. Do NOT call it during render (no `href={startLogin()}` /
// `loginUrl={...}`): each call overwrites the cookie, so a stray render-phase
// call would desync it from an in-flight login and the callback would reject it
// with "invalid oauth state". It returns void by design, so there is no URL to
// stash across renders.
const AGE_KEY = "amp_age18";
/** Minimum age is 18. Confirmation is remembered in this browser; shown before every first sign-up/sign-in. */
function confirmAge18(proceed: () => void) {
  try { if (window.localStorage.getItem(AGE_KEY)) return proceed(); } catch { return proceed(); }
  const is = (document.documentElement.lang || "").toLowerCase().startsWith("is");
  const T = is
    ? { h: "Staðfestu aldur", b: "Amplify Stofan er fyrir fólk 18 ára og eldra. Með því að halda áfram staðfestir þú að þú sért 18 ára eða eldri og samþykkir persónuverndarstefnuna.", y: "Ég er 18 ára eða eldri", n: "Hætta við", l: "Persónuvernd", u: "/personuvernd" }
    : { h: "Confirm your age", b: "Amplify Studio is for people aged 18 and over. By continuing you confirm that you are 18 or older and accept the privacy policy.", y: "I am 18 or older", n: "Cancel", l: "Privacy policy", u: "/privacy" };
  const root = document.createElement("div");
  root.setAttribute("role", "dialog"); root.setAttribute("aria-modal", "true"); root.setAttribute("aria-label", T.h);
  root.style.cssText = "position:fixed;inset:0;z-index:2147483647;background:rgba(10,14,10,.78);display:flex;align-items:center;justify-content:center;padding:16px;font-family:system-ui,sans-serif";
  root.innerHTML = `<div style="max-width:420px;background:#1E2B1F;color:#E8E1D1;border:1px solid #C9A24B;border-radius:12px;padding:22px"><h2 style="margin:0 0 8px;font-size:18px;color:#C9A24B"></h2><p style="margin:0 0 10px;line-height:1.5;font-size:14px"></p><p style="margin:0 0 16px;font-size:13px"><a style="color:#7FB7C9" target="_blank" rel="noopener"></a></p><div style="display:flex;gap:10px;justify-content:flex-end"><button data-n style="background:none;border:1px solid #E8E1D1;color:#E8E1D1;border-radius:8px;padding:9px 14px;cursor:pointer"></button><button data-y style="background:#E0622A;border:0;color:#fff;border-radius:8px;padding:9px 14px;cursor:pointer;font-weight:600"></button></div></div>`;
  const q = (sel: string) => root.querySelector(sel) as HTMLElement;
  q("h2").textContent = T.h; q("p").textContent = T.b;
  const a = q("a") as HTMLAnchorElement; a.textContent = T.l; a.href = T.u;
  q("[data-n]").textContent = T.n; q("[data-y]").textContent = T.y;
  q("[data-n]").onclick = () => root.remove();
  q("[data-y]").onclick = () => {
    try { window.localStorage.setItem(AGE_KEY, JSON.stringify({ v: 1, at: new Date().toISOString() })); } catch { /* ignore */ }
    root.remove(); proceed();
  };
  document.body.appendChild(root);
  (q("[data-y]") as HTMLButtonElement).focus();
}
export const startLogin = (returnTo?: string) => confirmAge18(() => beginLogin(returnTo));
const beginLogin = (returnTo?: string) => {
  if (window.__MANUS_CONFIG__?.devLogin) {
    // Local developer mode: no Manus OAuth. See CONTRIBUTING.md.
    const name = window.localStorage.getItem("amplify.devName") || window.prompt("Developer name", "Developer") || "Developer";
    window.localStorage.setItem("amplify.devName", name);
    const target = returnTo || window.location.pathname + window.location.search;
    window.location.assign(`/api/dev/login?name=${encodeURIComponent(name)}&returnTo=${encodeURIComponent(target)}`);
    return;
  }
  if (window.__MANUS_CONFIG__?.amplifyLogin) {
    const target = returnTo || window.location.pathname + window.location.search;
    window.location.assign(`${AMPLIFY_LOGIN_PATH}?returnTo=${encodeURIComponent(target)}`);
    return;
  }
  if (returnTo) rememberReturnPath(returnTo);
  // A trailing-dot host ("site.manus.space.") is rejected as redirect_uri and
  // its cookies don't reach the canonical host, so switch hosts first.
  const canonicalHref = canonicalUrlFor(window.location.href);
  if (canonicalHref) {
    window.location.replace(canonicalHref);
    return;
  }
  const oauthPortalUrl = window.__MANUS_CONFIG__?.oauthPortalUrl;
  const appId = window.__MANUS_CONFIG__?.projectId;
  if (!oauthPortalUrl || !appId) throw new Error("Manus login is not configured");
  const redirectUri = `${canonicalOrigin(window.location.href)}/api/oauth/callback`;

  const nonce = crypto.randomUUID();
  document.cookie = `${OAUTH_STATE_COOKIE}=${nonce}; Path=/; Max-Age=600; SameSite=None; Secure`;
  const state = encodeOAuthState({ redirectUri, nonce });

  const url = new URL(`${oauthPortalUrl}/app-auth`);
  url.searchParams.set("appId", appId);
  url.searchParams.set("redirectUri", redirectUri);
  url.searchParams.set("state", state);
  url.searchParams.set("responseType", "code");

  window.location.href = url.toString();
};
