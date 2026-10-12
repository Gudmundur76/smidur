import { z } from "zod";
import type { AppSpec } from "./appSpec";
import type { DesignThemeId } from "./designEngine";
import { RUNTIME_FONT_FAMILIES, fontStack, runtimeFont } from "./runtimeFonts";
import { visualTemplateIdSchema, type VisualAssetRole, type VisualTemplateId } from "./visualKit";

/**
 * Amplify design skills = an open DESIGN.md-style design system (tokens + prose, cf. Google Labs'
 * Apache-2.0 DESIGN.md spec) paired with a Visual Kit (art direction + image recipes), so the code
 * builder, the image generator and the marketing studio speak the same visual language.
 * Skills are original Amplify work; "inspiration" names the public movements they draw on.
 */

export const designSkillIdSchema = z.enum([
  "nordic-editorial",
  "lava-cinematic",
  "warm-craft",
  "swiss-grid",
  "soft-calm",
  "poster-bold",
  "clear-glass",
  "product-clarity",
  "playful-community",
  "cinema-story",
]);
export type DesignSkillId = z.infer<typeof designSkillIdSchema>;

export const visualUsageSchema = z.enum(["hero", "atmosphere", "detail", "social"]);
export type VisualUsage = z.infer<typeof visualUsageSchema>;

export const imageAspectSchema = z.enum(["16:9", "4:5", "1:1", "9:16"]);
export type ImageAspectId = z.infer<typeof imageAspectSchema>;

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/);
export const designTokensSchema = z.object({
  background: hex,
  surface: hex,
  text: hex,
  muted: hex,
  accent: hex,
  accentText: hex,
  border: hex,
});
export type DesignTokens = z.infer<typeof designTokensSchema>;

const fontFamilySchema = z.string().refine(value => RUNTIME_FONT_FAMILIES.includes(value), "Letrið er ekki í letursafni Amplify.");
export const designFontsSchema = z.object({ display: fontFamilySchema, body: fontFamilySchema, mono: fontFamilySchema.optional() });
export type DesignFonts = z.infer<typeof designFontsSchema>;

export const designRadiusSchema = z.enum(["sharp", "soft", "round"]);
export type DesignRadius = z.infer<typeof designRadiusSchema>;

/** A DESIGN.md imported by the user, normalised to Amplify tokens (see server/designMd.ts). */
export const customDesignSchema = z.object({
  name: z.string().trim().min(1).max(60),
  mode: z.enum(["light", "dark"]),
  tokens: designTokensSchema,
  fonts: designFontsSchema,
  radius: designRadiusSchema,
  /** Visual Kit recipes and motion defaults come from the closest built-in skill. */
  baseSkillId: designSkillIdSchema,
  overview: z.string().max(600),
  prose: z.string().max(6000),
  visualDirection: z.string().min(1).max(400),
});
export type CustomDesign = z.infer<typeof customDesignSchema>;

const directionText = (min: number, max: number) => z.string().trim().min(min).max(max);

/**
 * Phase 72 — a project-specific art direction written by Amplify's art director before any code:
 * concept, principles, palette, type system, layout paradigm, signature elements, voice and the
 * home-page composition. It overrides the base skill's tokens and guidance; the base skill keeps
 * supplying Visual Kit recipes and the cinematic flag. Free text is descriptive design data only.
 */
export const artSectionSchema = z.object({
  kind: directionText(2, 40),
  composition: directionText(4, 220),
  /** Phase 73: studio section pattern id (shared/sectionPatterns.ts); unknown ids are dropped. */
  pattern: z.string().max(40).optional(),
});
export const artDirectionSchema = z.object({
  name: directionText(2, 48),
  movement: directionText(2, 140),
  essence: directionText(8, 240),
  adjectives: z.array(directionText(2, 24)).min(2).max(3),
  principles: z.array(directionText(4, 160)).min(3).max(4),
  mode: z.enum(["light", "dark"]),
  tokens: designTokensSchema,
  fonts: designFontsSchema,
  displayCase: z.enum(["normal", "uppercase"]),
  radius: designRadiusSchema,
  typography: directionText(8, 420),
  layout: directionText(8, 520),
  signature: z.array(directionText(4, 180)).min(2).max(3),
  motion: directionText(8, 320),
  voice: directionText(8, 260),
  voiceExamples: z.array(directionText(2, 120)).min(1).max(2),
  /** English, for the image model. */
  imagery: directionText(8, 300),
  sections: z.array(artSectionSchema).min(3).max(9),
  avoid: z.array(directionText(2, 140)).min(1).max(4),
  baseSkillId: designSkillIdSchema,
});
export type ArtDirection = z.infer<typeof artDirectionSchema>;

/** Generic "AI website" tells the art director must design away from. Also used by the codegen prompt. */
export const GENERIC_AI_TELLS = [
  "fjólublá-blá litbrigði (purple/indigo gradients) sem sjálfgefinn stíll",
  "miðjusett hetja með fyrirsögn + tveimur hnöppum + þremur eins táknspjöldum undir",
  "glassmorphism og glóandi skuggar á öllu",
  "emoji sem tákn, stock-brosmyndir og „Welcome to our website“-texti",
  "eins kaflar í endurtekinni röð með sömu bilum og sama hlutfalli",
] as const;

export const designSpecSchema = z.object({
  skillId: designSkillIdSchema,
  chosenBy: z.enum(["user", "auto", "import"]).default("auto"),
  custom: customDesignSchema.optional(),
  direction: artDirectionSchema.optional(),
});
export type DesignSpec = z.infer<typeof designSpecSchema>;

export type VisualRecipe = {
  id: VisualUsage;
  label: string;
  description: string;
  templateId: VisualTemplateId;
  aspect: ImageAspectId;
  /** English subject guidance for the image model. */
  subject: string;
  crop: { desktop: string; mobile: string; textSafe: string };
};

export type DesignSkill = {
  id: DesignSkillId;
  name: string;
  tagline: string;
  bestFor: string[];
  /** Lower-case Icelandic/English stems used by the automatic choice. */
  keywords: string[];
  mode: "light" | "dark";
  tokens: DesignTokens;
  fonts: DesignFonts;
  displayCase: "normal" | "uppercase";
  radius: DesignRadius;
  /** Closest theme of the structured renderer (kept for the legacy preview and marketing). */
  engineTheme: DesignThemeId;
  guidance: { overview: string; layout: string; components: string; motion: string; do: string[]; dont: string[] };
  visual: { direction: string; materials: string; lighting: string; avoid: string; recipes: VisualRecipe[] };
  inspiration: string;
  /** Cinematic skills build scroll-driven scenes with `@amplify/motion` (KVIKMYNDAHAMUR in the prompt). */
  cinematic?: boolean;
};

