import { notifyOwner } from "./_core/notification";

/** Shown to users when the platform AI service refuses requests because the account's usage quota is exhausted. */
export const AI_QUOTA_MESSAGE = "Gervigreindarþjónusta Amplify hefur tímabundið náð notkunarmörkum sínum. Reyndu aftur síðar.";

const NOTIFY_INTERVAL_MS = 60 * 60 * 1000;
let lastNotifiedAt = Number.NEGATIVE_INFINITY;

/** The Manus Service API answers 412 (`code: 9`, "usage exhausted") for every model once the quota is used up. */
export function isAiQuotaExhausted(status: number, body = "") {
  return status === 412 || /usage\s+exhausted/i.test(body);
}

/** Logs the condition and tells the owner at most once per hour per instance. Never throws. */
export function reportAiQuotaExhausted(source: string, now = Date.now()) {
  console.error(`[AI] Provider usage quota exhausted (${source}); AI requests are refused until it is restored.`);
  if (now - lastNotifiedAt < NOTIFY_INTERVAL_MS) return false;
  lastNotifiedAt = now;
  void notifyOwner({
    title: "Amplify: gervigreindarkvóti uppurinn",
    content: `Gervigreindarþjónustan hafnar beiðnum (${source}) vegna notkunarmarka. Smíði, kóðagerð og myndagerð virka ekki fyrr en kvótinn er endurnýjaður.`,
  }).catch(() => false);
  return true;
}
