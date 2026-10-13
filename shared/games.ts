/**
 * Phase 42 — "Leikur/3D" (game mode) for generated apps.
 *
 * Detection is keyword-based (the design plan stamps `designSystem.game` on the spec so the
 * choice persists through edits), and the prompt layer swaps the website requirements for a
 * playable-game contract: state machine, game loop, keyboard + touch controls, WebAudio sfx.
 */

/**
 * True when the idea asks for a playable game or 3D experience. Word boundaries keep words like
 * „leikskóli“, „leikstjóri“, „leikfimi“ and „leikrit“ from matching — only the standalone noun
 * forms of „leikur“ (and explicit game vocabulary) trigger game mode.
 */
const GAME_PATTERN = /\b(tölvuleik\w*|spilun|games?|gaming|3d|3-d|þrívídd\w*|arkad[ií]\w*|platform\w*|snake|pong|flappy|tetris|endless|leikur|leik|leiki|leikins|leiknum|leikinn)\b/iu;

export function wantsGame(text: string | null | undefined) {
  return GAME_PATTERN.test(text ?? "");
}

/**
 * Runtime-contract addendum appended to the codegen system prompt in game mode: the extra
 * packages and the exact @amplify/game API the model may use.
 */
export const GAME_RUNTIME_ADDENDUM = `
LEIKJA-VIÐBÓT VIÐ KEYRSLUUMHVERFIÐ (á við ÞETTA verkefni):
- Aukaleyfðir pakkar: "three" (3D-senan; notaðu NEFNDAN innflutning til að halda bundle litlu: \`import { Scene, PerspectiveCamera, Mesh, BoxGeometry, CylinderGeometry, MeshStandardMaterial, PointLight, Group, Color, Vector3, MathUtils } from "three"\` — renderer, sól, himinn og þoka koma úr "@amplify/game/render") og "@amplify/game" (leikjalykkja, inntak og hljóð).
- 2D leikir mega líka nota <canvas> með CanvasRenderingContext2D beint án three.
- "@amplify/game" veitir:
    import { useGameLoop, useKeys, usePointer, sfx, music, useBestScore, createFX, createPool, getGamepad, createAnimator } from "@amplify/game";
    useGameLoop((dt, t) => { /* dt = sekúndur síðan síðasti rammi (klemd ≤ 0.05) */ }, running);
    const keys = useKeys();       // keys.current er live Set af niðurhelddum tökkum ("ArrowLeft", "Space", "KeyW"…) — lesið inni í lykkjunni, kallar EKKI á re-render
    const pointer = usePointer(); // pointer.current = { x, y, down } í viewport-pixlum (mús + snertidrög)
    sfx.unlock();                 // kallaðu úr Byrja-hnappnum (vafri leyfir hljóð fyrst eftir inntak)
    sfx.play("jump" | "coin" | "hit" | "score" | "lose" | "click");  // smíðuð WebAudio-ahljóð, engar hljóðskrár
    const [best, saveBest] = useBestScore();  // besta útkoma lotunnar (ramminn geymir ekki neitt varanlega)
    music.start("rolegur" | "spennu" | "dokkur");  // generative bakgrunnstónlist án skráa — kallaðu úr sama ataki og sfx.unlock()
    music.setMood("spennu"); music.stop();          // skiptu um skap eða stöðvaðu (menu/game over)
    sfx.play("shot" | "shotgun" | "explosion" | "reload" | "empty" | "heal");  // Phase 46: lögðuð bardagahljóð (suðuhaf + þrykkur), engar skrár
    const fx = createFX(scene, THREE);              // THREE = þinn eiginn "import * as THREE from 'three'" — engin tvöföld three í vendor
    fx.burst({ x, y, z, color: 0xffcc88, count: 24, speed: 6 });  // rusk/eldverp-hnoður; fx.update(dt) síðast í useGameLoop
    fx.shake(0.35); fx.getShake();                  // trauma-myndavélas hristingur: beittu yaw/pitch/roll á myndavélina
    fx.hitStop(0.06); const sdt = dt * fx.timeScale();  // stuttur frys við kill/hit — notaðu sdt fyrir leikjatíma
    fx.flash("rgba(255,60,40,0.22)");               // skjár-flash (tjón, pickup) — hreint DOM, ekkert WebGL
    const pool = createPool(() => ({ x: 0, active: false }), b => { b.active = false; }, 32);  // hlutapottur fyrir skot/óvini
    const pad = getGamepad();                       // leikjastýring: { connected, axes, buttons } — kallaðu INNI í useGameLoop
    const anim = createAnimator(new AnimationMixer(gltf.scene), gltf.animations);  // Phase 48: riggað líkan — sjá „3D-MÓDEL TIL ÞÁTTA“
    anim.play("Run", 0.2); anim.update(dt);         // crossfade á milli klippa; update(dt) inni í useGameLoop

- LEIKJAKERFI (Phase 57): notaðu tilbúin kerfi í stað þess að smíða þau frá grunni — þau eru DOM-frjáls og reynd:
    import { createPlayerStats, createWeaponRig, createWaveManager, createStyleMeter, createAugmentDeck, createOverdrive } from "@amplify/game";
    const stats = createPlayerStats({ maxHealth: 100, maxArmor: 150, armorRegenRate: 55, regenDelay: 1 }, {
      onArmorBreak: () => { sfx.play("hit"); fx.flash("rgba(255,60,40,0.25)"); },
      onDeath: () => setPhase("gameover"),
    });
    stats.damage(35); stats.update(dt);            // armor absorb → recharge eftir 1s án tjóns; stats.health/stats.armor í HUD
    const rig = createWeaponRig([{ name: "Rifle", damage: 12, fireRate: 9, magazine: 30, reloadMs: 900, automatic: true },
                                 { name: "Shotgun", damage: 8, fireRate: 6, magazine: 6, reloadMs: 1400 }], {
      onFire: (w) => sfx.play(w.name === "Shotgun" ? "shotgun" : "shot"), onEmpty: () => sfx.play("empty"),
    });
    rig.fire(); rig.reload(); rig.quickSwap(); rig.update(dt);   // Q-hráðskipti, fireRate/ammo/reload innbyggt
    const waves = createWaveManager([
      { spawns: [{ type: "grunt", count: 5, interval: 1.5 }] },
      { spawns: [{ type: "grunt", count: 8, interval: 1.1 }, { type: "brute", count: 2, interval: 4 }], boss: true },
    ], {
      onSpawn: (type) => spawnEnemy(type), onWaveClear: () => openAugmentShop(), onAllClear: () => setPhase("victory"),
    });
    waves.start(); waves.update(dt); waves.kill();               // kill() þegar óvinur deyr; waves.phase/alive/pending í HUD
    const style = createStyleMeter({ onRankUp: (r) => announce("RANK " + r) });
    style.addKill({ headshot: true, airborne: true }); style.update(dt);  // D→SSS með decay; style.rank í HUD
    const deck = createAugmentDeck([{ id: "rapid", label: "Rapid Fire", description: "+20% fire rate", maxStacks: 3 }]);
    deck.offer(3); deck.pick("rapid");                           // stackable between-wave val
    const od = createOverdrive(8, 30); od.trigger(); od.update(dt);  // 8s óendanlegt ammo-gluggi (Overdrive)
    const boss = createBossPhases([{ at: 0.66, label: "Enrage" }, { at: 0.33, label: "Desperate" }], {
      onPhaseEnter: (i, ph) => { music.setMood("dokkur"); announce(ph.label ?? ""); },
      onBossDefeated: () => victory(),
    });
    boss.update(bossHealth / bossMaxHealth);      // Phase 58: þríf-fasa boss-bygging
    const touch = createTouchControls({ buttons: [{ name: "fire", label: "FIRE" }, { name: "jump", label: "JUMP" }] });
    touch.visible = true;                         // Phase 58: landscape mobile — state.moveX/moveY/lookX/lookY/pressed
    const dmg = createDamageNumbers(); dmg.spawn(x, y, "12");   // Phase 58: floating damage numbers
    fx.vignette(lowHealth ? 0.8 : 0);             // Phase 58: blood-red edge vignette — EKKI blur/chromatic split
  Survival/FPS leikir SKULU nota createWaveManager + createPlayerStats; leikir með vopnum SKULU nota createWeaponRig.
- GRAFÍKKJARNI (Phase 67) — SKYLDA í ÖLLUM three.js-leikjum: búðu EKKI til WebGLRenderer, ljós, þoku, tone mapping eða post-processing sjálf/ur. Notaðu:
    import { createRenderKit, scatterInstances, makeLOD, pbr, createModelLoader } from "@amplify/game/render";
    const kit = createRenderKit({ canvas, scene, camera, preset: "sunset", quality: "auto" });
    //   preset: "sunset" | "noon" | "overcast" | "night" | "studio" | "mist" (Niflheim/mýri, græn lífljómun) | "aurora" (snævi nótt, norðurljós) | "ember" (brennandi/eldfjall) — eða yfirskrif: { base: "night", fogDensity: 0.04 }
    //   kit setur sjálft: ACES tone mapping + sRGB, raunhiminn (Sky) + umhverfisspeglanir (PMREM), sól + hemisphere-ljós,
    //   skugga, FogExp2, bloom (hamið — glampi bara á björtustu pixlum), GTAO (aðeins desktop), FXAA/SMAA og
    //   sjálfvirk gæðastig (low/medium/high) eftir rammatíma. Sólin, kit.sun, er DirectionalLight með skugga.
    kit.followShadow(player.position);   // á hverjum ramma: skuggakassinn fylgir leikmanni (skarpir skuggar í stórum heimi)
    kit.render();                        // SÍÐAST í useGameLoop — í stað renderer.render(scene, camera)
    kit.enableShadows(root);             // eftir að hlutir/líkön eru byggð: castShadow + receiveShadow á öll mesh
    kit.setPreset("night");              // skiptu um stemmningu (t.d. boss-fasi); kit.sharpen(texture) fyrir gólfvefjur
    kit.setQuality("auto" | "low" | "medium" | "high"); kit.quality; kit.fps   // Graphics-val í pásuvalmynd (ENSKA: "Graphics: Auto")
    kit.dispose();                       // í useEffect-cleanup
    const crates = scatterInstances(new BoxGeometry(2, 2, 2), pbr("painted-metal", { color: 0x2f6b8f }), [{ x: 4, y: 1, z: -8, rotationY: 0.4 }, …]);
    //   ENDURTEKNIR hlutir (gámar, kassar, steinar, tré, ljósastaurar, rusl) SKULU vera scatterInstances — eitt draw call í stað hundraða
    const tower = makeLOD([[detailedGroup, 0], [simpleBox, 60]]);   // fjarlægir/stórir hlutir fá einfaldari útgáfu í fjarlægð
    pbr("concrete" | "wet-concrete" | "asphalt" | "metal" | "painted-metal" | "rust" | "rubber" | "plastic" | "wood" | "glass" | "fabric", { color })
    //   raunhæf efni (roughness/metalness) í stað flatra MeshBasicMaterial/MeshLambertMaterial-lita. Emissive aðeins á ljós/skjái/trýniblossa.
- YFIRBORÐ (Phase 76) — SKYLDA: enginn flötur í heiminum má vera einlitur. Úr sama "@amplify/game/render":
    import { loadSurface, proceduralSurface } from "@amplify/game/render";
    const ground = loadSurface("<VEFJU-URL úr Visual Kit>", { repeat: 8, roughness: 0.8, wet: true, tint: 0xb0b8a8 });
    //   ein mynd → albedo + útleitt normal- og roughness-kort (dýpt í steini, glans í bleytu); skilar efni strax
    const bark = proceduralSurface("bark", { repeat: 3, palette: { dark: 0x1e2b1f, light: 0x5a4330 } });
    //   ÞEGAR ENGIN VEFJA ER TIL: "stone" | "wet-stone" | "bark" | "wood" | "moss" | "snow" | "ice" | "metal" | "rust" | "lava" | "sand" | "fabric" | "leather"
    //   palette litar efnið í litaspjald briefsins. Búðu hvert efni til EINU SINNI og endurnýttu það.
- PERSÓNUR (Phase 76) — SKYLDA þegar engin GLB-persóna er í Visual Kit: aldrei sívalningur + kúla sem „maður“. Notaðu:
    import { createHumanoid, createQuadruped, createSerpent, createWeapon } from "@amplify/game/render";
    const hero = createHumanoid({ height: 1.8, build: "average", hood: true, cloak: true, weapon: "axe", palette: { cloth: 0x2b3326, leather: 0x4a3222, metal: 0x8a8f96 } });
    scene.add(hero.root);  hero.update(dt, { speed, attack: swingProgress /* 0..1 eða -1 */, attackKind: "light" | "heavy", hit, airborne, roll, dead });
    //   valkostir: build "lean" | "average" | "heavy", helmet "none" | "cap" | "full" (ENGIR hornhjálmar), beard, armor, shield, undead (álút, glóandi augu með palette.eyes)
    //   risar: createHumanoid({ height: 4.5, build: "heavy" }) · eldsverð: weapon: "flaming-sword"
    const hound = createQuadruped({ length: 1.3, coat: "fur", spines: true, palette: { cloth: 0x1b1a18, eyes: 0xff4a1a } });  // hundar/úlfar/göltir/vélhundar (coat: "metal")
    const dragon = createSerpent({ length: 22, radius: 1.1, palette: { cloth: 0x1e2b1f, eyes: 0xb8ff4a } });  dragon.update(dt, { speed, rear: 0..1, jaw: 0..1, burrow: 0..1, hit })
    //   hver persóna: .root (Group), .update(dt, state) á hverjum ramma, .flash(0xff5a1a, 1.5) fyrir bruna/högg-blikk, flash(0, 0) hreinsar
    //   Skala má (.root.scale) og lita (palette) — EKKI byggja eigin manneskjur úr primitives.
    HREYFING & VEÐUR (Phase 68, sama innflutningur):
    import { createViewmodelRig, applyViewmodel, createRedDotSight, createIronSights, aimOffsetFor, createLocomotion, createWeather, createPuddles } from "@amplify/game/render";
    const vm = createViewmodelRig({ hipFov: 72, aimFov: 52 });   // FPS: vopnið er Group sem er barn myndavélarinnar (camera.add(weapon); scene.add(camera))
    vm.update(dt, { speed: hraði / gönguhraði, grounded, sprinting, aiming: hægriMús, crouching, lookX: mouseDX, lookY: mouseDY });
    const sight = createRedDotSight();   // riffill: gegnsær red-dot (opin túba + gler + glóandi punktur) | createIronSights() fyrir haglabyssu
    const mount = { x: 0, y: 0.035, z: 0.02 }; sight.group.position.set(mount.x, mount.y, mount.z); weapon.add(sight.group);
    const aim = aimOffsetFor(sight, mount);  // reiknar ADS-stöðu svo punkturinn/perlan lendi NÁKVÆMLEGA á miðjum skjá — ALDREI giska á aim-tölur eða nota overlay
    applyViewmodel(weapon, vm.pose, { hip: { x: 0.17, y: -0.17, z: -0.38 }, aim }, camera);
    vm.kick(1 /* riffill */ | 2.5 /* haglabyssa */ | 4 /* eldflaug */);  // við HVERT skot; pitch += vm.pose.cameraKick fyrir sýnilegt recoil
    vm.land(fallHraði);                  // lending eftir stökk (dip)  — bob, sway, sprint-lækkun og ADS-FOV koma sjálfkrafa
    const loco = createLocomotion({ idle: "Idle", walk: "Walk", run: "Run", jump: "Jump" }, { walkSpeed: 3, runSpeed: 6 });
    anim.play(loco.update(dt, { speed, grounded, verticalVelocity }), 0.25);  // riggaðar persónur: rétt klippa eftir hraða, engin flökt
    const weather = createWeather(kit, { kind: "drizzle" | "rain" | "snow", intensity: 1, wind: { x: 0.6, z: 0.2 } });  weather.update(dt);
    weather.lightning();                 // eldingarblossi (nótt/stormur) — sfx-þruma ~0.3 s síðar
    scene.add(createPuddles([{ x: 4, z: -6, radius: 1.8 }, …]));  // speglandi pollar á pbr("wet-concrete") gólfi
    Myndavél: PerspectiveCamera(70, 1, 0.1, 600) — far ≤ 800 (himinninn lagar sig að camera.far). Stærð og pixel ratio sér kit um (ResizeObserver).
- EÐLISFRÆÐI: þegar leikurinn þarfnast árekstra, fallhlífa, höggvíslegra kúla eða stafla hluta má nota "cannon-es" (pakkar leyfður í leikjaverkefnum):
    import { World, Body, Box, Sphere, Vec3, Material, ContactMaterial } from "cannon-es";
    const world = new World({ gravity: new Vec3(0, -9.82, 0) });
    const ground = new Body({ type: Body.STATIC, shape: new Box(new Vec3(50, 0.5, 50)) }); world.addBody(ground);
    const ball = new Body({ mass: 1, shape: new Sphere(0.5), position: new Vec3(0, 6, 0) }); world.addBody(ball);
    // Í useGameLoop: world.step(1/60, dt, 3) — síðan afrita body.position/quaternion yfir í three-hluti.
    Reglur: fáar líkamar (< 40), endurnýttu Body í stað þess að búa til nýja í lykkjunni, stilltu body.sleepSpeedLimit/sleepTimeLimit fyrir kyrrstæða hluti, og haltu three-meshenum og cannon-líkömum í sama uppfærslulykkjunni. Einfaldar hreyfingar (jump gravity, beinlínuleg skot) þurfa EKKI cannon-es — notaðu þá bara stærðfræði beint.
- Það má EKKI hlaða textúrum eða hljóðskrám af netinu — byggðu úr three.js primitives (Box, Sphere, Cylinder, Cone, Torus, Plane), litum, ljósum og skyggnum. EINSTAKINGA UNDANÞÁGUR: (1) GLB-líkön sem listuð eru undir „3D-MÓDEL TIL ÞÁTTA“ (þau eru hluti af Visual Kit verkefnisins) — má hlaða með createModelLoader() úr "@amplify/game/render" eins og þar stendur; (2) vefja-myndirnar undir „VEFJUR“ (TextureLoader með RepeatWrapping, sjá þá blokk); (3) eignir úr „EIGNASAFN“ (CC0-líkön, persónur með hreyfingum, HDRI og PBR-yfirborð) — hlaðið með "@amplify/game/assets" (loadAsset/loadCharacter/loadEnvironment/loadSurfaceSet) og AÐEINS með þeim id-um sem eru listuð; þær eru fyrsti kostur fyrir persónur, gróður, byggingar og leikmuni — allt ALLTAF með procedural-fallback í try/catch.
`;