const CROP_WIDE = { desktop: "Viðfang í hægri 55%", mobile: "Viðfang innan miðju 70%", textSafe: "Vinstri 40% róleg og lág-detail fyrir HTML-texta" };
const CROP_ATMOSPHERE = { desktop: "Breið samsetning, focal point í efri þriðjungi", mobile: "Lóðréttur crop kringum focal point", textSafe: "Neðri 45% dökk/ljós og jöfn fyrir texta" };
const CROP_DETAIL = { desktop: "Viðfang miðjað í 4:5 ramma", mobile: "Sami rammi, þröngur crop", textSafe: "Efri 18% róleg" };
const CROP_SOCIAL = { desktop: "Miðjuð samsetning í ferningi", mobile: "Sami ferningur", textSafe: "Neðri 28% róleg fyrir yfirskrift" };

function recipes(input: { hero: [VisualTemplateId, string]; atmosphere: string; detail: string; social: string }): VisualRecipe[] {
  return [
    { id: "hero", label: "Hetjumynd", description: "Aðalmynd forsíðunnar með text-safe svæði.", templateId: input.hero[0], aspect: "16:9", subject: input.hero[1], crop: CROP_WIDE },
    { id: "atmosphere", label: "Stemningsmynd", description: "Bakgrunnur fyrir kafla, tilvitnun eða CTA.", templateId: "architecture-space", aspect: "16:9", subject: input.atmosphere, crop: CROP_ATMOSPHERE },
    { id: "detail", label: "Nærmynd", description: "Vara, efni eða smáatriði fyrir þjónustu- og vörukafla.", templateId: "product-commerce-visual", aspect: "4:5", subject: input.detail, crop: CROP_DETAIL },
    { id: "social", label: "Samfélagsmiðlar", description: "Ferningur fyrir færslur og auglýsingar í sama stíl.", templateId: "realistic-photography", aspect: "1:1", subject: input.social, crop: CROP_SOCIAL },
  ];
}

