/**
 * Input validation failures reach the browser as one short Icelandic sentence instead of the
 * serialized Zod issue list (English text, regexes and paths). Schema messages written in
 * Icelandic (e.g. "Staðfestu að þú eigir vefinn") are kept; default library messages are mapped
 * from the issue code.
 */

type ZodLikeIssue = {
  code?: unknown;
  message?: unknown;
  origin?: unknown;
  minimum?: unknown;
  maximum?: unknown;
};

export const GENERIC_INVALID_MESSAGE = "Ógild beiðni. Athugaðu innsláttinn og reyndu aftur.";

const ICELANDIC_LETTERS = /[áðéíóúýþæöÁÐÉÍÓÚÝÞÆÖ]/;

export function isZodLikeError(value: unknown): value is { issues: ZodLikeIssue[] } {
  if (!value || typeof value !== "object") return false;
  const issues = (value as { issues?: unknown }).issues;
  return Array.isArray(issues) && issues.length > 0 && issues.every(issue => Boolean(issue) && typeof issue === "object");
}

function bound(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value)) return value.toLocaleString("is-IS");
  if (typeof value === "bigint") return value.toString();
  return null;
}

export function icelandicIssueMessage(issue: ZodLikeIssue): string {
  const own = typeof issue.message === "string" ? issue.message.trim() : "";
  if (own && own.length <= 200 && ICELANDIC_LETTERS.test(own)) return own;
  const origin = typeof issue.origin === "string" ? issue.origin : "";
  const min = bound(issue.minimum);
  const max = bound(issue.maximum);
  switch (issue.code) {
    case "too_small":
      if (origin === "string") return min ? `Textinn er of stuttur (minnst ${min} stafir).` : "Textinn er of stuttur.";
      if (origin === "array" || origin === "set") return min ? `Of fá atriði (minnst ${min}).` : "Of fá atriði.";
      return min ? `Gildið er of lágt (minnst ${min}).` : "Gildið er of lágt.";
    case "too_big":
      if (origin === "string") return max ? `Textinn er of langur (mest ${max} stafir).` : "Textinn er of langur.";
      if (origin === "array" || origin === "set") return max ? `Of mörg atriði (mest ${max}).` : "Of mörg atriði.";
      return max ? `Gildið er of hátt (mest ${max}).` : "Gildið er of hátt.";
    case "invalid_format":
      return "Gildið er á röngu sniði.";
    case "invalid_value":
      return "Ógilt val.";
    case "invalid_type":
      return "Gildi vantar eða er af rangri gerð.";
    default:
      return GENERIC_INVALID_MESSAGE;
  }
}

/** Short Icelandic message for a validation failure, or null when `cause` is not one. */
export function friendlyValidationMessage(cause: unknown): string | null {
  if (!isZodLikeError(cause)) return null;
  return icelandicIssueMessage(cause.issues[0]);
}
