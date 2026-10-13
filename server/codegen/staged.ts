/**
 * Phase 47 — staged game builds (Áfangi E). A large game spec does not fit one model call:
 * quality collapses past ~60 KB of fresh code. For complex games the build is split into
 * deterministic stages (core contract → world → gameplay), each a separate model call that
 * receives the earlier stage files verbatim as the shared contract. The merged project is
 * compiled and fixed once at the end by the normal pipeline (generate.ts).
 *
 * Deliberately deterministic: no planner LLM call, no dynamic file sets — a fixed, tested
 * split that the prompts can rely on.
 */
import { buildCreatePrompt } from "./prompt";
import { GAME_QUALITY_CHECKLIST, GAME_QUALITY_CHECKLIST_2D } from "../../shared/games";
import { CodeOutputError, parseCodeOutput, type CodeFile } from "./files";
import type { CodegenContext } from "./generate";

export type GameStage = {
  id: "core" | "world" | "combat" | "audio" | "gameplay";
  /** Icelandic stage label for logs/UI. */
  title: string;
  /** The exact files this stage must produce — no more, no fewer. */
  files: string[];
  /** Stage-specific building instructions (Icelandic, appended to the prompt). */
  focus: string;
};

/** Extra instruction lines per stage, in Icelandic (kept short; the create prompt carries the vision). */
const STAGES: GameStage[] = [
  {
    id: "core",
    title: "Kjarni og samningur",
    files: ["src/game/types.ts", "src/App.tsx", "src/index.css"],
    focus: [
      "- src/game/types.ts er SAMNINGURINN sem næstu áfangar byggja á: skilgreindu þar ALLAR deildar tegundir (leikjaáfangi, leikmannsstöðu, óvini, vopni, bylgju, HUD-gögn) með `export type`/`export interface`, AUK þess að skilgreina samninga fyrir síðari áfanga: `CombatOpts`/`CombatSystem` (bardagakerfi úr combat.ts), `AudioDirector` (hljóðstjóri úr audio.ts) og `WorldHandles` (heimur úr scene.ts). Ekkert annað má skilgreina þessar tegundir.",
      "- src/App.tsx er skelin: menu → playing → over stöðuvél, HUD-grind (stig, líf, skjöldur, bylgja) sem les úr refs, og <GameView .../> frá ./game/GameView (sem kemur í síðari áfanga — vísaðu í hana þó hún sé ekki enn skrifuð).",
      "- src/index.css: allir stílar fyrir menu/HUD/game-over. Rootdiv `#root` hefur position:relative og fulla hæð.",
    ].join("\n"),
  },
  {
    id: "world",
    title: "Heimur og umhverfi",
    files: ["src/game/scene.ts"],
    focus: [
      "- src/game/scene.ts byggir three.js senuna með createRenderKit úr \"@amplify/game/render\" (preset fyrir himin/sólsetur, þoku og lýsingu — EKKI eigin renderer/ljós), jarðflötur með pbr()-efnum og öll umhverfishlutir (gámar, kranar — GLB-líkönin úr „3D-MÓDEL TIL ÞÁTTA“ ef listuð, annars primitives).",
      "- Útflutnings-samningur: `export function buildWorld(scene: Scene): WorldHandles` þar sem WorldHandles (skilgreint í types.ts!) er hlutur með t.d. hindrunum fyrir árekstrapróf og spawn-punktum. Importaðu tegundir úr ./types.",
      '- GÆÐASTIG (á að standast): createRenderKit-preset (sól með skugga, himinn, þoka, umhverfisspeglanir) og kit.followShadow(leikmaður) á hverjum ramma; 8+ umhverfishlutir með a.m.k. þremur efna-mismunum; himnabirtu/sky-gradient; ljós með skuggum á aðallutum. Enginn flatur, gránn heimur.',
      "- Allt skalanlegt: stilltu hlutir af viewport-stærð í gegnum föll, ekki harðkóðaða pixla.",
    ].join("\n"),
  },
  {
    id: "combat",
    title: "Bardagakerfi",
    files: ["src/game/combat.ts"],
    focus: [
      "- src/game/combat.ts tengir SAMAN leikjakörfurnar úr @amplify/game — þú INNLEIDUR ALDREI þau kerfi sjálf/ur: importeraðu og notaðu kerfin, vertu vopna-skilgreiningar, óvina-AI og drops á þau. Nákvæmlega svona:",
      "    import { createWaveManager, createPlayerStats, createWeaponRig, createStyleMeter, createAugmentDeck, createOverdrive, createBossPhases } from \"@amplify/game\";",
      "    Bylgjur: byggðu WaveDef-lista úr óvinategundunum (spawns með type/count/interval) og notaðu createWaveManager — onSpawn býr til óvina, waves.kill() þegar óvinur deyr. Þú skrifar EKKI eigin bylgjastjórnun, spawn-ítraðir eða escalation-reikning.",
      "    Líkami: createPlayerStats með NÁKVÆMlega tölum promptins (t.d. maxArmor: 150, armorRegenRate: 55, regenDelay: 1) — onArmorBreak/onDeath atburðir fara í fx.flash/HUD.",
      "    Vopn: WeaponDef-listi (rifle/shotgun/rocket...) fyrir createWeaponRig — fireRate/ammo/reload/quickSwap eru innbyggð.",
      "    Style-rank: createStyleMeter.addKill({ headshot, airborne, sliding, quickSwap }); augments: createAugmentDeck; overdrive: createOverdrive (tími úr promptinu, t.d. 8s); boss: createBossPhases (þrír fasar með at-þöskum).",
      "    Óvina-AI (fylgja/ráðast/flýja, boss-hegðun per fas), drops (líf/armor/ammo) og damage-margfaldarar (headshot/weak point ×1.25) eru þín framlag á kerfunum — þar öðlast leikurinn einkenni sitt.",
      "- Útflutnings-samningur: `export function createCombatSystem(opts: CombatOpts): CombatSystem` þar sem CombatOpts/CombatSystem eru skilgreind í ./types (importaðu þaðan). Fallið skilar aðferðir eins og spawnWave(n), update(dt, playerPos), fireWeapon(...), takeDamage(...) — akkúrat þær sem types.ts lofaðu.",
      "- GÆÐASTIG (á að standast): 3+ óvinategundir með MISKILNRI hegðun (eitt „fara á leikmann og slá“ er ekki AI), hvert vopn með eigin recoil/spread/fireRate sem er ólíkt öðrum, drops-tafla með líkum (chance), bylgju-escalation (fjöldi/hraði eftir bylgju).",
      "- Engin hljóð eða JSX hér; það kemur í síðari áföngum. Ætluð stærð: 25–40 KB.",
    ].join("\n"),
  },
  {
    id: "audio",
    title: "Hljóð og tónlist",
    files: ["src/game/audio.ts"],
    focus: [
      "- src/game/audio.ts er tónlistar- og hljóðstjórinn: `export function createAudioDirector(): AudioDirector` (AudioDirector úr ./types) með aðferðum eins og playTitleTheme(), playCombatTheme(), playBossTheme(), stopAll(), setMuted(m).",
      "- Byggðu á music-einingunni úr @amplify/game (laglína + bassi + púls) og sfx fyrir atburði (skot, högg, sprengjur, pickups). Lagið á að skipta rétt um lag á milli menu/combat/boss. Engin three.js hér. Ætluð stærð: 10–20 KB.",
    ].join("\n"),
  },
  {
    id: "gameplay",
    title: "Leikjahermún og lykkja",
    files: ["src/game/GameView.tsx"],
    focus: [
      "- src/game/GameView.tsx tengir allt saman: createRenderKit (kit.render() síðast í lykkjunni, kit.dispose() í cleanup), pointer lock, inntak (WASD/mús/gamepad), useGameLoop-lykkjan, myndavél og vopna-viewmodel — og kallar í createCombatSystem úr ./combat, createAudioDirector úr ./audio og buildWorld úr ./scene. Skrifaðu EKKI leikjarökfræðina hér sjálfur; notaðu samningana úr samningsskránum.",
      "- Importaðu ALLAR tegundir úr ./types — búðu ALDREI til eigin afrit. Kallar onStateChange til App með HUD-gögnum; fx (burst/shake/hitStop/flash) úr @amplify/game; stigatafla (submit/list ef fyrirlagið er skilgreint). Hreinsaðu listeners og stöðvaðu lykkju í cleanup.",
      "- Skjótsamsetning: right-click aim rennir vísunum á raunverulegt optical-element á vopnamódelinu (kamera-offset, aldrei overlay-merki); createDamageNumbers fyrir floating damage numbers; fx.vignette(level) í lág-heitju (ALDREI blur/chromatic split); createTouchControls (landscape mobile) ásamt lyklaborði/mús/gamepad.",
      "- GÆÐASTIG (á að standast): crosshair + hitmarker, vopn-viewmodel með recoil-kick og sway, HUD (líf/skjöldur, ammo, bylgjutalning, style-meter), kill-tilbakagjörning (fx.burst + damage numbers), engin per-frame allocation í heitu braut.",
      "- Ætluð stærð: 30–45 KB.",
    ].join("\n"),
  },
];

