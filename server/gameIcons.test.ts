import { describe, expect, it } from "vitest";
import { projectIconSvg } from "./publishedPwa";
import { gameIconSvg, gameIconBackground } from "./gameIcons";

const GAMES = ["futhark-2d", "rune-cascade", "moss-warden", "ember-hollow", "fjord-rally", "aurora-strike"];

describe("game icons", () => {
  it("every Amplify game has its own icon, distinct from the generic mark", () => {
    const seen = new Set<string>();
    for (const slug of GAMES) {
      const svg = projectIconSvg(slug);
      expect(svg).not.toContain("M60 404 L206 178");
      seen.add(svg);
      expect(gameIconBackground(slug)).toContain("<rect");
    }
    expect(seen.size).toBe(GAMES.length);
  });
  it("maskable variant is full-bleed and user projects keep the generic icon", () => {
    expect(gameIconSvg("futhark-2d", true)).toContain('rx="0"');
    expect(projectIconSvg("some-user-app")).toContain("M60 404 L206 178");
  });
});
