/**
 * Phase 48 E2E: real pipeline build of a game whose Visual Kit contains a RIGGED GLB
 * (Soldier.glb with Idle/Run/TPose/Walk clips). Verifies the model receives the clips in the
 * prompt, the generated code uses createAnimator/AnimationMixer, and the bundle compiles.
 *   pnpm tsx scripts/test-anim-gen.mts
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { generateNewApp, codegenContextFromSpec } from "../server/codegen/generate";
import { createGeneratedAppSpec } from "../shared/appSpec";
import { buildCreatePrompt } from "../server/codegen/prompt";
import { buildCodeFrameDocument } from "../shared/codeFrame";

const spec = createGeneratedAppSpec("website", "Hermanamferðin");
spec.designSystem.game = true;
spec.visualKit.assets.push({
  id: "soldur",
  role: "product",
  templateId: "game-3d-model",
  label: "Hermannaher",
  prompt: "riggaður hermaður í fjörugrænni útibúnaði",
  alt: "Riggaður hermaður",
  crop: { desktop: "center", mobile: "center", textSafe: "center" },
  variationBudget: "eitt líkan",
  status: "generated",
  archived: false,
  kind: "model",
  src: "/manus-storage/visual-kit/soldur_0034c937.glb",
  clips: ["Idle", "Run", "TPose", "Walk"],
} as never);

// Prompt-side proof: the model sees the clip names and animator guidance.
const promptText = buildCreatePrompt({
  prompt: "3D leikur: hermaður hleypur hringi í sólsetursljósi, leikmaður stýrir honum með WASD og ýtir á Space til að hoppa.",
  suggestion: "Sýndu hermanninn hlaupa í sólsetri",
  name: "Hermanamferðin",
  ...codegenContextFromSpec(spec),
  game: true,
});
console.log("[prompt] HREYFT:", promptText.includes("HREYFT"), "| klippur:", promptText.includes("Idle, Run, TPose, Walk"), "| createAnimator:", promptText.includes("createAnimator"));

const started = Date.now();
const result = await generateNewApp(
  {
    prompt: "3D leikur: hermaður (GLB-líkanið úr Visual Kit) hleypur hringi á sléttu í sólsetursljósi. Leikmaður stýrir honum með WASD (hreyfing) — klippan „Run“ spilast á hreyfingu, „Idle“ í kyrrstöðu. Space = lítill hopp-hnippur. Bættu við score sem hækkar með hlaupnum metrum.",
    suggestion: "Sýndu hermanninn hlaupa í sólsetri",
    name: "Hermanamferðin",
    spec,
  },
  stage => console.log("[stage]", stage, `${((Date.now() - started) / 1000).toFixed(0)}s`),
);

const outDir = "/tmp/anim-test";
mkdirSync(outDir, { recursive: true });
for (const file of result.files) writeFileSync(`${outDir}/${file.path.replace(/\//g, "__")}`, file.content);
writeFileSync(`${outDir}/bundle.js`, result.bundle);
writeFileSync(`${outDir}/style.css`, result.css);
console.log("[model]", result.model);
console.log("[files]", result.files.map(file => `${file.path} (${file.content.length} stafir)`).join(", "));
console.log("[bundle]", `${(result.bundle.length / 1024).toFixed(0)} KB`);
console.log("[code-anim] createAnimator:", result.files.some(f => f.content.includes("createAnimator")), "| AnimationMixer:", result.files.some(f => f.content.includes("AnimationMixer")), "| clip-notkun:", result.files.some(f => /play\("(Run|Idle|Walk)"/.test(f.content)));

const frame = buildCodeFrameDocument({ bundle: result.bundle, css: result.css, origin: process.env.ANIM_TEST_ORIGIN ?? "http://127.0.0.1:3000", title: "Hermanamferðin" });
writeFileSync("client/public/_anim-test.html", frame);
console.log("[frame] client/public/_anim-test.html");
console.log("[time]", `${((Date.now() - started) / 1000).toFixed(0)}s`);
