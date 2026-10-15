/**
 * Phase 43 — game genre engine. When a game idea matches a known genre the create prompt gets
 * battle-tested mechanics guidance (camera, controls, core loop, difficulty ramp) so the first
 * generated version already plays well.
 */

export type GameGenreId = "topdown" | "space" | "runner" | "platformer" | "puzzle" | "racing" | "defense" | "fps";

export type GameGenre = {
  id: GameGenreId;
  label: string;
  match: RegExp;
  /** Icelandic mechanics guidance appended to the create prompt when the genre is detected. */
  guidance: string;
  /** Phase 90: guidance for the 2D look (Canvas 2D runtime "@amplify/game/2d"); falls back to `guidance`. */
  guidance2d?: string;
};

export const GAME_GENRES: GameGenre[] = [
  {
    id: "topdown",
    label: "Top-down hasarleikur",
    match: /top[- ]?down|ofan ?fr[áa]|zelda|rogue[- ]?(like|lite)|dungeon|dýflis|twin[- ]?stick|survivors?|bullet[- ]?heaven|\barpg\b|action rpg/i,
    guidance: `TEGUND — TOP-DOWN HASARLEIKUR:
- Myndavél ofan frá og örlítið á ská; leikmaður í miðju, heimurinn herbergi/svæði með veggjum.
- WASD hreyfir, músin miðar, smellur ræðst á; dash með stuttum ódauðleika; óvinir elta og umkringja.`,
    guidance2d: `TEGUND — 2D TOP-DOWN HASARLEIKUR (Zelda / roguelite / survivors, Canvas 2D):
- Heimur: createTilemap ofan frá (veggir "#", gólf ".", merki fyrir spawn/kistur/hurðir); drawTilemap fyrir gólf og veggi; herbergi tengd með hurðum eða eitt stórt kort með stage.camera.follow + bounds.
- Hreyfing: moveTopDown(body, map, { x, y }, dt, { speed }) — x/y úr WASD/örvum eða sýndarstýripinna á farsíma; dash (Shift/Space) með i-frames og fx-slóð.
- Árás: músin miðar (stage.screenToWorld) — sveifla (fx.slash í átt að mús) og/eða skot úr createBulletPool; knockback á óvini.
- Óvinir: hópar elta með createFlowField(map) (field.update(player.x, player.y) ~5×/s, e.vx = dir.x × speed); fáir snjallir með findPath; aðskilnaður (separation) svo þeir hrúgist ekki; skyttur með bulletPatterns.
- Dýpt (2.5D): sortByY(allir hlutir, e => e.body.y) áður en teiknað er svo lægri hlutir skarist yfir hærri; mjúkir skuggar undir persónum; háir hlutir (tré, súlur) teiknaðir hærri en reitur þeirra; createLighting2D í dýflissum (blys, galdrar); createWeather2D úti.
- Persónur: createPuppet úr sprite-myndum (facing eftir x-átt músar), eða atlas með hreyfirömmum.
- Framvinda: bylgjur/herbergi með createTimeline, XP-gimsteinar og val á 1 af 3 uppfærslum við level-up (survivors) eða lyklar/kistur (Zelda); stjóri með fösum; HUD: líf, XP-bar, tími/bylgja.`,
  },
  {
    id: "space",
    label: "Geimskotaleikur",
    match: /geim|space|aster[oó]|loftste|stjörn|stjarn|rakett|skip|alien|geimver|ufó/i,
    guidance: `TEGUND — GEIMSKOTALEIKUR:
- Myndavél: 3D með PerspectiveCamera; skipið neðst/miðju, heimurinn streymir áfram (fixed starfield + hindranir sem koma að).
- Stýring: örvar/WASD færa skipið í plani, Space eða snertihnappur skýtur. Skot hafa hraða, líftíma og hámarksfjölda í einu.
- Lykkja: hindranir (asteróídar) myndast með tíðni sem hækkar; safna-hlutir gefa stig; árekstur = líf. Eðlisfræði: einföld fernings/kúlu-áreksturspróf (AABB eða fjarlægð), engin physics-vél.
- Erfiðleikar: hraði og tíðni skalast með stigum; sýndu hækkunartilfinningu (t.d. „Flýtir!“).`,
    guidance2d: `TEGUND — 2D SHMUP (geimskotaleikur, Canvas 2D):
- Lóðrétt (skip neðst, óvinir að ofan; createStarfield(stage, { direction: "down" })) EÐA lárétt („horizontal“/„side“ í lýsingu → direction: "left", skip vinstra megin).
- Skot: EIN createBulletPool(900) fyrir öll skot (owner "player" | "enemy"); bullets.update(dt, stage.view()); bullets.hit(e.x, e.y, e.r, "player", b => damage(e, b.damage)); bullets.hit(ship.x, ship.y, 3, "enemy", hurtPlayer) — lítill hitbox (3–4 px) sýndur sem glóandi punktur þegar Shift (focus/hægt) er haldið.
- Óvinamynstur: bulletPatterns.aimed / spread / ring / spiral; bylgjur skrifaðar með createTimeline([{ at: 1.5, run: () => spawnWave("v-formation") }, ...]); óvinir fljúga eftir ferlum (sin-bylgja, sveigja inn og út), ekki beint niður.
- Stjóri: 2–3 fasar með stærri mynstrum; HP-bar efst; skjár hreinsast af kúlum við fasaskipti (bullets.clear("enemy") + fx.ring).
- Power-ups: vopnastig 1–5 (fleiri/breiðari skot), sprengja (hreinsar kúlur, stutt ódauðleiki), stigamargfaldari.
- 3D-dýpt: skipið og stjórinn mega vera createThreeLayer-líkön (GLB úr eignasafni) teiknuð sem sprite með smá halla (roll) í beygjum; annars sprite með glow.
- Áhrif: fx.burst við sprengingar, stage.camera.shake, createLighting2D-ljós við skot/sprengingar, glóð á kúlum (innbyggð).`,
  },
  {
    id: "runner",
    label: "Endless runner",
    match: /runner|endless|hlau|hlóp|hopp(ur|a|i)?\b|flappy|dínó/i,
    guidance: `TEGUND — ENDLESS RUNNER:
- Heimurinn hreyfist á að leikmanninum (sem stendur nærri vinstri); hraðinn hækkar stöðugt.
- Stýring: Space/ör upp eða snerting = hopp (með þyngdarhöggi); hugsanlega „sveim“ fyrir flappy-stíl.
- Lykkja: hindranir myndast í hólfum sem alltaf eru klárlegri; stig = fjarlægð/tími + aukastig fyrir safnhluti.
- Aðeins ETT líf eða þrjú — game-over við árekstur, endurræsa með einum smelli/snarli.`,
    guidance2d: `TEGUND — 2D RUNNER (Canvas 2D):
- Hliðarsýn; leikmaður nærri vinstri, heimurinn (tilemap-bútar eða hindranir) rennur að; drawParallax 3–4 lög (factor 0.05 → 0.6) fyrir dýpt.
- Stökk með createPlatformerController (coyote + jump buffer innbyggt); renna/beygja sig = niður.
- Bútar (chunks) myndaðir af handahófi úr 6–10 handsmíðuðum mynstrum sem verða erfiðari; hraði hækkar jafnt.
- Safnhlutir með createTweens-pop, stig = fjarlægð + safn; game over með einni snertingu til að byrja aftur.`,
  },
  {
    id: "platformer",
    label: "Pallaleikur",
    match: /platform|pall(a|ur|ar)|mario|stökkv|hell/i,
    guidance: `TEGUND — PALLALEIKUR:
- 2D eða 2.5D: þyngdarafl, stökk með Space/upp-ör, hliðarhreyfing með örvum; snertistýring: vinstri/hægri + hopp.
- Heimurinn er breiðari en skjárinn — myndavélin fylgir leikmanninum mjúkt (lerp).
- Pollar, mynt/safnhlutir, óvinir sem ganga fram og til baka; fall út fyrir = líf.
- Haltu heiminum litlum (3–5 skjáir) og fullkláruðum: byrjun → safna → markfáni sem klárar borðið.`,
    guidance2d: `TEGUND — 2D PALLALEIKUR (Canvas 2D):
- createTilemap + createPlatformerController + createPuppet; myndavél stage.camera.follow með lookAhead; 3–5 skjáir á borð.
- Óvinir: patrol (snúa við á brún/vegg), stökkvarar, skyttur (bulletPatterns.aimed með createBulletPool).
- Dýpt: drawParallax lög + drawFog + createLighting2D í hellum; forgrunnslag (factor 1.2) yfir leikmanni gefur 2.5D-tilfinningu.`,
  },
  {
    id: "puzzle",
    label: "Púsl/minni",
    match: /púsl|pussp|puzzle|minni|memory|orð|mynstur|tetris|sudoku|par/i,
    guidance: `TEGUND — PÚSL/MINNI:
- Engin hreyfilykkja nauðsynleg fyrir borðið sjálft — notaðu React state fyrir borðstöðu; useGameLoop aðeins fyrir teljara/tíma.
- Skýr markmiðsregla (para, raða, hreinsa); smelli/snerti velur reiti; sjáanlegt feedback við rétt/röng val (litur, hreyfing, sfx).
- Stig: færri tilvik eða styttri tími = fleiri stig; sýndu framgang („3 af 8 pörum“).
- Alltaf „Nýr leikur“-hnappur og skýr sigur-skár.`,
    guidance2d: `TEGUND — 2D PÚSL (Canvas 2D, match-3 / renniþraut / sokoban / 2048 / minni):
- Borð = createGrid(cols, rows, fill); útlit = fitGrid(stage, cols, rows) → layout.center(c, r) teiknar reiti, layout.cellAt(stage.clientToScreen(e.clientX, e.clientY)) les smelli/snertingu. Styður bæði smell-smell og draga (swipe) á farsíma.
- Match-3: swap → findMatches(grid) → ef engin run, swap til baka (createTweens); annars fjarlægja reiti (fx.burst í lit reitsins + stig × keðja), collapseGrid(grid) → fall-tweens (ease.outBounce) → fylla holes → endurtaka findMatches (keðjur/cascade) þar til stöðugt.
- Hreyfing: ALLAR breytingar sjáanlegar með createTweens (swap 0.15 s, fall 0.25 s, pop ease.outBack); inntak lokað meðan tweens.busy.
- Reitir: fallegir gimsteinar/rúnir teiknaðir með gradient + highlight + skugga (ekki flatir ferningar), eða sprite-myndir úr Visual Kit.
- Markmið og framgangur: hreyfingar eða tími takmarkaður, markmið („Clear 30 blue runes“), stjörnur 1–3, borð 1..N með hækkandi erfiðleika; „Restart“ og „Next level“.
- 3D-snerting: valinn reitur lyftist (scale 1.1 + skuggi), createThreeLayer fyrir 3D-tening/verðlaunagrip á sigurskjá ef það passar.`,
  },
  {
    id: "racing",
    label: "Kappakstur",
    match: /kappakst|racer|racing|bíl|bíla|akstur|braut/i,
    guidance: `TEGUND — KAPPAKSTUR:
- Braut sem streymir niður/áfram; bíllinn stýrist vinstri/hægri (örvar/A-D, snerti: halla eða takkar).
- Hraði eykst með fjarlægð; umferðarhindranir; út af braut = hægja eða líf.
- Stig: fjarlægð + tímaaukar á viðvarðamörkum; sýndu hraðamæli í HUD.`,
    guidance2d: `TEGUND — 2D KAPPAKSTUR (Canvas 2D):
- Gervi-3D (mode-7) sjálfgefið: drawMode7(stage, art.track, cam, { horizon, height: 40–60, fog }) þar sem art.track er top-down mynd af brautinni (eða procedural canvas sem teiknar brautina); cam = { x, y, angle } fylgir bílnum aftan frá.
- Dýpt og umhverfi (SKYLDA): drawMode7Sky(stage, art.far, cam, { horizon }) á undan gólfinu (fjöll/borg sem snýst með beygjum); trackPoints = miðlína brautar (sama og AI-bílar elta); scenery = mode7Scatter(trackPoints, [art.tree, art.rock, art.sign], { spacing: 70–110, offset: brautarbreidd/2 + 30 }) EINU sinni; svo drawMode7Billboards(stage, floor, [...scenery, ...keppinautar, ...pickups]) á hverjum ramma. Án umhverfis lítur brautin út eins og flatt teppi.
- Bíll leikmanns teiknaður sem sprite neðst í miðju; keppinautar/hlutir á brautinni með floor.project(x, y) → sprite skalaður með p.scale, raðað eftir p.depth (fjærst fyrst).
- Eðlisfræði: hraði, hröðun, bremsa, rek (drift) í beygjum, utan brautar = hægja (lesa lit/maska brautarmyndar eða fjarlægð frá miðlínu).
- Hringir (laps) með checkpoints, tímataka, staða (1st/2nd ...), „Final lap!“; minimap í horni.
- Annar kostur: top-down kappakstur með moveTopDown-líkri eðlisfræði og sortByY.`,
  },
  {
    id: "defense",
    label: "Vörn/bygging",
    match: /vörn|defen[cs]e|tower|turn|bygg|vér|hernað/i,
    guidance: `TEGUND — VÖRN/BYGGING:
- Byggðu/staðsettu einingar á reiti; bylgjur af óvinum koma með hækkandi styrk.
- Auðlind (gull/orka) fæst af sigri; verð á einingum; skýr „Bylgja N“ framvinda.
- Leikmaður tapar þegar bylgjur brjótast í gegn; sýndu líf/heimaborg í HUD.`,
    guidance2d: `TEGUND — 2D TURNAVÖRN (Canvas 2D):
- Kort = createTilemap; óvinir ganga eftir createFlowField(map) að heimastöð (field.update(base.x, base.y) þegar turn er settur → leiðin breytist); eða föst slóð úr findPath.
- Turnar settir á reiti með smelli; leyfa aðeins ef findPath frá spawn að heimastöð er enn til (aldrei loka leiðinni).
- Skot = createBulletPool (owner "player"), turnar miða með bulletPatterns.aimed (forspá: miða á framtíðarstöðu).
- Bylgjur með createTimeline; gull per kill, uppfærslur á turnum (3 stig), sala; sortByY fyrir óvini/turna.`,
  },
  {
    id: "fps",
    label: "FPS skotleikur",
    match: /fps|first[- ]?person|skotleik|skot(ur|a)?leik|tactical|herm(a|e|i)nn|mercenar|vopn/i,
    guidance: `TEGUND — FPS SKOTLEIKUR (first-person):
- Myndavél: first-person með pointer lock — \`renderer.domElement.requestPointerLock()\` við „Byrja"-smell (ramminn leyfir allow-pointer-lock). \`mousemove\` með \`e.movementX/Y\` snýr útsýni (yaw + pitch, pitch klemd ±85°), WASD hreyfir í sýnisátt, Shift = sprettur, Space = hopp, mousedown = skot. \`pointerlockchange\` → pásuðu leik þegar hætt er úr lock.
- Skotskurður: hitscan með Raycaster úr myndavélas miðju; tracer-lína sem dofnar, muzzle-flash (brosi/punktljós í 1–2 ramma), lítill skjáskjálfi við skot. Vopnið (og hendur/hanskar úr primitives eða GLB) er Group sem er barn myndavélarinnar og hreyfist ALLTAF með createViewmodelRig + applyViewmodel (bob, sway, recoil-fjöðrun með vm.kick við hvert skot, sprint-lækkun, ADS-FOV) — aldrei kyrrstætt vopn í horni.
- Óvinir: stílfærðar humanoid-gerðir úr primitives (líkamskassi + höfuð + grímu-litur) sem sækja að leikmanni (einföld vegsleðsla: beina stefnu, forðast gáma með radius-athugun) og meiða í nánd; HP, höfuðskot = tvöfaldt skaða; dauði = detta + hverfa; drop líf/ammó-kassi sem leikmaður tekur upp í nánd.
- Bylgjur: 4–6 nægja. „Bylgja N“ spawnar N+2 óvini í hólfum frá föstum spawn-punktum; kláruð bylgja → 4s hlé með texta; síðasta bylgja hefur einn sterkann „stjóra" (meiri HP, stærri, hægari).
- Umhverfi: gámahöfn í sólsetri — createRenderKit({ preset: "sunset" }) — raunhiminn, þoka og sól koma þaðan, dökk jarðflötur, gámar og kranar sem hindranir — NOTAÐU GLB-líkönin undir „3D-MÓDEL TIL ÞÁTTA“ ef listuð, annars BoxGeometry-gámar með lit. Raunsæi er EKKI markmiðið — stíl og stemning (sólsetursglóð, þoka, skuggar).
- HUD: crosshair (2 litlir div), HP-bar, skjöldur-bar (hleðst upp ~55/s eftir 1s án skaða, skýr armor-break flash), ammó-teljari, bylgju-teljari, „Headshot!“ flash-texti.
- Hljóð: sfx.play við skot/hit/pickup; music.start("dokkur") á menu, music.setMood("spennu") í baráttu.
- Visir: right-click (aim) = \`aiming: true\` í vm.update; riffillinn ber createRedDotSight(), haglabyssan createIronSights(), og \`aim\` = aimOffsetFor(sight, mount) setur punktinn/perluna NÁKVÆMLEGA á miðjan skjá — aldrei overlay-merki, aldrei heill (ógegnsær) sívalningur sem sjónauki.
- Veður: ef lýsingin nefnir rigningu/úða/snjó → createWeather(kit, { kind }) + createPuddles á blautu gólfi (pbr("wet-concrete")).
- Aðfaldar: tegundar-hreyfingar (sprint/jump/slide/crouch), kill-horningu (damage-numbers + fx.burst við árekstri), háspennu-kominn: fx.hitStop + fx.shake.
- Lág-heitja-athugas: þegar health er lágt mýktu EKKI myndina — notaðu fx.vignette(0.6-1.0) með dökkrauðum enni.
- Snjallstýring: createTouchControls (landscape) fyrir mobile; leikjastýring (gamepad) virk inni í useGameLoop.
- Hleðslu-röð: titil-hljóð og fyrsta bylgju-assets fyrst; seinni bylgjur síðar — pause background loading í háspennu-baráttu.`,
    guidance2d: `TEGUND — 2D TOP-DOWN SKOTLEIKUR (twin-stick, Canvas 2D — FPS-lýsing þýdd í 2D):
- Myndavél ofan frá; WASD hreyfir (moveTopDown), músin miðar (stage.screenToWorld), vinstri smellur skýtur; á farsíma tveir sýndarstýripinnar (bindTouchButtons + snertisvæði).
- Vopn úr lýsingunni (riffill, haglabyssa = bulletPatterns.spread, eldflaug = hægt skot + sprenging fx.ring) í createBulletPool; muzzle-flash = stutt createLighting2D-ljós.
- Óvinir elta með createFlowField (hópar) eða findPath (fáir snjallir); skjól = solid flísar; sortByY fyrir dýptarröð.
- Bylgjur og stjóri með fösum eins og í lýsingunni; drops (health/armor/ammo) við kill; hit-stop og camera.shake.`,
  },
];

