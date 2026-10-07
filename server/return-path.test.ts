import { describe, expect, it } from "vitest";
import { isSafeReturnPath } from "../client/src/lib/returnPath";

describe("login return path", () => {
  it("accepts same-origin paths including queries", () => {
    for (const ok of ["/", "/inneign", "/inneign?kaup=cs_test_abc123", "/projects/7/preview"]) expect(isSafeReturnPath(ok)).toBe(true);
  });

  it("rejects anything that could leave the site", () => {
    for (const bad of ["//evil.example", "/\\evil.example", "https://evil.example", "javascript:alert(1)", "inneign", "/a b", "", `/${"x".repeat(600)}`]) {
      expect(isSafeReturnPath(bad)).toBe(false);
    }
  });
});