/**
 * Phase 79 — the same five stages for 2D games: the world stage builds the level (tilemap,
 * parallax, lighting, weather) for `@amplify/game/2d`, and the view draws through createStage2D.
 */
const STAGES_2D: GameStage[] = STAGES.map(stage => {
  if (stage.id === "world") {
    return {
      ...stage,
      focus: [
        "- src/game/scene.ts byggir 2D-heiminn fyrir \"@amplify/game/2d\": borð sem createTilemap (textaraðir, \"#\" solid, \"-\" one-way, merki fyrir spawn/pickups/hlið), TILE_STYLES í litaspjaldi briefsins per svæði, parallax-stillingar (far/mid úr 2D-LIST), þoka, veður og 2D-ljósgjafar (kyndlar, glóð, lífljómi) — EKKERT three.js.",
        "- Útflutnings-samningur: `export function buildWorld(level: number): WorldHandles` þar sem WorldHandles (skilgreint í types.ts!) inniheldur t.d. map, TILE_STYLES, spawn-punkta, ljósgjafa, himinliti og veðurtegund. Importaðu tegundir úr ./types.",
        "- GÆÐASTIG (á að standast): 3+ dýptarlög (far, mid, flísar, forgrunnsþoka/veður), borð með hæðarmun, pöllum og földum leiðum; hvert svæði með sína liti og stemmningu; engin einlit, flöt sena.",
      ].join("\n"),
    };
  }
  if (stage.id === "gameplay") {
    return {
      ...stage,
      focus: [
        "- src/game/GameView.tsx tengir allt saman: EITT <canvas> → createStage2D (stage.begin/end á hverjum ramma, stage.dispose() í cleanup), loadImages fyrir sprite-myndir 2D-LIST, createPuppet fyrir hverja persónu, createPlatformerController (eða moveTopDown), myndavél (stage.camera.follow/shake/punch), useGameLoop, inntak (lyklaborð/mús/gamepad + createTouchControls) — og kallar í createCombatSystem úr ./combat, createAudioDirector úr ./audio og buildWorld úr ./scene.",
        "- Importaðu ALLAR tegundir úr ./types. Kallar onStateChange til App með HUD-gögnum; createFx2D (burst/slash/ring/text) fyrir högg; stigatafla (submit/list ef til). Hreinsaðu listeners og stöðvaðu lykkju í cleanup. EKKERT three.js, EKKI createRenderKit/createFX.",
        "- GÆÐASTIG (á að standast): brúður með réttum ástöndum (idle/run/jump/fall/attack/hurt/die), hit-flash + fx.slash + camera.shake + hit-stop, HUD (drawBar með ghost eða HTML), drawVignette (rauð við lágt líf), engin per-frame allocation í heitu braut.",
        "- Ætluð stærð: 30–45 KB.",
      ].join("\n"),
    };
  }
  return stage;
});

