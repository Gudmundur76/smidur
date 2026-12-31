// Preconfigured storage helpers for Manus WebDev templates
// Uploads via Forge Server presigned URL to S3 (PUT direct).
// Downloads return /manus-storage/{key} paths served via 307 redirect.
// On Cloudflare the same keys and paths live in an R2 bucket instead (cloudflare/src/files.ts).

import { ENV } from "./_core/env";
import { devOrigin, devStorageWrite, useLocalStorage } from "./_core/devMode";
import { publicOrigin } from "./_core/origin";

/** Address of a file in the R2 bucket. It only exists inside the container, so it is never given to a browser. */
function cloudflareUrl(key: string): string | null {
  const base = process.env.AMPLIFY_FILES_URL;
  return base ? `${base}/${key.split("/").map(encodeURIComponent).join("/")}` : null;
}

function getForgeConfig() {
  const forgeUrl = ENV.forgeApiUrl;
  const forgeKey = ENV.forgeApiKey;

  if (!forgeUrl || !forgeKey) {
    throw new Error(
      "Storage config missing: set MANUS_API_URL and MANUS_API_KEY",
    );
  }

  return { forgeUrl: forgeUrl.replace(/\/+$/, ""), forgeKey };
}

function normalizeKey(relKey: string): string {
  return relKey.replace(/^\/+/, "");
}

function appendHashSuffix(relKey: string): string {
  const hash = crypto.randomUUID().replace(/-/g, "").slice(0, 8);
  const lastDot = relKey.lastIndexOf(".");
  if (lastDot === -1) return `${relKey}_${hash}`;
  return `${relKey.slice(0, lastDot)}_${hash}${relKey.slice(lastDot)}`;
}

export async function storagePut(
  relKey: string,
  data: Buffer | Uint8Array | string,
  contentType = "application/octet-stream",
): Promise<{ key: string; url: string }> {
  if (useLocalStorage()) {
    const localKey = appendHashSuffix(normalizeKey(relKey));
    await devStorageWrite(localKey, data);
    return { key: localKey, url: `/manus-storage/${localKey}` };
  }
  const key = appendHashSuffix(normalizeKey(relKey));
  const r2Url = cloudflareUrl(key);
  if (r2Url) {
    const stored = await fetch(r2Url, { method: "PUT", headers: { "Content-Type": contentType }, body: data as BodyInit });
    if (!stored.ok) throw new Error(`Storage upload to R2 failed (${stored.status})`);
    return { key, url: `/manus-storage/${key}` };
  }
  const { forgeUrl, forgeKey } = getForgeConfig();

  // 1. Get presigned PUT URL from Forge
  const presignUrl = new URL("v1/storage/presign/put", forgeUrl + "/");
  presignUrl.searchParams.set("path", key);

  const presignResp = await fetch(presignUrl, {
    headers: { Authorization: `Bearer ${forgeKey}` },
  });

  if (!presignResp.ok) {
    const msg = await presignResp.text().catch(() => presignResp.statusText);
    throw new Error(`Storage presign failed (${presignResp.status}): ${msg}`);
  }

  const { url: s3Url } = (await presignResp.json()) as { url: string };
  if (!s3Url) throw new Error("Forge returned empty presign URL");

  // 2. PUT file directly to S3
  const blob =
    typeof data === "string"
      ? new Blob([data], { type: contentType })
      : new Blob([data as any], { type: contentType });

  const uploadResp = await fetch(s3Url, {
    method: "PUT",
    headers: { "Content-Type": contentType },
    body: blob,
  });

  if (!uploadResp.ok) {
    throw new Error(`Storage upload to S3 failed (${uploadResp.status})`);
  }

  return { key, url: `/manus-storage/${key}` };
}

export async function storageGet(relKey: string): Promise<{ key: string; url: string }> {
  const key = normalizeKey(relKey);
  return { key, url: `/manus-storage/${key}` };
}

/** Address this server reads a stored file from. For an address that another service can open, use storagePublicUrl. */
export async function storageGetSignedUrl(relKey: string): Promise<string> {
  if (useLocalStorage()) return `${devOrigin()}/manus-storage/${normalizeKey(relKey)}`;
  const key = normalizeKey(relKey);
  const r2Url = cloudflareUrl(key);
  if (r2Url) return r2Url;
  const { forgeUrl, forgeKey } = getForgeConfig();

  const getUrl = new URL("v1/storage/presign/get", forgeUrl + "/");
  getUrl.searchParams.set("path", key);

  const resp = await fetch(getUrl, {
    headers: { Authorization: `Bearer ${forgeKey}` },
  });

  if (!resp.ok) {
    const msg = await resp.text().catch(() => resp.statusText);
    throw new Error(`Storage signed URL failed (${resp.status}): ${msg}`);
  }

  const { url } = (await resp.json()) as { url: string };
  if (!url) throw new Error("Storage did not return a download URL");
  return url;
}

/** Address of a stored file for services outside this server, such as Tripo, which downloads its reference image. */
export async function storagePublicUrl(relKey: string): Promise<string> {
  const key = normalizeKey(relKey);
  return cloudflareUrl(key) ? `${publicOrigin()}/manus-storage/${key}` : storageGetSignedUrl(key);
}
