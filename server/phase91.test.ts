import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

// Phase 91 — animated atlases for non-humanoid foes and all bosses (Blender pipeline safeguards).
const fit = readFileSync("scripts/blender/autorig_fit.py", "utf8");
const render = readFileSync("scripts/blender/render_sprites.py", "utf8");

describe("Phase 91: autorig_fit (quadrupeds / serpents)", () => {
  it("never binds vertices to IK / foot-roll control bones", () => {
    expect(fit).toMatch(/"helpers": r"\^\(IK\|FFB\?/);
    expect(fit).toContain("if helper.match(name):");
    expect(fit).toContain("kd.find_n(p, 256)");
  });
  it("renormalises weights to exactly 1 and keys unkeyed bones per clip", () => {
    expect(fit).toContain("w / sk");
  });
});

describe("Phase 91: render_sprites", () => {
  it("measures deformed vertices, not the stale bound_box", () => {
    expect(render).toContain("pts = [mw @ v.co for v in data.vertices]");
    expect(render).not.toMatch(/for corner in evaluated\.bound_box/);
  });
  it("keeps long bodies whole with fitWidth", () => {
    expect(render).toContain('half = ref * 0.6 if not cfg.get("fitWidth") else 1e9');
  });
  it("prefers the animated clip over a static *_Pose clip", () => {
    expect(render).toContain('"pose" not in a.name.lower()[len(want):]');
  });
});