export const DESIGN_SKILLS: ReadonlyArray<DesignSkill> = [
  {
    id: "nordic-editorial",
    name: "Norræn ritstjórn",
    tagline: "Rólegt, bjart og vandað — eins og gott hönnunartímarit.",
    bestFor: ["Arkitektúr og hönnun", "Ráðgjöf", "Menning og söfn", "Fasteignir"],
    keywords: ["arkitekt", "hönnun", "hönnuð", "safn", "gallerí", "menning", "fasteign", "ljósmynd", "portfolio", "ferilmapp", "stofa"],
    mode: "light",
    tokens: { background: "#f4f2ec", surface: "#fffdf8", text: "#1d2420", muted: "#58625c", accent: "#355e45", accentText: "#ffffff", border: "#ddd8cb" },
    fonts: { display: "Fraunces", body: "Manrope", mono: "IBM Plex Mono" },
    displayCase: "normal",
    radius: "soft",
    engineTheme: "amplify-nordic",
    guidance: {
      overview: "Norræn ritstjórnarstefna: mikið loft, ein ríkjandi mynd eða fyrirsögn á hverjum skjá, hlýr pappírsgrunnur og djúpur mosagrænn áherslulitur sem er aðeins notaður fyrir aðgerðir.",
      layout: "Ósamhverft 12 dálka grid; stórar fyrirsagnir (clamp 2.6–5.5rem) vinstra megin, mynd eða efni hægra megin. Kaflar með 96–160px lóðréttu bili. Smáir yfirtitlar (eyebrow) í hástöfum með víðu letri.",
      components: "Hnappar: fylltur áherslulitur, rounded-lg, 44px hæð; aukahnappur með þunnri línu. Spjöld: yfirborðslitur, 1px lína, engir þungir skuggar. Myndir með 4:5 eða 16:9 hlutföllum og myndatexta.",
      motion: "Mjúkar fade/translate-inn hreyfingar (400–600ms, ease-out) þegar kaflar birtast; hover undirstrikar tengla. Virtu prefers-reduced-motion.",
      do: ["Notaðu Fraunces aðeins í fyrirsagnir og stórar tölur", "Haltu áherslulitnum fyrir CTA og virka stöðu", "Láttu myndir og hvítt rými bera hönnunina"],
      dont: ["Gradients í mörgum litum", "Fleiri en tvö letur á síðu", "Þéttar raðir af litlum spjöldum"],
    },
    visual: {
      direction: "Nordic editorial photography: soft overcast daylight, basalt, moss, pale birch and linen, quiet negative space and one dominant subject.",
      materials: "linen, pale oak, basalt, wool, matte paper",
      lighting: "soft overcast north light, gentle shadows",
      avoid: "oversaturated colors, lens flares, stock-photo smiles, busy backgrounds",
      recipes: recipes({
        hero: ["architecture-space", "the business's signature space or work shown in calm Icelandic daylight"],
        atmosphere: "a quiet Icelandic landscape or interior texture (moss, basalt, fog) that frames text",
        detail: "a tactile close-up of a material, tool or product that represents the work",
        social: "a composed editorial still life that represents the brand",
      }),
    },
    inspiration: "Norræn ritstjórnarhönnun og „Architectural Minimalism“ úr DESIGN.md dæmum.",
  },
  {
    id: "lava-cinematic",
    name: "Hraun og ljós",
    tagline: "Dökkt, kvikmyndalegt og djarft — fyrir tækni og upplifun.",
    bestFor: ["Tækni og sprotafyrirtæki", "AI og hugbúnaður", "Ævintýraferðir", "Premium vörumerki"],
    keywords: ["tækni", "gervigreind", " ai", "sprota", "hugbúnað", "ævintýr", "jökla", "eldfjall", "norðurljós", "dökk", "lúxus", "premium", "nætur"],
    mode: "dark",
    tokens: { background: "#0c0d0e", surface: "#16181a", text: "#f1efe9", muted: "#a4a39d", accent: "#ff6a3d", accentText: "#160a05", border: "#2a2d30" },
    fonts: { display: "Instrument Serif", body: "Hanken Grotesk", mono: "JetBrains Mono" },
    displayCase: "normal",
    radius: "sharp",
    engineTheme: "amplify-editorial",
    guidance: {
      overview: "Kvikmyndaleg dökk stefna: nær svartur grunnur, risastórar serif-fyrirsagnir (má nota skáletur í einu orði), glóandi hraunappelsínugulur áherslulitur eins og eina ljósið í rammanum.",
      layout: "Heilskjás hero með mynd eða áferð, texti neðst til vinstri. Breiðir kaflar með þunnum línum á milli; tölur og staðreyndir í stóru letri. Mikil andstæða milli fyrirsagna og meginmáls.",
      components: "Hnappar: hvass (rounded-none) með áherslulit eða þunnum ljósum ramma; tenglar með ör (→). Spjöld: yfirborðslitur og 1px lína, engin rúnuð horn. Merki/staðreyndir í JetBrains Mono, litlum hástöfum.",
      motion: "Hægar, kvikmyndalegar hreyfingar: fade-up 700ms, mjúkt parallax á mynd, ljós sem dofnar inn. Virtu prefers-reduced-motion.",
      do: ["Notaðu eitt skáletrað orð í stærstu fyrirsögn", "Haltu áherslulitnum sparlega — eins og glóð", "Notaðu dökkar yfirlagningar á myndir til að tryggja læsileika"],
      dont: ["Fjólubláa/bleika AI-gradients", "Rúnuð „bubbly“ spjöld", "Margir áherslulitir"],
    },
    visual: {
      direction: "Cinematic low-key photography: volcanic basalt, glowing embers, steam and long exposure, deep blacks with one warm light source.",
      materials: "black basalt, brushed metal, smoked glass, steam",
      lighting: "low-key, single warm rim light, deep shadows",
      avoid: "bright flat lighting, pastel colors, clutter, neon purple gradients",
      recipes: recipes({
        hero: ["realistic-photography", "a dramatic cinematic scene that embodies the product or experience, lit by one warm glow"],
        atmosphere: "dark volcanic texture, smoke or night landscape with a faint warm glow, ideal behind text",
        detail: "a macro shot of a precise object or material with a warm rim light on black",
        social: "a bold cinematic square composition with one glowing focal point",
      }),
    },
    inspiration: "Kvikmyndaleg „dark editorial“ stefna úr DESIGN.md söfnum og íslensku hrauni.",
    cinematic: true,
  },
  {
    id: "cinema-story",
    name: "Kvikmyndasaga",
    tagline: "Senur, ljós og hreyfing — vefur sem segir sögu eins og stuttmynd.",
    bestFor: ["Ferðaþjónusta og upplifun", "Kvikmyndir og framleiðsla", "Vörumerkjasögur", "Viðburðir og hátíðir"],
    keywords: ["kvikmynd", "cinematic", "bíó", "stikl", "trailer", "heimildarmynd", "framleiðslufyrirtæk", "filmu", "senur", "upplifun", "ferðaþjón", "dagsferð", "hátíð", "sögu"],
    mode: "dark",
    tokens: { background: "#07080a", surface: "#121418", text: "#ede8dd", muted: "#a39e93", accent: "#d8b06a", accentText: "#140e04", border: "#272a2f" },
    fonts: { display: "Cormorant", body: "Archivo", mono: "IBM Plex Mono" },
    displayCase: "normal",
    radius: "sharp",
    engineTheme: "amplify-editorial",
    guidance: {
      overview: "Vefurinn er stuttmynd: opnunarsena, kaflar og lokatitlar. Nær svartur grunnur, hlýtt „tungsten“-gull sem eina áherslan, stórar Cormorant-fyrirsagnir eins og titilspjöld og smáir tímakóðar/kaflanúmer í mono.",
      layout: "Opnunarsena í fullri hæð (KenBurns + Vignette + Letterbox + RevealText). Síðan 2–3 festar senur (ScrollScene) með einni ríkjandi hreyfingu hver, ein lárétt myndaröð (HorizontalScroll), staðreyndir með CountUp og lokasena eins og „credits“ með CTA. Texti situr í neðri þriðjungi rammans, aldrei yfir andliti eða miðju myndar.",
      components: "Kaflamerki: „KAFLI I“ / „01 — Nafn“ í IBM Plex Mono, letter-spacing 0.2em, daufur litur. Hnappar: hvassir (rounded-none), þunn gyllt lína eða fyllt gull með dökkum texta, ör →. Myndir alltaf í fullri breidd eða 2.39:1 / 16:9 römmum með dökku gradient-yfirlagi (60–80%) fyrir texta.",
      motion: "Hægt og þungt eins og kvikmyndavél: opnun 1.2–1.6s, textabirting orð fyrir orð (70ms millibil), Ken Burns 18–26s, parallax 0.15–0.3, crossfade á milli mynda eftir skrunframvindu. Ein ríkjandi hreyfing á senu; ekkert skoppar. @amplify/motion sér um prefers-reduced-motion.",
      do: ["Byggðu síðuna sem röð sena með skýru upphafi, miðju og endi", "Notaðu Visual Kit myndirnar í röð sem senur (upphafssena → sena 2 → nærmynd)", "Haltu gullnu áherslunni fyrir eina aðgerð og kaflamerki"],
      dont: ["Margar samtímis hreyfingar eða snúninga", "Lítil spjöld í þéttu grid-i á forsíðu", "Texta beint á bjarta mynd án yfirlags"],
    },
    visual: {
      direction: "Anamorphic cinematic film stills from one coherent sequence by a single cinematographer: same world, same colour grade (teal shadows, warm tungsten highlights), soft halation, fine 35mm grain, motivated natural light and wide frames that read at 2.39:1 inside 16:9.",
      materials: "weathered wood, wool, wet basalt, mist, warm practical lamps, film grain",
      lighting: "motivated practical light at golden or blue hour, volumetric haze, deep but detailed shadows",
      avoid: "text, logos, oversaturated HDR, glossy CGI, lens-flare overload, posed stock smiles, busy clutter",
      recipes: [
        { id: "hero", label: "Upphafssena", description: "Víð opnunarsena (establishing shot) forsíðunnar.", templateId: "realistic-photography", aspect: "16:9", subject: "an establishing wide shot that opens the story of the business: its place in the Icelandic landscape or its signature space, a small human presence for scale", crop: CROP_WIDE },
        { id: "atmosphere", label: "Sena 2", description: "Miðlungsrammi dýpra inn í sama heim — fyrir festa senu.", templateId: "realistic-photography", aspect: "16:9", subject: "a medium shot deeper inside the same world: the people, craft or experience in motion, same grade and light as the opening shot", crop: CROP_ATMOSPHERE },
        { id: "detail", label: "Nærmynd (insert)", description: "Nærmynd af lykilsmáatriði sögunnar.", templateId: "product-commerce-visual", aspect: "4:5", subject: "a close insert shot of one telling detail (hands, material, tool, product or texture) with shallow depth of field, same grade", crop: CROP_DETAIL },
        { id: "social", label: "Samfélagsmiðlar", description: "Ferningur úr sömu senu fyrir færslur og auglýsingar.", templateId: "realistic-photography", aspect: "1:1", subject: "a square film still from the same sequence with one strong focal point", crop: CROP_SOCIAL },
      ],
    },
    inspiration: "Kvikmyndaleg „scrollytelling“-vefhönnun (festar senur, titilspjöld, Ken Burns) og íslensk kvikmyndataka.",
    cinematic: true,
  },
  {
    id: "warm-craft",
    name: "Hlýtt handverk",
    tagline: "Hlýlegt og persónulegt — fyrir mat, handverk og gestrisni.",
    bestFor: ["Kaffihús og veitingastaðir", "Bakarí", "Handverk og verslanir", "Gistiheimili"],
    keywords: ["kaffi", "veitinga", "bakarí", "matur", "matseð", "handverk", "gisti", "hótel", "verslun", "keramik", "prjón", "brugg", "bístró", "pizz", "kaka"],
    mode: "light",
    tokens: { background: "#f7efe4", surface: "#fffaf2", text: "#2b1d14", muted: "#6b5646", accent: "#a84a22", accentText: "#ffffff", border: "#e5d4bf" },
    fonts: { display: "Young Serif", body: "Figtree", mono: "IBM Plex Mono" },
    displayCase: "normal",
    radius: "round",
    engineTheme: "amplify-ember",
    guidance: {
      overview: "Hlýtt handverk: rjómalitaður grunnur, terracotta-áhersla og vinalegt serif-letur. Síðan á að ilma af nýbökuðu — persónuleg, örlát og skýr um opnunartíma, staðsetningu og bókanir.",
      layout: "Hero með stórri mynd og fyrirsögn; matseðill/vörur í tveggja dálka listum með verði; kafli um söguna með mynd og tilvitnun; opnunartími og kort/heimilisfang alltaf sýnilegt neðarlega.",
      components: "Hnappar: rounded-full, terracotta með hvítum texta; aukahnappur með línu. Spjöld: rounded-2xl, yfirborðslitur, mjúkur skuggi. Merkimiðar (t.d. „Vegan“) sem litlar pillur.",
      motion: "Létt og vinalegt: mjúkt hover-lift á spjöldum (translate -2px), fade-in kafla 400ms. Virtu prefers-reduced-motion.",
      do: ["Sýndu verð og opnunartíma skýrt", "Notaðu raunverulegt orðalag eins og eigandinn tali", "Hafðu bókunar-/pöntunarhnapp efst og neðst"],
      dont: ["Kalt grátt eða blátt litakerfi", "Of mikið af táknum", "Langa textabálka án mynda"],
    },
    visual: {
      direction: "Warm editorial food and craft photography: morning window light, ceramics, wood grain, steam and hands at work, shallow depth of field.",
      materials: "stoneware, oak, linen, flour, copper",
      lighting: "warm morning window light, soft natural shadows",
      avoid: "harsh flash, plastic surfaces, cold blue tones, clutter",
      recipes: recipes({
        hero: ["realistic-photography", "the signature product or craft being made or served, warm and inviting"],
        atmosphere: "a cozy interior corner with window light and natural textures",
        detail: "an appetizing close-up of the signature product or handmade object",
        social: "an overhead or three-quarter still life of the product on a warm table",
      }),
    },
    inspiration: "Hlý „Soft UI“ og handverksstefna (sbr. UI/UX Pro Max stílaflokka).",
  },
  {
    id: "swiss-grid",
    name: "Svissneskt grid",
    tagline: "Nákvæmt, traust og upplýsingaríkt — fyrir sérfræðiþjónustu.",
    bestFor: ["Verkfræði og verktakar", "Lögmenn og endurskoðun", "Iðnaður og B2B", "Fjármálaþjónusta"],
    keywords: ["verkfræð", "lögmann", "lögfræð", "endurskoð", "bókhald", "iðnað", "bygginga", "verktak", "fjármál", "ráðgjaf", "fyrirtækjaþjónust", "b2b", "orku"],
    mode: "light",
    tokens: { background: "#f5f5f2", surface: "#ffffff", text: "#111111", muted: "#535353", accent: "#c8221b", accentText: "#ffffff", border: "#d8d8d2" },
    fonts: { display: "Archivo", body: "Archivo", mono: "IBM Plex Mono" },
    displayCase: "normal",
    radius: "sharp",
    engineTheme: "amplify-nordic",
    guidance: {
      overview: "Alþjóðlegi typografíski stíllinn: strangt grid, sterkt sans-letur, svart á beinhvítu og einn merkjarauður áherslulitur. Traust byggt á skýrleika, tölum og staðreyndum.",
      layout: "12 dálka grid með sýnilegum línum; fyrirsagnir þéttar (tracking-tight, font-bold), númeraðir kaflar (01, 02…) í IBM Plex Mono. Þjónustur í töflu- eða listaformi; lykiltölur í stóru letri.",
      components: "Hnappar: rounded-none, svartir eða rauðir, með ör. Spjöld: hvít með 1px línu, engir skuggar. Töflur með þunnum línum. Merki í mono hástöfum.",
      motion: "Lágmarks hreyfing: hraðar 150–200ms litabreytingar og undirstrikun á hover. Engin skraut-hreyfing. Virtu prefers-reduced-motion.",
      do: ["Notaðu númeraða kafla og skýrt stigveldi", "Sýndu staðreyndir: ár, verkefni, vottanir", "Haltu öllu á gridinu"],
      dont: ["Rúnuð horn og mjúka skugga", "Skrautlegar myndir án tilgangs", "Fleiri en einn áherslulit"],
    },
    visual: {
      direction: "Precise architectural and industrial photography: strong geometry, hard daylight shadows, concrete, steel and glass, graphic composition.",
      materials: "concrete, steel, glass, paper documents",
      lighting: "crisp daylight, hard graphic shadows",
      avoid: "soft dreamy blur, warm filters, clutter, cliché handshake photos",
      recipes: recipes({
        hero: ["architecture-space", "a precise architectural or industrial scene related to the work, strong geometry"],
        atmosphere: "a minimal geometric facade or structure with large calm areas",
        detail: "a precise close-up of a tool, drawing, material or instrument",
        social: "a graphic square composition with strong lines and one red element",
      }),
    },
    inspiration: "International Typographic Style (Swiss Style) og „Brutalism-lite“ úr opnum stílaskrám.",
  },
  {
    id: "soft-calm",
    name: "Mjúk ró",
    tagline: "Kyrrlátt og traustvekjandi — fyrir heilsu og vellíðan.",
    bestFor: ["Heilsa og meðferð", "Sálfræði og ráðgjöf", "Jóga og spa", "Snyrti- og tannlæknastofur"],
    keywords: ["heilsu", "heilbrigð", "sálfræð", "jóga", "yoga", "spa", "nudd", "snyrti", "tannlækn", "læknastof", "vellíðan", "hugleiðsl", "meðferð", "sjúkraþjálf"],
    mode: "light",
    tokens: { background: "#f3f1ec", surface: "#fbfaf7", text: "#25302d", muted: "#5d6965", accent: "#4a6b61", accentText: "#ffffff", border: "#dfdbd2" },
    fonts: { display: "Cormorant", body: "Nunito Sans", mono: "IBM Plex Mono" },
    displayCase: "normal",
    radius: "round",
    engineTheme: "amplify-ember",
    guidance: {
      overview: "Mjúk ró: sandlitaður grunnur, salvíugrænn áherslulitur og fíngert serif-letur. Allt andar — stór bil, mjúk form og skýr, hlýleg skilaboð sem lækka streitu.",
      layout: "Miðlæg en loftmikil hero; þjónustur í 2–3 rólegum spjöldum; kafli um meðferðaraðila með mynd; skýr leið að bókun. Línulengd meginmáls 60–70 stafir.",
      components: "Hnappar: rounded-full, salvíugrænn; aukahnappur ljós. Spjöld: rounded-3xl, mjög mjúkur skuggi. Form með stórum, vinalegum reitum og hjálpartexta.",
      motion: "Hægar öndunarhreyfingar: fade 600ms, mjúkt scale 0.98→1. Engin snögg hreyfing. Virtu prefers-reduced-motion.",
      do: ["Skrifaðu hlýlega og róandi", "Gerðu bókun einfalda og sýnilega", "Notaðu mjúk, lífræn form sem bakgrunn"],
      dont: ["Skæra liti og mikla andstæðu", "Þétt upplýsingaflóð", "Klínískar stockmyndir"],
    },
    visual: {
      direction: "Serene wellness photography: diffused morning light, natural textures of linen, stone and water, muted sage and sand tones, calm empty space.",
      materials: "linen, smooth stone, water, eucalyptus, ceramic",
      lighting: "diffused soft morning light, almost shadowless",
      avoid: "clinical sterile rooms, harsh contrast, saturated colors, posed stock smiles",
      recipes: recipes({
        hero: ["realistic-photography", "a calm treatment space or a peaceful moment of care, natural light"],
        atmosphere: "soft natural textures (water, stone, linen) with lots of calm space",
        detail: "a gentle close-up of natural materials or wellness objects",
        social: "a serene square still life in sage and sand tones",
      }),
    },
    inspiration: "„Soft UI Evolution“ og vellíðunarstílar (sbr. UI/UX Pro Max reglur fyrir heilsu og spa).",
  },
  {
    id: "poster-bold",
    name: "Plakat",
    tagline: "Hávært, grafískt og orkumikið — fyrir viðburði og menningu.",
    bestFor: ["Tónleikar og hátíðir", "Viðburðir", "Íþróttir", "Leikhús og menningarhús"],
    keywords: ["tónleik", "hátíð", "viðburð", "tónlist", "festival", "íþrótt", "leikhús", "klúbb", "partý", "hljómsveit", "miðasala", "ráðstefn"],
    mode: "light",
    tokens: { background: "#f1ece1", surface: "#ffffff", text: "#121212", muted: "#474747", accent: "#1f3bff", accentText: "#ffffff", border: "#121212" },
    fonts: { display: "Anton", body: "Archivo", mono: "JetBrains Mono" },
    displayCase: "uppercase",
    radius: "sharp",
    engineTheme: "amplify-editorial",
    guidance: {
      overview: "Plakatstíll: risastórar þjappaðar fyrirsagnir í hástöfum, pappírsgrunnur, svartar línur og rafmagnsblár áherslulitur. Dagsetningar, staðir og miðar eru hetjurnar.",
      layout: "Fyrirsögn sem fyllir breiddina (clamp 4–10rem, leading-none); dagskrá sem stór listi með dagsetningu, nafni og stað; þykkar 2px línur aðskilja raðir; marquee/borði með næsta viðburði.",
      components: "Hnappar: rounded-none, þykkur svartur rammi eða blár fylltur, hástafir. Spjöld: svartur rammi, engin skuggi. Merki í JetBrains Mono.",
      motion: "Orkumikið en stutt: marquee-borði (virt prefers-reduced-motion), hover snýr litum við (svart/blátt), 150ms.",
      do: ["Gerðu dagsetningar og miðakaup augljós", "Notaðu hástafi aðeins í fyrirsögnum", "Spilaðu með stærðarmun"],
      dont: ["Mjúk rúnuð spjöld", "Daufa pastelliti", "Smátt, hikandi letur"],
    },
    visual: {
      direction: "Bold graphic event photography: high-contrast flash, film grain, motion blur, crowds and stage light, saturated color blocks.",
      materials: "paper posters, stage lights, crowd, concrete",
      lighting: "hard flash and colored stage light, high contrast",
      avoid: "calm corporate scenes, soft pastel light, empty rooms",
      recipes: recipes({
        hero: ["realistic-photography", "an energetic moment of the event or performance with motion and contrast"],
        atmosphere: "abstract stage light, grain and color blocks suitable behind huge type",
        detail: "a graphic close-up (ticket, instrument, equipment) with hard flash",
        social: "a bold square poster-like photograph with one strong color block",
      }),
    },
    inspiration: "Svissnesk plakatlist og „Neubrutalism“ úr opnum stílaskrám.",
  },
  {
    id: "clear-glass",
    name: "Tært gler",
    tagline: "Kyrrlátt, nákvæmt og fljótandi — í anda hönnunarreglna Apple.",
    bestFor: ["Tæknivörur og öpp", "Vörukynningar og forsölur", "Hönnunarvörur og verslun", "Fjártækni og áskrift"],
    keywords: ["apple", " ios", "iphone", "macbook", "glass", "gler", "tært", "fágað", "vörukynning", "kynningarsíð", "græj", "raftæk", "heyrnartól", "snjallúr", "forsala", "launch"],
    mode: "light",
    tokens: { background: "#f4f4f6", surface: "#ffffff", text: "#151517", muted: "#5e5e66", accent: "#0a63d1", accentText: "#ffffff", border: "#d6d6dc" },
    fonts: { display: "Inter", body: "Inter", mono: "JetBrains Mono" },
    displayCase: "normal",
    radius: "round",
    engineTheme: "amplify-nordic",
    guidance: {
      overview: "Tært gler: kyrrlátt og nákvæmt vöruútlit í anda hönnunarreglna Apple — ljós hlutlaus grunnur, eitt kerfislegt sans-letur með þéttu leturbili í stórum fyrirsögnum, gegnsæ efni og mjúk, fljótandi hreyfing. Varan eða verkefnið er í aðalhlutverki; viðmótið víkur.",
      layout: "Stórir, rólegir kaflar með einni hugmynd hver: mjög stór fyrirsögn (clamp 2.75rem–5.5rem, font-semibold) miðjuð eða vinstrijöfnuð, stutt undirfyrirsögn í daufum texta og tvær aðgerðir (aðalhnappur + textahlekkur með ›). Mikið loft (py-24 til py-40), hámarksbreidd um 1120px, eiginleikar í breiðum rúnuðum spjöldum (bento-grid) á ljósum fleti. Föst, gegnsæ efri stika (h-12 til h-14).",
      components: "Hnappar: rounded-full, fylltur áherslulitur, minnst 44px há, active:scale-[0.97]; aukaaðgerð sem textahlekkur í áherslulit með ›. Spjöld: rounded-3xl, hvít á ljósgráum grunni, enginn rammi eða 1px mjög daufur, mjúkur stór skuggi. Efri stika: bg-white/70 backdrop-blur-xl backdrop-saturate-150 með daufri neðri línu. Tæknilýsingar og verð í töflu með léttum línum og tabular-nums.",
      motion: "Kyrrlát, fjaðurlík hreyfing: kaflar birtast með opacity + translateY(12–16px) og ease-out cubic-bezier(0.22,1,0.36,1) á 300–500ms, ekkert skopp; þrýstingur svarar strax (100ms); valmyndir vaxa frá hnappnum og lokast sömu leið; gegnsæ lög birtast með blur og opacity saman. Virtu prefers-reduced-motion og prefers-reduced-transparency.",
      do: ["Þétt leturbil í stórum fyrirsögnum (-0.02 til -0.03em)", "Ein hugmynd á hvern kafla með miklu lofti", "Gegnsæ efri stika sem efnið rennur undir", "Nákvæm, lýsandi heiti í valmynd"],
      dont: ["Merki, vörur eða letur Apple (t.d. SF Pro) — aðeins anda reglnanna", "Harðar svartar línur og þunga skugga", "Skopp og langar hreyfingar sem tefja", "Gegnsætt lag ofan á öðru gegnsæju lagi"],
    },
    visual: {
      direction: "Calm studio product photography: a single hero object floating on a seamless, softly lit backdrop, enormous negative space, precise soft contact shadows and quiet premium restraint; colours drawn from the palette.",
      materials: "anodized aluminium, frosted glass, polished ceramic, soft-touch matte surfaces, fine fabric",
      lighting: "large diffused softbox light with gentle falloff, subtle rim highlights and soft reflections",
      avoid: "brand logos, Apple products or lookalike devices, readable screen text, clutter, harsh shadows, neon glow",
      recipes: recipes({
        hero: ["product-commerce-visual", "the project's core product or a symbolic object as a pristine floating studio hero shot, generous empty space on the left"],
        atmosphere: "an almost empty, softly graded light-grey studio cyclorama with a faint glass refraction",
        detail: "a macro close-up of a refined material edge, brushed aluminium meeting frosted glass",
        social: "a square studio composition of one object on a soft pale backdrop with a single blue accent",
      }),
    },
    inspiration: "Opna apple-design skillið (Emil Kowalski, MIT) sem dregur saman hönnunarreglur úr WWDC-fyrirlestrum Apple fyrir vefinn — án merkja, leturs eða myndefnis Apple.",
  },
  {
    id: "product-clarity",
    name: "Skýr vara",
    tagline: "Hreint, hratt og nytsamlegt — fyrir öpp og kerfi.",
    bestFor: ["SaaS og öpp", "Mælaborð og innri kerfi", "Bókunarkerfi", "Áskriftarþjónusta"],
    keywords: ["app", "kerfi", "mælaborð", "dashboard", "saas", "bókunarkerf", "crm", "stjórnborð", "skráning", "áskrift", "birgða", "yfirlit", "verkbókhald"],
    mode: "light",
    tokens: { background: "#f6f7f9", surface: "#ffffff", text: "#0f172a", muted: "#556074", accent: "#1d4fd7", accentText: "#ffffff", border: "#e2e6ee" },
    fonts: { display: "Plus Jakarta Sans", body: "Plus Jakarta Sans", mono: "JetBrains Mono" },
    displayCase: "normal",
    radius: "soft",
    engineTheme: "amplify-nordic",
    guidance: {
      overview: "Skýr vara: hlutlaus ljós grunnur, einn traustur blár áherslulitur og eitt nútímalegt sans-letur. Hönnunin hverfur á bak við verkefnið — hraði, skýrleiki og stöður skipta mestu.",
      layout: "App-skel: hliðarvalmynd eða efri stika, efnissvæði með hámarksbreidd, 8px bilakerfi. Gögn í töflum og spjöldum með skýrum fyrirsögnum; tómar stöður, hleðslustöður og villustöður alltaf hannaðar.",
      components: "Hnappar: rounded-lg, 40px, fylltur blár; aukahnappur grár. Spjöld: hvít, 1px lína, mjög lítill skuggi. Töflur með sticky haus; stöðumerki (badges) með texta, ekki bara lit. Tölur í JetBrains Mono tabular-nums.",
      motion: "Hagnýt hreyfing: 150ms hover/focus, skeleton-hleðsla, mjúk opnun á valmyndum. Virtu prefers-reduced-motion.",
      do: ["Hannaðu tómar, hleðslu- og villustöður", "Notaðu tabular-nums fyrir tölur", "Haltu aðgerðum nálægt gögnunum"],
      dont: ["Fjólubláa AI-gradients og glóa", "Skrautmyndir í vinnusvæði", "Lítinn litamun á texta"],
    },
    visual: {
      direction: "Clean product visuals: abstract UI-adjacent compositions, soft studio light, glass and matte surfaces, subtle depth; devices only without readable text.",
      materials: "matte plastic, frosted glass, soft paper, aluminium",
      lighting: "soft studio light with gentle gradients",
      avoid: "readable screen text, purple neon glow, busy stock offices",
      recipes: recipes({
        hero: ["ui-screenshot-system", "an abstract, elegant product composition suggesting the app's value (no readable text)"],
        atmosphere: "a soft abstract gradient-free studio surface with subtle depth",
        detail: "a close-up of a person using a phone or laptop in a calm Nordic setting (screen not readable)",
        social: "a clean square product composition with one blue accent object",
      }),
    },
    inspiration: "Nútímaleg SaaS-kerfi og „Minimalism“ úr opnum stílaskrám (án vörumerkja annarra).",
  },
  {
    id: "playful-community",
    name: "Leikandi samfélag",
    tagline: "Glaðlegt, litríkt og aðgengilegt — fyrir fólk og félög.",
    bestFor: ["Leikskólar og frístund", "Íþróttafélög", "Samtök og félög", "Námskeið"],
    keywords: ["barn", "börn", "leikskól", "frístund", "íþróttafélag", "félag", "samtök", "fjölskyld", "skóli", "námskeið", "sumarbúð", "sjálfboðal", "kór"],
    mode: "light",
    tokens: { background: "#fff7ea", surface: "#ffffff", text: "#211b3d", muted: "#5b5577", accent: "#c2245d", accentText: "#ffffff", border: "#eedfc8" },
    fonts: { display: "Bricolage Grotesque", body: "Nunito", mono: "JetBrains Mono" },
    displayCase: "normal",
    radius: "round",
    engineTheme: "amplify-ember",
    guidance: {
      overview: "Leikandi samfélag: hlýr grunnur, hindberjarauður áherslulitur með glaðlegum aukalitum (sól, himinn, mosi) í formum, og karakterríkt grotesk-letur. Aðgengilegt fyrir alla aldurshópa.",
      layout: "Hero með mynd af fólki og lífrænum formum; viðburðir/námskeið í litríkum spjöldum; skýr skráningarleið; myndasafn; algengar spurningar. Stórir smellifletir.",
      components: "Hnappar: rounded-full, stórir (48px), hindberjarauðir. Spjöld: rounded-3xl með litaðri brún efst. Merki sem litríkar pillur með texta.",
      motion: "Glaðleg en hófleg: hover-wiggle eða lift (200ms), formin svífa hægt (virt prefers-reduced-motion).",
      do: ["Notaðu raunverulegt fólk og samfélag", "Skrifaðu einfalt og hlýtt mál", "Gerðu skráningu augljósa"],
      dont: ["Barnalegt Comic-letur", "Of marga liti í texta", "Litla smellifleti"],
    },
    visual: {
      direction: "Joyful community photography: candid people, bright natural daylight, colorful props and playful paper-cut shapes, genuine moments.",
      materials: "colorful paper, fabric, wood toys, sports gear",
      lighting: "bright natural daylight, cheerful",
      avoid: "posed corporate stock, dark moody scenes, identifiable children's faces in close-up",
      recipes: recipes({
        hero: ["realistic-photography", "a joyful candid community moment related to the organisation, people seen from a respectful distance"],
        atmosphere: "playful paper-cut shapes and color fields that frame text",
        detail: "a cheerful close-up of the activity's objects (gear, crafts, materials)",
        social: "a bright square composition with playful shapes and one human moment",
      }),
    },
    inspiration: "„Playful/Claymorphism-lite“ og aðgengileg samfélagshönnun úr opnum stílaskrám.",
  },
];

