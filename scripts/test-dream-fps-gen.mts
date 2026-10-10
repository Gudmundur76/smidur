/** Phase 58 E2E — build the user's dream-FPS prompt through the real staged pipeline. */
import { mkdirSync, writeFileSync } from "node:fs";
import { generateNewApp } from "../server/codegen/generate";
import { generateBuildSuggestion } from "../server/ai";
import { planDesign, injectDesignPlan } from "../server/design";
import { buildCodeFrameDocument } from "../shared/codeFrame";

const prompt = `Build an exciting browser-based 3D FPS with hyper-realistic characters, weapons and explosive combat. Set it in a sunset-lit container terminal: weathered container stacks, a gantry crane, wet marked concrete, puddles and a harbor with cargo ships. Use cinematic lighting with restrained reflections.

Play as a human operator in modern tactical gear. Fight wolf-masked tactical mercenaries and white humanoid robots. Eight escalating survival waves ending in a three-phase exoskeleton boss. Kills drop health, armor and ammo; headshots and weak points reward accuracy; sliding and airborne kills build a rising style rank. Stackable between-wave augments and an eight-second Overdrive with unlimited ammo. Equip an assault rifle, a shotgun and a rocket launcher. Player attacks get a 1.25 damage multiplier. Start armor at 150; recharge 55 per second after one second without damage, with clear recharge and armor-break feedback.

Precise WASD/mouse controls, sprinting, jumping, sliding, Q quick-switching. Right-click aims through a real red-dot rifle optic. Weighty recoil, muzzle flashes, tracers, explosions, readable damage numbers, hit-stop, and a blood-red screen-edge vignette at low health instead of blur. Layered SFX and combat music. Load title screen and first-wave assets first, stream later waves. Polished loading background, clear English UI, keyboard/mouse and gamepad play, landscape mobile touch controls.`;

const name = "Gámahöfnin: Uppgjör";
const specPrompt = `Myndu leik út frá: ${prompt}`;
console.log("[1/4] Smiðsgreind...");
const suggestion = await generateBuildSuggestion(specPrompt, name, { locale: "is-IS", market: "iceland" });
console.log("[2/4] Hönnunaráætlun...");
const plan = await planDesign(specPrompt, suggestion, { locale: "is-IS", market: "iceland" });
const spec = injectDesignPlan(plan, name);
spec.visualKit.assets.push(
  { id: "gamur", role: "product", templateId: "game-3d-model", label: "Sendingargámur", prompt: "Veðraður gámur", alt: "Veðraður sendingargámur", crop: { desktop: "center", mobile: "center", textSafe: "center" }, variationBudget: "eitt líkan", status: "generated", archived: false, kind: "model", src: "/manus-storage/visual-kit/gamur_61b0e61e.glb" },
  { id: "krani", role: "product", templateId: "game-3d-model", label: "Hafnarkrani", prompt: "Gantry krani", alt: "Hafnarkrani", crop: { desktop: "center", mobile: "center", textSafe: "center" }, variationBudget: "eitt líkan", status: "generated", archived: false, kind: "model", src: "/manus-storage/visual-kit/krani_fa969029.glb" },
  { id: "soldur", role: "product", templateId: "game-3d-model", label: "Hermaður (riggaður)", prompt: "Tactical operator", alt: "Operator", crop: { desktop: "center", mobile: "center", textSafe: "center" }, variationBudget: "eitt líkan", status: "generated", archived: false, kind: "model", src: "/manus-storage/visual-kit/soldur_9e7a9142.glb" },
);
console.log("[spec] game =", spec.designSystem.game, "| líkön =", spec.visualKit.assets.length, "| fyrirlög =", spec.entities.map(e => e.id).join(","));
const started = Date.now();
const result = await generateNewApp(
  { prompt, suggestion: "3D FPS lífsleikur í gámahöfn: 8 bylgjur, þríf-fasa boss, style-rank, augments, overdrive, stigatöfla.", name, spec },
  stage => console.log("[stage]", stage, `${((Date.now() - started) / 1000).toFixed(0)}s`),
);
console.log("---");
console.log("[model]", result.model);
console.log("[files]", result.files.map(f => `${f.path} (${f.content.length})`).join(", "));
console.log("[bundle]", `${(result.bundle.length / 1024).toFixed(0)} KB`);
const bundle = result.bundle;
const markers = ["createWaveManager", "createPlayerStats", "createStyleMeter", "createAugmentDeck", "createOverdrive", "createBossPhases", "createTouchControls", "createDamageNumbers", "vignette", "createAnimator"];
for (const m of markers) console.log(`  ${m}:`, bundle.includes(m) ? "JÁ" : "nei");
mkdirSync("/tmp/dream-fps", { recursive: true });
writeFileSync("/tmp/dream-fps/bundle.js", bundle);
const html = buildCodeFrameDocument({ bundle: result.bundle, css: result.css, origin: "https://8328-ivd9jtw0e3j2pbhtetvdf-38c25422.us4.manus.computer", title: name });
writeFileSync("/home/ubuntu/smidur/client/public/_dream-fps.html", html);
console.log("[frame] client/public/_dream-fps.html");
console.log("[time]", `${((Date.now() - started) / 1000).toFixed(0)}s`);
