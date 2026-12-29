import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { pickSiteFixWinner, siteFixPickNotice, SITE_CANDIDATE_MARGIN, type SiteReviewResult } from "../shared/siteReview";
import { alternateModelChain, alternateVisualFixRequest, buildVisualFixRequest, isVisualFixRequest } from "./codegen/generate";
import { sanitizeProgress } from "./codegen/progress";

const review = (score: number, issues = 0): SiteReviewResult => ({ ok: issues === 0, issues: Array.from({ length: issues }, (_, i) => `Vandamál ${i + 1}`), score, designNotes: [] });

describe("Phase 75 — best-of-two visual fixes: choosing the winner", () => {
  it("keeps A when there is no alternative", () => {
    const pick = pickSiteFixWinner(review(6), review(7), null);
    expect(pick).toEqual({ winner: "a", base: 6, a: 7, b: null });
    expect(siteFixPickNotice(pick, 3)).toContain("heldur sér");
  });
  it("adopts B only when it beats A by the margin", () => {
    expect(pickSiteFixWinner(review(6), review(7), review(7 + SITE_CANDIDATE_MARGIN)).winner).toBe("b");
    expect(pickSiteFixWinner(review(6), review(7), review(7.1)).winner).toBe("a");
    expect(pickSiteFixWinner(review(6), review(7), review(6)).winner).toBe("a");
  });
  it("counts concrete issues against the score", () => {
    // B scores higher but has two issues (−3) → A wins.
    expect(pickSiteFixWinner(review(6), review(7), review(8.5, 2)).winner).toBe("a");
  });
  it("reverts to the base when the best alternative is clearly worse", () => {
    const pick = pickSiteFixWinner(review(8), review(6), review(6.2));
    expect(pick.winner).toBe("base");
    expect(siteFixPickNotice(pick, 4)).toContain("Hvorug tillagan");
    expect(siteFixPickNotice(pick, 4)).toContain("útgáfa 4");
    expect(siteFixPickNotice(pickSiteFixWinner(review(8), review(6), null), 4)).toContain("gerði síðuna verri");
  });
  it("B can rescue a fix where A made things worse", () => {
    const pick = pickSiteFixWinner(review(7), review(5), review(8));
    expect(pick.winner).toBe("b");
    expect(siteFixPickNotice(pick, 2)).toContain("tillaga B var betri");
  });
});

describe("Phase 75 — alternate request and model chain", () => {
  it("recognises visual fix requests", () => {
    const request = buildVisualFixRequest("Hero er of lítið.");
    expect(isVisualFixRequest(request)).toBe(true);
    expect(isVisualFixRequest("Breyttu litnum á hnappnum")).toBe(false);
  });
  it("the alternate keeps the critique and asks for a different approach", () => {
    const request = buildVisualFixRequest("Hero er of lítið.");
    const alt = alternateVisualFixRequest(request);
    expect(alt.startsWith(request)).toBe(true);
    expect(alt).toContain("ÖNNUR TILLAGA");
    expect(alt).toContain("óbreyttum");
  });
  it("the alternate starts from the second model", () => {
    expect(alternateModelChain(["a", "b", "c"])).toEqual(["b", "c", "a"]);
    expect(alternateModelChain(["a"])).toEqual(["a"]);
    expect(alternateModelChain([])).toEqual([]);
  });
});

describe("Phase 75 — progress sanitizing", () => {
  it("keeps next chips (Phase 71 bug) and the alternate flag", () => {
    const out = sanitizeProgress({ phase: "compiling", plan: "", files: [], fixFiles: [], attempt: 1, next: ["  Bættu við verðskrá  ", 4, "", "Bættu við FAQ", "Þriðja", "Fjórða"], alternate: true });
    expect(out?.next).toEqual(["Bættu við verðskrá", "Bættu við FAQ", "Þriðja"]);
    expect(out?.alternate).toBe(true);
  });
  it("drops a non-boolean alternate and missing next", () => {
    const out = sanitizeProgress({ phase: "writing", plan: "", files: [], fixFiles: [], attempt: 1, alternate: "yes" });
    expect(out?.alternate).toBeUndefined();
    expect(out?.next).toBeUndefined();
  });
});

describe("Phase 75 — wiring", () => {
  const worker = readFileSync(new URL("./codegen/worker.ts", import.meta.url), "utf8");
  const db = readFileSync(new URL("./db.ts", import.meta.url), "utf8");
  const routers = readFileSync(new URL("./routers.ts", import.meta.url), "utf8");
  const builder = readFileSync(new URL("../client/src/pages/Builder.tsx", import.meta.url), "utf8");
  const migration = readFileSync(new URL("../drizzle/0027_neat_onslaught.sql", import.meta.url), "utf8");
  it("worker runs both attempts in parallel only for website visual fixes", () => {
    expect(worker).toContain("Promise.allSettled");
    expect(worker).toMatch(/bestOfTwo = work\.build\.kind === "fix" && spec\.designSystem\.game !== true && isVisualFixRequest/);
    expect(worker).toContain("saveBuildCandidate(");
    expect(worker).toContain("alternate: true");
  });
  it("adoption is locked, editor-only and requires the build's own version to still be current", () => {
    const adopt = db.slice(db.indexOf("export async function adoptBuildCandidate"));
    expect(adopt).toContain("lockUntilCommit(tx, projectCodeLockKey(projectId))");
    expect(adopt).toContain('"editor"');
    expect(adopt).toContain("project.currentVersion !== build.resultVersion");
    expect(adopt).toContain("CandidateStaleError");
  });
  it("routes and builder are connected", () => {
    expect(routers).toContain("buildCandidate: protectedProcedure");
    expect(routers).toContain("adoptCandidate: protectedProcedure");
    expect(builder).toContain("pickSiteFixWinner(base.review, review, alternate)");
    expect(builder).toContain("<CandidateProbe");
  });
  it("migration creates build_candidates with a unique build index", () => {
    expect(migration).toContain('CREATE TABLE "build_candidates"');
    expect(migration).toContain("build_candidates_build_unique");
  });
});
