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

/**
 * Phase 74: before/after guard. An automatic fix may never leave the site worse than it was:
 * the fixed version is reviewed like any fresh version and compared with the review that
 * triggered the fix. Each visible defect costs 1.5 points; a missing design score counts as
 * the pass mark so defect-only reviews still compare on defects.
 */
export function siteReviewQuality(review: SiteReviewResult): number {
  const score = typeof review.score === "number" ? review.score : SITE_DESIGN_PASS_SCORE;
  return Math.round((score - 1.5 * review.issues.length) * 10) / 10;
}

export type SiteFixVerdict = { action: "keep" | "revert"; before: number; after: number };

/** Revert only when the fix is clearly worse (> 0.5 points) — ties and small noise keep the fix. */
export function compareSiteReviews(before: SiteReviewResult, after: SiteReviewResult): SiteFixVerdict {
  const a = siteReviewQuality(before);
  const b = siteReviewQuality(after);
  return { action: b < a - 0.5 ? "revert" : "keep", before: a, after: b };
}

/** What the builder remembers (sessionStorage) between triggering an automatic fix and reviewing its result. */
/** `buildId` binds the base to the fix build, so a later manual edit is never compared or reverted. */
export type SiteFixBase = { fromVersion: number; buildId: number; review: SiteReviewResult; at: number };
/** A base older than this is ignored (the fix never finished, or the user moved on). */
export const SITE_FIX_BASE_TTL_MS = 30 * 60_000;

export function parseSiteFixBase(raw: string | null, now = Date.now()): SiteFixBase | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<SiteFixBase>;
    const review = value.review;
    if (typeof value.fromVersion !== "number" || !Number.isInteger(value.fromVersion) || value.fromVersion < 1) return null;
    if (typeof value.buildId !== "number" || !Number.isInteger(value.buildId) || value.buildId < 1) return null;
    if (typeof value.at !== "number" || now - value.at > SITE_FIX_BASE_TTL_MS || value.at > now + 60_000) return null;
    if (!review || typeof review.ok !== "boolean" || !Array.isArray(review.issues)) return null;
    return {
      fromVersion: value.fromVersion,
      buildId: value.buildId,
      at: value.at,
      review: {
        ok: review.ok,
        issues: review.issues.filter((issue): issue is string => typeof issue === "string").slice(0, 8),
        score: typeof review.score === "number" ? review.score : null,
        designNotes: Array.isArray(review.designNotes) ? review.designNotes.filter((note): note is string => typeof note === "string").slice(0, 6) : [],
      },
    };
  } catch {
    return null;
  }
}

/** Builder notice after the comparison (Icelandic). */
export function siteFixVerdictNotice(verdict: SiteFixVerdict, fromVersion: number): string {
  const fmt = (n: number) => n.toLocaleString("is-IS", { maximumFractionDigits: 1 });
  return verdict.action === "revert"
    ? `Sjálfvirka lagfæringin gerði síðuna verri (${fmt(verdict.before)} → ${fmt(verdict.after)}) — útgáfa ${fromVersion} var endurheimt. Engin inneign var notuð.`
    : `Sjálfvirk lagfæring yfirfarin: gæði ${fmt(verdict.before)} → ${fmt(verdict.after)}. Nýja útgáfan heldur sér.`;
}

/**
 * Phase 75: best-of-two automatic fixes. The fix build produced two alternatives (A = the
 * build's result version, B = the stored candidate). B must beat A by a small margin (vision
 * scores are noisy); the winner must then not be clearly worse than the version before the fix.
 */
export const SITE_CANDIDATE_MARGIN = 0.3;
export type SiteFixPick = { winner: "base" | "a" | "b"; base: number; a: number; b: number | null };
export function pickSiteFixWinner(base: SiteReviewResult, a: SiteReviewResult, b: SiteReviewResult | null): SiteFixPick {
  const q0 = siteReviewQuality(base);
  const qa = siteReviewQuality(a);
  const qb = b ? siteReviewQuality(b) : null;
  const best: "a" | "b" = qb !== null && qb >= qa + SITE_CANDIDATE_MARGIN ? "b" : "a";
  const bestQuality = best === "b" ? (qb as number) : qa;
  return { winner: bestQuality < q0 - 0.5 ? "base" : best, base: q0, a: qa, b: qb };
}
/** Builder notice after a best-of-two comparison (Icelandic). */
export function siteFixPickNotice(pick: SiteFixPick, fromVersion: number): string {
  const fmt = (n: number) => n.toLocaleString("is-IS", { maximumFractionDigits: 1 });
  const scores = pick.b === null ? `${fmt(pick.base)} → ${fmt(pick.a)}` : `fyrir ${fmt(pick.base)} · tillaga A ${fmt(pick.a)} · tillaga B ${fmt(pick.b)}`;
  if (pick.winner === "base" && pick.b === null) return `Sjálfvirka lagfæringin gerði síðuna verri (${scores}) — útgáfa ${fromVersion} var endurheimt. Engin inneign var notuð.`;
  if (pick.winner === "base") return `Hvorug tillagan bætti síðuna (${scores}) — útgáfa ${fromVersion} var endurheimt. Engin inneign var notuð.`;
  if (pick.winner === "b") return `Tvær tillögur bornar saman (${scores}) — tillaga B var betri og var tekin upp.`;
  return pick.b === null ? `Sjálfvirk lagfæring yfirfarin: gæði ${scores}. Nýja útgáfan heldur sér.` : `Tvær tillögur bornar saman (${scores}) — tillaga A heldur sér.`;
}
