import { describe, expect, it } from "vitest";
import sharp from "sharp";
import { readFileSync } from "node:fs";
import { parsePlaytestReview } from "./ai";
import { needsRepair, qaBetter, qaEnabled, qaOrigin, qaRepairRequest, summarize, type GameQaSummary } from "./gameQa";
import { findChrome } from "./gameQa/chrome";
import { imageDiff, imageStdev, type PlaytestReport } from "./gameQa/playtest";
import { sanitizeProgress, sanitizeQa } from "./codegen/progress";

const report = (over: Partial<PlaytestReport> = {}): PlaytestReport => ({
  ran: true, ok: true, hard: [], warnings: [], errors: [], started: true, blank: false,
  fps: { desktop: 58, mobile: 40 }, canvas: { desktop: "1280x720", mobile: "844x390" },
  changed: 22, missingAssets: [], durationMs: 30_000, shots: [], ...over,
});
const summary = (over: Partial<GameQaSummary> = {}): GameQaSummary => ({
  ran: true, score: 6, phase: "gameplay", started: true, fps: { desktop: 58, mobile: 40 },
  hard: [], issues: [], warnings: [], durationMs: 30_000, ...over,
});

describe("Phase 97 — playtest review parsing", () => {
  it("clamps score, filters issues and requires score >= 7 for ok", () => {
    const parsed = parsePlaytestReview(JSON.stringify({ phase: "gameplay", score: 12, ok: true, issues: ["Raise contrast", 3, "", "a", "b", "c", "d"] }));
    expect(parsed.score).toBe(10);
    expect(parsed.ok).toBe(true);
    expect(parsed.issues).toEqual(["Raise contrast", "a", "b", "c"]);
    const low = parsePlaytestReview('```json\n{"phase":"title","score":4.26,"ok":true,"issues":[]}\n```');
    expect(low).toEqual({ phase: "title", score: 4.3, ok: false, issues: [] });
  });
  it("falls back safely on unknown phase / missing score", () => {
    expect(parsePlaytestReview('{"phase":"loading"}')).toEqual({ phase: "gameplay", score: 0, ok: false, issues: [] });
  });
});

describe("Phase 97 — QA verdict", () => {
  it("adds a hard failure when the reviewer sees the title after the bot failed to start", () => {
    const s = summarize(report({ started: false }), { phase: "title", score: 2, ok: false, issues: ["Make Play start the game"] });
    expect(s.hard.some(line => /title\/menu/.test(line))).toBe(true);
    expect(needsRepair(s)).toBe(true);
    expect(qaRepairRequest(s)).toMatch(/^Automatic playtest found problems/);
    expect(qaRepairRequest(s)).toContain("- Make Play start the game");
  });
  it("does not repair a running game with only taste issues", () => {
    const s = summarize(report(), { phase: "gameplay", score: 6, ok: false, issues: ["Improve contrast"] });
    expect(s.hard).toEqual([]);
    expect(s.issues).toEqual(["Improve contrast"]);
    expect(needsRepair(s)).toBe(false);
  });
  it("flags an error/blank gameplay view the bot missed", () => {
    const s = summarize(report(), { phase: "error", score: 1, ok: false, issues: [] });
    expect(s.hard.length).toBe(1);
  });
  it("never repairs a skipped run", () => {
    expect(needsRepair(summary({ ran: false, skipped: "no chromium", hard: ["x"] }))).toBe(false);
  });
  it("prefers fewer hard failures, then higher score", () => {
    expect(qaBetter(summary({ hard: [] , score: 3 }), summary({ hard: ["crash"], score: 8 }))).toBe(true);
    expect(qaBetter(summary({ score: 7 }), summary({ score: 6 }))).toBe(true);
    expect(qaBetter(summary({ score: 6 }), summary({ score: 6 }))).toBe(false);
  });
  it("origin and switch come from env", () => {
    expect(qaOrigin({ PORT: "4123" } as NodeJS.ProcessEnv)).toBe("http://127.0.0.1:4123");
    expect(qaOrigin({} as NodeJS.ProcessEnv)).toBe("http://127.0.0.1:3000");
    expect(qaEnabled({ GAME_QA: "off" } as NodeJS.ProcessEnv)).toBe(false);
    expect(qaEnabled({} as NodeJS.ProcessEnv)).toBe(true);
  });
  it("findChrome honours an override and rejects a missing binary", () => {
    expect(findChrome({ GAME_QA_CHROME: "/nope/chrome" } as NodeJS.ProcessEnv)).toBeNull();
    expect(findChrome({ GAME_QA_CHROME: process.execPath } as NodeJS.ProcessEnv)).toBe(process.execPath);
  });
});

describe("Phase 97 — progress.qa sanitising", () => {
  it("keeps a valid qa block and bounds it", () => {
    const qa = sanitizeQa({ ran: true, score: 14, phase: "gameplay", started: true, fps: { desktop: 60, mobile: "x" }, hard: Array(9).fill("h"), issues: ["i"], warnings: [], repaired: true, durationMs: 1 });
    expect(qa).toMatchObject({ score: 10, fps: { desktop: 60, mobile: null }, repaired: true });
    expect(qa!.hard.length).toBe(5);
    expect(sanitizeQa("nope")).toBeNull();
  });
  it("survives a progress round-trip", () => {
    const progress = sanitizeProgress({ stage: "done", plan: [], files: [], qa: { ran: true, score: 7, phase: "gameplay", started: true, fps: {}, hard: [], issues: [], warnings: [], durationMs: 5 } });
    expect(progress?.qa?.score).toBe(7);
  });
});

describe("Phase 97 — image measurements", () => {
  it("flat images have ~0 stdev and identical images ~0 diff", async () => {
    const flat = await sharp({ create: { width: 64, height: 36, channels: 3, background: "#123456" } }).jpeg().toBuffer();
    const noisy = await sharp(Buffer.from(Array.from({ length: 64 * 36 * 3 }, (_, i) => (i * 97) % 256)), { raw: { width: 64, height: 36, channels: 3 } }).jpeg().toBuffer();
    expect(await imageStdev(flat)).toBeLessThan(2);
    expect(await imageStdev(noisy)).toBeGreaterThan(20);
    expect(await imageDiff(flat, flat)).toBeLessThan(1);
    expect(await imageDiff(flat, noisy)).toBeGreaterThan(10);
  });
});

describe("Phase 97 — wiring", () => {
  it("worker runs the QA gate for games with one repair round, client shows it", () => {
    const worker = readFileSync("server/codegen/worker.ts", "utf8");
    expect(worker).toMatch(/spec\.designSystem\.game === true && qaEnabled\(\)/);
    expect(worker).toMatch(/setProjectBuildStage\(buildId, "testing"\)/);
    // Phase 98: the single repair round became the shared improveWithQa loop (repair + polish).
    expect(worker).toContain("await improveWithQa({");
    expect(worker).toContain("onStage: stage => setProjectBuildStage(buildId, stage)");
    expect(readFileSync("Dockerfile", "utf8")).toMatch(/install -y --no-install-recommends chromium/);
    expect(readFileSync("client/src/components/builder/BuilderChat.tsx", "utf8")).toContain("builder-qa");
    expect(readFileSync("client/src/pages/Builder.tsx", "utf8")).toContain("serverQa?.ran");
    expect(readFileSync("server/gameQa/playtest.ts", "utf8")).toContain("Fetch.requestPaused");
  });
});
