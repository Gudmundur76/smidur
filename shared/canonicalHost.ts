// A fully-qualified host with a trailing dot ("example.com.") resolves to the
// same site, but browsers treat it as a different origin: cookies don't match
// and OAuth providers reject it as a redirect_uri domain. Amplify always runs
// on the canonical host, so these helpers strip the trailing dot(s).

/** Canonical URL for `href` when its host ends with a dot, otherwise null. */
export function canonicalUrlFor(href: string): string | null {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  if (!url.hostname.endsWith(".")) return null;
  const hostname = url.hostname.replace(/\.+$/, "");
  if (!hostname) return null;
  url.hostname = hostname;
  return url.toString();
}

/** Origin of `href` with any trailing host dot removed. */
export function canonicalOrigin(href: string): string {
  return new URL(canonicalUrlFor(href) ?? href).origin;
}