export const DEFAULT_DESIGN_SKILL_ID: DesignSkillId = "nordic-editorial";

export function getDesignSkill(id: DesignSkillId | string | undefined | null): DesignSkill {
  return DESIGN_SKILLS.find(skill => skill.id === id) ?? DESIGN_SKILLS[0];
}

/** Legacy projects only have a structured-renderer theme. */
export function skillForEngineTheme(themeId: DesignThemeId | undefined): DesignSkillId {
  if (themeId === "amplify-editorial") return "lava-cinematic";
  if (themeId === "amplify-ember") return "warm-craft";
  return "nordic-editorial";
}

/** Deterministic automatic choice: keyword score over the prompt (+ plan); ties keep catalog order. */
export function pickDesignSkill(text: string, fallback: DesignSkillId = DEFAULT_DESIGN_SKILL_ID): DesignSkillId {
  const haystack = ` ${text.toLowerCase()} `;
  let best: { id: DesignSkillId; score: number } = { id: fallback, score: 0 };
  for (const skill of DESIGN_SKILLS) {
    const score = skill.keywords.reduce((sum, keyword) => sum + (haystack.includes(keyword) ? 1 : 0), 0);
    if (score > best.score) best = { id: skill.id, score };
  }
  return best.id;
}

export type EffectiveDesign = {
  source: "skill" | "design-md" | "direction";
  skillId: DesignSkillId;
  name: string;
  mode: "light" | "dark";
  tokens: DesignTokens;
  fonts: DesignFonts;
  displayCase: DesignSkill["displayCase"];
  radius: DesignRadius;
  engineTheme: DesignThemeId;
  guidance: DesignSkill["guidance"];
  /** Imported DESIGN.md prose (design-md source only). */
  prose?: string;
  visual: DesignSkill["visual"];
  /** Scroll-driven scenes with @amplify/motion (KVIKMYNDAHAMUR in the codegen prompt). */
  cinematic: boolean;
  /** Phase 72: the project's own art direction (direction source only). */
  direction?: ArtDirection;
};

