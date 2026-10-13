import { OAUTH_STATE_COOKIE, encodeOAuthState } from "@shared/const";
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
export const startLogin = (returnTo?: string) => {
  if (window.__MANUS_CONFIG__?.devLogin) {
    // Local developer mode: no Manus OAuth. See CONTRIBUTING.md.
    const name = window.localStorage.getItem("amplify.devName") || window.prompt("Developer name", "Developer") || "Developer";
    window.localStorage.setItem("amplify.devName", name);
    const target = returnTo || window.location.pathname + window.location.search;
    window.location.assign(`/api/dev/login?name=${encodeURIComponent(name)}&returnTo=${encodeURIComponent(target)}`);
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
