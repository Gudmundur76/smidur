/**
 * Phase 73: studio section library. Each pattern is a proven, award-grade section composition
 * written as a precise blueprint (grid spans, type scale, spacing, motion) that the code model
 * implements in the project's own palette and fonts. The art director assigns one pattern per
 * home-page section; only the assigned blueprints are sent to the model (token-cheap).
 */
export type SectionPattern = {
  id: string;
  /** Short Icelandic name shown in the design panel. */
  name: string;
  /** One line for the art director: when the pattern fits. */
  use: string;
  /** Precise build blueprint for the code model. */
  blueprint: string;
};

export const SECTION_PATTERNS = [
  {
    id: "hero-editorial-split",
    name: "Ritstjórnarhetja (7/5)",
    use: "stofur, ráðgjöf, arkitektar, vörumerki með sterka ljósmynd",
    blueprint: "min-h-[92svh] grid lg:grid-cols-12 gap-x-6 items-end pb-16. Vinstri lg:col-span-7: lítið mono-merki (tracking-[0.2em] uppercase text-xs) → risafyrirsögn font-display text-[clamp(48px,8vw,128px)] leading-[0.92] tracking-[-0.03em] (eitt orð má vera skáletrað eða í áherslulit) → inngangur max-w-[46ch] text-lg daufur texti → tveir hnappar (aðal fylltur áherslulit, auka sem undirstrikaður textahlekkur með ör). Hægri lg:col-span-5: mynd aspect-[4/5] object-cover sem nær út að hægri kanti (-mr-[gutter]) með lítilli myndatexta-línu í mono undir. Neðst: fín lína (border-t) með 3 staðreyndum í mono.",
  },
  {
    id: "hero-fullbleed-image",
    name: "Kvikmyndahetja (full-bleed)",
    use: "ferðaþjónusta, veitingar, viðburðir, upplifun, sterk stemningsmynd",
    blueprint: "relative min-h-[100svh] overflow-hidden. Mynd absolute inset-0 object-cover með hægu scale 1.06→1 (1.6s ease-out) og gradient frá bakgrunnslit (to-t, 0→85%) neðst. Efni absolute inset-x-0 bottom-0 grid lg:grid-cols-12 pb-[8vh]: fyrirsögn lg:col-span-9 font-display text-[clamp(52px,9vw,148px)] leading-[0.9]; hægra megin lg:col-span-3 stutt setning + aðalhnappur. Efst í horni: staðsetning/hnit í mono. Engin spjöld eða kassar ofan á myndinni.",
  },
  {
    id: "hero-typographic",
    name: "Leturhetja (án myndar)",
    use: "hugbúnaður, fjármál, lögfræði, manifesto, þegar engin sterk mynd er til",
    blueprint: "min-h-[88svh] flex flex-col justify-between pt-32 pb-12. Fyrirsögn yfir allan breiddina font-display text-[clamp(56px,11vw,180px)] leading-[0.88] tracking-[-0.04em], brotin í 2–3 línur af ásetningi (ein lína inndregin með pl-[12vw] eða í áherslulit). Neðri röð grid grid-cols-12: col-span-5 inngangur, col-start-9 col-span-4 hnappar og ein tölfræði í mono. Fínleg hreyfing: línur koma inn með clip-path/translateY 100%→0, 80ms stagger.",
  },
  {
    id: "hero-product-stage",
    name: "Vörusvið",
    use: "öpp, SaaS, rafræn vara, verslun með eina hetjuvöru",
    blueprint: "pt-36 pb-20 text-left lg:text-center. Lítið merki-pilla (border, rounded-full, text-xs) → fyrirsögn text-[clamp(44px,7vw,104px)] leading-[0.95] max-w-[16ch] mx-auto → inngangur max-w-[52ch] → hnappar. Undir: stórt „svið“ mt-16 aspect-[16/9] rounded-[var(--radius)] border yfirborðslitur með vörumynd/skjámynd sem rís inn (translateY 40px→0, opacity) og daufum áherslulitsljóma fyrir aftan (blur-3xl, 15% ógegnsæi). Engir fjólubláir gradientar.",
  },
  {
    id: "works-index-list",
    name: "Verkaskrá (index)",
    use: "verkasafn, mál, verkefni, viðburðir, matseðill — þegar fleiri en 4 atriði",
    blueprint: "Kaflahaus: grid grid-cols-12 — col-span-2 kaflanúmer í mono („02“), col-span-6 fyrirsögn text-[clamp(32px,4vw,56px)], col-span-4 stutt lýsing. Listi: hver röð er <a>/<button> grid grid-cols-12 items-baseline py-6 border-t: col-span-1 númer mono, col-span-6 heiti font-display text-[clamp(24px,3vw,40px)], col-span-3 flokkur daufur, col-span-2 ár text-right mono. Hover: heiti færist translate-x-3, röð fær yfirborðslit, lítil mynd (w-64 aspect-[4/3]) birtist og fylgir músinni (aðeins pointer:fine). Á síma: heiti + flokkur í 2 línum.",
  },
  {
    id: "works-asymmetric-grid",
    name: "Ósamhverft myndanet",
    use: "ljósmyndir, hönnun, arkitektúr, vörur — 3–6 sterk myndverk",
    blueprint: "grid grid-cols-12 gap-x-6 gap-y-20. Atriði 1: col-span-7 aspect-[4/5]; atriði 2: col-start-9 col-span-4 mt-[18vh] aspect-[3/4]; atriði 3: col-span-5 col-start-2 aspect-[1/1]; atriði 4: col-start-7 col-span-6 aspect-[16/10]. Undir hverri mynd: heiti font-display text-2xl + flokkur í mono, á sömu grunnlínu. Myndir: overflow-hidden, hover scale-[1.03] 700ms. Aldrei jafnstór spjöld í röð.",
  },
  {
    id: "works-horizontal-strip",
    name: "Lárétt ræma",
    use: "vörulína, herbergi, ferðir, tímalína með myndum",
    blueprint: "Haus með fyrirsögn vinstra megin og „Skoða allt“ hlekk + ör-hnöppum (←/→) hægra megin. Ræma: flex gap-6 overflow-x-auto snap-x snap-mandatory scroll-px-[gutter] pb-6, hvert atriði snap-start shrink-0 w-[78vw] sm:w-[44vw] lg:w-[30vw] með mynd aspect-[3/4] og texta undir. Ör-hnapparnir skruna um eitt atriði (scrollBy). Falinn scrollbar en lyklaborðsaðgengilegt (tabIndex á ræmunni).",
  },
  {
    id: "statement-manifesto",
    name: "Yfirlýsing",
    use: "um okkur, gildi, sýn — ein stór hugsun",
    blueprint: "py-[18vh]. grid grid-cols-12: col-span-2 mono-merki („Stofan“), col-span-9 col-start-3 texti font-display text-[clamp(28px,4.2vw,64px)] leading-[1.08] tracking-[-0.02em] þar sem lykilorð eru í áherslulit eða skáletruð. Orðin dofna inn eitt af öðru (opacity 0.15→1) eftir skruni (IntersectionObserver, threshold steps), fast á prefers-reduced-motion. Undir: undirskrift/nafn í mono.",
  },
  {
    id: "numbers-band",
    name: "Tölugögn",
    use: "árangur, reynsla, umfang — 3–4 raunverulegar tölur",
    blueprint: "border-y py-14 grid grid-cols-2 lg:grid-cols-4 divide-x (lg). Hver tala: font-display text-[clamp(44px,6vw,96px)] leading-none tabular-nums (telur upp 0→gildi á 1.2s þegar sést, aðeins einu sinni) + lýsing í mono text-xs uppercase tracking-[0.18em] daufur. Trúverðugar, nákvæmar tölur (t.d. 1.240 m², 38 ár) — ekki „100+“ klisjur.",
  },
  {
    id: "services-numbered",
    name: "Númeruð þjónusta",
    use: "þjónustuframboð, lausnir, deildir — 3–6 atriði",
    blueprint: "Kaflahaus grid-cols-12 (númer, fyrirsögn, lýsing). Atriði sem accordion-raðir: hver röð py-8 border-t grid grid-cols-12 items-start: col-span-1 „01“ mono, col-span-5 heiti font-display text-[clamp(26px,3vw,44px)], col-span-5 col-start-8 stutt lýsing + 3 undirliðir sem birtast við opnun (grid-rows-[0fr]→[1fr] umskipti 400ms), col-span-1 +/− tákn. aria-expanded á hnappi. Engin tákn-í-hring spjöld.",
  },
  {
    id: "process-timeline",
    name: "Ferli í skrefum",
    use: "hvernig við vinnum, bókunarferli, innleiðing",
    blueprint: "grid lg:grid-cols-12. Vinstri lg:col-span-4 sticky top-28: fyrirsögn + inngangur + hnappur. Hægri lg:col-span-7 lg:col-start-6: skref sem lóðrétt röð með línu (border-l) og punkti í áherslulit á hverju skrefi; hvert skref: mono „Skref 1 · 2 vikur“, heiti text-2xl, texti max-w-[52ch]. Virka skrefið (í sjónmáli) fær fullan lit, hin daufan.",
  },
  {
    id: "team-portraits",
    name: "Teymi",
    use: "fólkið, sérfræðingar, kennarar, læknar",
    blueprint: "grid grid-cols-2 lg:grid-cols-4 gap-x-6 gap-y-12. Mynd aspect-[3/4] object-cover grayscale sem fær lit við hover (filter 500ms), eða ef engar myndir: stór upphafsstafur font-display á yfirborðslit. Undir: nafn text-lg, hlutverk í mono daufur. Annað hvert spjald mt-12 (lg) fyrir takt. Engir hringlaga avatarar með skugga.",
  },
  {
    id: "testimonial-quote",
    name: "Tilvitnun",
    use: "umsögn viðskiptavinar, meðmæli — 1–3",
    blueprint: "py-[14vh] grid grid-cols-12. Risastór gæsalöpp „ í áherslulit font-display text-[160px] leading-none col-span-2. Tilvitnun col-span-9 font-display text-[clamp(26px,3.4vw,48px)] leading-[1.15]. Undir: nafn + fyrirtæki í mono, og ef fleiri: smáir tölu-hnappar (01 02 03) sem skipta með crossfade. Engin stjörnugjöf-spjöld í röð.",
  },
  {
    id: "pricing-tiers",
    name: "Verðskrá",
    use: "áskrift, pakkar, þjónustuleiðir — 2–4 leiðir",
    blueprint: "Haus + (valfrjálst) mánaðar/árs rofi sem role=switch. grid lg:grid-cols-3 border divide-y lg:divide-y-0 lg:divide-x (eitt samfellt borð, ekki fljótandi spjöld). Hver leið p-8 flex flex-col: heiti mono uppercase, verð font-display text-[clamp(40px,5vw,72px)] tabular-nums + eining daufur, lýsing, listi með ✓ línum, hnappur neðst (mt-auto). Mælt-með leið: bakgrunnur í yfirborðslit og lítið merki í áherslulit — ekki stækkuð eða með glóð. Verð í réttum gjaldmiðli markaðarins.",
  },
  {
    id: "faq-accordion",
    name: "Algengar spurningar",
    use: "spurningar og svör, skilmálar, upplýsingar",
    blueprint: "grid lg:grid-cols-12: lg:col-span-4 fyrirsögn + „Ertu með aðra spurningu?“ hlekkur; lg:col-span-7 lg:col-start-6 listi af <details>/<button aria-expanded> röðum py-6 border-t, spurning text-xl font-medium + snúið + tákn, svar max-w-[60ch] daufur texti með mjúkri opnun. Raunveruleg, sértæk svör.",
  },
  {
    id: "cta-band",
    name: "Lokahvatning",
    use: "síðasti kafli fyrir fót — bóka, hafa samband, kaupa",
    blueprint: "py-[16vh] text-left. Ein setning font-display text-[clamp(44px,8vw,132px)] leading-[0.92] tracking-[-0.03em] sem er sjálf hlekkur/hnappur (hover: undirstrikun dregst inn frá vinstri, ör færist). Undir: netfang/sími í mono og lítill aukahnappur. Bakgrunnur má vera áherslulitur með texta í accentText — eini staðurinn á síðunni þar sem áherslulitur fyllir flöt.",
  },
  {
    id: "contact-split",
    name: "Samband (split)",
    use: "fyrirspurnarform, bókun, tilboðsbeiðni",
    blueprint: "grid lg:grid-cols-12 gap-x-6. Vinstri lg:col-span-5: fyrirsögn, stuttur texti, upplýsingar (heimilisfang, sími, opnunartími) í mono-merktum línum með border-t. Hægri lg:col-span-6 lg:col-start-7: form með undirstrikuðum reitum (border-b, bakgrunnur gegnsær, label fyrir ofan í mono text-xs), stór sendihnappur fullbreiður. Skýr staðfesting eftir sendingu og villuskilaboð við reiti.",
  },
  {
    id: "footer-mega",
    name: "Stór fótur",
    use: "fótur allra síðna",
    blueprint: "pt-24 pb-8 border-t. Efst grid grid-cols-12: col-span-6 stutt lokasetning text-3xl; col-span-2 dálkar af hlekkjum (Síður, Samband, Samfélagsmiðlar) með mono fyrirsögnum. Neðst: vörumerkið risastórt yfir alla breidd font-display text-[clamp(64px,18vw,280px)] leading-[0.8] tracking-[-0.05em] (getur verið klippt neðst með overflow-hidden), og lína með © ári og smáletri.",
  },
] as const satisfies readonly SectionPattern[];

export type SectionPatternId = (typeof SECTION_PATTERNS)[number]["id"];
export const SECTION_PATTERN_IDS = SECTION_PATTERNS.map(pattern => pattern.id) as unknown as readonly [SectionPatternId, ...SectionPatternId[]];

const BY_ID = new Map<string, SectionPattern>(SECTION_PATTERNS.map(pattern => [pattern.id, pattern]));

export function getSectionPattern(id: string | null | undefined): SectionPattern | null {
  return id ? BY_ID.get(id) ?? null : null;
}

/** Normalises a model-chosen id: exact, then case/spacing-insensitive. */
export function normalizeSectionPatternId(value: unknown): SectionPatternId | undefined {
  if (typeof value !== "string") return undefined;
  const key = value.trim().toLowerCase().replace(/[\s_]+/g, "-");
  return BY_ID.has(key) ? (key as SectionPatternId) : undefined;
}

/** One line per pattern for the art director's brief. */
export function sectionPatternCatalog(): string {
  return SECTION_PATTERNS.map(pattern => `${pattern.id} — ${pattern.name}: ${pattern.use}`).join("\n");
}