/** First matching genre for the idea text, or null (generic arcade). */
export function detectGenre(text: string | null | undefined): GameGenre | null {
  if (!text) return null;
  return GAME_GENRES.find(genre => genre.match.test(text)) ?? null;
}
/** Phase 104: which 3D backdrop (createThreeBackdrop) suits each 2D genre, plus the genre's legibility rule. */
export const BACKDROP_HINTS_2D: Record<string, string> = {
  topdown: `3D-BAKGRUNNUR: top-down fyllir skjáinn af gólfi — notaðu createThreeBackdrop(THREE, stage, { preset: "mountains" | "forest" | "cave", view: "up", dim: 0.35 }) AÐEINS á titilskjá/kortaskjá, ekki undir spilun. LÆSILEIKI: gangar/stígar ljósari en veggir; leikmaður með útlínu og ljósgjafa.`,
  space: `3D-BAKGRUNNUR: createThreeBackdrop(THREE, stage, { preset: "space", view: "up", speed: 10 }) (eða preset "ocean"/"mountains" með view "up" fyrir flug yfir haf/land) — í stað createStarfield eða undir honum. LÆSILEIKI: skot óvina björt og glóandi (additive), skip leikmanns ljóst með rim-ljósi, bakgrunnur dim 0.25+.`,
  runner: `3D-BAKGRUNNUR: createThreeBackdrop(THREE, stage, { preset: "mountains" | "forest" | "aurora", speed: 6 }) — hryggirnir líða hjá með sannri dýpt. LÆSILEIKI: hlaupabrautin/pallarnir ljósir með skýrri brún, hindranir í andstæðum lit.`,
  platformer: `3D-BAKGRUNNUR: createThreeBackdrop(THREE, stage, { preset: "mountains" | "forest" | "cave" | "aurora" }) (hellisborð: "cave") — hliðrast sjálfkrafa með stage.camera.x. LÆSILEIKI: pallar með ljósri cap-brún og meiri birtuskilum en bakgrunnur; leikmaður skýrastur.`,
  puzzle: `3D-BAKGRUNNUR: createThreeBackdrop(THREE, stage, { preset: "aurora" | "space", speed: 0.6, dim: 0.35 }) á bak við borðið — hægt og rólegt svo það trufli ekki. LÆSILEIKI: borðið á dökku spjaldi, reitir með skýrum litum og formum (litblindu-öruggt).`,
  racing: `3D-BAKGRUNNUR: mode-7: createThreeBackdrop(THREE, stage, { preset: "mountains" | "ocean", coverage: HORIZON_FRACTION }) í stað drawMode7Sky (fjöll við sjóndeildarhring sem snúast með bílnum: follow: () => ({ x: cam.angle / (2 * Math.PI) * 12000, y: 0 })); hliðarsýn: preset "mountains" með speed. LÆSILEIKI: brautin LJÓSARI en gras/sandur, rauð-hvítir kantar, VEGGIR/kantar með árekstri svo bíllinn haldist á brautinni.`,
  defense: `3D-BAKGRUNNUR: kortið fyllir skjáinn — createThreeBackdrop(THREE, stage, { preset: "mountains", view: "up", dim: 0.4 }) aðeins á titilskjá eða utan kortsins. LÆSILEIKI: leið óvina ljósari en byggingasvæði, turnar með skýrum skuggum.`,
  fps: `3D-BAKGRUNNUR: twin-stick top-down — createThreeBackdrop aðeins á titilskjá (preset "space" eða "cave"). LÆSILEIKI: leikmaður og miðið skýrust, skot óvina björt.`,
};
/** Phase 90: the guidance text for a dimension (2D prefers guidance2d). */
export function genreGuidance(text: string | null | undefined, dimension: "2d" | "3d" = "3d"): string | null {
  const genre = detectGenre(text);
  if (!genre) return null;
  if (dimension !== "2d") return genre.guidance;
  const base = genre.guidance2d ?? genre.guidance;
  const hint = BACKDROP_HINTS_2D[genre.id];
  return hint ? `${base}\n${hint}` : base;
}
