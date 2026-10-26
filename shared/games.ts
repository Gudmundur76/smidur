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
const GAME_PATTERN = /\b(tölvuleik\w*|spilun|games?|gaming|3d|3-d|þrívídd\w*|arkad[ií]\w*|platform\w*|snake|pong|flappy|tetris|endless|shmup|shoot-?'?em-?up|shoot-?em-?ups?|bullet[- ]hell|roguelike|roguelite|metroidvania|match-?3|kart|racer|leikur|leik|leiki|leikins|leiknum|leikinn)\b/iu;

/** Phrases that explicitly say the project is NOT a game / has no 3D, so they must not trigger game mode. */
const NEGATED_GAME = /\b(?:not|isn'?t|no|without|non)[- ]+(?:an?\s+)?(?:(?:video|computer|browser|3-?d|2-?d)[- ]+)*(?:games?|gaming|3-?d|webgl|canvas)\b|\b(?:ekki|ekkert)\s+(?:tölvu)?(?:leik\w*|þrívídd\w*)/giu;

export function wantsGame(text: string | null | undefined) {
  return GAME_PATTERN.test((text ?? "").replace(NEGATED_GAME, " "));
}

/**
 * Runtime-contract addendum appended to the codegen system prompt in game mode: the extra
 * packages and the exact @amplify/game API the model may use.
 */
/** Phase 79: engine-neutral part (loop, input, audio, game systems). */
export const GAME_RUNTIME_CORE = `
LEIKJA-VIÐBÓT VIÐ KEYRSLUUMHVERFIÐ (á við ÞETTA verkefni):
- Aukaleyfðir pakkar: "three" (3D-senan; notaðu NEFNDAN innflutning til að halda bundle litlu: \`import { Scene, PerspectiveCamera, Mesh, BoxGeometry, CylinderGeometry, MeshStandardMaterial, PointLight, Group, Color, Vector3, MathUtils } from "three"\` — renderer, sól, himinn og þoka koma úr "@amplify/game/render") og "@amplify/game" (leikjalykkja, inntak og hljóð).
- 2D leikir nota "@amplify/game/2d" (sjá 2D-GRAFÍKKJARNI þegar leikurinn er 2D) — ekki three, nema 3D-bakgrunnur/3D-sprite í gegnum createThreeBackdrop/createThreeLayer.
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
`;
/** Phase 67–77: the three.js graphics core (3D games). */
export const GAME_RUNTIME_3D = `- GRAFÍKKJARNI (Phase 67) — SKYLDA í ÖLLUM three.js-leikjum: búðu EKKI til WebGLRenderer, ljós, þoku, tone mapping eða post-processing sjálf/ur. Notaðu:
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
/** Phase 79: the Canvas 2D graphics core (2D games). */
export const GAME_RUNTIME_2D = `
- 2D-GRAFÍKKJARNI (Phase 79) — SKYLDA í ÞESSUM leik (hann er 2D): EKKERT three.js nema í gegnum createThreeLayer/createThreeBackdrop, EKKERT "@amplify/game/render" (engin createRenderKit/createHumanoid) og EKKI createFX (það er 3D). Allur leikheimurinn teiknast á EITT <canvas> í gegnum "@amplify/game/2d":
    import { createStage2D, createPuppet, loadImage, loadImages, loadPuppetAtlas, drawParallax, drawSkyGradient, createTilemap, drawTilemap, createBody2D, createPlatformerController, moveTopDown, moveAndCollide, overlaps, createFx2D, createLighting2D, createWeather2D, drawVignette, drawFog, drawSprite, drawShadow, drawText, drawBar, damp, clamp, lerp,
      createTweens, gameRandom, ease, createTimeline, sortByY, findPath, createFlowField, createBulletPool, bulletPatterns, createStarfield, createGrid, findMatches, collapseGrid, fitGrid, drawMode7, drawMode7Sky, drawParallaxV, hudInsets, drawMode7Billboards, mode7Scatter, createThreeLayer, createThreeBackdrop, drawLightRays, drawGroundMist, drawPropLayer, qaReport,
      // Phase 117: survivors-like primitives (player stats, ÓÐR meter, augment deck, overdrive, weapon rig, room, run save)
      createPlayerStats, createStyleMeter, styleRankFor, STYLE_RANKS, createAugmentDeck, AUGMENT_DECK, createOverdrive, createWeaponRig, createRoomSession, createRunSave, SAVE_SCHEMA_VERSION
    } from "@amplify/game/2d";   // flyttu bara inn það sem leikurinn notar
    const stage = createStage2D({ canvas, height: 360, pixelArt: true });   // pixel art: 360 + pixelArt; painted/vector: height 540, pixelArt false
    //   Sýndarupplausn: hæðin er föst, breiddin fylgir skjáhlutfalli (stage.width). ALLAR tölur leiksins eru í sýndarpixlum. Stage sér um DPR/resize — EKKI stilla canvas.width/height sjálf/ur; canvasinn er 100% × 100% með CSS.
    const art = await loadImages({ hero: "<SPRITE-URL>", grunt: "<SPRITE-URL>", far: "<FAR-URL>", mid: "<MID-URL>" });  // EINU sinni í useEffect; mynd sem mistekst verður null → teiknaðu einfalda procedural varamynd
    const hero = createPuppet(art.hero, { height: 64, gait: "biped" });    // EIN samræmd mynd per persóna, hreyfð sem brúða (squash/stretch, skref, lunge, hurt, die) — ALDREI ný mynd per ramma
    // Hreyfð persóna (ef Visual Kit gefur sheet + atlas): const heroAtlas = await loadPuppetAtlas(ATLAS_URL); const hero = createPuppet(heroAtlas ? await loadImage(SHEET_URL) : art.hero, { height: 64, atlas: heroAtlas }); — sömu set()/update()/draw() köll, raunverulegir rammar í stað brúðu
    //   gait: "biped" | "quadruped" (hundar/úlfar) | "serpent" (ormar/drekar, bylgjast í sneiðum) | "float" (draugar/andar); weight: 1.6 fyrir risa
    hero.facing = body.vx < 0 ? -1 : 1;
    hero.state = !body.onGround ? (body.vy < 0 ? "jump" : "fall") : Math.abs(body.vx) > 20 ? "run" : "idle";   // idle run jump fall attack heavy dodge hurt die cast
    hero.set("attack", true); hero.update(dt, { speed: Math.abs(body.vx) / 260, vy: body.vy, actionDuration: 0.3 });  // hero.actionProgress 0..1 → hit-gluggi (t.d. 0.4–0.6)
    hero.impact(1) við lendingu · hero.flash(1) við högg · hero.draw(ctx, body.x, body.y, { tint, tintAmount, alpha })
    // Rammi (inni í useGameLoop):
    stage.camera.follow({ x: body.x, y: body.y - 40 }, dt, { lookAhead: 0.25, velocityX: body.vx }); stage.camera.bounds = { minX, maxX, minY, maxY }; stage.camera.update(dt);
    stage.begin();
    drawSkyGradient(stage, [[0, "#0d1b24"], [1, "#24343a"]]);        // ef far-mynd vantar
    drawParallax(stage, art.far, { factor: 0.08 }); drawParallax(stage, art.mid, { factor: 0.35, height: stage.height * 0.75 });
    drawFog(stage, { color: "#7fb7c9", alpha: 0.25 });
    stage.world(ctx => { drawTilemap(ctx, map, stage, TILE_STYLES); for (const e of enemies) e.puppet.draw(ctx, e.body.x, e.body.y); hero.draw(ctx, body.x, body.y); fx.draw(ctx); });
    lighting.light({ x: body.x, y: body.y - 30, radius: 170, color: "#e0622a", flicker: 0.15 }); lighting.draw(dt);   // dimmir heimar (nótt, hellir, undirheimar)
    weather.update(dt); weather.draw(); drawVignette(stage, { strength: 0.5 });   // lágt líf: drawVignette(stage, { color: "#8a0000", strength: 0.6 })
    stage.screen(ctx => { drawBar(ctx, 16, 16, 160, 10, hp / maxHp, { color: "#c0392b", ghost }); drawText(ctx, "NIGHT 01 / 09", stage.width / 2, 24, { size: 16, align: "center" }); });
    stage.end();
    //   Valmyndir/hnappar mega vera HTML/CSS yfir canvasinu, en allur leikheimurinn er teiknaður í stage.
    FLÍSAKORT & HREYFING:
    const map = createTilemap({ tileSize: 32, rows: ["..........E.....", ".....----.......", "################"] });   // "#" solid, "-" one-way; aðrir stafir eru merki: map.find("E") → spawn-punktar
    const TILE_STYLES = { "#": { fill: "#2a3a2c", fillBottom: "#151d16", top: "#5f8f4a", edge: "#0c120d", speckle: "#3d5240" }, "-": { fill: "#5a4330", top: "#8a6a48", edge: "#2a1e14" } };
    //   litir úr litaspjaldi briefsins; top = mosi/snjór/frost/glóð eftir svæði. Kortið forteiknast í bútum (hratt); kallaðu drawTilemap bara inni í stage.world.
    const body = createBody2D(x, y, 22, 48);   // x,y = miðja undir fótum
    const pc = createPlatformerController({ speed: 260, jumpSpeed: 620, gravity: 1800, airJumps: 1 });
    const ev = pc.update(body, map, { left, right, jump, down }, dt); if (ev.jumped) sfx.play("jump"); if (ev.landed) hero.impact(1);
    //   coyote time, jump buffer, breytileg stökkhæð og drop-through (niður + stökk) eru innbyggð. Óvinir: moveAndCollide(e.body, map, dt, { gravity: 1800 }). Top-down: moveTopDown(body, map, { x, y }, dt, { speed: 200 }).
    overlaps(a, b) fyrir högg, skot og pickups (AABB úr x/y/w/h).
    ÁHRIF:
    const fx = createFx2D();
    fx.burst(x, y, { count: 18, color: ["#ffd28a", "#e0622a"], speed: 260, glow: true, shape: "spark" });   // shape: "dot" | "spark" | "square" (pixel) | "smoke"
    fx.slash(x + 20 * dir, y - 30, { radius: 46, from: -1.2, to: 1.0 });   // vopnasveifla (radíanar; speglaðu fyrir vinstri: from: Math.PI + 1.2, to: Math.PI - 1.0)
    fx.ring(x, y, { to: 140, color: "#7fb7c9" }); fx.text(x, y - 60, "12", { color: "#ffd28a" }); fx.update(dt);
    stage.camera.shake(6, 0.25); stage.camera.punch(0.05);   // hit-stop: frystu leikjatíma (dt × 0) í 0.05–0.08 s við kill/þungt högg
    const lighting = createLighting2D(stage, { darkness: 0.7, ambient: "#05070c" });
    const weather = createWeather2D(stage, "rain" | "snow" | "embers" | "spores" | "ash");
    const touch = bindTouchButtons(touchRootEl, { onAction: (name, down) => input[name] = down });  // <button data-touch="left">◀</button> …; touch.dispose() í cleanup
    drawSprite(ctx, img, x, y, { height: 40, flipX, flash, tint, tintAmount, additive }) fyrir hluti/pickups/skot; drawShadow(ctx, x, y, breidd) undir persónum.
    TEGUNDIR (veldu eftir leiknum — ekki allir leikir eru pallaleikir):
    // TOP-DOWN (Zelda / roguelite / survivors / twin-stick): engin þyngdarafl, moveTopDown + dýptarröð
    const field = createFlowField(map); field.update(player.x, player.y);          // ~5×/s; hópar elta: const d = field.dir(e.body.x, e.body.y); e.body.vx = d.x * 90; e.body.vy = d.y * 90; moveAndCollide(e.body, map, dt, { gravity: 0 })
    const path = findPath(map, from, to, { diagonal: true });                      // [] ef engin leið; fáir snjallir óvinir / turnavörn (staðfestu að leið sé enn opin)
    sortByY(drawables, d => d.y); for (const d of drawables) d.draw(ctx);         // inni í stage.world — lægri hlutir skarast yfir hærri (2.5D)
    // SHMUP / BULLET-HELL / SKOTLEIKIR: EIN kúlupöttur fyrir allt
    const bullets = createBulletPool(900);
    bullets.spawn({ x, y: y - 20, vx: 0, vy: -900, owner: "player", r: 3, color: "#ffd28a", shape: "bolt", damage: 1 });
    bullets.fire(boss.x, boss.y, bulletPatterns.ring(18, 160, t), { owner: "enemy", color: "#e0622a", r: 5 });   // aimed(from, to, speed) · spread(angle, n, arc, speed) · ring(n, speed, offset) · spiral(time, arms, speed); turn/accel fyrir sveigð skot
    bullets.update(dt, stage.view()); bullets.hit(e.x, e.y, e.r, "player", b => (e.hp -= b.damage)); bullets.hit(ship.x, ship.y, 3, "enemy", hurt); stage.world(ctx => bullets.draw(ctx));   // glóð innbyggð
    const stars = createStarfield(stage, { direction: "down" | "left", layers: 3 }); stars.update(dt, boost); stars.draw(boost);   // teikna fyrst eftir stage.begin()
    const script = createTimeline([{ at: 1, run: () => spawn("arc") }, { at: 6, run: () => spawn("boss") }]); script.update(dt);   // bylgjur, stjóramynstur, cutscenes
    // PÚSL (match-3 / renniþraut / sokoban / 2048): React state óþarfi fyrir borðið — grid + tweens í refs
    const grid = createGrid(8, 8, () => randomGem()); const layout = fitGrid(stage, 8, 8, { top: 70 });
    const p = stage.clientToScreen(e.clientX, e.clientY); const cell = layout.cellAt(p.x, p.y);   // pointerdown/pointerup → swap
    grid.swap(a, b); const m = findMatches(grid); if (!m.cells.length) grid.swap(a, b); else { m.cells.forEach(c => grid.set(c.c, c.r, null)); const { moves, holes } = collapseGrid(grid); }
    const tweens = createTweens(); tweens.to(gem, "y", target, 0.25, { ease: ease.outBounce }); tweens.update(dt); if (tweens.busy) return;   // ease.outBack/outElastic/inOutQuad …
    // 3D-ÁHRIF INNI Í 2D:
    drawMode7Sky(stage, art.far, { x: car.x, y: car.y, angle: car.angle }, { horizon: 110, turns: 1 });   // fjallasjóndeildarhringur sem snýst með myndavélinni (teiknað Á UNDAN drawMode7, sami horizon)
    const floor = drawMode7(stage, art.track, { x: car.x, y: car.y, angle: car.angle }, { horizon: 110, height: 46, fog: "#0d1b24" });   // gervi-3D gólf úr top-down mynd (kappakstur, flug, risastór völlur)
    const scenery = mode7Scatter(trackPoints, [art.tree, art.rock], { spacing: 80, offset: 90, size: [40, 80] });   // EINU sinni við uppsetningu: tré/steinar báðum megin brautar
    drawMode7Billboards(stage, floor, [...scenery, ...rivals.map(r => ({ x: r.x, y: r.y, image: art.kart, size: 26 }))]);   // strax á eftir drawMode7: raðað fjær→nær, skalað, dofnar í fjarska
    const q = floor.project(rival.x, rival.y); if (q) stage.screen(ctx => drawSprite(ctx, art.kart, q.x, q.y, { height: 40 * q.scale / 4 }));   // billboards, raðaðir eftir q.depth (fjærst fyrst)
    import * as THREE from "three"; const backdrop = createThreeBackdrop(THREE, stage, { preset: "mountains" });   // Phase 104: ALVÖRU 3D-BAKGRUNNUR á bak við 2D-spilun (lágpólý fjallahryggir með snjó, tré, haf með öldum, hellir með kristöllum og kyndli, geimur með loftsteinum og geimþoku, norðurljós). preset: "mountains" | "forest" | "ocean" | "cave" | "space" | "aurora"; view: "side" (sjálfgefið, hliðrast með stage.camera.x — sönn dýpt) eða "up" (flug ofanfrá fyrir lóðrétta shmup); speed (sjálfvirk hreyfing, runner/shmup/titilskjár), palette { sky, horizon, fog, ground, accent, glow } í litum leiksins, dim (0.18 sjálfgefið — dekkir svo spilun sé læsileg), coverage (hlutfall skjás ofan frá, mode-7: horizon). Kallaðu backdrop.draw(dt) FYRST í hverjum ramma strax á eftir stage.begin() (í stað drawSkyGradient/drawParallax-himins), svo tilemap/sprites ofan á; backdrop.dispose() í cleanup. Lágorkutæki: minni upplausn + annar hver rammi sjálfkrafa; án WebGL kemur litastigull. HVENÆR: málaður AI-bakgrunnur (art.far úr asset-pipeline) er oftast ríkari en lágpólý 3D — notaðu 3D-bakgrunninn þegar DÝPT/HREYFING skiptir máli (flug ofanfrá í shmup, runner sem líður hjá, titilskjár, geimur, norðurljós sem hreyfast) eða þegar engin máluð far-mynd er til; má líka setja 3D undir málað mid-lag (art.mid ofan á).
    import * as THREE from "three"; const layer3d = createThreeLayer(THREE, { width: 320, height: 320 });   // lifandi 3D-líkan sem sprite (stjóri, skip, mynt, teningur, 3D-titill)
    layer3d.scene.add(model); model.rotation.y += dt; layer3d.render(); stage.world(ctx => layer3d.draw(ctx, boss.x, boss.y, { width: 220, anchorY: 1 }));   // GLB: new GLTFLoader().load(MODEL_URL, g => layer3d.scene.add(g.scene)); layer3d.dispose() í cleanup
    drawTilemap(ctx, map, stage, { "#": { fill: "#1f2a1d", fillBottom: "#111810", texture: art.bark, textureScale: 0.5, depthShade: 0.55, cap: art.mossCap, capHeight: 46, capOffset: -20 } });   // flísalögð áferð + samfelld brúnaræma (3D-teiknuð) í stað flatra lita
    // Litaflísar án texture fá sjálfkrafa steináferð + mjúkan skáskurð á berum brúnum (procedural: false = flatur litur). Brúður (atlas OG procedural) fá útlínu sjálfgefið. drawMode7 eftir drawMode7Sky blandar sjóndeildarhring í neðsta lit himinsins.
    drawLightRays(stage, { color: "#a8e6b8", alpha: 0.1, time, count: 5 });   // mjúkir ljósgeislar gegnum laufþak (eftir parallax, á undan heiminum)
    stage.world(ctx => drawGroundMist(ctx, stage, { y: floorY, color: "#8fc7a0", alpha: 0.4, time }));   // lágt mistur sem liggur á gólfinu
    drawPropLayer(stage, [{ image: art.rootArch, x: 600, y: groundY + 120, height: 180 }], { factor: 1.5, tint: "#040604", tintAmount: 0.8 });   // dökkar forgrunnsskuggamyndir fyrir dýpt — aðeins við neðri brún, aldrei yfir leiklínunni
    puppet.draw(ctx, hero.x, hero.y, { rim: "#52d273", rimAlpha: 0.5 });   // rim-glóð á atlas-brúðum svo persónur skeri sig frá bakgrunni
    if (stage.lowPower) { /* sími/veik tæki: createStage2D velur sjálfkrafa DPR 1 og ódýra rim-glóð — slepptu ctx.shadowBlur og ctx.filter í hverjum ramma, færri agnir/geislar, stærri aðdráttur */ }   // farsímar verða að ná ≥30 fps
    // Phase 102: createStage2D aðlagar upplausn sjálfkrafa (adaptive, sjálfgefið á): fari leikur undir ~45 fps lækkar innri upplausn í þrepum (stage.renderScale, minnst 0.6) og stage.lowPower verður true — LESTU stage.lowPower í HVERJUM ramma, ekki einu sinni við ræsingu. Canvas VERÐUR að hafa CSS-stærð (width/height 100%).
    drawParallax(stage, img, { factor: 0.3, mirror: true });   // speglaðar flísar = engin samskeyti; feather mýkir efri brún lágra laga
    drawParallaxV(stage, bgImg, { scroll: t * 60, factor: 0.5 });   // lóðréttur samfelldur bakgrunnur fyrir lóðrétt shmup/runner
    const ins = hudInsets(stage, [hudEl, touchEl]); const g = fitGrid(stage, 8, 8, { avoid: [hudEl, touchEl] });   // borð/leiksvæði lendir aldrei undir HUD eða snertihnöppum
    drawMode7(stage, track, cam, { horizonBlend: 0.08, horizonColor: "#2a3550" });   // mjúk móða við sjóndeildarhring
    puppet.draw(ctx, x, y, { outline: "#0b0e14", outlineAlpha: 0.8 });   // atlas-brúður fá sjálfgefna dökka útlínu svo þær skera sig frá bakgrunni; outline: false slekkur
    // Dýpt án 3D: 3–4 drawParallax-lög + forgrunnslag (factor 1.2) + drawFog + createLighting2D + skuggar = 2.5D.
- 2D-REGLUR: stage.begin() … stage.end() EINU sinni á ramma; myndir hlaðnar EINU sinni; engin hlutasköpun í heitu lykkjunni (nema agnir í fx); stage.dispose() í cleanup. Snertistýring (landscape farsími): HTML-hnappar með data-touch="left|right|jump|attack|…" í einum gámi + bindTouchButtons(rootEl, { onAction: (name, down) => … }) úr "@amplify/game/2d" (fylgir hverjum fingri, heldur inni gegnum iOS/Android bendingar, leyfir að renna þumli milli ◀ ▶, multi-touch); ALDREI onPointerDown/setPointerCapture á haldhnappa; hnappar ≥ 1.5rem frá skjábrún (iOS bakk-bending). SNERTIHNAPPAR SKULU SJÁST VEL: aðalaðgerð (skjóta/hoppa/ráðast) ≥ 88px, fyllt með áherslulit leiksins og STÆRSTI hnappur á skjánum (hægra megin, innan þumalsvæðis); stefnu-/aukahnappar ≥ 56px með ≥ 2px ramma og ≥ 80% ógegnsæjum bakgrunni (aldrei næstum gegnsæir hringir); lítil leiðbeining („Hold FIRE to shoot“) fyrstu ~8 sekúndurnar. Mús/lyklaborð áfram eins. Hljóð/tónlist, bylgjur, stats, style-meter og boss-fasar koma áfram úr "@amplify/game".
`;
export const GAME_RUNTIME_ADDENDUM = `${GAME_RUNTIME_CORE}${GAME_RUNTIME_3D}`;
/** The runtime addendum for the game's engine. */
export function gameRuntimeAddendum(dimension: "2d" | "3d" = "3d") {
  return dimension === "2d" ? `${GAME_RUNTIME_CORE}${GAME_RUNTIME_2D}` : GAME_RUNTIME_ADDENDUM;
}
/** Quality rules for playable games, added to the create/edit user prompt in game mode. */
export const GAME_RULES = `
LEIKJAREGLUR (þetta er spilandi leikur, EKKI vefsíða með síðum):
- Byggðu EINN fullspilæanlegan leik — ekki margar síður. Valmynd, leiðbeiningar og stiga töflur eru hlutir inni í leiknum, ekki aðrar slóðir.
- Stöðuvél með useState: "menu" | "playing" | "over". Menu-skjár: titill leiksins, einar línur leiðbeiningar og „Byrja“-hnappur (sem kallar sfx.unlock()). Menu- og game-over-skjáir VERÐA að passa á landscape-síma (844×390) án skruns: titilletur með clamp(…, vw/dvh, …), þjappað útlit undir @media (max-height: 500px), og Start-hnappurinn alltaf sýnilegur. Game-over-skjár: stig, besta útkoma og „Spila aftur“-hnappur sem endurstillir allt.
- Öll leikjastaða (staðsetningar, hraði, stig, árekstrar) býr í useRef og er uppfærð í useGameLoop — ALDREI setState fyrir hvern ramma. React state er bara fyrir menu/HUD (stig, líf, best).
- Stýring: lyklaborð (örvar/Space eða WASD) OG snerti/mús. Sýndu on-screen stýringu (t.d. „Ýttu til að hoppa“ svæði eða vinstri/hægri takkar) á farsímum. Leikurinn verður að vera spilæanlegur án lyklaborðs.
- Afköst: endurnýttu geometriur/efni (engin new í lykkjunni); endurteknir hlutir sem scatterInstances; hreinsaðu upp (kit.dispose() + dispose á geometriu/efni) þegar component unmount-ar. Pixel ratio og gæðastig sér createRenderKit um — EKKI setPixelRatio sjálf/ur.
- three.js: búðu til Scene/Camera einu sinni í useEffect með canvas-ref og síðan createRenderKit (sjá GRAFÍKKJARNI); veldu preset sem passar stemmningu leiksins og notaðu litaspil HÖNNUNARSKILLS í efnum/HUD. 2D leikir mega nota eitt <canvas> með 2D-context í staðinn.
- Hljóð: sfx.play() við atburði (stökk, stig, árekstur, tap) — en aldrei fyrr en notandinn hefur ýtt.
- MÁL: Allur texti INNI Í leiknum (valmyndir, HUD, stig, leiðbeiningar, game over, hnappar) er á ENSKU — leikmenn búast við ensku umhverfi, líka á íslenskum markaði. Þetta yfirskrifar MARKTUNGUMÁL-regluna fyrir leikjaefnið sjálft.
`;

/** Phase 79: the same rules for 2D games (Canvas 2D instead of three.js). */
/** Game-feel pass (research 2026-10: Swink, Vlambeer, Celeste forgiveness, GDC juice talks). Defaults are starting points to tune per game. */
export const GAME_FEEL_2D = `
TILFINNING OG FÁGUN (SKYLDA — leikurinn á að líða eins og útgefinn indie-leikur, ekki prótótýpa):
- Svörun: inntak hefur sjáanleg viðbrögð innan 100 ms (hreyfing, hljóð eða litabreyting). Engin aðgerð má vera "þögul".
- Högg: hit-stop 60–80 ms á stóru höggi (frystu hreyfingu, ekki hljóð/agnir), hvítur flash 1–2 rammar á þeim sem er laminn, knockback 2–6 px á 100–200 ms.
- Skjálfti: trauma-líkan (trauma 0–1, +0,2 lítið högg / +0,4 stórt, rýrnar 0,5/s, skjálfti = trauma² × 8–16 px). Aldrei stöðugur skjálfti og virða prefers-reduced-motion.
- Squash & stretch á lendingu, hoppi, pickup og UI-hnöppum: rúmmálsvarðveitt, 200–400 ms, easing ease-out-back (cubic-bezier(0.34,1.56,0.64,1)).
- Agnir: 8–24 á atburð, 300–700 ms, úr pool (engin úthlutun á ramma), litir úr palettu leiksins. Fljótandi stigatölur: poppa 1,3→1, rísa 30–60 px, 600–900 ms.
- Fyrirgefning (ef leikurinn hefur pall/stökk/tímasetningu): coyote time 80–120 ms, input buffer 100–150 ms, breytileg stökkhæð, hornleiðrétting 2–6 px.
- Hljóð: 2–3 lög á stóra atburði, ±4–8 % pitch-breytileiki, aldrei sama sample tvisvar í röð, tónlist ~-20 LUFS og SFX hærri. AudioContext opnast á fyrsta snertingu/smell.
- Fyrstu 30 sekúndur: spilanlegt innan 3 s frá Play, kenndu stjórn með leik (ekki textavegg), fyrsti sigur/stig innan 30 s, erfiðleiki hækkar í bylgjum með hvíld á milli.
- Skjáskipti: allar breytingar á skjá/valmynd með 150–300 ms fade eða slide; ekkert harðklippt.
- Sími: snertiflötur ≥ 44×44 px með 12 px bili, virða safe-area (env(safe-area-inset-*)), navigator.vibrate(10–30) á högg þar sem það er til, 60 fps markmið með pool og engu shadowBlur/ctx.filter.
- Forðastu "ódýrt útlit": flatir litir án dýptar, hlutir sem hreyfast án easing (línuleg hreyfing), engin viðbrögð við pickup, UI sem poppar inn án tween, sama hljóð á öllu.
`;

export const GAME_RULES_2D = `
LEIKJAREGLUR (þetta er spilandi leikur, EKKI vefsíða með síðum):
- LÆSILEIKI (Phase 104, SKYLDA): (1) Brautin/leiðin sem leikmaður á að fylgja er LJÓSARI eða með meiri birtuskil en umhverfið (vegur ljósari en gras/sandur, pallar með ljósri brún/cap, gangur í dýflissu ljósari en veggir). (2) Leikmaðurinn er ALLTAF skýrasti hluturinn á skjánum: útlína/rim-ljós, mettaðri litur og ljósari en bakgrunnurinn — bakgrunnur (parallax/createThreeBackdrop) er dempaður (dim/fog) og minna mettaður en spilunarlagið. (3) Kappakstur: brautin hefur veggi/kanta með árekstri (bíllinn skoppar til baka eða hægist verulega utan brautar) — bíllinn getur aldrei keyrt út í tómið. (4) Óvinir og hættur hafa annan lit en leikmaður og safngripir; skot óvina eru björt og glóandi. (5) HUD er alltaf læsilegt: dökkt hálfgegnsætt spjald eða skuggi undir texta, aldrei hvítur texti beint á ljósan himin.
- BYRJUNARHNAPPUR (Phase 115, SKYLDA): aðalhnappurinn sem hefur leik (titilskjár) SKAL vera raunverulegur <button data-start> með onClick (virkar líka við snertingu); sami data-start á "Play again"-hnapp game-over-skjás. Enter/Space mega líka hefja leik. Sjálfvirki spilunarbottinn smellir á [data-start] — án hans getur leikurinn fallið á QA.
- BYRJUN MÁ ALDREI BÍÐA (Phase 115): start()-fallið SKAL setja leikstöðu í "playing" strax og skilyrðislaust — ekkert "if (!audio) return", engin bið eftir myndum, hljóði eða AudioContext á undan. Opnaðu hljóð (unlock) EFTIR að staðan er sett; vantandi myndir teiknast með varaformum.
- ENDURRÆSING EINGÖNGU Á runId (Phase 115): useEffect sem núllstillir leik (staða, stig, leikmaður) má AÐEINS hafa [runId] (og stöðugar refs) í deps — ALDREI inline object/fall-props eins og callbacks={{ onHud, onOver }} eða hudRef-gildi, því HUD-uppfærsla endurteiknar App og endurræsir leikinn í sífellu (leikmaður „frýs“ á upphafsstað, stig haldast 0). Geymdu callbacks í ref: const cb = useRef(callbacks); cb.current = callbacks.
- SLEMBITALA: notaðu gameRandom() (og gameRandom.int(n) / gameRandom.pick(arr)) úr "@amplify/game/2d" í stað Math.random() fyrir spawn, drop og stokkun — prófunarvélin fastsetur fræið svo hægt sé að endurspila galla.
- SPILUNARMÆLING (Phase 113, SKYLDA): kallaðu á qaReport({ state, score, player: { x, y }, alive, onPath }) úr "@amplify/game/2d" EINU SINNI Í HVERJUM RAMMA (í game-loop, líka á menu/over-skjá með state: "menu"/"over"). state er "menu" | "playing" | "paused" | "over" | "won"; player er staða leikmanns í heimshnitum (fyrir match3/þrautir: slepptu player); onPath = er leikmaðurinn á brautinni/veginum/leikvellinum (racer: á malbiki innan kanta; top-down: innan gangfærs svæðis; annars slepptu). Sjálfvirki spilunarbottinn heldur inni örvum/WASD og fellir smíðina ef leikmaðurinn hreyfist ekki eða er utan brautar >35% tímans; hann lætur laga leikinn ef leikurinn endar innan 8 s eða stig hækka aldrei. Dæmi: qaReport({ state: phase, score, player: { x: P.x, y: P.y }, alive: P.hp > 0, onPath: track.isOnRoad(P.x, P.y) });
- If the brief says "3D", "third-person" or "camera orbit" but the look is 2D: translate it to a 2D side view (mouse aims attacks/casts toward the cursor, Space jumps, Shift dodges) — or a 2D top-down view when the brief is an arena, dungeon, twin-stick or survivors game; racing/flying becomes mode-7 (drawMode7). Real 3D objects may appear inside the 2D scene via createThreeLayer. Keep every enemy, boss phase, ability, rune and HUD element from the brief.
- Byggðu EINN fullspilæanlegan leik — ekki margar síður. Valmynd, leiðbeiningar og stiga töflur eru hlutir inni í leiknum, ekki aðrar slóðir.
- Stöðuvél með useState: "menu" | "playing" | "over". Menu-skjár: titill leiksins, einar línur leiðbeiningar og „Byrja“-hnappur (sem kallar sfx.unlock()). Menu- og game-over-skjáir VERÐA að passa á landscape-síma (844×390) án skruns: titilletur með clamp(…, vw/dvh, …), þjappað útlit undir @media (max-height: 500px), og Start-hnappurinn alltaf sýnilegur. Game-over-skjár: stig, besta útkoma og „Spila aftur“-hnappur sem endurstillir allt.
- Öll leikjastaða (staðsetningar, hraði, stig, árekstrar) býr í useRef og er uppfærð í useGameLoop — ALDREI setState fyrir hvern ramma. React state er bara fyrir menu/HUD (stig, líf, best).
- Stýring: lyklaborð (örvar/Space eða WASD) OG snerti/mús. Sýndu on-screen stýringu (t.d. „Ýttu til að hoppa“ svæði eða vinstri/hægri takkar) á farsímum. Leikurinn verður að vera spilæanlegur án lyklaborðs.
- Afköst: myndir hlaðnar einu sinni, engin hlutasköpun í heitu lykkjunni, stage.dispose() þegar component unmount-ar. DPR og resize sér createStage2D um.
- 2D: EITT <canvas> og createStage2D úr "@amplify/game/2d" (sjá 2D-GRAFÍKKJARNI); persónur eru createPuppet-brúður úr sprite-myndum Visual Kit, heimurinn tilemap + parallax-lög + 2D-lýsing; litaspjald briefsins í flísum, ljósum og HUD. Veldu TEGUNDAR-tólin sem passa (top-down: moveTopDown + createFlowField + sortByY; shmup: createBulletPool + bulletPatterns + createStarfield; púsl: createGrid + fitGrid + findMatches + createTweens; kappakstur: drawMode7).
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

/** Phase 79: the quality bar for 2D games. */
export const GAME_QUALITY_CHECKLIST_2D = `
GÆÐAYFIRLIT (2D) — metið leikinn gegn þessu og bætið því sem fer undir stigin:
1. List: allar sprite-myndir Visual Kit notaðar (createPuppet fyrir persónur, drawParallax fyrir far/mid); engin persóna er bara kassi þegar mynd er til.
2. Dýpt: 3+ lög (himinn/far, mid, flísaheimur, forgrunnsþoka eða veður) + drawVignette; dimmir heimar fá createLighting2D með ljósgjöfum.
3. Tilfinning: coyote/jump buffer (createPlatformerController), squash við lendingu, hit-flash, fx.burst + fx.slash við högg, camera.shake + hit-stop við kill.
4. Óvinir: 3+ tegundir með ólíkri hegðun (eltir, stökkvari, skotmaður/kastari), boss með sýnilegum fösum.
5. HUD: líf (drawBar með ghost), stig/combo, bylgja/borð, skýr ENSK texti.
6. Flæði: hækkandi erfiðleikar, hlé á milli bylgja/borða, game over → spila aftur.
7. Afköst: stage.begin/end einu sinni á ramma, engin hlutasköpun í heitu lykkjunni, myndir hlaðnar einu sinni.
Farið hverju staki fram og bætið kóðanum þar sem stigið næst ekki — án þess að brjóta compile-samninginn.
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

/**
 * Phase 92: every game keeps a persistent, public leaderboard — also when the architect planned its own
 * entities (FÚÞARK had runes/enemies/runs and silently lost "leikstig", so its Valhöll never saved).
 */
export function withGameLeaderboard<T extends { id: string }>(entities: T[]): T[] {
  if (entities.some(entity => entity.id === GAME_LEADERBOARD_ENTITY.id) || entities.length >= 30) return entities;
  const board = { ...GAME_LEADERBOARD_ENTITY, access: "public", fields: GAME_LEADERBOARD_ENTITY.fields.map(field => ({ ...field })) };
  return [...entities, board as unknown as T];
}
/** Prompt block describing how a game uses its leaderboard entity (submit + list from @amplify/sdk). */
export function leaderboardRules(entityId: string, playerField: string, scoreField: string) {
  return `
STIGATAFLA (gagnalíkan „${entityId}“ — varanleg, sameiginleg):
- Við game over: biðdu leikmanninn um nafn eða upphengi (stuttur textareitur) og vistaðu með \`await submit("${entityId}", { ${playerField}: nafn, ${scoreField}: stig })\` — \`import { submit, list } from "@amplify/sdk"\`. Sýndu hleðslustöðu, staðfestingu og villuboð á ensku (allur leikjatexti er enskur). Leyfðu líka að sleppa („Skip“).
- Á menu- og game-over-skjám: sæktu töfluna með \`const result = await list("${entityId}")\` inni í useEffect (ALDREI í leikjalykkjunni). \`result.ok === true\` → \`result.entries\` er fylki af \`{ data, createdAt }\`; raðaðu í lækkandi röð eftir \`Number(data.${scoreField})\` og sýndu topp 5–10 með \`data.${playerField}\`. Ef \`result.ok\` er false eða listinn tómur: sýndu vingjarnlegan tóman texta á ensku (t.d. „No scores yet — be the first!“). Stigataflan má ALDREI brjóta leikinn.
- Birtu bestu útkomu leikmannsins (useBestScore) við hlið heildarlistans.
- „Mín stig“ milli heimsókna án innskráningar: \`const me = await device.id()\` (\`import { device } from "@amplify/sdk"\`) gefur nafnlaust, stöðugt auðkenni fyrir þennan vafra og þetta app. Ef gagnalíkanið hefur auka textareit fyrir það má vista það með færslunni og sía á það með \`data.list(entityId, { where: { reitur: me }, sort: "-stig" })\`. Aldrei sýna auðkennið í viðmótinu.
`;
}

/**
 * Phase 106 — Telegram Mini App rules for every game prompt. Every published game also runs in
 * Telegram (t.me/Amplifygamebot → /tg/<slug>); outside Telegram the API degrades to no-ops.
 */
export const TELEGRAM_GAME_RULES = `
TELEGRAM (allir leikir keyra líka sem Telegram Mini App — öll leikjaUI á ensku):
- \`import { telegram } from "@amplify/sdk"\`. \`await telegram.ready()\` í useEffect á titilskjá; \`telegram.available()\` er true AÐEINS inni í Telegram. Utan Telegram má ALDREI sýna Stars-búð eða Telegram-hnappa.
- Snerting: \`telegram.haptic("light")\` við hopp/skot/val, \`"success"\` við sigur eða level-up, \`"error"\` við tap/skaða (aldrei í hverjum ramma; hámark nokkrum sinnum á sekúndu).
- Deiling (vöxtur, Phase 110): á game-over-skjá, ef available(): áberandi hnappur „Challenge friends“ → \`await telegram.share(\`I scored \${score} in <Game>. Can you beat it?\`, { score })\` (sendir myndspjald með „Beat this score“-hnappi og tilvísun; skilar true ef sent). Annar hnappur „Post to story“ → \`telegram.story(\`I scored \${score} in <Game>!\`)\`.
- Áskorun: \`const c = telegram.challenge()\` eftir ready(); ef c er ekki null sýndu „Beat \${c.score}“ á titilskjá og í HUD, og á game-over „You beat your friend!“ (haptic "success") eða „\${c.score - score} short — try again“.
- Vefstigatafla: á game-over (EINU SINNI á hverja umferð, alltaf, líka utan Telegram) kallaðu \`submitScore(score)\` (import { submitScore } from "@amplify/game") með lokastigunum (heiltala >= 1; hærra stig = betra). Það sendir stigið nafnlaust á stigatöflu leiksins á amplify.is (og „Daily challenge“ í MCP); það þarf ekkert viðmót og kallið er hljóðlaust utan útgáfu. Ef lægra er betra (tími) sendu t.d. \`Math.max(1, 100000 - ms)\`.
- Spjallkeppni (Phase 111): á game-over, ef available(): \`const b = await telegram.submitChatScore(score)\` EINU SINNI á hverja umferð; ef \`b.inChat\` sýndu lítið „This chat“-spjald með topp 5 (\`b.entries[i].name/score/me\`, „You“ fyrir me), \`b.players\` og ef \`b.passed.length\` „You passed \${b.passed.join(", ")}!“ (haptic "success"). Ef inChat er false: sýndu ekkert. \`telegram.chatBoard()\` les töfluna án þess að senda stig (t.d. á titilskjá).
- Auglýsingar (valkvætt, ókeypis tekjur): AÐEINS ef \`telegram.adsAvailable()\` → hnappur „Watch ad to continue“ á game-over (eitt continue á hverja umferð) eða „Watch ad: 2× coins“; \`const r = await telegram.rewardedAd()\`; veittu umbun EINGÖNGU ef \`r === "rewarded"\`. Aldrei sjálfvirkar auglýsingar, aldrei í miðri spilun.
- Heimaskjár: eftir 2. lokna umferð, einu sinni (localStorage-flagg), lítill hnappur „Add to home screen“ → \`telegram.addToHomeScreen()\`.
- Kaup (AÐEINS ef notandinn biður um kaup, búð, „Stars“, aukalíf, skins eða monetization): skrifaðu skrána \`src/shop.json\` (eina leyfða JSON-skráin; ekki importa hana): \`{"items":[{"id":"extra-life","title":"Extra Life","description":"Continue from where you fell.","stars":15,"consumable":true},{"id":"golden-skin","title":"Golden Skin","description":"A shiny gold look for your hero.","stars":50,"consumable":false}]}\` (id: a-z0-9-, title ≤ 32, description ≤ 255, stars 1–10000; verð er AÐEINS lesið úr shop.json á þjóninum).
- Kaupflæði: \`const r = await telegram.buy("extra-life")\`; veittu hlutinn EINGÖNGU ef \`r.status === "paid"\` (eða \`"owned"\` fyrir consumable:false). \`"cancelled"\` → engin villa, bara loka; \`"pending"\` → „Payment is being confirmed“; \`"failed"\` → stutt villa. Sýndu „Processing…“ á meðan og frystu leikinn (ekki leikjalykkju-kall).
- Endurheimt: \`const owned = await telegram.owned()\` á titilskjá → virkjaðu consumable:false-hluti sem leikmaðurinn á (\`owned["golden-skin"] > 0\`).
- Verð í búð: sýndu „⭐ 15“ (Stars), aldrei krónur eða dollara. Leikurinn verður að vera fullspilanlegur án kaupa (engin pay-to-win veggir).
`;