/** Quality rules for playable games, added to the create/edit user prompt in game mode. */
export const GAME_RULES = `
LEIKJAREGLUR (þetta er spilandi leikur, EKKI vefsíða með síðum):
- Byggðu EINN fullspilæanlegan leik — ekki margar síður. Valmynd, leiðbeiningar og stiga töflur eru hlutir inni í leiknum, ekki aðrar slóðir.
- Stöðuvél með useState: "menu" | "playing" | "over". Menu-skjár: titill leiksins, einar línur leiðbeiningar og „Byrja“-hnappur (sem kallar sfx.unlock()). Game-over-skjár: stig, besta útkoma og „Spila aftur“-hnappur sem endurstillir allt.
- Öll leikjastaða (staðsetningar, hraði, stig, árekstrar) býr í useRef og er uppfærð í useGameLoop — ALDREI setState fyrir hvern ramma. React state er bara fyrir menu/HUD (stig, líf, best).
- Stýring: lyklaborð (örvar/Space eða WASD) OG snerti/mús. Sýndu on-screen stýringu (t.d. „Ýttu til að hoppa“ svæði eða vinstri/hægri takkar) á farsímum. Leikurinn verður að vera spilæanlegur án lyklaborðs.
- Afköst: endurnýttu geometriur/efni (engin new í lykkjunni); endurteknir hlutir sem scatterInstances; hreinsaðu upp (kit.dispose() + dispose á geometriu/efni) þegar component unmount-ar. Pixel ratio og gæðastig sér createRenderKit um — EKKI setPixelRatio sjálf/ur.
- three.js: búðu til Scene/Camera einu sinni í useEffect með canvas-ref og síðan createRenderKit (sjá GRAFÍKKJARNI); veldu preset sem passar stemmningu leiksins og notaðu litaspil HÖNNUNARSKILLS í efnum/HUD. 2D leikir mega nota eitt <canvas> með 2D-context í staðinn.
- Hljóð: sfx.play() við atburði (stökk, stig, árekstur, tap) — en aldrei fyrr en notandinn hefur ýtt.
- MÁL: Allur texti INNI Í leiknum (valmyndir, HUD, stig, leiðbeiningar, game over, hnappar) er á ENSKU — leikmenn búast við ensku umhverfi, líka á íslenskum markaði. Þetta yfirskrifar MARKTUNGUMÁL-regluna fyrir leikjaefnið sjálft.
`;

