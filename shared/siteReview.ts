/**
 * Phase 73: what the builder does with a website review. Real defects or a weak art-direction
 * score trigger ONE free automatic fix (then the review is advisory again); the fix request
 * separates defects from design deviations so the code model restyles without breaking content.
 */
export type SiteReviewResult = { ok: boolean; issues: string[]; score?: number | null; designNotes?: string[] };

export const SITE_DESIGN_PASS_SCORE = 7;
/** At most one automatic fix per project in this window (prevents fix→review→fix loops). */
export const SITE_AUTOFIX_COOLDOWN_MS = 10 * 60_000;

export function siteReviewNeedsFix(review: SiteReviewResult): boolean {
  const weakDesign = typeof review.score === "number" && review.score < SITE_DESIGN_PASS_SCORE && (review.designNotes?.length ?? 0) > 0;
  return review.issues.length > 0 || weakDesign;
}

export function shouldAutoFixSite(review: SiteReviewResult, lastAutoFixAt: number | null, now = Date.now()): boolean {
  if (!siteReviewNeedsFix(review)) return false;
  return lastAutoFixAt === null || now - lastAutoFixAt >= SITE_AUTOFIX_COOLDOWN_MS;
}

/** Items shown in the preview banner (design notes are labelled). */
export function siteReviewItems(review: SiteReviewResult): string[] {
  const notes = typeof review.score === "number" && review.score < SITE_DESIGN_PASS_SCORE ? review.designNotes ?? [] : [];
  return [...review.issues, ...notes.map(note => `Stefna: ${note}`)];
}

/** The free "visual" fix request sent to the code model. */
export function siteFixCritique(review: SiteReviewResult): string {
  const parts: string[] = [];
  if (review.issues.length) parts.push("GALLAR SEM SJÁST Á SKJÁMYND (lagaðu fyrst):", ...review.issues.map(issue => `- ${issue}`));
  const notes = typeof review.score === "number" && review.score < SITE_DESIGN_PASS_SCORE ? review.designNotes ?? [] : [];
  if (notes.length) {
    parts.push(
      `FRÁVIK FRÁ LISTRÆNU STEFNUNNI (einkunn ${review.score}/10 — markmið ${SITE_DESIGN_PASS_SCORE}+):`,
      ...notes.map(note => `- ${note}`),
      "Endurhannaðu þá hluta sem frávikin varða samkvæmt stefnunni og kaflafyrirmyndunum (uppbygging, leturstærðir, einkenni). Haltu öllu efni, síðum, leiðum, gögnum og formum óbreyttum.",
    );
  }
  return parts.join("\n").slice(0, 2500);
}
