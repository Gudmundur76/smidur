/** Public share slug rules (/share/<slug>): 3–60 chars, lower-case letters/digits separated by single hyphens. */
export const SLUG_MIN = 3;
export const SLUG_MAX = 60;
const RESERVED = new Set(["og", "sw", "manifest", "icon", "new", "admin", "api", "www", "amplify", "null", "undefined"]);
/** Turn free text (also Icelandic) into a candidate slug. */
export function slugifyText(text: string): string {
  return text.toLowerCase()
    .replace(/þ/g, "th").replace(/ð/g, "d").replace(/æ/g, "ae").replace(/ö/g, "o").replace(/ø/g, "o").replace(/ß/g, "ss")
    .normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, SLUG_MAX).replace(/-+$/g, "");
}
/** The auto-generated "<name>-<10 hex>" suffix, stripped, as the suggested clean slug. */
export function suggestSlug(current: string | null | undefined, name?: string | null): string {
  const base = (current ?? "").replace(/-[0-9a-f]{10}$/, "");
  return slugifyText(base || name || "");
}
export function validateSlug(slug: string): string | null {
  if (slug.length < SLUG_MIN) return `Slóðin þarf að vera að minnsta kosti ${SLUG_MIN} stafir.`;
  if (slug.length > SLUG_MAX) return `Slóðin má vera mest ${SLUG_MAX} stafir.`;
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) return "Aðeins litlir stafir (a–z), tölustafir og stakir bandstrikar.";
  if (RESERVED.has(slug)) return "Þessi slóð er frátekin.";
  return null;
}

const PLACEHOLDER = /^\s*(nýtt verkefni|nytt verkefni|amplify|untitled|new project|verkefni)\s*\d*\s*$/i;
/** Clean slug for a new publish, or null when the name is a placeholder/invalid/taken (caller then adds a random suffix). */
export function pickCleanSlug(name: string, isTaken: (slug: string) => boolean): string | null {
  if (PLACEHOLDER.test(name)) return null;
  const slug = slugifyText(name);
  if (validateSlug(slug) || isTaken(slug)) return null;
  return slug;
}