/** Create-prompt directive replacing the multi-page website requirement in game mode. */
export const GAME_CREATE_DIRECTIVE =
  "Byggðu leikinn sem EINA spilæanlega heild: menu → playing → game over → spila aftur. Leikurinn á að vera skemmtilegur strax: skýr markmið, hækkandi erfiðleikar, stig og hljóðviðbrögð. Gættu þess að hann sé alveg klár — engin TODO, engin staðgögn í stað leikjaferils.";

/** Size guidance for games (the hard limits in files.ts still apply: 30 files, 250 KB total). */
export const GAME_SIZE_GUIDANCE =
  "STÆRÐARMÖRK: allt úttakið undir 120 KB, um 2.500 línur og í mesta lagi 20 skrár. Haltu leiknum í 3–8 componentum/skrám (t.d. App.tsx, game/Game.tsx, game/scene.ts, game/ui.tsx). Of langt úttak er skorið af og smíðin mistekst.";

/**
 * Phase 43 — persistent leaderboard for generated games, built on the existing entity system.
 * Game specs without a data model get this entity (see injectDesignPlan), so every game can
 * submit scores and list the top players without any extra backend work.
 */
/**
 * Phase 61: the measurable quality bar a generated game must clear. The polish pass reviews
 * the merged build against this list; the stages see it embedded in their GÆÐASTIG lines.
 */
