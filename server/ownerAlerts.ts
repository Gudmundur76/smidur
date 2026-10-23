import { notifyOwner } from "./_core/notification";

const recent = new Map<string, number>();
const DEDUPE_MS = 60_000;

const clean = (v: string, max: number) => v.replace(/[\r\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, " ").trim().slice(0, max);

/**
 * Fire-and-forget owner notification for business events (forms, purchases, refunds).
 * Never throws and never blocks the caller; the same dedupeKey is sent at most once a minute per instance.
 */
export function alertOwner(title: string, lines: Array<string | null | undefined>, dedupeKey?: string, now = Date.now()): boolean {
  if (dedupeKey) {
    const last = recent.get(dedupeKey);
    if (last !== undefined && now - last < DEDUPE_MS) return false;
    recent.set(dedupeKey, now);
    if (recent.size > 500) for (const [k, t] of recent) if (now - t > DEDUPE_MS) recent.delete(k);
  }
  const content = lines.filter((l): l is string => Boolean(l && l.trim())).map(l => clean(l, 400)).join("\n");
  void notifyOwner({ title: clean(title, 200), content: content || title })
    .then(ok => { if (!ok) console.warn(`[OwnerAlert] not delivered: ${clean(title, 80)}`); })
    .catch(error => console.warn(`[OwnerAlert] failed: ${clean(title, 80)}`, error instanceof Error ? error.message : error));
  return true;
}

export function _resetOwnerAlertsForTest() { recent.clear(); }
