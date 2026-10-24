import { describe, expect, it } from "vitest";
import { canonicalPath } from "./urlCanonical";
describe("canonicalPath", () => {
  it("leaves clean URLs alone", () => {
    for (const p of ["/", "/en", "/leikjavel", "/en/game-maker", "/share/rune-cascade", "/api/trpc/x", "/projects/12/preview", "/whop-store.html", "/sitemap.xml"]) expect(canonicalPath(p)).toBeNull();
  });
  it("strips trailing slashes", () => {
    expect(canonicalPath("/leikjavel/")).toBe("/leikjavel");
    expect(canonicalPath("/en/pricing/")).toBe("/en/pricing");
    expect(canonicalPath("/share/rune-cascade/")).toBe("/share/rune-cascade");
  });
  it("maps index.html and landing html files to clean paths", () => {
    expect(canonicalPath("/index.html")).toBe("/");
    expect(canonicalPath("/landing/leikjavel.html")).toBe("/leikjavel");
    expect(canonicalPath("/landing/en.html")).toBe("/en");
    expect(canonicalPath("/landing/index.html")).toBe("/");
  });
  it("lower-cases share slugs only", () => {
    expect(canonicalPath("/share/Rune-Cascade")).toBe("/share/rune-cascade");
    expect(canonicalPath("/projects/Abc")).toBeNull();
  });
  it("never redirects api or storage paths", () => {
    expect(canonicalPath("/api/x/")).toBeNull();
    expect(canonicalPath("/manus-storage/a/")).toBeNull();
  });
});
