/**
 * Phase 43 — game genre engine. When a game idea matches a known genre the create prompt gets
 * battle-tested mechanics guidance (camera, controls, core loop, difficulty ramp) so the first
 * generated version already plays well.
 */

export type GameGenreId = "space" | "runner" | "platformer" | "puzzle" | "racing" | "defense";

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
];

/** First matching genre for the idea text, or null (generic arcade). */
export function detectGenre(text: string | null | undefined): GameGenre | null {
  if (!text) return null;
  return GAME_GENRES.find(genre => genre.match.test(text)) ?? null;
}