type SpecLike = Pick<AppSpec, "theme"> & { design?: DesignSpec };

export function effectiveDesign(design: DesignSpec | undefined, themeId?: DesignThemeId): EffectiveDesign {
  const skill = getDesignSkill(design?.skillId ?? skillForEngineTheme(themeId));
  const base: EffectiveDesign = {
    source: "skill",
    skillId: skill.id,
    name: skill.name,
    mode: skill.mode,
    tokens: skill.tokens,
    fonts: skill.fonts,
    displayCase: skill.displayCase,
    radius: skill.radius,
    engineTheme: skill.engineTheme,
    guidance: skill.guidance,
    visual: skill.visual,
    cinematic: skill.cinematic === true,
  };
  const direction = design?.direction;
  if (direction) {
    const root = getDesignSkill(direction.baseSkillId);
    return {
      ...base,
      source: "direction",
      skillId: root.id,
      name: direction.name,
      mode: direction.mode,
      tokens: direction.tokens,
      fonts: direction.fonts,
      displayCase: direction.displayCase,
      radius: direction.radius,
      engineTheme: direction.mode === root.mode ? root.engineTheme : direction.mode === "dark" ? "amplify-editorial" : "amplify-nordic",
      guidance: {
        overview: `${direction.essence} (${direction.movement})`,
        layout: direction.layout,
        components: `Einkenni: ${direction.signature.join(" · ")}`,
        motion: direction.motion,
        do: direction.principles,
        dont: direction.avoid,
      },
      visual: { ...root.visual, direction: direction.imagery },
      cinematic: root.cinematic === true,
      direction,
    };
  }
  const custom = design?.custom;
  if (!custom) return base;
  const recipeBase = getDesignSkill(custom.baseSkillId);
  return {
    ...base,
    source: "design-md",
    skillId: recipeBase.id,
    name: custom.name,
    mode: custom.mode,
    tokens: custom.tokens,
    fonts: custom.fonts,
    displayCase: "normal",
    radius: custom.radius,
    engineTheme: custom.mode === "dark" ? "amplify-editorial" : recipeBase.engineTheme,
    guidance: { ...recipeBase.guidance, overview: custom.overview || recipeBase.guidance.overview },
    prose: custom.prose,
    visual: { ...recipeBase.visual, direction: custom.visualDirection },
    cinematic: recipeBase.cinematic === true,
  };
}

