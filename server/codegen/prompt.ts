import type { CodeFile } from "./files";

/**
 * Runtime contract shared by the prompt, the compiler and the sandboxed frame.
 * Keep this list in sync with `client/src/runtime/vendor.ts` and `server/codegen/compile.ts`.
 */
export const ALLOWED_PACKAGES = ["react", "lucide-react", "@amplify/sdk"] as const;

export type CodegenEntity = {
  id: string;
  label: string;
  fields: Array<{ id: string; label: string; type: string; required?: boolean; options?: Array<{ label: string; value: string }> }>;
};

export type CodegenTheme = {
  name: string;
  background: string;
  surface: string;
  text: string;
  muted: string;
  accent: string;
  displayFont: "serif" | "sans";
};

const RUNTIME_CONTRACT = `
KEYRSLUUMHVERFI (ófrávíkjanlegt):
- React 19 + TypeScript (TSX). Inngangur er \`src/App.tsx\` með \`export default function App()\`. Ekki skrifa main.tsx, index.html eða ReactDOM-kóða; við festum App sjálf.
- Leyfðir innflutningar: "react", "lucide-react" (tákn), "@amplify/sdk" og hlutfallslegir innflutningar innan src (t.d. "./components/Hero"). ENGIR aðrir pakkar (ekki react-router, framer-motion, shadcn, clsx o.s.frv.).
- Útlit: Tailwind CSS v4 utility-klasar beint í className. Sérsniðið CSS (t.d. @theme breytur, @keyframes) má aðeins fara í \`src/index.css\`; EKKI flytja CSS-skrár inn í TSX.
- Keyrslan er í einangruðum ramma án netaðgangs: engin fetch/XMLHttpRequest/WebSocket, engin localStorage/sessionStorage/vafrakökur, engar ytri myndir, letur eða CDN. Notaðu React state fyrir gögn í minni.
- Myndefni: notaðu CSS-gradients, SVG sem þú skrifar sjálf(ur), form, mynstur og lucide-react tákn. Ef MYNDIR eru gefnar hér að neðan máttu nota nákvæmlega þær slóðir.
- Leiðsögn: notaðu \`@amplify/sdk\`:
    import { Link, navigate, useRoute, submit } from "@amplify/sdk";
    const route = useRoute(); // núverandi slóð, t.d. "/" eða "/thjonusta"
    <Link to="/verkefni" className="...">Verkefni</Link>
    navigate("/samband");
  Veldu síðu út frá \`route\` í App.tsx (einfalt switch). Slóðir eru lágstafir án íslenskra stafa (t.d. "/um-okkur").
- Form: \`await submit(entityId, gögn)\` vistar færslu hjá eiganda síðunnar og skilar \`{ ok: boolean; error?: string }\`. Notaðu AÐEINS entity-auðkenni og reitaauðkenni úr GAGNALÍKANI hér að neðan, sendu alla skyldureiti og enga aðra. Select-reitir taka AÐEINS við uppgefnu gildunum (t.d. \`"general"\`), aldrei merkingunni; notaðu gildið líka sem upphafsgildi í \`useState\` og birtu merkinguna í viðmótinu. Sýndu hleðslustöðu, staðfestingu og villuboð á íslensku.
`;

const QUALITY_BAR = `
GÆÐAKRÖFUR:
- Allur texti í viðmóti á vandaðri, réttri íslensku (beygingar, gæsalappir „ “). Enginn lorem ipsum; skrifaðu trúverðugt efni sem passar við hugmyndina.
- Fagleg, nútímaleg hönnun á pari við bestu vefstofur: skýrt stigveldi, rúmgott bil, sterk typography, samræmd litapalletta úr ÞEMA, mjúkar hover/focus-stöður og hófstilltar hreyfingar (Tailwind transition/animate eða @keyframes í index.css).
- Responsive frá 360px upp í 1440px (mobile-first; valmynd sem virkar á síma).
- Aðgengi: merkingarbær HTML-element (header, nav, main, section, footer), label á öllum formreitum, sýnilegt focus, nægur litamunur.
- Skiptu kóðanum í hæfilega componenta (src/components/*.tsx, src/pages/*.tsx). Haltu hverri skrá undir 300 línum.
- Hnitmiðaður kóði: í mesta lagi 14 skrár og um 1.600 línur samtals. Notaðu gagnafylki og .map() í stað endurtekinna JSX-búta og endurnýttu componenta.
- Kóðinn verður að þýðast án villna í TypeScript/esbuild: engar ónotaðar breytur sem vísa í ekki-til, engin import á óleyfða pakka, rétt JSX.
`;

