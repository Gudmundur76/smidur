import { describe, expect, it } from "vitest";
import { buildRequirementFixRequest, missingRequirements } from "./requirements";

const f = (content: string) => [{ path: "src/App.tsx", content }];
describe("missingRequirements", () => {
  it("flags missing localStorage, link and color", () => {
    const m = missingRequirements('progress saved in the browser (localStorage), footer links to https://amplify.is/en, color #E0622A', f("const x = 1"));
    expect(m).toHaveLength(3);
  });
  it("passes when present", () => {
    const code = 'localStorage.setItem("k","1"); <a href="https://amplify.is/en"/> --c:#e0622a';
    expect(missingRequirements('saved in the browser, https://amplify.is/en, #E0622A', f(code))).toEqual([]);
  });
  it("checks timed/combo/streak", () => {
    expect(missingRequirements("a timed word game with combo", f("nothing"))).toHaveLength(2);
    expect(missingRequirements("a timed word game with combo", f("const timer=setInterval(); combo++"))).toEqual([]);
  });
  it("formats a repair request", () => {
    expect(buildRequirementFixRequest(["a", "b"])).toContain("2. b");
  });
});