/** Phase 59 — which @amplify/game systems the brief demands (prompt-signal driven). */
export function requiredGameSystems(prompt: string, dimension: "2d" | "3d" = "3d"): string[] {
  const text = prompt.toLowerCase();
  const required: string[] = [];
  if (/fps|first[- ]person|shooter|bylgju|survival|wave/.test(text)) required.push("createWaveManager", "createPlayerStats");
  if (/weapon|rifle|shotgun|vopn|gun/.test(text)) required.push("createWeaponRig");
  if (/style|rank|headshot|combo/.test(text)) required.push("createStyleMeter");
  if (/augment|perk|upgrade/.test(text)) required.push("createAugmentDeck");
  if (/overdrive/.test(text)) required.push("createOverdrive");
  if (/boss/.test(text)) required.push("createBossPhases");
  if (/touch|mobile/.test(text)) required.push("createTouchControls");
  if (/damage number|floating number/.test(text)) required.push("createDamageNumbers");
  // Phase 68: first-person weapons move; weather the brief asks for is rendered.
  if (/fps|first[- ]person/.test(text)) required.push("createViewmodelRig");
  if (/\brain|drizzle|snow|storm|rigning|úði|snjó|stormur/.test(text)) required.push("createWeather");
  if (/puddle|pollar|polli/.test(text)) required.push("createPuddles");
  // Phase 67: every 3D game renders through the graphics core (from "@amplify/game/render").
  if (/\b3d\b|3-d|fps|first[- ]person|þrívídd|three\.?js/.test(text)) required.push("createRenderKit");
  // Phase 76: a visible third-person / melee hero is a real jointed character, not a capsule.
  if (/third[- ]person|þriðju persónu|melee|axe|sword|arena|warrior|viking|knight|hooded/.test(text) && !/fps|first[- ]person/.test(text)) required.push("createHumanoid");
  if (dimension === "2d") {
    // Phase 79: 2D games draw through the Canvas 2D core; the three.js systems do not apply.
    const threeOnly = new Set(["createRenderKit", "createHumanoid", "createViewmodelRig", "createWeather", "createPuddles"]);
    return [...required.filter(name => !threeOnly.has(name)), "createStage2D"];
  }
  return required;
}

