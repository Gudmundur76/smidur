import { describe, expect, it } from "vitest";
import { slugifyText, suggestSlug, validateSlug } from "./slug";
describe("slug", () => {
  it("slugifies Icelandic", () => {
    expect(slugifyText("Stjörnuhrap – Þrautir & Ævintýri")).toBe("stjornuhrap-thrautir-aevintyri");
  });
  it("suggests a clean slug by dropping the hex suffix", () => {
    expect(suggestSlug("stjornuhrap-bfd57bd0f8", "x")).toBe("stjornuhrap");
    expect(suggestSlug(null, "Learn Icelandic")).toBe("learn-icelandic");
    expect(suggestSlug("rune-cascade", null)).toBe("rune-cascade");
  });
  it("validates", () => {
    expect(validateSlug("stjornuhrap")).toBeNull();
    expect(validateSlug("ab")).not.toBeNull();
    expect(validateSlug("Bad_Slug")).not.toBeNull();
    expect(validateSlug("a--b")).not.toBeNull();
    expect(validateSlug("-a-b")).not.toBeNull();
    expect(validateSlug("api")).not.toBeNull();
    expect(validateSlug("a".repeat(61))).not.toBeNull();
  });
});
