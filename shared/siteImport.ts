/**
 * Phase 34 — "Endurgera vef úr slóð": shared URL helpers for importing an existing public website.
 * The server re-validates everything (see server/siteImport/net.ts); these helpers only normalise input.
 */
export const SITE_IMPORT_MAX_PAGES = 6;
export const SITE_IMPORT_MAX_IMAGES = 8;
export const SITE_IMPORT_URL_MAX = 2048;
/** Default instruction when the user only pastes a URL. */
export function defaultRebuildInstruction(host: string) {
  return `Endurgerðu vefinn ${host} sem nútímalegan, hraðan og aðgengilegan vef. Haltu öllu raunverulegu efni, síðum og tengiliðaupplýsingum, en gefðu honum ferskt og vandað útlit.`;
}

const BLOCKED_HOST_SUFFIXES = [".localhost", ".local", ".internal", ".lan", ".home", ".corp", ".intranet", ".arpa"];

/**
 * Turns user input such as "haf-afl.is", "www.haf-afl.is/um-okkur" or "https://haf-afl.is" into a
 * canonical http(s) URL, or null. Credentials, non-default ports, IP literals and private names are rejected.
 */
export function normalizeSiteUrl(input: string): string | null {
  const raw = input.trim();
  if (!raw || raw.length > SITE_IMPORT_URL_MAX || /[\s<>"'`\\]/.test(raw)) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : `https://${raw.replace(/^\/+/, "")}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (url.username || url.password) return null;
  if (url.port && url.port !== "80" && url.port !== "443") return null;
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (!host.includes(".") || host.length > 253) return null;
  // IP literals (incl. bracketed IPv6) are never imported; users paste domain names.
  if (/^\d+(\.\d+){3}$/.test(host) || host.startsWith("[")) return null;
  if (host === "localhost" || BLOCKED_HOST_SUFFIXES.some(suffix => host.endsWith(suffix))) return null;
  if (!/^[a-z0-9.-]+$/.test(host) || host.split(".").some(label => !label || label.length > 63 || label.startsWith("-") || label.endsWith("-"))) return null;
  const tld = host.split(".").pop() ?? "";
  if (!/^(xn--[a-z0-9-]+|[a-z]{2,24})$/.test(tld)) return null;
  url.hostname = host;
  url.hash = "";
  return url.toString();
}

/** Host shown in the UI ("www." removed). */
export function displayHost(url: string) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

const URL_IN_TEXT = /\bhttps?:\/\/[^\s<>"'`]+|\b(?:www\.)?(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:is|com|net|org|io|eu|dk|no|se|fi|de|uk|co|app|dev|info|biz|me|shop|store|travel|site|online|tech|studio|design|art|cafe|restaurant|hotel)\b(?:\/[^\s<>"'`]*)?/i;

/** First website address mentioned in a free-text prompt (e.g. "endurgerðu haf-afl.is"), normalised, or null. */
export function extractUrlFromText(text: string): string | null {
  const match = text.match(URL_IN_TEXT);
  if (!match) return null;
  // Do not treat e-mail addresses as websites.
  const index = match.index ?? 0;
  if (index > 0 && text[index - 1] === "@") return null;
  return normalizeSiteUrl(match[0].replace(/[.,;:!?)\]]+$/, ""));
}