export const GAME_QUALITY_CHECKLIST = `
GÆÐAYFIRLIT — metið leikinn gegn þessu og bætið því sem fer undir stigin:
1. Fyrirtrykk: 3+ óvinategundir með ólíkri hegðun (ráðast/flýja/styðja — einföld eftirfylgni er ekki nóg).
2. Vopn: hvert með ólíkri mynstur-recoil, spread, fireRate og hljóði; Q-skipti virk.
3. Tilbakagjörning: hitmarker, damage numbers, fx.burst á árekstur, skjáhristingur á sprengju, hit-stop á kill.
4. HUD: líf/skjöldur-stika, ammo-teljari, bylgjutalning, style-meter, augments-val eftir bylgju.
5. Heimdýpt: createRenderKit með preset sem passar (himinn, þoka, skuggar sem fylgja leikmanni), pbr-efni, 8+ umhverfishlutir (endurteknir sem scatterInstances), spawn-punktar dreifðir.
6. Flæði: bylgjur með hléum, escalation eftir bylgju, boss-fasar með sýnilegum viðsnúnum.
7. Afköst: engin hlutasköpun í heitu lykkjunni; kit.render() í stað renderer.render; engin eigin WebGLRenderer; Graphics-val (Auto/Low/Medium/High) í pásuvalmynd.
Farið hverju staki fram og bætið kóðanum þar sem stigið nærst ekki — án þess að brýta compile-samninginn.
`;

