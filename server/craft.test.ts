import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CRAFT_CHECKS, CRAFT_RULES, CRAFT_SOURCE_LABEL, polishRequest } from "../shared/craft";
import { DESIGN_SKILLS, effectiveDesign, getDesignSkill, pickDesignSkill } from "../shared/designSkills";
import { fontStack, runtimeFont } from "../shared/runtimeFonts";
import { contrastBetween } from "../shared/marketing";
import { CODEGEN_EDIT_RULES, CODEGEN_SYSTEM_PROMPT, buildCreatePrompt } from "./codegen/prompt";

describe("Phase 32 — craft rules (apple-design, MIT)", () => {
  it("are part of the system prompt used by create, edit and fix", () => {
    expect(CODEGEN_SYSTEM_PROMPT).toContain(CRAFT_RULES.trim());
    expect(`${CODEGEN_SYSTEM_PROMPT}\n${CODEGEN_EDIT_RULES}`).toContain("FÍNVINNSLA");
    for (const rule of ["active:scale-[0.97]", "aðeins transform og opacity", "tracking-[-0.02em]", "backdrop-blur-xl", "aria-current", "motion-reduce:", "prefers-reduced-transparency", "44px"]) {
      expect(CRAFT_RULES, rule).toContain(rule);
    }
  });

  it("never asks the generated app for external libraries, fonts or network", () => {
    expect(CRAFT_RULES).not.toMatch(/framer-motion|@import|fonts\.googleapis|https?:\/\//i);
  });

  it("builds a bounded polish request that keeps content and names the skill", () => {
    const request = polishRequest();
    expect(request).toContain("HÖNNUNARSKILLI verkefnisins");
    expect(polishRequest.length, "takes no user-controlled input").toBe(0);
    expect(request).toContain("Haltu öllu efni");
    expect(request.length).toBeGreaterThan(3);
    expect(request.length).toBeLessThanOrEqual(4000);
    expect(CRAFT_CHECKS).toHaveLength(6);
  });

  it("credits the MIT source in the UI label and in THIRD_PARTY_NOTICES.md", () => {
    expect(CRAFT_SOURCE_LABEL).toContain("Emil Kowalski");
    expect(CRAFT_SOURCE_LABEL).toContain("MIT");
    const notices = readFileSync(join(process.cwd(), "THIRD_PARTY_NOTICES.md"), "utf8");
    expect(notices).toContain("Copyright (c) 2026 Emil Kowalski");
    expect(notices).toContain("Permission is hereby granted, free of charge");
  });
});

describe("Phase 32 — Tært gler design skill", () => {
  const skill = getDesignSkill("clear-glass");

  it("is a full skill with a Visual Kit and AA contrast", () => {
    expect(skill.id).toBe("clear-glass");
    expect(DESIGN_SKILLS.filter(item => item.id === "clear-glass")).toHaveLength(1);
    expect(skill.visual.recipes.map(recipe => recipe.id)).toEqual(["hero", "atmosphere", "detail", "social"]);
    const { background, surface, text, muted, accent, accentText } = skill.tokens;
    expect(contrastBetween(text, background)).toBeGreaterThanOrEqual(7);
    expect(contrastBetween(muted, background)).toBeGreaterThanOrEqual(4.5);
    expect(contrastBetween(muted, surface)).toBeGreaterThanOrEqual(4.5);
    expect(contrastBetween(accentText, accent)).toBeGreaterThanOrEqual(4.5);
  });

  it("uses the open Inter font with optical sizing instead of Apple fonts", () => {
    expect(skill.fonts.display).toBe("Inter");
    expect(skill.fonts.body).toBe("Inter");
    const inter = runtimeFont("Inter");
    expect(inter?.faces[0]?.file).toBe("inter-var.woff2");
    expect(existsSync(join(process.cwd(), "client/runtime-fonts/inter-var.woff2"))).toBe(true);
    expect(Object.values(skill.fonts).join(" ")).not.toMatch(/SF Pro|San Francisco|Helvetica/);
    expect(fontStack("Inter")).toMatch(/^"Inter"/);
    expect(fontStack("Inter")).not.toMatch(/-apple-system|BlinkMacSystemFont/);
  });

  it("keeps Apple marks and products out of the imagery", () => {
    expect(skill.visual.avoid).toMatch(/logos/);
    expect(skill.visual.avoid).toMatch(/Apple products/);
    expect(skill.guidance.dont.join(" ")).toContain("Merki, vörur eða letur Apple");
  });

  it("is picked automatically for Apple-style product launches without stealing app/SaaS prompts", () => {
    expect(pickDesignSkill("Kynningarsíða í anda Apple fyrir ný heyrnartól")).toBe("clear-glass");
    expect(pickDesignSkill("Forsala á snjallúri — fágað og tært")).toBe("clear-glass");
    expect(pickDesignSkill("Bókunarkerfi og mælaborð fyrir hárgreiðslustofu")).toBe("product-clarity");
    expect(pickDesignSkill("Vefsíða fyrir arkitektastofu í Reykjavík")).toBe("nordic-editorial");
    // Documented tie-break: catalogue order puts clear-glass before product-clarity.
    expect(pickDesignSkill("Kynningarsíða fyrir app")).toBe("clear-glass");
  });

  it("drives the create prompt with Inter, rounded forms and the Visual Kit", () => {
    const design = effectiveDesign({ skillId: "clear-glass", chosenBy: "user" });
    const prompt = buildCreatePrompt({
      prompt: "Kynningarsíða fyrir ný heyrnartól",
      suggestion: "Forsíða, eiginleikar og forsala",
      name: "Hljóð",
      theme: { name: "x", background: "#000000", surface: "#000000", text: "#ffffff", muted: "#cccccc", accent: "#ffffff", displayFont: "sans" },
      design,
      entities: [],
      assets: [],
    });
    expect(prompt).toContain("HÖNNUNARSKILL „Tært gler“");
    expect(prompt).toContain('"Inter"');
    expect(prompt).toContain("rúnuð form");
  });
});
