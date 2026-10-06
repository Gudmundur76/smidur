import { describe, expect, it } from "vitest";
import { canonicalOrigin, canonicalUrlFor } from "../shared/canonicalHost";

describe("canonicalUrlFor", () => {
  it("strips a trailing dot from the host and keeps path, query and hash", () => {
    expect(canonicalUrlFor("https://smidur-ontgpr4b.manus.space./projects/6/preview?x=1#top")).toBe(
      "https://smidur-ontgpr4b.manus.space/projects/6/preview?x=1#top",
    );
  });

  it("strips repeated trailing dots and keeps an explicit port", () => {
    expect(canonicalUrlFor("http://localhost..:3000/")).toBe("http://localhost:3000/");
  });

  it("returns null when the host is already canonical", () => {
    expect(canonicalUrlFor("https://smidur-ontgpr4b.manus.space/")).toBeNull();
    expect(canonicalUrlFor("https://amplify.is/projects/1")).toBeNull();
  });

  it("returns null for unparseable input instead of throwing", () => {
    expect(canonicalUrlFor("not a url")).toBeNull();
  });
});

describe("canonicalOrigin", () => {
  it("builds the OAuth origin without a trailing dot", () => {
    expect(canonicalOrigin("https://smidur-ontgpr4b.manus.space./api/x")).toBe("https://smidur-ontgpr4b.manus.space");
    expect(`${canonicalOrigin("https://smidur-ontgpr4b.manus.space./")}/api/oauth/callback`).toBe(
      "https://smidur-ontgpr4b.manus.space/api/oauth/callback",
    );
  });

  it("returns the unchanged origin for canonical hosts", () => {
    expect(canonicalOrigin("http://127.0.0.1:3000/x")).toBe("http://127.0.0.1:3000");
  });
});
