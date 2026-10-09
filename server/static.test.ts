import { describe, expect, it } from "vitest";
import { isSpaRoute, shouldServeLanding } from "./_core/static";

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

describe("shouldServeLanding", () => {
  it("serves static marketing HTML for the public storefront", () => {
    expect(shouldServeLanding("/")).toBe(true);
    expect(shouldServeLanding("/beta")).toBe(true);
    expect(shouldServeLanding("/?ref=frumgerd")).toBe(true);
  });

  it("keeps the legacy rebuild deep-link inside the SPA", () => {
    expect(shouldServeLanding("/?endurgera=haf-afl.is")).toBe(false);
    expect(shouldServeLanding("/stofa")).toBe(false);
    expect(shouldServeLanding("/projects/7")).toBe(false);
  });
});