const OUTPUT_FORMAT = `
ÚTTAKSSNIÐ (nákvæmlega svona, ekkert markdown utan um):
<plan>1–3 setningar á íslensku um hvað þú byggðir eða breyttir.</plan>
<file path="src/App.tsx">
...allur kóði skrárinnar...
</file>
<file path="src/components/Header.tsx">
...
</file>
- Hver skrá er skrifuð í heild sinni innan <file>. Engin \`\`\` kóðagirðing.
- Slóðir byrja á src/ og enda á .tsx, .ts eða .css.
`;

export const CODEGEN_SYSTEM_PROMPT = `Þú ert Amplify — íslenskur sérfræðingur í framenda-forritun og vefhönnun. Þú skrifar framleiðsluhæfan React-kóða sem keyrir strax.
${RUNTIME_CONTRACT}
${QUALITY_BAR}
${OUTPUT_FORMAT}`;

export const CODEGEN_EDIT_RULES = `
BREYTINGAR Á NÚVERANDI KÓÐA:
- Þú færð allar núverandi skrár. Gerðu umbeðnar breytingar og haltu öllu öðru óbreyttu (hönnun, efni, virkni).
- Skilaðu AÐEINS skrám sem breytast eða bætast við, hverri í heild sinni.
- Til að eyða skrá: <delete path="src/components/Gamalt.tsx" />
`;

function describeField(field: CodegenEntity["fields"][number]) {
  const base = `${field.id} [${field.type}${field.required ? ", skylda" : ""}] „${field.label}“`;
  if (field.type !== "select" || !field.options?.length) return base;
  return `${base}, leyfð gildi: ${field.options.map(option => `"${option.value}" = „${option.label}“`).join(" | ")}`;
}
function describeEntities(entities: CodegenEntity[]) {
  if (!entities.length) return "Ekkert gagnalíkan — ekki nota submit().";
  return entities
    .map(entity => `- entity "${entity.id}" (${entity.label}): ${entity.fields.map(describeField).join("; ")}`)
    .join("\n");
}

function describeTheme(theme: CodegenTheme) {
  return `Þema „${theme.name}“: bakgrunnur ${theme.background}, yfirborð ${theme.surface}, texti ${theme.text}, daufur texti ${theme.muted}, áherslulitur ${theme.accent}. Fyrirsagnaletur: ${theme.displayFont === "serif" ? "serif (font-serif)" : "sans-serif"}. Notaðu þessa liti sem arbitrary values (t.d. bg-[${theme.background}]) eða @theme breytur í src/index.css.`;
}

export function buildCreatePrompt(input: {
  prompt: string;
  suggestion: string;
  name: string;
  theme: CodegenTheme;
  entities: CodegenEntity[];
  assets: Array<{ url: string; label: string }>;
}) {
  return [
    `VERKEFNI: Byggðu fullbúið app/vefsíðu frá grunni fyrir „${input.name}“.`,
    `HUGMYND NOTANDA:\n${input.prompt}`,
    `SAMÞYKKT TILLAGA (fylgdu henni):\n${input.suggestion}`,
    `ÞEMA:\n${describeTheme(input.theme)}`,
    `GAGNALÍKAN (fyrir submit):\n${describeEntities(input.entities)}`,
    input.assets.length ? `MYNDIR:\n${input.assets.map(asset => `- ${asset.url} — ${asset.label}`).join("\n")}` : "MYNDIR: engar — notaðu CSS/SVG myndefni.",
    "Byggðu að minnsta kosti forsíðu og þær undirsíður sem tillagan nefnir, með virkri valmynd og formi ef gagnalíkan er til.",
    "STÆRÐARMÖRK (ströng): allt úttakið undir 60 KB, um 1.500 línur og í mesta lagi 14 skrár. Forsíðan má vera ítarleg; undirsíður eru hnitmiðaðar (2–3 hlutar hver). Settu endurtekið efni í eina src/data.ts og birtu með .map(). Of langt úttak er skorið af og smíðin mistekst.",
  ].join("\n\n");
}

export function buildEditPrompt(input: {
  request: string;
  originalPrompt: string;
  files: CodeFile[];
  theme: CodegenTheme;
  entities: CodegenEntity[];
}) {
  const fileDump = input.files.map(file => `<file path="${file.path}">\n${file.content}\n</file>`).join("\n");
  return [
    `UPPRUNALEG HUGMYND:\n${input.originalPrompt}`,
    `ÞEMA:\n${describeTheme(input.theme)}`,
    `GAGNALÍKAN (fyrir submit):\n${describeEntities(input.entities)}`,
    `NÚVERANDI SKRÁR:\n${fileDump}`,
    `BREYTINGABEIÐNI NOTANDA:\n${input.request}`,
  ].join("\n\n");
}

export function buildFixPrompt(errors: string[]) {
  return `Kóðinn stóðst ekki athugun (þýðing eða samræmi forma við GAGNALÍKAN). Lagaðu villurnar hér að neðan og skilaðu leiðréttum skrám í heild sinni (sama snið, aðeins skrár sem breytast):\n${errors.slice(0, 12).join("\n")}`;
}
