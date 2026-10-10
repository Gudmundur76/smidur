/**
 * Phase 45 end-to-end check: builds an FPS survival game through the real pipeline
 * (planDesign → injectDesignPlan → generateNewApp → compile), with Visual Kit GLB models
 * (container + crane) injected as kind=model assets. Costs one model call.
 * Run: pnpm tsx scripts/test-fps-gen.mts
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { planDesign, injectDesignPlan } from "../server/design";
import { generateNewApp } from "../server/codegen/generate";
import { buildCodeFrameDocument } from "../shared/codeFrame";

const prompt = "3D FPS skotleikur í gámahöfn í sólsetri. First-person með pointer lock: WASD + mús til að líta, Shift sprettur, Space hoppar, smellur skýtur. Grímaskerta taktísk hermenn sækja að mér í 5 bylgjum; höfuðskot gefa tvöföld tjón; kills droppa líf- og skotfæra-kassa. Riffill með endurhlaða (R), HP og skjöldur (150) sem hleðst upp 55/sek eftir 1 sek án skaða. Síðasta bylgjan er sterkur stjóri. Stig fyrir hvern kill; stigatafla í lokin.";
const name = "Gámahöfnin";

const plan = planDesign(prompt, null);
console.log("[plan] game =", plan.game);
if (!plan.game) throw new Error("planDesign greindi ekki leikjaham!");

const spec = injectDesignPlan(plan, name);
// Register the two GLB environment models as Visual Kit model assets (Phase 44 flow).
spec.visualKit.assets.push(
  { id: "gamur", role: "product", templateId: "game-3d-model", label: "Sendingargámur", prompt: "Veðraður gámur", alt: "Veðraður sendingargámur", crop: { desktop: "center", mobile: "center", textSafe: "center" }, variationBudget: "eitt líkan", status: "generated", archived: false, kind: "model", src: "/manus-storage/visual-kit/gamur_61b0e61e.glb" },
  { id: "krani", role: "product", templateId: "game-3d-model", label: "Hafnarkrani", prompt: "Gantry krani", alt: "Hafnarkrani", crop: { desktop: "center", mobile: "center", textSafe: "center" }, variationBudget: "eitt líkan", status: "generated", archived: false, kind: "model", src: "/manus-storage/visual-kit/krani_fa969029.glb" },
);
console.log("[spec] game =", spec.designSystem.game, "| líkön =", spec.visualKit.assets.length, "| fyrirlög =", spec.entities.map(e => e.id).join(","));

const started = Date.now();
const result = await generateNewApp(
  { prompt, suggestion: "3D FPS lifnaðarskotleikur í gámahöfn: bylgjur, riffill, skjöldur, stjóri, stigatöfla.", name, spec },
  stage => console.log("[stage]", stage, `${((Date.now() - started) / 1000).toFixed(0)}s`),
);

console.log("---");
console.log("[model]", result.model);
console.log("[plan]", result.plan);
console.log("[files]", result.files.map(f => `${f.path} (${f.content.length} stafir)`).join(", "));
console.log("[bundle]", `${(result.bundle.length / 1024).toFixed(0)} KB`);

mkdirSync("/tmp/fps-test", { recursive: true });
for (const file of result.files) writeFileSync(`/tmp/fps-test/${file.path.replace(/\//g, "__")}`, file.content);
writeFileSync("/tmp/fps-test/bundle.js", result.bundle);
const html = buildCodeFrameDocument({ bundle: result.bundle, css: result.css, origin: "https://8328-ivd9jtw0e3j2pbhtetvdf-38c25422.us4.manus.computer", title: name });
writeFileSync("/home/ubuntu/smidur/client/public/_fps-test.html", html);
console.log("[frame] client/public/_fps-test.html");
console.log("[time]", `${((Date.now() - started) / 1000).toFixed(0)}s`);
