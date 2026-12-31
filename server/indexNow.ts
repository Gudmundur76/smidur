import fs from "node:fs";
import path from "node:path";
import { publicHost } from "./_core/origin";

/** IndexNow (Bing, Yandex, Naver, Seznam): tells search engines about new/changed public URLs. Fail-soft, production only. */
const HOST = "amplify.is";
const ENDPOINT = "https://api.indexnow.org/indexnow";
const KEY_FILE = /^[0-9a-f]{32}\.txt$/;
const recentlyPinged = new Map<string, number>();
const DEDUPE_MS = 10 * 60_000;

/** The public key file ships in the static build (client/public/<key>.txt); the key is public by design. */
export function findIndexNowKey(staticDir: string): string | null {
  try {
    const file = fs.readdirSync(staticDir).find(name => KEY_FILE.test(name));
    return file ? file.slice(0, -4) : null;
  } catch {
    return null;
  }
}

export function buildIndexNowPayload(key: string, urls: string[]) {
  return { host: HOST, key, keyLocation: `https://${HOST}/${key}.txt`, urlList: urls.filter(url => url.startsWith(`https://${HOST}/`)) };
}

export function sharePageUrl(publicSlug: string): string {
  return `https://${HOST}/share/${encodeURIComponent(publicSlug)}`;
}

export async function pingIndexNow(
  urls: string[],
  options: { staticDir?: string; fetchImpl?: typeof fetch; now?: number; force?: boolean } = {},
): Promise<"sent" | "skipped"> {
  // The key and the listed addresses belong to amplify.is, so a copy on another address must stay quiet.
  if (publicHost() !== HOST || (!options.force && process.env.NODE_ENV !== "production")) return "skipped";
  const key = findIndexNowKey(options.staticDir ?? path.resolve(import.meta.dirname, "public"));
  if (!key) return "skipped";
  const now = options.now ?? Date.now();
  const fresh = urls.filter(url => now - (recentlyPinged.get(url) ?? 0) > DEDUPE_MS);
  if (!fresh.length) return "skipped";
  const payload = buildIndexNowPayload(key, fresh);
  if (!payload.urlList.length) return "skipped";
  try {
    const response = await (options.fetchImpl ?? fetch)(ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(8000),
    });
    if (response.status >= 200 && response.status < 300) {
      for (const url of payload.urlList) recentlyPinged.set(url, now);
      return "sent";
    }
    console.warn("[IndexNow] rejected", response.status);
  } catch (error) {
    console.warn("[IndexNow] ping failed", error instanceof Error ? error.message : "unknown");
  }
  return "skipped";
}
