import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("./db", () => ({ recordAiUsageEvents: vi.fn(async () => undefined) }));
const calls: Array<{ messages: Array<{ role: string; content: unknown }>; attemptTimeoutMs?: number }> = [];
vi.mock("./planningLlm", async importOriginal => {
  const actual = await importOriginal<typeof import("./planningLlm")>();
  return {
    ...actual,
    planningChat: vi.fn(async (request: { messages: Array<{ role: string; content: unknown }>; attemptTimeoutMs?: number; parse: (c: string) => unknown }) => {
      calls.push(request);
      return { value: request.parse(JSON.stringify({ ok: false, issues: ["Farsími: valmynd fellur ekki saman"] })) };
    }),
  };
});
import { isCodeSaveRequest, isVisualReviewRequest } from "./_core/bodyLimits";
import { SITE_MOBILE_RULES, reviewSiteVisual } from "./ai";
import {
  SITE_FIX_BASE_TTL_MS,
  compareSiteReviews,
  parseSiteFixBase,
  siteFixVerdictNotice,
  siteReviewQuality,
} from "../shared/siteReview";

const IMG = "data:image/jpeg;base64,AAAA";

describe("Phase 74 — review body limit", () => {
  it("visualReview (also batched) gets the large JSON body; other calls do not", () => {
    expect(isVisualReviewRequest("/api/trpc/projects.visualReview")).toBe(true);
    expect(isVisualReviewRequest("/api/trpc/credits.balance%2Cprojects.visualReview")).toBe(true);
    expect(isVisualReviewRequest("/api/trpc/projects.codeEdit")).toBe(false);
    expect(isVisualReviewRequest("/api/other/projects.visualReview")).toBe(false);
    expect(isVisualReviewRequest("/api/trpc/%E0%A4%A")).toBe(false);
    expect(isCodeSaveRequest("/api/trpc/projects.codeSave")).toBe(true);
    expect(isCodeSaveRequest("/api/trpc/projects.visualReview")).toBe(false);
  });
});

describe("Phase 74 — mobile capture in the site review", () => {
  beforeEach(() => { calls.length = 0; });
  it("sends both images with mobile rules and a longer timeout", async () => {
    const review = await reviewSiteVisual("Arkitektastofa", IMG, "owner", { mobileImage: IMG });
    expect(review?.issues[0]).toMatch(/^Farsími:/);
    const [call] = calls;
    expect(String(call.messages[0].content)).toContain(SITE_MOBILE_RULES.trim().slice(0, 40));
    const parts = call.messages[1].content as Array<{ type: string; text?: string }>;
    expect(parts.filter(part => part.type === "image_url")).toHaveLength(2);
    expect(parts.some(part => part.text?.includes("390 px"))).toBe(true);
    expect(call.attemptTimeoutMs).toBe(30_000);
  });
  it("without a mobile image the request is unchanged (one image, no mobile rules)", async () => {
    await reviewSiteVisual("Arkitektastofa", IMG, "owner", {});
    const [call] = calls;
    expect(String(call.messages[0].content)).not.toContain("FARSÍMI");
    expect((call.messages[1].content as Array<{ type: string }>).filter(part => part.type === "image_url")).toHaveLength(1);
    expect(call.attemptTimeoutMs).toBe(20_000);
  });
});

describe("Phase 74 — before/after guard for automatic fixes", () => {
  it("quality combines score and defects", () => {
    expect(siteReviewQuality({ ok: true, issues: [], score: 8 })).toBe(8);
    expect(siteReviewQuality({ ok: false, issues: ["a", "b"], score: 6 })).toBe(3);
    expect(siteReviewQuality({ ok: false, issues: ["a"], score: null })).toBe(5.5);
  });
  it("reverts only when clearly worse", () => {
    const before = { ok: false, issues: ["Texti skarast"], score: 6 };
    expect(compareSiteReviews(before, { ok: true, issues: [], score: 7.5 }).action).toBe("keep");
    expect(compareSiteReviews(before, { ok: false, issues: ["Texti skarast"], score: 6 }).action).toBe("keep");
    expect(compareSiteReviews(before, { ok: false, issues: ["Texti skarast"], score: 5.6 }).action).toBe("keep");
    expect(compareSiteReviews(before, { ok: false, issues: ["a", "b"], score: 6 }).action).toBe("revert");
    expect(compareSiteReviews(before, { ok: false, issues: ["a"], score: 4 })).toEqual({ action: "revert", before: 4.5, after: 2.5 });
  });
  it("parses only a valid, fresh base bound to a fix build", () => {
    const now = 2_000_000_000_000;
    const good = { fromVersion: 4, buildId: 91, at: now - 1000, review: { ok: false, issues: ["x", 3], score: 5, designNotes: ["y"] } };
    expect(parseSiteFixBase(JSON.stringify(good), now)).toEqual({ fromVersion: 4, buildId: 91, at: now - 1000, review: { ok: false, issues: ["x"], score: 5, designNotes: ["y"] } });
    expect(parseSiteFixBase(JSON.stringify({ ...good, buildId: undefined }), now)).toBeNull();
    expect(parseSiteFixBase(JSON.stringify({ ...good, at: now - SITE_FIX_BASE_TTL_MS - 1 }), now)).toBeNull();
    expect(parseSiteFixBase(JSON.stringify({ ...good, fromVersion: 0 }), now)).toBeNull();
    expect(parseSiteFixBase("{nope", now)).toBeNull();
    expect(parseSiteFixBase(null, now)).toBeNull();
  });
  it("notices are Icelandic and name the restored version", () => {
    expect(siteFixVerdictNotice({ action: "revert", before: 4.5, after: 2.5 }, 4)).toContain("útgáfa 4 var endurheimt");
    expect(siteFixVerdictNotice({ action: "keep", before: 4.5, after: 7 }, 4)).toContain("4,5 → 7");
  });
});
