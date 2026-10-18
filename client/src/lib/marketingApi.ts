import { authHeaders } from "./authHeaders";
import { getLang } from "./i18n";

export const UPLOAD_ACCEPT = "image/jpeg,image/png,image/webp";
const UPLOAD_MAX_BYTES = 12 * 1024 * 1024;

/** Non-React helper: module-level bilingual strings follow the current UI language. */
const msg = (text: { is: string; en: string }) => (getLang() === "en" ? text.en : text.is);

async function errorMessage(response: Response, fallback: string) {
  try {
    const body = (await response.json()) as { error?: unknown };
    if (typeof body.error === "string" && body.error) return body.error;
  } catch {
    // not JSON
  }
  return fallback;
}

/** Uploads a photo for one aspect family, or the campaign logo (slot "logo"). */
export async function uploadCampaignImage(campaignId: number, slot: string, file: File) {
  if (!UPLOAD_ACCEPT.split(",").includes(file.type)) throw new Error(msg({ is: "Notaðu JPG, PNG eða WebP.", en: "Use JPG, PNG or WebP." }));
  if (file.size > UPLOAD_MAX_BYTES) throw new Error(msg({ is: "Myndin má vera að hámarki 12 MB.", en: "Images can be at most 12 MB." }));
  const response = await fetch(`/api/marketing/campaigns/${campaignId}/upload?slot=${encodeURIComponent(slot)}`, {
    method: "POST",
    credentials: "include",
    headers: { ...(await authHeaders()), "Content-Type": file.type, "X-Amplify-Upload": "1" },
    body: file,
  });
  if (!response.ok) throw new Error(await errorMessage(response, msg({ is: "Ekki tókst að hlaða myndinni upp.", en: "Could not upload the image." })));
  return (await response.json()) as { ok: true; revision: number };
}

function fileNameFrom(response: Response, fallback: string) {
  const header = response.headers.get("content-disposition") ?? "";
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(header)?.[1];
  if (encoded) {
    try {
      return decodeURIComponent(encoded);
    } catch {
      // fall through
    }
  }
  return /filename="([^"]+)"/i.exec(header)?.[1] ?? fallback;
}

/** Fetches an authenticated download and hands it to the browser as a file. */
export async function downloadAuthorized(url: string, fallbackName: string) {
  const response = await fetch(url, { credentials: "include", headers: await authHeaders() });
  if (!response.ok) throw new Error(await errorMessage(response, msg({ is: "Ekki tókst að sækja skrána.", en: "Could not download the file." })));
  const blob = await response.blob();
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = objectUrl;
  link.download = fileNameFrom(response, fallbackName);
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 30_000);
}

export const campaignZipUrl = (campaignId: number) => `/api/marketing/campaigns/${campaignId}/export.zip`;
export const campaignFormatUrl = (campaignId: number, formatId: string) => `/api/marketing/campaigns/${campaignId}/formats/${encodeURIComponent(formatId)}.jpg`;
