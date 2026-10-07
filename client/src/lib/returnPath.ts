// Remembers where the visitor was heading when login started, so the OAuth
// round-trip (which always lands on "/") can continue to that page.
// Only same-origin paths are accepted to avoid an open redirect.
const KEY = "amplify:return-to";
const SAFE_PATH = /^\/(?![/\\])[^\s\\]{0,511}$/;

export function isSafeReturnPath(path: string): boolean {
  return SAFE_PATH.test(path);
}

export function rememberReturnPath(path: string) {
  if (!isSafeReturnPath(path)) return;
  try {
    sessionStorage.setItem(KEY, path);
  } catch {
    // sessionStorage unavailable (private mode); the user lands on "/" instead.
  }
}

export function takeReturnPath(): string | null {
  try {
    const path = sessionStorage.getItem(KEY);
    sessionStorage.removeItem(KEY);
    return path && isSafeReturnPath(path) ? path : null;
  } catch {
    return null;
  }
}