/** Phase 59 — which required systems the merged sources do NOT import from "@amplify/game". */
export function systemsCompliance(files: CodeFile[], required: string[]): string[] {
  const all = files.filter(f => f.path.startsWith("src/")).map(f => f.content).join("\n");
  return required.filter(name => !new RegExp(`[\\s{,]${name}[\\s,}]`).test(all));
}
/** The whole deterministic stage plan (currently always three stages). */
export function planGameStages(dimension: "2d" | "3d" = "3d"): GameStage[] {
  return dimension === "2d" ? STAGES_2D : STAGES;
}

const COMPLEXITY_SIGNALS = /fps|first[- ]?person|bylgj|wave|boss|stjór|vopn|weapon|skjöld|shield|augment|mercenar/i;

/**
 * A game build goes staged when the spec signals systems that cannot fit one call
 * (waves/boss/weapons/shields — these always need several systems) or is simply long.
 * Simple arcade games stay single-shot.
 */
export function isComplexGameBuild(prompt: string, game: boolean): boolean {
  if (!game) return false;
  const text = prompt.trim();
  return text.length >= 260 || COMPLEXITY_SIGNALS.test(text);
}

/** Files from earlier stages are inlined verbatim as the binding contract for the next stage. */
function contractBlock(prior: CodeFile[]): string {
  if (!prior.length) return "";
  const blocks = prior
    .map(file => `<contract-file path="${file.path}">\n${file.content}\n</contract-file>`)
    .join("\n");
  return [
    "- ÞESSAR SKRÁR ERU ÞEGAR SKRIFAÐAR (bindandi samningur — EKKI skrifa þær aftur, EKKI breyta þeim, notaðu importaðu það sem þær flytja út):",
    blocks,
  ].join("\n");
}

/**
 * Stage user prompt: the full create prompt (vision, rules, assets, genre guidance) plus a
 * stage block naming the exact files to emit now and the contract files from earlier stages.
 */
export function buildStagePrompt(input: {
  prompt: string;
  suggestion: string;
  name: string;
  context: CodegenContext;
  stage: GameStage;
  index: number;
  total: number;
  prior: CodeFile[];
}): string {
  const base = buildCreatePrompt({
    prompt: input.prompt,
    suggestion: input.suggestion,
    name: input.name,
    theme: input.context.theme,
    design: input.context.design,
    entities: input.context.entities,
    assets: input.context.assets,
    locale: input.context.locale,
    market: input.context.market,
    game: true,
    ...(input.context.gameArt ? { gameArt: input.context.gameArt } : {}),
  });
  const stage = input.stage;
  return [
    base,
    "",
    `ÁFANGASMIÐI — leikurinn er of stór fyrir eitt svar og er byggður í ${input.total} áföngum. ÞÚ ÁTT ÁFANGA ${input.index + 1}/${input.total}: „${stage.title}“.`,
    `- Skrifaðu AÐEINS þessar skrár (engar aðrar): ${stage.files.join(", ")}.`,
    stage.focus,
    contractBlock(input.prior),
    "- <plan>-ið þitt á að lýsa þessum áfanga (ekki heildarleiknum). Ekki skrifa neina skrá utan listans; vantar þér eitthvað úr samningnum, notaðu það sem stendur.",
  ].join("\n");
}

/**
 * Merge one stage's output into the accumulated project. Earlier stages own their files:
 * a later stage that re-emits a contract file is ignored (and reported), so stage N can never
 * silently break the contract it was given.
 */