export function resolveDesign(spec: SpecLike): EffectiveDesign {
  return effectiveDesign(spec.design, spec.theme?.themeId);
}

export function visualRecipe(design: EffectiveDesign, usage: VisualUsage): VisualRecipe {
  return design.visual.recipes.find(recipe => recipe.id === usage) ?? design.visual.recipes[0];
}

export function usageRole(usage: VisualUsage): VisualAssetRole {
  if (usage === "atmosphere") return "background";
  if (usage === "detail") return "product";
  return usage;
}

export function visualUsageLabel(usage: VisualUsage | undefined): string {
  if (usage === "hero") return "hetjumynd";
  if (usage === "atmosphere") return "stemningsmynd";
  if (usage === "detail") return "nærmynd";
  if (usage === "social") return "samfélagsmiðlamynd";
  return "mynd";
}

/** Palette handed to the Visual Kit and the marketing studio (max 5, 6-digit hex). */
export function designPalette(design: EffectiveDesign): string[] {
  const { background, text, accent, surface, muted } = design.tokens;
  return [...new Set([background, text, accent, surface, muted].map(color => color.toLowerCase()))].slice(0, 5);
}

/**
 * Applies a design to a spec: the design itself plus the derived renderer theme and Visual Kit
 * direction/palette (so legacy preview, image generation and marketing follow the same skill).
 */
