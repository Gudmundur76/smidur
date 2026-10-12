/**
 * Phase 43 — game genre engine. When a game idea matches a known genre the create prompt gets
 * battle-tested mechanics guidance (camera, controls, core loop, difficulty ramp) so the first
 * generated version already plays well.
 */

export type GameGenreId = "space" | "runner" | "platformer" | "puzzle" | "racing" | "defense" | "fps";

export type GameGenre = {
  id: GameGenreId;
  label: string;
  match: RegExp;
  /** Icelandic mechanics guidance appended to the create prompt when the genre is detected. */
  guidance: string;
};

export const GAME_GENRES: GameGenre[] = [
  {
    id: "space",
    label: "Geimskotaleikur",
    match: /geim|space|aster[oó]|loftste|stjörn|stjarn|rakett|skip|alien|geimver|ufó/i,
    guidance: `TEGUND — GEIMSKOTALEIKUR:
- Myndavél: 3D með PerspectiveCamera; skipið neðst/miðju, heimurinn streymir áfram (fixed starfield + hindranir sem koma að).
- Stýring: örvar/WASD færa skipið í plani, Space eða snertihnappur skýtur. Skot hafa hraða, líftíma og hámarksfjölda í einu.
- Lykkja: hindranir (asteróídar) myndast með tíðni sem hækkar; safna-hlutir gefa stig; árekstur = líf. Eðlisfræði: einföld fernings/kúlu-áreksturspróf (AABB eða fjarlægð), engin physics-vél.
- Erfiðleikar: hraði og tíðni skalast með stigum; sýndu hækkunartilfinningu (t.d. „Flýtir!“).`,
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
  },
  {
    id: "racing",
    label: "Kappakstur",
    match: /kappakst|racer|racing|bíl|bíla|akstur|braut/i,
    guidance: `TEGUND — KAPPAKSTUR:
- Braut sem streymir niður/áfram; bíllinn stýrist vinstri/hægri (örvar/A-D, snerti: halla eða takkar).
- Hraði eykst með fjarlægð; umferðarhindranir; út af braut = hægja eða líf.
- Stig: fjarlægð + tímaaukar á viðvarðamörkum; sýndu hraðamæli í HUD.`,
  },
  {
    id: "defense",
    label: "Vörn/bygging",
    match: /vörn|defen[cs]e|tower|turn|bygg|vér|hernað/i,
    guidance: `TEGUND — VÖRN/BYGGING:
- Byggðu/staðsettu einingar á reiti; bylgjur af óvinum koma með hækkandi styrk.
- Auðlind (gull/orka) fæst af sigri; verð á einingum; skýr „Bylgja N“ framvinda.
- Leikmaður tapar þegar bylgjur brjótast í gegn; sýndu líf/heimaborg í HUD.`,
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
  },
];

/** First matching genre for the idea text, or null (generic arcade). */
export function detectGenre(text: string | null | undefined): GameGenre | null {
  if (!text) return null;
  return GAME_GENRES.find(genre => genre.match.test(text)) ?? null;
}
