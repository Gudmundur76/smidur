import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  KEN_BURNS_FOCUS,
  MOTION_EXPORTS,
  clamp,
  formatTimecode,
  kenBurnsPoint,
  mix,
  parallaxOffset,
  pinnedProgress,
  progressThrough,
  range,
  snapProgress,
  splitWords,
} from "../shared/motionMath";
import { CINEMATIC_CHECKS, CINEMATIC_REQUEST_MARKER, CINEMATIC_RULES, cinematicRequest, isCinematicRequest, wantsCinematic } from "../shared/cinematic";
import { DESIGN_SKILLS, effectiveDesign, getDesignSkill, pickDesignSkill } from "../shared/designSkills";
import { RUNTIME_FONT_FAMILIES } from "../shared/runtimeFonts";
import { RUNTIME_VERSION } from "../shared/codeFrame";
import { contrastBetween } from "../shared/marketing";
import { compileProject } from "./codegen/compile";
import { ALLOWED_PACKAGES, CODEGEN_SYSTEM_PROMPT, buildCreatePrompt, buildEditPrompt } from "./codegen/prompt";
import { sanitizeProgress, startImageCount, startVisualLabel } from "./codegen/progress";
import { START_VISUAL_USAGES, startVisualRequestKey } from "./codegen/worker";
import { sequenceLine } from "./visualKit";
import * as motion from "../client/src/runtime/motion";

const THEME = { name: "x", background: "#000000", surface: "#000000", text: "#ffffff", muted: "#cccccc", accent: "#ffffff", displayFont: "serif" } as const;

describe("motion math (@amplify/motion)", () => {
  it("clamps, mixes and remaps scene windows", () => {
    expect(clamp(Number.NaN)).toBe(0);
    expect(clamp(2)).toBe(1);
    expect(mix(1, 1.12, 0.5)).toBeCloseTo(1.06);
    expect(mix(0, 10, 4)).toBe(10);
    expect(range(0.25, 0.1, 0.4)).toBeCloseTo(0.5);
    expect(range(0.05, 0.1, 0.4)).toBe(0);
    expect(range(0.5, 0.3, 0.3)).toBe(1);
  });

  it("measures scroll progress through the viewport and through a pinned scene", () => {
    expect(progressThrough({ top: 800, height: 400 }, 800)).toBe(0);
    expect(progressThrough({ top: -400, height: 400 }, 800)).toBe(1);
    // A 3-viewport scene pinned for two viewports: halfway when its top is one viewport above.
    expect(pinnedProgress({ top: -800, height: 2400 }, 800)).toBeCloseTo(0.5);
    expect(pinnedProgress({ top: 100, height: 2400 }, 800)).toBe(0);
    expect(pinnedProgress({ top: -5000, height: 2400 }, 800)).toBe(1);
    expect(pinnedProgress({ top: -10, height: 500 }, 800)).toBe(1);
  });

  it("snaps progress to calm steps for reduced motion and bounds parallax", () => {
    expect(snapProgress(0.6)).toBe(0.5);
    expect(snapProgress(0.9)).toBe(1);
    expect(Math.abs(parallaxOffset({ top: -20000, height: 400 }, 800, 1))).toBeLessThanOrEqual(480);
    expect(parallaxOffset({ top: 200, height: 400 }, 800, 0.2)).toBeCloseTo(0);
  });

  it("formats film timecode and splits Icelandic display text", () => {
    expect(formatTimecode(0)).toBe("00:00:00:00");
    expect(formatTimecode(61.5)).toBe("00:01:01:12");
    expect(formatTimecode(-3)).toBe("00:00:00:00");
    expect(splitWords("Þar sem ísinn\n  sefur ")).toEqual([["Þar", "sem", "ísinn"], ["sefur"]]);
  });

  it("only accepts known Ken Burns focus points (no prototype keys)", () => {
    expect(kenBurnsPoint("top-left")).toEqual(KEN_BURNS_FOCUS["top-left"]);
    expect(kenBurnsPoint("constructor")).toEqual(KEN_BURNS_FOCUS.center);
    expect(kenBurnsPoint("__proto__", "top-right")).toEqual(KEN_BURNS_FOCUS["top-right"]);
  });
});