export function applyDesignToSpec<T extends AppSpec>(spec: T, design: DesignSpec): T {
  const parsed = designSpecSchema.parse(design);
  const resolved = effectiveDesign(parsed, spec.theme.themeId);
  return {
    ...spec,
    design: parsed,
    theme: {
      ...spec.theme,
      themeId: resolved.engineTheme,
      accent: resolved.tokens.accent,
      surface: resolved.mode,
      radius: resolved.radius,
    },
    visualKit: {
      ...spec.visualKit,
      themeId: resolved.engineTheme,
      direction: resolved.visual.direction.slice(0, 280),
      palette: designPalette(resolved),
    },
  };
}

/** Request used to restyle existing code with the project's (new) design skill. */
export function restyleRequest(design: EffectiveDesign): string {
  if (design.direction) {
    return `Endurhannaðu allt appið samkvæmt LISTRÆNU STEFNUNNI „${design.name}“: endurbyggðu forsíðuna í þeirri kaflaröð og uppbyggingu sem stefnan lýsir, gerðu einkennin sýnileg, fylgdu leturkerfinu, litunum, hreyfingunni og röddinni (fyrirsagnir og hnappatextar mega fá nýjan tón). Haltu öllum síðum, leiðum, gögnum, formum og staðreyndum óbreyttum.`;
  }
  return `Endurhannaðu útlit alls appsins samkvæmt HÖNNUNARSKILLINU „${design.name}“: litir, letur, form, bil, íhlutir og hreyfingar eins og skillið lýsir. Haltu öllu efni, síðum, leiðum, gögnum og formum óbreyttum.`;
}

