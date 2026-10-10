/**
 * Phase 42 end-to-end check: runs a real game build through the actual pipeline
 * (planDesign → injectDesignPlan → generateNewApp → compile). Not a unit test;
 * costs one model call. Run: pnpm tsx scripts/test-game-gen.mts
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { planDesign, injectDesignPlan } from "../server/design";
import { generateNewApp } from "../server/codegen/generate";

const prompt = "3D leikur — stjórna geimskipi um asteróidasvæði og safna stjörnusteini. Örvar eða WASD til að stýra, Space til að skjóta. Stig fyrir hvern stein, líf tapast við árekstur.";
const name = "Stjörnusteinar";

const plan = planDesign(prompt, null);
console.log("[plan] game =", plan.game);
if (!plan.game) throw new Error("planDesign greindi ekki leikjaham!");

const spec = injectDesignPlan(plan, name);
console.log("[spec] designSystem.game =", spec.designSystem.game);

const started = Date.now();
const result = await generateNewApp(
  { prompt, suggestion: "3D arkadíuleikur í geimnum: geimskip, asteróídar, stjörnusteinar, stig, líf, hljóð.", name, spec },
  stage => console.log("[stage]", stage, `${((Date.now() - started) / 1000).toFixed(0)}s`),
);

console.log("---");
console.log("[model]", result.model);
console.log("[plan]", result.plan);
console.log("[files]", result.files.map(f => `${f.path} (${f.content.length} stafir)`).join(", "));
console.log("[bundle]", `${(result.bundle.length / 1024).toFixed(0)} KB`, "| css", `${(result.css.length / 1024).toFixed(1)} KB`);
console.log("[time]", `${((Date.now() - started) / 1000).toFixed(0)}s`);

mkdirSync("/tmp/game-test", { recursive: true });
for (const file of result.files) writeFileSync(`/tmp/game-test/${file.path.replace(/\//g, "__")}`, file.content);
writeFileSync("/tmp/game-test/bundle.js", result.bundle);
console.log("[saved] /tmp/game-test/");
