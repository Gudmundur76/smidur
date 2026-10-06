import { describe, expect, it } from "vitest";
import { appSpecSchema, createGeneratedAppSpec, validateEntityRecord } from "../shared/appSpec";
import { buildInjectedDesignSpec, injectDesignPlan, planDesign } from "./design";

describe("generated app-spec contract", () => {
  it("creates a valid booking spec with linked pages and entities", () => {
    const spec = createGeneratedAppSpec("booking", "Hringurinn");
    expect(appSpecSchema.safeParse(spec).success).toBe(true);
    expect(spec.pages).toHaveLength(3);
    expect(spec.entities.map(entity => entity.id)).toContain("booking");
    expect(spec.theme.themeId).toBe("amplify-nordic");
    expect(spec.designSystem.locale).toBe("is-IS");
    expect(spec.designSystem.components).toContain("table");
    expect(spec.visualKit.locale).toBe("is-IS");
    expect(spec.visualKit.assets).toHaveLength(0);
  });

  it("backfills design engine defaults for legacy specs", () => {
    const spec = createGeneratedAppSpec("generic", "Nýtt verkefni");
    const legacy = { ...spec, theme: { accent: "#9fbe5c", surface: "light", radius: "soft" }, designSystem: undefined };
    const parsed = appSpecSchema.parse(legacy);
    expect(parsed.theme.themeId).toBe("amplify-nordic");
    expect(parsed.designSystem.components).toContain("button");
    expect(parsed.visualKit.themeId).toBe("amplify-nordic");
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

  it("plans warm booking experiences and injects the selected design system", () => {
    const plan = planDesign("Bókunarkerfi fyrir hlýja jógastofu", "Notalegt app fyrir tíma og viðskiptavini.");
    expect(plan.appType).toBe("booking");
    expect(plan.themeId).toBe("amplify-ember");
    expect(plan.components).toContain("table");

    const spec = injectDesignPlan(plan, "Jógastofan");
    expect(spec.theme.themeId).toBe("amplify-ember");
    expect(spec.theme.radius).toBe("round");
    expect(spec.designSystem.components).toEqual(plan.components);
    expect(spec.visualKit.themeId).toBe("amplify-ember");
    expect(spec.visualKit.palette).toEqual(["#f8f1e9", "#3a2922", "#d8784b"]);
    expect(appSpecSchema.safeParse(spec).success).toBe(true);
  });

  it("chooses editorial ink for dark creative prompts and keeps legacy injector deterministic", () => {
    const spec = buildInjectedDesignSpec("Dökkt editorial portfolio fyrir skapandi arkitekt", "Premium sýningarsíða með sterkri myndrænni framsetningu.", "Arkitektar");
    expect(spec.theme.themeId).toBe("amplify-editorial");
    expect(spec.theme.surface).toBe("dark");
    expect(spec.designSystem.locale).toBe("is-IS");
  });
});
