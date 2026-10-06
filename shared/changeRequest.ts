/** Builds iterative-edit prompts so a change request refines the existing idea instead of replacing it. */

export const PROMPT_MAX_LENGTH = 2000;
const CHANGE_LABEL = "\n\nBreyting: ";

// Every word of an approval-only reply comes from this vocabulary ("Ánægður með tillöguna", "Já, lítur vel út").
const APPROVAL_WORDS = new Set([
  "ég", "er", "mjög", "bara", "alveg", "rosalega", "virkilega",
  "sátt", "sáttur", "ánægð", "ánægður", "samþykki", "samþykkt", "samþykkja", "samþykkur", "samþykk",
  "já", "jà", "ok", "okay", "okei", "oki", "flott", "frábært", "frábær", "gott", "fínt", "fín", "snilld", "æðislegt", "glæsilegt",
  "lítur", "vel", "út", "gert", "takk", "kærlega", "fyrir",
  "með", "tillöguna", "tillögu", "tillögunni", "tillagan", "þetta", "þessa", "þessu", "hana", "hann", "það",
]);

/**
 * Short replies such as "Ánægður með tillöguna" or "ok" are approvals, not change requests.
 * Sending them to the builder would produce an unrelated app, so the editor stops them.
 */
export function isApprovalOnly(change: string): boolean {
  const text = change.trim().toLocaleLowerCase("is").replace(/õ/g, "ö");
  if (!text || text.length > 80) return false;
  const words = text.split(/[\s.,!?;:„“"'()-]+/).filter(Boolean);
  return words.length > 0 && words.every(word => APPROVAL_WORDS.has(word));
}

/** Appends the change to the current idea, trimming the idea (never the change) to fit the prompt limit. */
export function composeChangePrompt(basePrompt: string, change: string): string {
  const request = change.trim();
  const base = basePrompt.trim();
  if (!base) return request.slice(0, PROMPT_MAX_LENGTH);
  const suffix = `${CHANGE_LABEL}${request}`;
  if (suffix.length >= PROMPT_MAX_LENGTH) return request.slice(0, PROMPT_MAX_LENGTH);
  return `${base.slice(0, PROMPT_MAX_LENGTH - suffix.length)}${suffix}`;
}
