/** Phase 84: is this page a white-label builder (partner domain or amplify.is/w/<slug>)? */
const MAIN_HOST_SUFFIXES = [".manus.space", ".manus.computer", ".manus.im", ".apps.whop.com"];
const MAIN_HOSTS = new Set(["amplify.is", "www.amplify.is", "localhost", "127.0.0.1"]);

export function isMainClientHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.+$/, "");
  const own = typeof window === "undefined" ? undefined : window.__MANUS_CONFIG__?.publicHost;
  return MAIN_HOSTS.has(host) || host === own || MAIN_HOST_SUFFIXES.some(suffix => host.endsWith(suffix));
}

/** Slug from "/w/<slug>/..." on Amplify's own hosts. */
export function tenantSlugFromPath(pathname: string): string | null {
  const match = /^\/w\/([a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9]))(?:\/|$)/.exec(pathname);
  return match ? match[1] : null;
}

export type TenantMode = { kind: "path"; slug: string; basePath: string } | { kind: "domain"; basePath: "" } | null;

export function detectTenantMode(location: Pick<Location, "hostname" | "pathname"> = window.location): TenantMode {
  if (!isMainClientHost(location.hostname)) return { kind: "domain", basePath: "" };
  const slug = tenantSlugFromPath(location.pathname);
  return slug ? { kind: "path", slug, basePath: `/w/${slug}` } : null;
}

/** Header that tells the API which partner a /w/<slug> page belongs to. */
export function tenantHeader(): Record<string, string> {
  try {
    const mode = detectTenantMode();
    return mode?.kind === "path" ? { "x-amplify-tenant": mode.slug } : {};
  } catch {
    return {};
  }
}