export function mergeStageFiles(
  accumulated: CodeFile[],
  stage: GameStage,
  rawModelOutput: string,
): { files: CodeFile[]; warnings: string[] } {
  const parsed = parseCodeOutput(rawModelOutput);
  const warnings: string[] = [];
  const merged = new Map(accumulated.map(file => [file.path, file.content]));
  const owned = new Set(stage.files);
  for (const file of parsed.files) {
    if (!owned.has(file.path)) {
      if (merged.has(file.path)) {
        warnings.push(`Áfangi „${stage.title}“ reyndi að yfirskrifa samningsskrá ${file.path} — hunsuð.`);
        continue;
      }
      warnings.push(`Áfangi „${stage.title}“ skilaði óvæntri skrá ${file.path} — hunsuð.`);
      continue;
    }
    merged.set(file.path, file.content);
  }
  const missing = stage.files.filter(path => !merged.has(path));
  if (missing.length) {
    throw new CodeOutputError(`Áfangi „${stage.title}“ skilaði ekki: ${missing.join(", ")}`);
  }
  const files = Array.from(merged, ([path, content]) => ({ path, content })).sort((a, b) => a.path.localeCompare(b.path));
  return { files, warnings };
}

/** Phase 61 — files the polish pass may rewrite (everything except the build contract). */
const POLISHABLE = new Set(["src/App.tsx", "src/game/combat.ts", "src/game/GameView.tsx", "src/game/scene.ts", "src/game/audio.ts"]);
const POLISH_STAGE = { id: "gameplay", title: "Gæðapússun", files: Array.from(POLISHABLE), focus: "" } as const;

/** User prompt for the quality-polish call: full vision + checklist + current sources as contract. */
export function buildPolishPrompt(input: { prompt: string; suggestion: string; name: string; context: CodegenContext; files: CodeFile[] }): string {
  const base = buildCreatePrompt({
    prompt: input.prompt,
    suggestion: input.suggestion,
    name: input.name,
    theme: input.context.theme,
    design: input.context.design,
    entities: input.context.entities,
    assets: input.context.assets,
    locale: input.context.locale,
    market: input.context.market,
    game: true,
    ...(input.context.gameArt ? { gameArt: input.context.gameArt } : {}),
  });
  const sources = input.files
    .filter(f => POLISHABLE.has(f.path))
    .map(f => `<contract-file path="${f.path}">\n${f.content}\n</contract-file>`)
    .join("\n");
  return [
    base,
    input.context.gameArt?.dimension === "2d" ? GAME_QUALITY_CHECKLIST_2D : GAME_QUALITY_CHECKLIST,
    "",
    "GÆÐAPÚSSUN — leikurinn er BYGGÐUR OG ÞÝÐIST (engar villur). Betra er að skila engu en að brjóta það sem virkar:",
    "- Farðu gæðayfirlitinð línu fyrir línu og skrifaðu aðeins þær skrár sem verða VÆRILEGA betri — heilt innihald, ekki brot.",
    "- Allar skrár sem þú skrifar verða skipt út í heild — varðveit allt sem virkar (samninga, kerfisnotkun, stigatöflu) og bættu við/umbættu það sem fer undir stigin.",
    "- Sami compile-samningur gildir: engar villur, engar óleyfðar pakknavísbendingar.",
    "- <plan>-ið þitt lýsir hverju þú bættir.",
    "",
    "- ÞESSAR SKRÁR ERU ÞEGAR SKRIFAÐAR (núverandi bygging):",
    sources,
  ].join("\n");
}

/** Phase 61 — polish merge: any subset of the polishable files may be returned; each replaces its file. */
export function mergePolishFiles(accumulated: CodeFile[], rawModelOutput: string): { files: CodeFile[]; warnings: string[] } {
  const parsed = parseCodeOutput(rawModelOutput);
  const warnings: string[] = [];
  const merged = new Map(accumulated.map(file => [file.path, file.content]));
  for (const file of parsed.files) {
    if (!POLISHABLE.has(file.path)) {
      warnings.push(`Pússun skilaði óvæntri skrá ${file.path} — hunsuð.`);
      continue;
    }
    merged.set(file.path, file.content);
  }
  const files = Array.from(merged, ([path, content]) => ({ path, content })).sort((a, b) => a.path.localeCompare(b.path));
  return { files, warnings };
}