export function insertAssetRequest(asset: { label: string; usage?: VisualUsage; src?: string; alt: string }): string {
  const usage = visualUsageLabel(asset.usage);
  const placement = asset.usage === "hero" || !asset.usage
    ? "í hero-hluta forsíðunnar"
    : asset.usage === "atmosphere"
      ? "sem bakgrunn í kafla eða CTA-hluta (með yfirlagningu fyrir læsileika)"
      : asset.usage === "detail"
        ? "í þjónustu-, vöru- eða „um okkur“-kafla"
        : "í kafla sem kynnir vörumerkið eða samfélagsmiðla";
  return `Settu Visual Kit myndina „${asset.label}“ (${usage}) inn ${placement}. Notaðu nákvæmlega slóðina ${asset.src ?? ""} í <img> með alt-texta „${asset.alt}“, object-cover og virtu crop/text-safe reglu myndarinnar. Haltu öðru efni óbreyttu.`;
}

/** CSS custom properties for previews/specimens of a design in the builder UI. */
export function designPreviewVars(design: EffectiveDesign): Record<string, string> {
  return {
    "--skill-bg": design.tokens.background,
    "--skill-surface": design.tokens.surface,
    "--skill-text": design.tokens.text,
    "--skill-muted": design.tokens.muted,
    "--skill-accent": design.tokens.accent,
    "--skill-accent-text": design.tokens.accentText,
    "--skill-border": design.tokens.border,
    "--skill-display": fontStack(design.fonts.display),
    "--skill-body": fontStack(design.fonts.body),
    "--skill-radius": design.radius === "sharp" ? "0px" : design.radius === "round" ? "22px" : "10px",
  };
}

export function radiusLabel(radius: DesignRadius) {
  return radius === "sharp" ? "Hvöss horn" : radius === "round" ? "Rúnuð form" : "Mjúk horn";
}

export function fontWeightsLabel(family: string) {
  return runtimeFont(family)?.weights ?? "";
}

// ---- DESIGN.md export ------------------------------------------------------------------

function yamlString(value: string) {
  return JSON.stringify(value);
}

/** DESIGN.md (Google Labs spec, alpha) with an `x-amplify-visual-kit` extension key. */
export function designToDesignMd(design: EffectiveDesign, projectName: string): string {
  const { tokens, fonts } = design;
  const lines = [
    "---",
    `version: "alpha"`,
    `name: ${yamlString(design.name)}`,
    `description: ${yamlString(`Hönnunarkerfi fyrir ${projectName} — búið til í Amplify.`)}`,
    "colors:",
    `  primary: ${yamlString(tokens.text)}`,
    `  secondary: ${yamlString(tokens.muted)}`,
    `  tertiary: ${yamlString(tokens.accent)}`,
    `  on-tertiary: ${yamlString(tokens.accentText)}`,
    `  neutral: ${yamlString(tokens.background)}`,
    `  surface: ${yamlString(tokens.surface)}`,
    `  outline: ${yamlString(tokens.border)}`,
    "typography:",
    "  h1:",
    `    fontFamily: ${yamlString(fonts.display)}`,
    `    fontSize: 3.5rem`,
    "  body-md:",
    `    fontFamily: ${yamlString(fonts.body)}`,
    `    fontSize: 1rem`,
    ...(fonts.mono ? ["  label-mono:", `    fontFamily: ${yamlString(fonts.mono)}`, "    fontSize: 0.75rem"] : []),
    "rounded:",
    `  md: ${design.radius === "sharp" ? "0px" : design.radius === "round" ? "20px" : "10px"}`,
    "components:",
    "  button-primary:",
    `    backgroundColor: "{colors.tertiary}"`,
    `    textColor: "{colors.on-tertiary}"`,
    `    rounded: "{rounded.md}"`,
    "  card:",
    `    backgroundColor: "{colors.surface}"`,
    `    textColor: "{colors.primary}"`,
    "x-amplify-visual-kit:",
    `  skill: ${yamlString(design.skillId)}`,
    `  direction: ${yamlString(design.visual.direction)}`,
    `  materials: ${yamlString(design.visual.materials)}`,
    `  lighting: ${yamlString(design.visual.lighting)}`,
    `  avoid: ${yamlString(design.visual.avoid)}`,
    "  recipes:",
    ...design.visual.recipes.flatMap(recipe => [
      `    - id: ${recipe.id}`,
      `      aspect: ${yamlString(recipe.aspect)}`,
      `      subject: ${yamlString(recipe.subject)}`,
    ]),
    "---",
    "",
    "## Overview",
    "",
    design.guidance.overview,
    ...(design.prose ? ["", design.prose] : []),
    "",
    ...(design.direction ? artDirectionMarkdown(design.direction) : []),
    "## Colors",
    "",
    `- **Primary (${tokens.text}):** texti og fyrirsagnir.`,
    `- **Secondary (${tokens.muted}):** daufur texti og lýsigögn.`,
    `- **Tertiary (${tokens.accent}):** eini áherslu- og aðgerðaliturinn.`,
    `- **Neutral (${tokens.background}):** grunnur síðunnar.`,
    `- **Surface (${tokens.surface}):** spjöld og fletir.`,
    "",
    "## Typography",
    "",
    `Fyrirsagnir í ${fonts.display}${design.displayCase === "uppercase" ? " (hástafir)" : ""}, meginmál í ${fonts.body}${fonts.mono ? `, merki og tölur í ${fonts.mono}` : ""}.`,
    "",
    "## Layout",
    "",
    design.guidance.layout,
    "",
    "## Shapes",
    "",
    `${radiusLabel(design.radius)}.`,
    "",
    "## Components",
    "",
    design.guidance.components,
    "",
    "## Do's and Don'ts",
    "",
    ...design.guidance.do.map(item => `- Gerðu: ${item}`),
    ...design.guidance.dont.map(item => `- Forðastu: ${item}`),
    "",
    "## Visual Kit",
    "",
    design.visual.direction,
    "",
    ...design.visual.recipes.map(recipe => `- **${recipe.label} (${recipe.aspect}):** ${recipe.description} Text-safe: ${recipe.crop.textSafe}.`),
    "",
  ];
  return lines.join("\n");
}

/** Phase 72: the art direction as DESIGN.md prose (concept, principles, voice, composition). */
function artDirectionMarkdown(direction: ArtDirection): string[] {
  return [
    "## Art Direction",
    "",
    `**${direction.name}** — ${direction.movement}. ${direction.adjectives.join(", ")}.`,
    "",
    ...direction.principles.map(item => `- ${item}`),
    "",
    "### Signature",
    "",
    ...direction.signature.map(item => `- ${item}`),
    "",
    "### Typography system",
    "",
    direction.typography,
    "",
    "### Voice",
    "",
    direction.voice,
    "",
    ...direction.voiceExamples.map(item => `> ${item}`),
    "",
    "### Home composition",
    "",
    ...direction.sections.map((section, index) => `${index + 1}. **${section.kind}:** ${section.composition}`),
    "",
  ];
}

export const DESIGN_TEMPLATE_IDS = visualTemplateIdSchema.options;
