import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { analyzeDesign, designBetter, designRepairRequest, improveDesign, lintDesign, needsDesignRepair, summarizeDesign, type DesignLintResult } from "./designLint";
import { findChrome } from "./gameQa/chrome";
import { WEB_DESIGN_FLOOR_RULES, codegenSystemPrompt } from "./codegen/prompt";

const empty = { vw: 320, scrollW: 320, scrollable: true, overflow: [], small: [], contrast: [], focus: [], wrap: [] };

describe("analyzeDesign", () => {
  it("reports nothing for a clean page", () => {
    expect(analyzeDesign([{ name: "320px", data: empty }])).toEqual([]);
  });
  it("flags horizontal scroll and names the widest element", () => {
    const f = analyzeDesign([{ name: "320px", data: { ...empty, scrollW: 376, overflow: [{ sel: "div.grid", right: 376 }] } }]);
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ gate: "34", severity: "fail" });
    expect(f[0].evidence).toContain("div.grid");
  });
  it("downgrades clipped overflow (overflow-x hidden) to a reflex", () => {
    const f = analyzeDesign([{ name: "320px", data: { ...empty, scrollW: 400, scrollable: false } }]);
    expect(f[0].severity).toBe("reflex");
  });
  it("small text: under 11px fails, 11px prose is a reflex, 12px+ passes", () => {
    const f = analyzeDesign([{ name: "320px", data: { ...empty, small: [
      { sel: "span.a", fs: 9, text: "label", len: 5 },
      { sel: "p.b", fs: 11, text: "long prose line that runs on and on", len: 60 },
      { sel: "span.c", fs: 11, text: "tag", len: 3 },
    ] } }]);
    expect(f.map(x => [x.where.split(" ")[0], x.severity])).toEqual([["span.a", "fail"], ["p.b", "reflex"]]);
  });
  it("deduplicates the same element across viewports and skips 320px wrapping", () => {
    const wrap = { sel: "a.btn", text: "Hefja samtal", lines: 2 };
    const f = analyzeDesign([
      { name: "320px", data: { ...empty, wrap: [wrap] } },
      { name: "768px", data: { ...empty, vw: 768, scrollW: 768, wrap: [wrap] } },
      { name: "1440px", data: { ...empty, vw: 1440, scrollW: 1440, wrap: [wrap] } },
    ]);
    expect(f.filter(x => x.gate === "49a")).toHaveLength(1);
  });
  it("contrast and focus findings carry the measured numbers", () => {
    const f = analyzeDesign([{ name: "1440px", data: { ...empty, contrast: [{ sel: "p.x", text: "Halló", ratio: 3.1, need: 4.5, fg: "#888888", bg: "#ffffff" }], focus: [{ sel: "a.nav", ratio: 1.2, kind: "outline", width: 2, ring: "#eeeeee", bg: "#ffffff" }, { sel: "button.y", ratio: 0, kind: "none", width: 0, ring: "", bg: "#fff" }] } }]);
    expect(f.find(x => x.gate === "40")?.evidence).toContain("3.1:1");
    expect(f.filter(x => x.gate === "26a")).toHaveLength(2);
  });
});

