/**
 * Cinematic mode ("Kvikmyndahamur"): scroll-driven, film-like websites built with `@amplify/motion`.
 * The rules reach the model when the design skill is cinematic, when the user's idea asks for a
 * cinematic site, or through the fixed "Gera kvikmyndalegt" request below.
 */

export const CINEMATIC_REQUEST_MARKER = "[Kvikmyndahamur]";

export const CINEMATIC_RULES = `
KVIKMYNDAHAMUR (byggðu vefinn eins og stuttmynd með "@amplify/motion"):
1) Opnunarsena á forsíðu: <section className="relative min-h-[100svh] overflow-hidden"> með KenBurns (upphafssena/hetjumynd, eager) eða CSS-áferð ef engin mynd er til, Vignette, dökku gradient-yfirlagi (60–80%), Letterbox og RevealText-fyrirsögn í neðri þriðjungi rammans. Kaflamerki í mono (t.d. „KAFLI I · STAÐUR“) og hógvær skrunvísir.
2) 2–3 festar senur (ScrollScene, length 2–3) á forsíðu. Hver sena hefur EINA ríkjandi hreyfingu sem p stýrir: crossfade milli mynda (opacity: range(p, a, b)), hægur aðdráttur (scale: mix(1, 1.12, p)) eða texti í áföngum (hver setning með sinn range-glugga). Texti alltaf yfir dökku yfirlagi og aldrei yfir miðju myndar.
3) Á milli sena: Parallax á myndum (speed 0.15–0.3, overscan 0.12), Reveal á texta, ein HorizontalScroll-röð (verkefni, ferðir, kaflar eða þjónusta; spjöld w-[78vw] md:w-[42vw]) og 2–4 CountUp-staðreyndir.
4) Lokasena eins og „credits“: kyrrlátur lokarammi með einni skýrri aðgerð (og formi ef GAGNALÍKAN er til); hægur Marquee má fylgja.
5) Einu sinni í App: <FilmGrain opacity={0.06} /> og <ScrollProgress />. Timecode má fara í efri stiku eða fót.
6) Undirsíður eru einfaldari (Reveal + Parallax, engar ScrollScene). Í mesta lagi 3 ScrollScene alls. Á síma: styttri senur (length ≤ 2) og texti neðst í rammanum.
7) Notaðu VISUAL KIT myndirnar í röð sem senur (upphafssena → sena 2 → nærmynd) og endurnýttu þær frekar en að herma eftir ljósmyndum. Allt efni verður að vera læsilegt og nothæft án hreyfingar — safnið sér um prefers-reduced-motion.
`;

/** True when the user's own words ask for a film-like site. */
export function wantsCinematic(text: string | undefined | null) {
  if (!text) return false;
  return /cinematic|scrollytelling|kvikmyndaleg|kvikmyndastíl|bíólegt|\[kvikmyndahamur\]/i.test(text);
}

export function isCinematicRequest(request: string | undefined | null) {
  return typeof request === "string" && request.trimStart().startsWith(CINEMATIC_REQUEST_MARKER);
}

/** Fixed edit request behind "Gera kvikmyndalegt" (no user-controlled text is interpolated). */
export function cinematicRequest() {
  return [
    CINEMATIC_REQUEST_MARKER,
    "Endurbyggðu forsíðuna sem kvikmyndalega upplifun samkvæmt KVIKMYNDAHAMUR-reglunum með @amplify/motion:",
    "opnunarsena með Ken Burns, Letterbox og textabirtingu; 2–3 festar senur með einni ríkjandi hreyfingu hver;",
    "parallax og textabirting á milli; ein lárétt myndaröð; staðreyndir sem telja upp; filmukorn og framvindustika; lokasena með skýrri aðgerð.",
    "Haltu öllu efni, síðum, gögnum, formum, myndaslóðum, litum og letri óbreyttu — aðeins framsetning og hreyfing breytast.",
    "Í <plan> skaltu telja stuttlega upp á íslensku senurnar sem þú bjóst til.",
  ].join(" ");
}

/** What cinematic mode adds, shown in the Design tab. */
export const CINEMATIC_CHECKS = [
  "Opnunarsena með Ken Burns, letterbox og textabirtingu",
  "Festar senur sem breytast með skruni",
  "Parallax og lárétt myndaröð",
  "Tölur sem telja upp og lokasena",
  "Filmukorn, framvindustika og tímakóði",
  "Virðir stillinguna „minni hreyfing“ sjálfkrafa",
] as const;
