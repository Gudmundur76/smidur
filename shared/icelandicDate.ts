// Icelandic date formatting that does not depend on the browser's Intl locale
// data. Some browsers and Android WebViews ship without "is" ICU data and
// silently fall back to en-US ("October 6, 2026"), so Amplify formats dates
// itself. Uses the viewer's local time, like Intl.DateTimeFormat does.

const MONTHS = [
  "janúar", "febrúar", "mars", "apríl", "maí", "júní",
  "júlí", "ágúst", "september", "október", "nóvember", "desember",
] as const;

const MONTHS_SHORT = [
  "jan.", "feb.", "mar.", "apr.", "maí", "jún.",
  "júl.", "ágú.", "sep.", "okt.", "nóv.", "des.",
] as const;

const WEEKDAYS = [
  "sunnudagur", "mánudagur", "þriðjudagur", "miðvikudagur",
  "fimmtudagur", "föstudagur", "laugardagur",
] as const;

export type DateInput = Date | string | number;

function toValidDate(value: DateInput): Date | null {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** "6. október 2026" */
export function formatIsDateLong(value: DateInput): string {
  const d = toValidDate(value);
  return d ? `${d.getDate()}. ${MONTHS[d.getMonth()]} ${d.getFullYear()}` : "—";
}

/** "6. okt." */
export function formatIsDateShort(value: DateInput): string {
  const d = toValidDate(value);
  return d ? `${d.getDate()}. ${MONTHS_SHORT[d.getMonth()]}` : "—";
}

/** "þriðjudagur, 6. október" */
export function formatIsDayLong(value: DateInput): string {
  const d = toValidDate(value);
  return d ? `${WEEKDAYS[d.getDay()]}, ${d.getDate()}. ${MONTHS[d.getMonth()]}` : "—";
}

/** "6. okt. 2026, kl. 09:05" */
export function formatIsDateTime(value: DateInput): string {
  const d = toValidDate(value);
  if (!d) return "—";
  return `${d.getDate()}. ${MONTHS_SHORT[d.getMonth()]} ${d.getFullYear()}, kl. ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