describe("repair loop", () => {
  const res = (fails: number, reflex = 0): DesignLintResult => ({ ran: true, findings: Array.from({ length: fails }, () => ({ gate: "40" as const, severity: "fail" as const, where: "p", evidence: "x" })), fails, reflex, durationMs: 1 });
  type R = { bundle: string; css: string; id: string };
  const base: R = { bundle: "a", css: "", id: "v0" };

  it("ranks fewer FAILs first, then fewer reflexes", () => {
    expect(designBetter(res(1), res(2))).toBe(true);
    expect(designBetter(res(2), res(1))).toBe(false);
    expect(designBetter(res(1, 0), res(1, 3))).toBe(true);
    expect(needsDesignRepair(res(0))).toBe(false);
    expect(needsDesignRepair({ ...res(0), ran: false })).toBe(false);
  });
  it("keeps the better attempt and sends the findings in the repair request", async () => {
    const requests: string[] = [];
    const out = await improveDesign<R>({
      result: base,
      first: res(3),
      edit: async (request, cur) => { requests.push(request); return { ...cur, id: "v1" }; },
      lint: async () => res(0),
    });
    expect(out).toMatchObject({ improved: true, rounds: 1 });
    expect(out.result.id).toBe("v1");
    expect(requests[0]).toContain("[40] p");
    expect(requests[0]).toContain("Litamunur");
  });
  it("stops and keeps the original when the edit makes things worse", async () => {
    let lints = 0;
    const out = await improveDesign<R>({ result: base, first: res(2), edit: async (_r, cur) => ({ ...cur, id: "v1" }), lint: async () => { lints += 1; return res(5); } });
    expect(out.result.id).toBe("v0");
    expect(out.improved).toBe(false);
    expect(lints).toBe(1);
  });
  it("keeps the original when the edit throws, and never calls lint", async () => {
    let lints = 0;
    const out = await improveDesign<R>({ result: base, first: res(2), edit: async () => { throw new Error("boom"); }, lint: async () => { lints += 1; return res(0); } });
    expect(out.result.id).toBe("v0");
    expect(lints).toBe(0);
  });
  it("can run a second round when the first only helped partly", async () => {
    const scores = [2, 0];
    let i = 0;
    const out = await improveDesign<R>({ result: base, first: res(4), edit: async (_r, cur) => ({ ...cur, id: `v${i + 1}` }), lint: async () => res(scores[i++]!) });
    expect(out.rounds).toBe(2);
    expect(out.lint.fails).toBe(0);
  });
  it("does nothing when the first lint was skipped or clean", async () => {
    const out = await improveDesign<R>({ result: base, first: { ...res(0), ran: false }, edit: async () => base, lint: async () => res(0) });
    expect(out.rounds).toBe(0);
  });
  it("repair request lists at most 14 failures and the matching recipes only", () => {
    const text = designRepairRequest(summarizeDesign(Array.from({ length: 20 }, (_, i) => ({ gate: "75" as const, severity: "fail" as const, where: `s${i}`, evidence: "9px" }))));
    expect(text.match(/^\d+\. /gm)).toHaveLength(14);
    expect(text).toContain("Textastærð");
    expect(text).not.toContain("Lárétt skrun:");
  });
});

describe("wiring", () => {
  it("web builds get the design floor in the system prompt, games do not", () => {
    expect(codegenSystemPrompt(false)).toContain(WEB_DESIGN_FLOOR_RULES.trim().slice(0, 40));
    expect(codegenSystemPrompt(true)).not.toContain("HÖNNUNARGÓLF");
  });
  it("worker lints non-game builds before saving", () => {
    const worker = readFileSync("server/codegen/worker.ts", "utf8");
    expect(worker).toContain("spec.designSystem.game !== true && designLintEnabled()");
    expect(worker.indexOf("improveDesign({")).toBeLessThan(worker.indexOf('setProjectBuildStage(buildId, "saving")'));
  });
});

describe.skipIf(!findChrome() || process.env.DESIGN_LINT_BROWSER_TEST !== "on")("lintDesign in a real browser", () => {
  // Needs the dev server on PORT (3000) for the runtime files; run with DESIGN_LINT_BROWSER_TEST=on.
  const bundle = `
    const root = document.getElementById("root");
    root.innerHTML = '<div style="width:600px;background:#fff;color:#aaa;font:10px sans-serif">low contrast tiny text</div>' +
      '<a href="#" style="outline:none;display:inline-block;padding:8px">no focus ring</a>';
  `;
  it("finds contrast, tiny text, horizontal scroll and a missing focus ring", async () => {
    const result = await lintDesign({ bundle, css: "", origin: `http://127.0.0.1:${process.env.PORT || 3000}` });
    expect(result.ran).toBe(true);
    const gates = new Set(result.findings.map(f => f.gate));
    expect(gates.has("40")).toBe(true);
    expect(gates.has("75")).toBe(true);
    expect(gates.has("34")).toBe(true);
    expect(gates.has("26a")).toBe(true);
  }, 60_000);
});
