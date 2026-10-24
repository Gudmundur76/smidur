/**
 * Project insights (Innsýn): pure helpers shared by the server report and the page.
 * Days are UTC calendar days ("YYYY-MM-DD"), which is also Iceland's local time.
 */

export const INSIGHTS_PERIODS = [7, 30, 90] as const;
export type InsightsPeriod = (typeof INSIGHTS_PERIODS)[number];

const DAY_MS = 24 * 60 * 60 * 1000;

export function utcDayKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** Start (UTC midnight) of the first day of a period of `days` days ending today. */
export function periodStart(days: number, now = new Date()): Date {
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return new Date(today - (days - 1) * DAY_MS);
}

/** Day keys of a period, oldest first; `offsetPeriods: 1` gives the previous period. */
export function periodDayKeys(days: number, now = new Date(), offsetPeriods = 0): string[] {
  const start = periodStart(days, now).getTime() - offsetPeriods * days * DAY_MS;
  return Array.from({ length: days }, (_, index) => utcDayKey(new Date(start + index * DAY_MS)));
}

export type DayCount = { day: string; count: number };

/** Places counts on the given day keys (missing days are 0, days outside are ignored). */
export function fillSeries(rows: DayCount[], keys: string[]): number[] {
  const byDay = new Map<string, number>();
  for (const row of rows) byDay.set(row.day, (byDay.get(row.day) ?? 0) + Math.max(0, Math.trunc(row.count)));
  return keys.map(key => byDay.get(key) ?? 0);
}

export function sumSeries(values: number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

/** Submissions per visit; null when there were no visits to compare against. */
export function conversionRate(submissions: number, views: number): number | null {
  if (views <= 0) return null;
  return Math.min(1, submissions / views);
}

/** Relative change from the previous period; null when there is no baseline. */
export function relativeChange(current: number, previous: number): number | null {
  if (previous <= 0) return null;
  return (current - previous) / previous;
}

export function formatChange(change: number | null): string {
  if (change === null) return "";
  const percent = Math.round(change * 100);
  if (percent === 0) return "óbreytt";
  return `${percent > 0 ? "+" : "−"}${Math.abs(percent)}%`;
}

export function changeTone(change: number | null): "is-up" | "is-down" | "" {
  if (change === null) return "";
  if (change > 0.005) return "is-up";
  if (change < -0.005) return "is-down";
  return "";
}

export function formatRate(rate: number | null): string {
  if (rate === null) return "—";
  const percent = rate * 100;
  const rounded = percent >= 10 || percent === 0 ? Math.round(percent).toString() : percent.toFixed(1).replace(".", ",");
  return `${rounded}%`;
}

export type InsightField = {
  id: string;
  label: string;
  type: string;
  options?: { value: string; label: string }[];
};

export type RecordSummaryItem = { label: string; value: string };

const SUMMARY_VALUE_MAX = 140;

function displayValue(field: InsightField, raw: unknown): string {
  if (raw === null || raw === undefined) return "";
  if (typeof raw === "boolean") return raw ? "Já" : "Nei";
  if (Array.isArray(raw)) return raw.map(item => displayValue(field, item)).filter(Boolean).join(", ");
  if (typeof raw === "object") return "";
  const text = String(raw).replace(/\s+/g, " ").trim();
  if (!text) return "";
  const option = field.options?.find(candidate => candidate.value === text);
  const value = option ? option.label : text;
  return value.length > SUMMARY_VALUE_MAX ? `${value.slice(0, SUMMARY_VALUE_MAX - 1)}…` : value;
}

/** The first non-empty fields of a record, labelled from the entity definition. */
export function summarizeRecord(fields: InsightField[], data: Record<string, unknown>, limit = 4): RecordSummaryItem[] {
  const items: RecordSummaryItem[] = [];
  for (const field of fields) {
    if (items.length >= limit) break;
    const value = displayValue(field, data[field.id]);
    if (value) items.push({ label: field.label, value });
  }
  return items;
}

const EVENT_LABELS: Record<string, string> = {
  "project.social_shared": "Deilt á samfélagsmiðla",
  "project.design_changed": "Hönnunarskilli breytt",
  "project.slug_changed": "Slóð breytt",
  "project.created": "Verkefni stofnað",
  "project.version_created": "Ný útgáfa búin til",
  "project.rollback": "Eldri útgáfa endurheimt",
  "project.published": "Síðan birt",
  "project.unpublished": "Birting tekin niður",
  "project.build_started": "Smíð hafin",
  "project.build_succeeded": "Smíð tókst",
  "project.build_failed": "Smíð mistókst",
  "project.invite_created": "Boð sent",
  "project.invite_resent": "Boð endurnýjað",
  "project.invite_revoked": "Boð afturkallað",
  "project.invite_accepted": "Boð samþykkt",
  "project.member_role_changed": "Hlutverki breytt",
  "project.member_removed": "Meðlimur fjarlægður",
  "entity.created": "Færsla stofnuð",
  "entity.updated": "Færsla uppfærð",
  "entity.deleted": "Færslu eytt",
  "entity.bulk_deleted": "Færslum eytt",
  "entity.public_submitted": "Innsending af birtri síðu",
  "user.role_changed": "Hlutverki notanda breytt",
  "user.identity_linked": "Innskráningarleið tengd",
  "user.identity_unlinked": "Innskráningarleið aftengd",
};

export function insightEventLabel(eventType: string): string {
  return EVENT_LABELS[eventType] ?? "Aðgerð skráð";
}

export const KNOWN_INSIGHT_EVENTS = Object.keys(EVENT_LABELS);
