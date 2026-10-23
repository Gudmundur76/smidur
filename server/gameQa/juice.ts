/** Static "game feel" audit of the generated source: does the game actually USE the juice the prompt asks for? Pure, no browser. */
export type FeelFile = { path: string; content: string };
const CHECKS: Array<{ id: string; test: RegExp; fix: string; when?: (src: string) => boolean }> = [
  { id: "shake", test: /\.shake\(|camera\.shake|trauma/i, fix: "trauma-based screen shake on big hits/explosions (stage.camera.shake(6, 0.25), never constant)" },
  { id: "hitstop", test: /hitStop\(|timeScale|createJuice\(/, fix: "hit-stop of 60-80 ms on kills/heavy hits (freeze game time, not sound/particles)", when: src => /enemy|enemies|damage|boss/i.test(src) },
  { id: "particles", test: /\bburst\(|\.emit\(|particles?\b/i, fix: "pooled particle bursts on hit, pickup and death" },
  { id: "floattext", test: /floating|floatText|damageNumber|popText|scorePopup|\+\$\{|"\+"\s*\+/i, fix: "floating score/damage numbers at the point of impact" },
  { id: "sfxvar", test: /playbackRate|detune|pitch|jitter|createSfx\(/i, fix: "2-3 layered sounds with pitch jitter instead of one repeated sample" },
  { id: "squash", test: /squash|stretch|createPuppet|scale\s*[:=]|ease\(|createTweens|tween/i, fix: "squash & stretch / tweened scale pops on landing, pickup, button press (ease-out-back, 200-400 ms)" },
  { id: "forgive", test: /coyote|jumpBuffer|inputBuffer|buffer(ed)?Jump|moveAndCollide/i, fix: "coyote time (80-120 ms) and input buffer (100-150 ms) for jumps", when: src => /\bjump\b/i.test(src) },
];
export function analyzeGameFeel(files: FeelFile[] | undefined | null): { gaps: string[]; present: string[] } {
  const src = (files ?? []).filter(f => /\.(tsx?|jsx?)$/.test(f.path)).map(f => f.content).join("\n");
  if (!src.trim()) return { gaps: [], present: [] };
  const gaps: string[] = [];
  const present: string[] = [];
  for (const c of CHECKS) {
    if (c.when && !c.when(src)) continue;
    if (c.test.test(src)) present.push(c.id); else gaps.push(c.fix);
  }
  // Tower-defense template builds: these helpers are mandatory in the guidance, so a single miss is always reported.
  const must: string[] = [];
  if (/TdShell/.test(src)) {
    if (!/towerIcon\(/.test(src)) must.push("use <img src={towerIcon(t.color)} width={44} height={44} alt=\"\" /> at the start of every tower build button (compute the strings once, outside the render loop)");
    if (!/drawGate\(/.test(src) || !/drawLanding\(/.test(src)) must.push("draw drawLanding(...) at the first waypoint and drawGate(...) at the last waypoint every frame");
    else {
      const lx = /drawLanding\(\s*\w+\s*,\s*(-?\d+(?:\.\d+)?)\s*,/.exec(src);
      if (lx && Number(lx[1]) < 40) must.push("move the first waypoint at least 40 world units inside the map so the RAIDERS marker is not cut off at the edge");
    }
    if (!/isPortraitScreen\(/.test(src)) must.push("build the config with makeConfig({ ...input, portrait: isPortraitScreen() }) so the field fills an upright phone");
  }
  // Only flag when the feel is thin overall: two or more missing pieces.
  return { gaps: [...must, ...(gaps.length >= 2 ? gaps : [])], present };
}
