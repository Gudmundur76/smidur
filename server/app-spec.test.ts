import { describe, expect, it } from "vitest";
import { appSpecSchema, createGeneratedAppSpec, validateEntityRecord } from "../shared/appSpec";

describe("generated app-spec contract", () => {
  it("creates a valid booking spec with linked pages and entities", () => {
    const spec = createGeneratedAppSpec("booking", "Hringurinn");
    expect(appSpecSchema.safeParse(spec).success).toBe(true);
    expect(spec.pages).toHaveLength(3);
    expect(spec.entities.map(entity => entity.id)).toContain("booking");
  });

  it("rejects navigation and page references to unknown IDs", () => {
    const spec = createGeneratedAppSpec("generic", "Nýtt verkefni");
    const result = appSpecSchema.safeParse({
      ...spec,
      navigation: [{ label: "Óþekkt", pageId: "missing-page", icon: "help" }],
      pages: [{ ...spec.pages[0], entityId: "missing-entity" }],
    });
    expect(result.success).toBe(false);
  });

  it("validates entity records against the generated fields", () => {
    const spec = createGeneratedAppSpec("booking", "Hringurinn");
    expect(validateEntityRecord(spec, "booking", { title: "Morgunjóga", date: "2026-10-12T08:00" })).toEqual({ title: "Morgunjóga", date: "2026-10-12T08:00" });
    expect(() => validateEntityRecord(spec, "booking", { date: "2026-10-12T08:00" })).toThrow("Heiti");
    expect(() => validateEntityRecord(spec, "booking", { title: "Morgunjóga", date: "2026-10-12T08:00", secret: "no" })).toThrow("Óþekkt field");
  });
});
