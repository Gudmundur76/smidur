/**
 * Phase 32 — "Fínvinnsla" (craft) rules shared by every Amplify design skill.
 *
 * Adapted and translated to Icelandic for Amplify's sandboxed React + Tailwind runtime from the open
 * `apple-design` skill by Emil Kowalski (https://github.com/emilkowalski/skills, MIT License,
 * Copyright (c) 2026 Emil Kowalski — full notice in THIRD_PARTY_NOTICES.md), which distils Apple's WWDC
 * design talks for the web. Amplify uses the principles only: no Apple marks, fonts or imagery.
 */

/** Short labels shown in the builder's design tab (what a polish pass reviews). */
export const CRAFT_CHECKS = [
  "Viðbragð strax við smelli",
  "Hreyfing sem fer sömu leið til baka",
  "Leturbil og línubil eftir stærð",
  "Gegnsæ efni og mjúk dýpt",
  "Skýr endurgjöf og leiðsögn",
  "Minni hreyfing og gegnsæi (aðgengi)",
] as const;

export const CRAFT_SOURCE_LABEL = "Byggt á opnu apple-design skilli eftir Emil Kowalski (MIT), unnu úr hönnunarfyrirlestrum Apple.";

/** Rules appended to the codegen system prompt. The skill's own character wins when they conflict. */
export const CRAFT_RULES = `
FÍNVINNSLA (gildir um öll hönnunarskill; litir, letur og karakter HÖNNUNARSKILLS ráða ef eitthvað stangast á):
- Viðbragð strax: hnappar, tenglar og smellanleg spjöld bregðast við á þrýstingi — active:scale-[0.97] með transition-transform duration-100 ease-out. Engar gervitafir og aldrei læsa inntaki meðan hreyfing keyrir.
- Hreyfing: aðeins transform og opacity. Inn-hreyfing með ease-out (cubic-bezier(0.22,1,0.36,1)) á 200–450ms; út sömu leið og inn (það sem kemur frá hægri fer til hægri). Valmyndir og sprettigluggar vaxa frá hnappnum sem opnaði þá (t.d. origin-top-right), ekki frá miðju. Ekkert skopp nema hreyfingin komi frá bendingu notanda.
- Letur: leturbil fer eftir stærð — stórar fyrirsagnir tracking-[-0.02em] (yfir 3rem: -0.03em), meginmál 0, lítil merki og hástafir +0.04em til +0.08em. Línubil öfugt við stærð: fyrirsagnir leading-[1.05] til leading-[1.15], meginmál 1.5–1.65. Stigveldi úr þyngd + stærð + línubili saman. Bil í Tailwind-kvarða (rem), ekki fastir px. Settu font-optical-sizing: auto á body í src/index.css.
- Efni og dýpt: föst efri stika er gegnsætt lag úr bakgrunnslit skillsins (t.d. bg-[#ffffff]/70 backdrop-blur-xl backdrop-saturate-150) sem efnið rennur undir, með daufri línu eða mjúkum skugga í stað harðrar línu. Aldrei gegnsætt lag ofan á annað gegnsætt lag. Stærri fletir fá dýpri en mýkri skugga en litlir.
- Endurgjöf og leiðsögn: sýndu stöðu (hleðsla), lok (staðfesting), viðvörun og villu; villur í formum birtast við reitinn á íslensku. Virk síða sést í valmynd (aria-current="page" og sjónræn merking). Nákvæm, lýsandi heiti í valmynd. Staðfestingarglugga aðeins fyrir óafturkræfar aðgerðir.
- Aðgengi: motion-reduce:transition-none og motion-reduce:transform-none á hreyfingum (opacity-víxlun má halda sér); í src/index.css: @media (prefers-reduced-transparency: reduce) gerir gegnsæ lög heil (backdrop-filter: none og heill bakgrunnur) og @media (prefers-contrast: more) styrkir línur. Rammar formreita og stöðumerkja hafa minnst 3:1 litamun við bakgrunn (dekktu línulitinn ef þarf). Sýnilegt focus-visible og snertifletir minnst 44px.
`;

/** A fixed chat edit request that reviews the current code against the craft rules and fixes the most important gaps. */
export function polishRequest() {
  // No user-controlled text (e.g. an imported DESIGN.md name) is interpolated here: the resolved design
  // reaches the model separately through the HÖNNUNARSKILL block of the edit prompt.
  return [
    "Rýndu allt appið samkvæmt FÍNVINNSLU-reglunum og HÖNNUNARSKILLI verkefnisins og lagaðu mikilvægustu frávikin.",
    "Farðu kerfisbundið yfir:",
    "1) viðbragð á þrýstingi (active-stöður á hnöppum, tenglum og spjöldum);",
    "2) hreyfingar (aðeins transform/opacity, ease-out inn, sama leið út, valmyndir vaxa frá hnappnum);",
    "3) leturbil og línubil eftir stærð og stigveldi úr þyngd, stærð og línubili;",
    "4) gegnsæja efri stiku og mjúka dýpt án harðra lína;",
    "5) endurgjöf í formum (villur við reit, hleðsla, staðfesting) og virka síðu í valmynd;",
    "6) aðgengi (motion-reduce, prefers-reduced-transparency, prefers-contrast, focus-visible, 44px snertifletir).",
    "Haltu öllu efni, síðum, gögnum, myndaslóðum, litum og letri óbreyttu. Í <plan> skaltu telja stuttlega upp á íslensku hvað þú lagaðir.",
  ].join("\n");
}