describe("@amplify/motion runtime", () => {
  it("exports exactly the documented API", () => {
    expect(Object.keys(motion.motion).sort()).toEqual([...MOTION_EXPORTS].sort());
    for (const name of MOTION_EXPORTS) expect(CODEGEN_SYSTEM_PROMPT.includes(name) || ["useInView", "useScrollProgress", "clamp"].includes(name), name).toBe(true);
  });

  it("renders accessible markup without a DOM (text stays readable without motion)", () => {
    const heading = renderToStaticMarkup(createElement(motion.RevealText, { as: "h1", text: "Þar sem\nísinn sefur" }));
    expect(heading.startsWith("<h1")).toBe(true);
    expect(heading).toContain("Þar sem ísinn sefur");
    expect(heading).toContain('aria-hidden="true"');
    const still = renderToStaticMarkup(createElement(motion.KenBurns, { src: "/api/media/visual-kit/a.jpg", alt: "Jökull í morgunbirtu", eager: true }));
    expect(still).toContain('alt="Jökull í morgunbirtu"');
    expect(still).toContain('loading="eager"');
    const scene = renderToStaticMarkup(createElement(motion.ScrollScene, { length: 3, children: (p: number) => createElement("p", null, `p=${p}`) }));
    expect(scene).toContain("height:300vh");
    expect(scene).toContain("p=0");
  });

  it("is wired into the vendor bundle, the compiler and the prompt", async () => {
    const vendor = readFileSync(join(process.cwd(), "client/src/runtime/vendor.tsx"), "utf8");
    expect(vendor).toMatch(/motion/);
    expect(ALLOWED_PACKAGES).toContain("@amplify/motion");
    expect(RUNTIME_VERSION).toMatch(/^\d+$/);
    const result = await compileProject([{
      path: "src/App.tsx",
      content: `import { KenBurns, ScrollScene, range } from "@amplify/motion";\nexport default function App() { return <main><KenBurns src="/x.jpg" alt="x" /><ScrollScene length={2}>{(p) => <p style={{ opacity: range(p, 0, 0.5) }}>Halló</p>}</ScrollScene></main>; }\n`,
    }]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.bundle).not.toMatch(/from\s*["']@amplify\/motion["']/);
  });
});

describe("cinematic design skills", () => {
  it("adds the Kvikmyndasaga skill with AA contrast, library fonts and a scene Visual Kit", () => {
    const skill = getDesignSkill("cinema-story");
    expect(skill.cinematic).toBe(true);
    expect(getDesignSkill("lava-cinematic").cinematic).toBe(true);
    expect(DESIGN_SKILLS.filter(item => item.cinematic).map(item => item.id).sort()).toEqual(["cinema-story", "lava-cinematic"]);
    const { text, muted, background, surface, accent, accentText } = skill.tokens;
    expect(contrastBetween(text, background)).toBeGreaterThanOrEqual(7);
    expect(contrastBetween(muted, background)).toBeGreaterThanOrEqual(4.5);
    expect(contrastBetween(muted, surface)).toBeGreaterThanOrEqual(4.5);
    expect(contrastBetween(accentText, accent)).toBeGreaterThanOrEqual(4.5);
    for (const family of [skill.fonts.display, skill.fonts.body, skill.fonts.mono]) expect(RUNTIME_FONT_FAMILIES).toContain(family);
    expect(skill.visual.recipes.map(recipe => recipe.label)).toEqual(["Upphafssena", "Sena 2", "Nærmynd (insert)", "Samfélagsmiðlar"]);
  });

  it("is picked for film-like ideas and keeps the cinematic flag for imported DESIGN.md", () => {
    expect(pickDesignSkill("Kvikmyndalegur vefur fyrir framleiðslufyrirtæki í Reykjavík")).toBe("cinema-story");
    expect(pickDesignSkill("Vefur fyrir dagsferðir og upplifun á Snæfellsnesi")).toBe("cinema-story");
    expect(effectiveDesign({ skillId: "nordic-editorial", chosenBy: "user" }).cinematic).toBe(false);
    const custom = effectiveDesign({
      skillId: "cinema-story",
      chosenBy: "import",
      custom: {
        name: "Mitt",
        mode: "dark",
        tokens: getDesignSkill("cinema-story").tokens,
        fonts: { display: "Cormorant", body: "Archivo" },
        radius: "sharp",
        baseSkillId: "cinema-story",
        overview: "",
        prose: "",
        visualDirection: "film stills",
      },
    });
    expect(custom.cinematic).toBe(true);
  });
});

describe("Kvikmyndahamur prompts", () => {
  const base = { suggestion: "Forsíða og bókun", name: "Jökull", theme: THEME, entities: [], assets: [] };

  it("adds the cinematic rules for cinematic skills or cinematic ideas only", () => {
    const cinema = buildCreatePrompt({ ...base, prompt: "Vefur fyrir jöklaferðir", design: effectiveDesign({ skillId: "cinema-story", chosenBy: "user" }) });
    expect(cinema).toContain("KVIKMYNDAHAMUR");
    expect(cinema).toContain("ScrollScene");
    const calm = buildCreatePrompt({ ...base, prompt: "Vefur fyrir bókhaldsstofu", design: effectiveDesign({ skillId: "swiss-grid", chosenBy: "user" }) });
    expect(calm).not.toContain("KVIKMYNDAHAMUR");
    const asked = buildCreatePrompt({ ...base, prompt: "Kvikmyndalegur vefur fyrir bókhaldsstofu", design: effectiveDesign({ skillId: "swiss-grid", chosenBy: "user" }) });
    expect(asked).toContain("KVIKMYNDAHAMUR");
  });

  it("uses a fixed, marked request for the 'Gera kvikmyndalegt' edit", () => {
    const request = cinematicRequest();
    expect(request.startsWith(CINEMATIC_REQUEST_MARKER)).toBe(true);
    expect(isCinematicRequest(request)).toBe(true);
    expect(isCinematicRequest("Breyttu fyrirsögninni")).toBe(false);
    expect(request.length).toBeLessThanOrEqual(4000);
    expect(wantsCinematic("cinematic landing page")).toBe(true);
    expect(wantsCinematic("Vefur fyrir pípara")).toBe(false);
    const files = [{ path: "src/App.tsx", content: "export default function App() { return <main />; }\n" }];
    const edit = buildEditPrompt({ request, originalPrompt: "Bókhald", files, theme: THEME, design: effectiveDesign({ skillId: "swiss-grid", chosenBy: "user" }), entities: [] });
    expect(edit).toContain("KVIKMYNDAHAMUR");
    const small = buildEditPrompt({ request: "Breyttu fyrirsögninni", originalPrompt: "Bókhald", files, theme: THEME, design: effectiveDesign({ skillId: "swiss-grid", chosenBy: "user" }), entities: [] });
    expect(small).not.toContain("KVIKMYNDAHAMUR");
    expect(CINEMATIC_RULES).toContain("prefers-reduced-motion");
    expect(CINEMATIC_CHECKS.length).toBeGreaterThanOrEqual(5);
  });
});

describe("cinematic pack (three scene images before the first build)", () => {
  it("maps the composer choice to an image count", () => {
    expect(startImageCount("scenes", false)).toBe(3);
    expect(startImageCount("hero", false)).toBe(1);
    expect(startImageCount("none", true)).toBe(0);
    expect(startImageCount(undefined, true)).toBe(1);
    expect(startImageCount(undefined, false)).toBe(0);
    expect(startVisualLabel(3)).toBe("Kvikmyndapakki");
    expect(startVisualLabel(1)).toBe("Hetjumynd");
  });

  it("keeps the Phase 31 key for the hero shot and distinct keys for the other scenes", () => {
    expect(START_VISUAL_USAGES).toEqual(["hero", "atmosphere", "detail"]);
    const keys = START_VISUAL_USAGES.map(usage => startVisualRequestKey(42, usage));
    expect(keys).toEqual(["build:42", "build:42:atmosphere", "build:42:detail"]);
    expect(new Set(keys).size).toBe(3);
  });

  it("sanitises pack progress (count clamped, only storage paths)", () => {
    const progress = sanitizeProgress({
      phase: "planning",
      plan: "",
      files: [],
      fixFiles: [],
      attempt: 1,
      visual: { status: "generating", count: 9, srcs: ["/manus-storage/visual-kit/a.jpg", "https://evil.example/x.jpg", "/manus-storage/../secret", "/manus-storage/visual-kit/b.jpg", "/manus-storage/visual-kit/c.jpg", "/manus-storage/visual-kit/d.jpg"] },
    });
    expect(progress?.visual?.count).toBe(3);
    expect(progress?.visual?.srcs).toEqual(["/manus-storage/visual-kit/a.jpg", "/manus-storage/visual-kit/b.jpg", "/manus-storage/visual-kit/c.jpg"]);
  });

  it("asks the image model for one continuous look across the shots", () => {
    const line = sequenceLine({ index: 2, total: 3 }, "atmosphere");
    expect(line).toContain("shot 2 of 3");
    expect(line).toContain("same world");
    expect(line).toContain("colour grade");
    expect(sequenceLine({ index: 99, total: 99 }, "hero")).toContain("shot 6 of 6");
  });
});
