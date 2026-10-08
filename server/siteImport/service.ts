import { displayHost } from "../../shared/siteImport";
import { saveSiteImport } from "../db";
import { inspectSite, SiteImportError } from "./crawl";
import { selectImportImages } from "./images";
import { SiteFetchError } from "./net";
import type { SiteSnapshot } from "./types";

/**
 * Phase 34 — inspection of a public website for "Endurgera vef úr slóð".
 * Inspection is free, but bounded per user (minute + day) and globally (concurrent crawls),
 * because every inspection makes outbound requests on the user's behalf.
 */
export class SiteImportLimitError extends Error {}

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * 60 * 1000;
const PER_MINUTE = 6;
const PER_DAY = 40;
const MAX_CONCURRENT = 3;
const minuteWindow = new Map<string, { start: number; count: number }>();
const dayWindow = new Map<string, { start: number; count: number }>();
const activeUsers = new Set<string>();
let active = 0;

function bump(map: Map<string, { start: number; count: number }>, identity: string, windowMs: number, max: number, now: number, message: string) {
  const current = map.get(identity);
  if (!current || now - current.start >= windowMs) {
    map.set(identity, { start: now, count: 1 });
    return;
  }
  if (current.count >= max) throw new SiteImportLimitError(message);
  current.count += 1;
}
export function enforceSiteImportRateLimit(identity: string, now = Date.now()) {
  bump(minuteWindow, identity, MINUTE_MS, PER_MINUTE, now, "Þú hefur skoðað marga vefi á stuttum tíma. Prófaðu aftur eftir smástund.");
  bump(dayWindow, identity, DAY_MS, PER_DAY, now, "Hámarki á skoðun vefja í dag er náð. Prófaðu aftur á morgun.");
}
/** Test hook: clears the in-memory windows. */
export function resetSiteImportLimits() {
  minuteWindow.clear();
  dayWindow.clear();
  activeUsers.clear();
  active = 0;
}

/** Maps crawler/network failures to safe Icelandic messages (no internal addresses or stack details). */
export function siteImportErrorMessage(error: unknown): string {
  if (error instanceof SiteImportLimitError || error instanceof SiteImportError) return error.message;
  if (error instanceof SiteFetchError) {
    switch (error.code) {
      case "invalid_url": return "Slóðin er ekki gild vefslóð (t.d. haf-afl.is).";
      case "blocked_address": return "Þessi slóð vísar á innra eða frátekið net og er ekki sótt.";
      case "dns": return "Lénið fannst ekki. Athugaðu stafsetninguna.";
      case "timeout": return "Vefurinn svaraði ekki í tæka tíð. Prófaðu aftur síðar.";
      case "http_status": return error.status === 401 || error.status === 403
        ? "Vefurinn hafnaði lestri (aðgangur bannaður). Aðeins opinbera vefi er hægt að endurgera."
        : `Vefurinn svaraði með villu${error.status ? ` (${error.status})` : ""}.`;
      case "unsupported_type": return "Slóðin vísar ekki á venjulega vefsíðu (HTML).";
      case "too_large": return "Forsíða vefsins er of stór til að lesa hana.";
      case "too_many_redirects": return "Vefurinn vísar of oft áfram á aðra slóð.";
      default: return "Ekki náðist samband við vefinn. Prófaðu aftur síðar.";
    }
  }
  return "Ekki tókst að lesa vefinn. Prófaðu aftur síðar.";
}

export type SiteImportSummary = {
  importId: string;
  url: string;
  host: string;
  name: string;
  description: string;
  generator: string | null;
  pages: Array<{ path: string; title: string; words: number }>;
  words: number;
  forms: number;
  images: { total: number; selected: number; logo: boolean };
  contact: { emails: number; phones: number; addresses: string[]; social: string[] };
  colors: string[];
  notes: string[];
};

export function summarizeSnapshot(importId: string, snapshot: SiteSnapshot): SiteImportSummary {
  const selected = selectImportImages(snapshot);
  return {
    importId,
    url: snapshot.url,
    host: displayHost(snapshot.url) || snapshot.host,
    name: snapshot.name,
    description: snapshot.description,
    generator: snapshot.generator ?? null,
    pages: snapshot.pages.map(page => ({ path: page.path || "/", title: page.title, words: page.words })),
    words: snapshot.pages.reduce((sum, page) => sum + page.words, 0),
    forms: snapshot.pages.reduce((sum, page) => sum + page.forms.length, 0),
    images: { total: snapshot.images.length, selected: selected.length, logo: selected.some(image => image.kind === "logo") },
    contact: {
      emails: snapshot.contact.emails.length,
      phones: snapshot.contact.phones.length,
      addresses: snapshot.contact.addresses.slice(0, 2),
      social: Array.from(new Set(snapshot.contact.social.map(entry => entry.network))).slice(0, 6),
    },
    colors: snapshot.brand.colors.slice(0, 4),
    notes: snapshot.notes.slice(0, 4),
  };
}

type InspectDeps = { inspect: (url: string) => Promise<SiteSnapshot>; save: typeof saveSiteImport };
const defaultDeps: InspectDeps = { inspect: url => inspectSite(url), save: saveSiteImport };

/** Inspects a public website for a signed-in user and stores the validated snapshot (owner-only). */
export async function inspectSiteForUser(ownerOpenId: string, url: string, deps: InspectDeps = defaultDeps): Promise<SiteImportSummary> {
  if (activeUsers.has(ownerOpenId)) throw new SiteImportLimitError("Verið er að skoða annan vef fyrir þig. Bíddu þar til því lýkur.");
  if (active >= MAX_CONCURRENT) throw new SiteImportLimitError("Margir eru að skoða vefi núna. Prófaðu aftur eftir smástund.");
  enforceSiteImportRateLimit(ownerOpenId);
  activeUsers.add(ownerOpenId);
  active += 1;
  try {
    const snapshot = await deps.inspect(url);
    const row = await deps.save({
      ownerOpenId,
      url: snapshot.url,
      host: snapshot.host,
      snapshot,
      pageCount: snapshot.pages.length,
      imageCount: snapshot.images.length,
    });
    return summarizeSnapshot(row.publicId, snapshot);
  } finally {
    activeUsers.delete(ownerOpenId);
    active = Math.max(0, active - 1);
  }
}
