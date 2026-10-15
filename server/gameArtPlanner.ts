/**
 * Phase 76 — the game art planner. One cheap planning call turns the game brief into the material
 * pack (tileable texture subjects), a title-screen key art prompt, zone lighting moods and the
 * character silhouettes. Never throws: any failure falls back to the keyword plan in shared/gameArt.
 */
import { LIGHTING_PRESET_NAMES } from "../shared/renderQuality";
import { RUNTIME_FONTS } from "../shared/runtimeFonts";
import { detectGameLook, fallbackGameArtPlan, MAX_GAME_SPRITES, normalizeGameArtPlan, type GameArtPlan } from "../shared/gameArt";
import { planningChat, type PlanningDeps } from "./planningLlm";
import { recordAiUsageEvents } from "./db";

const SYSTEM = `You are the art director of a AAA game studio. From a game brief, write the production art plan as JSON only:
{
  "mood": "one line: the overall look (materials, light, atmosphere)",
  "textures": ["4 tileable PBR material subjects, concrete and specific to THIS world, e.g. 'wet dark stone slabs with moss in the cracks' — ground first, then rock/walls, then organic/wood, then one accent material"],
  "keyArt": "an English image prompt for ONE cinematic title-screen background: the hero seen small against the world, strong silhouette, lighting and palette from the brief, NO text, NO logos, NO UI",
  "zones": [{ "name": "zone or level group name", "preset": "one of ${LIGHTING_PRESET_NAMES.join("|")}", "mood": "fog colour, key light, light sources" }],
  "characters": ["one line per hero/enemy/boss: silhouette, proportions, materials, signature colours — realistic, no cartoon"],
  "displayFont": "one of ${RUNTIME_FONTS.filter(f => f.category !== "mono").map(f => f.family).join(", ")}",
  "bodyFont": "one of ${RUNTIME_FONTS.filter(f => f.category === "sans").map(f => f.family).join(", ")}"
}
Lighting presets: mist = dark fog/underworld/swamp with glowing emissives; aurora = polar night, snow, sky glow; ember = burning/volcanic, warm smoky fog; night = moonlit/neon city; sunset = golden hour; overcast = soft grey daylight; noon = harsh sun.
Respect the palette and every "do not" in the brief. Never include extremist or hate symbols. JSON only.`;

/** Phase 79: 2D games get sprites + parallax layers (one consistent image per character). */
const SYSTEM_2D = `You are the art director of a premium 2D game studio. From a game brief, write the production art plan as JSON only:
{
  "mood": "one line: the overall look (light, atmosphere, palette)",
  "style2d": "pixel | painted | vector (keep the brief's 'Visual look' if it names one)",
  "textures": ["2 short material words for procedural tiles, e.g. 'mossy wet stone', 'snowy bark'"],
  "keyArt": "an English image prompt for ONE title-screen background in the same 2D style: the hero small against the world, strong silhouette, palette from the brief, NO text, NO logos, NO UI",
  "zones": [{ "name": "zone or level group name", "preset": "one of ${LIGHTING_PRESET_NAMES.join("|")}", "mood": "fog colour, key light, light sources" }],
  "characters": ["one line per hero/enemy/boss"],
  "sprites": [
    { "id": "hero", "kind": "hero", "rig": "armed", "subject": "ONE character, full body, side view: silhouette, proportions, outfit, weapon, signature colours" },
    { "id": "kebab-id", "kind": "enemy | boss | prop", "rig": "armed | unarmed | undead | none", "subject": "..." },
    { "id": "far", "kind": "far", "subject": "the distant sky + landscape of the first level (no characters)" },
    { "id": "mid", "kind": "mid", "subject": "mid-ground silhouettes of the first level (trees, rocks, ruins, structures)" }
  ],
  "displayFont": "one of ${RUNTIME_FONTS.filter(f => f.category !== "mono").map(f => f.family).join(", ")}",
  "bodyFont": "one of ${RUNTIME_FONTS.filter(f => f.category === "sans").map(f => f.family).join(", ")}"
}
At most ${MAX_GAME_SPRITES} sprites in total. A sprite with kind "hero" (the PLAYER character) is REQUIRED and comes first, then the most important enemies/boss, then exactly one "far" and one "mid". Each subject describes exactly ONE thing (it is generated as its own image and animated as a cut-out puppet), so no groups, no scenes, no text.
Genre minimums: a RACING / kart / mode-7 game uses the slots as hero (the player's vehicle, seen from behind), one "enemy" (a rival vehicle), and TWO "prop" sprites of roadside scenery that stand on the ground (e.g. "tree", "rock" or "sign" ids — a single pine tree, a single boulder, a single trackside sign), so the track can be dressed with billboards. A top-down or arena game spends any free slot on one "prop" (crate, pillar, barrel) for cover and set dressing.
"rig" (characters only): "armed" = humanoid fighting with a one-handed weapon, "unarmed" = humanoid brute/giant fighting with fists or throwing, "undead" = skeletal/undead humanoid, "none" = not a two-legged humanoid (beasts, hounds, serpents, dragons, flying things) or a prop.
Respect the palette and every "do not" in the brief. Never include extremist or hate symbols. JSON only.`;
export async function planGameArt(input: {
  prompt: string;
  ownerOpenId?: string | null;
  projectId?: number | null;
  projectBuildId?: number | null;
  signal?: AbortSignal;
}, deps: PlanningDeps = {}): Promise<GameArtPlan> {
  try {
    const reply = await planningChat<GameArtPlan>({
      purpose: "leikjalist",
      messages: [
        { role: "system", content: detectGameLook(input.prompt).dimension === "2d" ? SYSTEM_2D : SYSTEM },
        { role: "user", content: `GAME BRIEF:\n${input.prompt.slice(0, 6000)}` },
      ],
      maxTokens: 1400,
      json: true,
      parse: content => {
        const unfenced = content.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
        const start = unfenced.indexOf("{");
        const end = unfenced.lastIndexOf("}");
        if (start < 0 || end <= start) throw new Error("no json");
        return normalizeGameArtPlan(JSON.parse(unfenced.slice(start, end + 1)), input.prompt);
      },
      signal: input.signal,
      attemptTimeoutMs: 40_000,
      ...(input.ownerOpenId ? { usage: { ownerOpenId: input.ownerOpenId, projectId: input.projectId ?? null, projectBuildId: input.projectBuildId ?? null, category: "design_plan" as const } } : {}),
    }, { recordUsage: event => recordAiUsageEvents([event]), ...deps });
    return reply.value;
  } catch (error) {
    console.warn("[GameArt] planner failed, using the keyword plan", error instanceof Error ? error.message : "unknown");
    return fallbackGameArtPlan(input.prompt);
  }
}
