import { describe, expect, it } from "vitest";
import { isSpaRoute } from "./_core/static";

describe("isSpaRoute", () => {
  it("serves the SPA shell for page routes", () => {
    expect(isSpaRoute("/")).toBe(true);
    expect(isSpaRoute("/projects/7/preview")).toBe(true);
    expect(isSpaRoute("/p/arkitektastofan?ref=x")).toBe(true);
  });

  it("returns 404 for missing files, API and runtime paths", () => {
    expect(isSpaRoute("/runtime/vendor.js")).toBe(false);
    expect(isSpaRoute("/assets/index-abc.js")).toBe(false);
    expect(isSpaRoute("/api/trpc/missing")).toBe(false);
    expect(isSpaRoute("/api")).toBe(false);
    expect(isSpaRoute("/favicon-old.png")).toBe(false);
    expect(isSpaRoute("/robots.txt")).toBe(false);
  });
});