export const GAME_LEADERBOARD_ENTITY = {
  id: "leikstig",
  label: "Stigatafla",
  pluralLabel: "Stigatöflur",
  fields: [
    { id: "leikmadur", label: "Leikmaður", type: "text", required: true },
    { id: "stig", label: "Stig", type: "number", required: true },
  ],
} as const;

/** Prompt block describing how a game uses its leaderboard entity (submit + list from @amplify/sdk). */
export function leaderboardRules(entityId: string, playerField: string, scoreField: string) {
  return `
STIGATAFLA (gagnalíkan „${entityId}“ — varanleg, sameiginleg):
- Við game over: biðdu leikmanninn um nafn eða upphengi (stuttur textareitur) og vistaðu með \`await submit("${entityId}", { ${playerField}: nafn, ${scoreField}: stig })\` — \`import { submit, list } from "@amplify/sdk"\`. Sýndu hleðslustöðu, staðfestingu og villuboð á ensku (allur leikjatexti er enskur). Leyfðu líka að sleppa („Skip“).
- Á menu- og game-over-skjám: sæktu töfluna með \`const result = await list("${entityId}")\` inni í useEffect (ALDREI í leikjalykkjunni). \`result.ok === true\` → \`result.entries\` er fylki af \`{ data, createdAt }\`; raðaðu í lækkandi röð eftir \`Number(data.${scoreField})\` og sýndu topp 5–10 með \`data.${playerField}\`. Ef \`result.ok\` er false eða listinn tómur: sýndu vingjarnlegan tóman texta á ensku (t.d. „No scores yet — be the first!“). Stigataflan má ALDREI brjóta leikinn.
- Birtu bestu útkomu leikmannsins (useBestScore) við hlið heildarlistans.
`;
}
