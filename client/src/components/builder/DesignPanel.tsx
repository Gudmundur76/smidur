import { trpc } from "@/lib/trpc";
import { getSectionPattern } from "@shared/sectionPatterns";
import {
  DESIGN_SKILLS,
  designPreviewVars,
  effectiveDesign,
  insertAssetRequest,
  radiusLabel,
  restyleRequest,
  type ArtDirection,
  type DesignSkillId,
  type EffectiveDesign,
  type VisualUsage,
} from "@shared/designSkills";
import { CRAFT_CHECKS, CRAFT_SOURCE_LABEL, polishRequest } from "@shared/craft";
import { CINEMATIC_CHECKS, cinematicRequest } from "@shared/cinematic";
import { runtimeFontFaceCss } from "@shared/runtimeFonts";
import { Check, Clapperboard, Copy, Download, FileUp, ImagePlus, Loader2, Megaphone, Palette, Share2, Sparkles, Wand2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Link } from "wouter";
import { CommonsPhotoSearch } from "./CommonsPhotoSearch";
import { SocialShareDialog, useSocialAccess, type ShareSourceInput } from "@/components/social/SocialShareDialog";
import { ArtDirectionPicker } from "@/components/design/ArtDirectionPicker";
import { AssetPipelinePanel } from "@/components/design/AssetPipelinePanel";
import { useLang, useT } from "@/lib/i18n";

const FONT_STYLE_ID = "amplify-runtime-fonts";
const DESIGN_MD_MAX = 60_000;

/** Loads the self-hosted runtime fonts once so skill specimens render in their real typefaces. */
function useRuntimeFonts() {
  useEffect(() => {
    if (document.getElementById(FONT_STYLE_ID)) return;
    const style = document.createElement("style");
    style.id = FONT_STYLE_ID;
    // Generated from the allow-listed font table only (no user input).
    style.textContent = runtimeFontFaceCss("");
    document.head.appendChild(style);
  }, []);
}

function errorText(error: unknown, fallback: string) {
  return error instanceof Error && error.message ? error.message : fallback;
}

function Specimen({ design, compact = false }: { design: EffectiveDesign; compact?: boolean }) {
  const t = useT();
  const vars = designPreviewVars(design) as CSSProperties;
  return (
    <div className={compact ? "skill-specimen compact" : "skill-specimen"} style={vars} aria-hidden="true">
      <span className="skill-specimen-kicker">{design.mode === "dark" ? t("Dökkt", "Dark") : t("Ljóst", "Light")} · {radiusLabel(design.radius)}</span>
      <strong className={design.displayCase === "uppercase" ? "upper" : ""}>{t("Þú býrð til.", "You create.")}</strong>
      {!compact && <p>{t("Íslenskir stafir: Þ Ð Æ Ö á é í ó ú ý — ", "Icelandic characters: Þ Ð Æ Ö á é í ó ú ý — ")}{design.fonts.display} {t("og", "and")} {design.fonts.body}.</p>}
      <div className="skill-specimen-row">
        <span className="skill-specimen-btn">{t("Hafa samband", "Contact us")}</span>
        <span className="skill-swatches">
          {[design.tokens.background, design.tokens.surface, design.tokens.text, design.tokens.muted, design.tokens.accent].map((color, index) => (
            <i key={`${color}-${index}`} style={{ background: color }} />
          ))}
        </span>
      </div>
    </div>
  );
}

const SCENE_USAGES: ReadonlyArray<{ usage: VisualUsage; labels: { is: string; en: string }; index: string }> = [
  { usage: "hero", labels: { is: "Upphafssena", en: "Opening scene" }, index: "01" },
  { usage: "atmosphere", labels: { is: "Sena 2", en: "Scene 2" }, index: "02" },
  { usage: "detail", labels: { is: "Nærmynd", en: "Close-up" }, index: "03" },
];
type DesignPanelProps = {
  projectId: number;
  canEdit: boolean;
  running: boolean;
  hasCode: boolean;
  /** Credits of one edit build with the current model choice. */
  editCredits: number;
  /** Sends a normal chat edit (shown in the builder chat). Returns false when it could not start. */
  onRequestEdit: (request: string) => Promise<boolean>;
};

export function DesignPanel({ projectId, canEdit, running, hasCode, editCredits, onRequestEdit }: DesignPanelProps) {
  useRuntimeFonts();
  const t = useT();
  const { lang } = useLang();
  const socialAccess = useSocialAccess();
  const utils = trpc.useUtils();
  const designQuery = trpc.projects.design.useQuery({ projectId }, { retry: false });
  const designSet = trpc.projects.designSet.useMutation();
  const designImport = trpc.projects.designImport.useMutation();
  const designDirection = trpc.projects.designDirection.useMutation();
  const generate = trpc.visualAssets.generate.useMutation();
  const [restylePending, setRestylePending] = useState(false);
  const [message, setMessage] = useState<{ text: string; tone: "ok" | "error" } | null>(null);
  const [importNotes, setImportNotes] = useState<string[]>([]);
  const [generating, setGenerating] = useState<VisualUsage | null>(null);
  const [copied, setCopied] = useState(false);
  const [sharing, setSharing] = useState<ShareSourceInput | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const data = designQuery.data;
  const current = data?.design;
  const catalog = useMemo(() => DESIGN_SKILLS.map(skill => ({ skill, design: effectiveDesign({ skillId: skill.id, chosenBy: "user" }) })), []);
  const locked = !canEdit || running;

  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => setMessage(null), 7000);
    return () => window.clearTimeout(timer);
  }, [message]);

  const refresh = async () => {
    await Promise.all([designQuery.refetch(), utils.projects.versions.invalidate({ projectId }), utils.credits.balance.invalidate()]);
  };

  const chooseSkill = async (skillId: DesignSkillId) => {
    if (locked || designSet.isPending) return;
    if (current?.source === "skill" && current.skillId === skillId && data?.chosenBy) return;
    try {
      const saved = await designSet.mutateAsync({ projectId, skillId });
      await refresh();
      setImportNotes([]);
      setRestylePending(hasCode);
      setMessage({ text: `${t(`Hönnunarskillið „${saved.design.name}“ er vistað.`, `Design skill “${saved.design.name}” is saved.`)}${hasCode ? t(" Endurhannaðu appið til að kóðinn fylgi því.", " Restyle the app so the code follows it.") : ""}`, tone: "ok" });
    } catch (error) {
      setMessage({ text: errorText(error, t("Ekki tókst að vista hönnunina.", "Could not save the design.")), tone: "error" });
    }
  };

  const chooseDirection = async (direction: ArtDirection | null) => {
    if (!direction || locked || designDirection.isPending) return;
    try {
      const saved = await designDirection.mutateAsync({ projectId, direction });
      await refresh();
      setImportNotes([]);
      setRestylePending(hasCode);
      setMessage({ text: `${t(`Listræna stefnan „${saved.design.name}“ er vistuð.`, `Art direction “${saved.design.name}” is saved.`)}${hasCode ? t(" Endurhannaðu appið til að kóðinn fylgi henni.", " Restyle the app so the code follows it.") : ""}`, tone: "ok" });
    } catch (error) {
      setMessage({ text: errorText(error, t("Ekki tókst að vista stefnuna.", "Could not save the direction.")), tone: "error" });
    }
  };

  const restyle = async () => {
    if (!current || locked) return;
    const ok = await onRequestEdit(restyleRequest(current));
    if (ok) {
      setRestylePending(false);
      setMessage({ text: t("Endurhönnun er hafin — fylgstu með í samtalinu.", "Restyling has started — follow along in the chat."), tone: "ok" });
    }
  };

  const polish = async () => {
    if (!current || locked) return;
    const ok = await onRequestEdit(polishRequest());
    if (ok) setMessage({ text: t("Fínpússun er hafin — fylgstu með í samtalinu.", "Polishing has started — follow along in the chat."), tone: "ok" });
  };
  const makeCinematic = async () => {
    if (!current || locked) return;
    const ok = await onRequestEdit(cinematicRequest());
    if (ok) setMessage({ text: t("Kvikmyndahamur er hafinn — Amplify byggir senurnar og þú sérð framvinduna í samtalinu.", "Cinematic mode has started — Amplify builds the scenes and you can watch progress in the chat."), tone: "ok" });
  };
  const createVisual = async (recipeId: VisualUsage) => {
    if (!canEdit || generating) return;
    setGenerating(recipeId);
    try {
      const asset = await generate.mutateAsync({ projectId, recipeId, requestId: crypto.randomUUID() });
      await refresh();
      setMessage({ text: t(`${asset.label} er tilbúin í Visual Kit.`, `${asset.label} is ready in the Visual Kit.`), tone: "ok" });
    } catch (error) {
      setMessage({ text: errorText(error, t("Ekki tókst að búa til myndina.", "Could not create the image.")), tone: "error" });
    } finally {
      setGenerating(null);
    }
  };

  const insertAsset = async (asset: { label: string; usage?: VisualUsage | null; src?: string | null; alt: string }) => {
    if (locked || !asset.src) return;
    const ok = await onRequestEdit(insertAssetRequest({ label: asset.label, usage: asset.usage ?? undefined, src: asset.src, alt: asset.alt }));
    if (ok) setMessage({ text: t("Amplify setur myndina inn í appið — fylgstu með í samtalinu.", "Amplify is inserting the image into the app — follow along in the chat."), tone: "ok" });
  };

  const downloadDesignMd = () => {
    if (!data) return;
    const blob = new Blob([data.markdown], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "DESIGN.md";
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const copyDesignMd = async () => {
    if (!data) return;
    try {
      await navigator.clipboard?.writeText(data.markdown);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setMessage({ text: t("Ekki tókst að afrita — notaðu „Sækja DESIGN.md“.", "Could not copy — use “Download DESIGN.md”."), tone: "error" });
    }
  };

  const importFile = async (file: File | undefined) => {
    if (!file || locked) return;
    if (file.size > DESIGN_MD_MAX * 4) {
      setMessage({ text: t("Skráin er of stór fyrir DESIGN.md.", "The file is too large for DESIGN.md."), tone: "error" });
      return;
    }
    const text = await file.text();
    if (text.length > DESIGN_MD_MAX) {
      setMessage({ text: t("DESIGN.md skráin er of stór (hámark 60.000 stafir).", "The DESIGN.md file is too large (max 60,000 characters)."), tone: "error" });
      return;
    }
    try {
      const result = await designImport.mutateAsync({ projectId, markdown: text });
      await refresh();
      setImportNotes(result.notes);
      setRestylePending(hasCode);
      setMessage({ text: t(`DESIGN.md „${result.design.name}“ er flutt inn sem hönnun verkefnisins.`, `DESIGN.md “${result.design.name}” was imported as the project's design.`), tone: "ok" });
    } catch (error) {
      setMessage({ text: errorText(error, t("Ekki tókst að lesa DESIGN.md.", "Could not read DESIGN.md.")), tone: "error" });
    } finally {
      if (fileInput.current) fileInput.current.value = "";
    }
  };

  if (designQuery.isLoading) {
    return <div className="builder-placeholder"><p><Loader2 size={14} className="spin" /> {t("Hleð hönnun…", "Loading design…")}</p></div>;
  }
  if (!data || !current) {
    return <div className="builder-placeholder"><p>{designQuery.error?.message ?? t("Ekki tókst að sækja hönnun verkefnisins.", "Could not load the project's design.")}</p></div>;
  }

  const sourceLabel = current.source === "design-md" ? t("Innflutt DESIGN.md", "Imported DESIGN.md")
    : current.source === "direction" ? (data.chosenBy === "user" ? t("Listræn stefna · þú valdir", "Art direction · chosen by you") : t("Listræn stefna · mótuð fyrir verkefnið", "Art direction · shaped for the project"))
    : data.chosenBy === "user" ? t("Þú valdir", "Chosen by you") : t("Valið sjálfkrafa út frá lýsingunni", "Chosen automatically from the brief");
  const direction = current.direction;
  const assets = data.assets;

  return (
    <div className="design-panel">
      <section className="design-current" aria-labelledby="design-current-title">
        <div className="design-current-text">
          <span className="design-eyebrow"><Palette size={13} /> {t("Hönnunarskill", "Design skill")} · {sourceLabel}</span>
          <h2 id="design-current-title">{current.name}</h2>
          <p>{current.guidance.overview}</p>
          <dl className="design-facts">
            <div><dt>{t("Letur", "Fonts")}</dt><dd>{current.fonts.display} / {current.fonts.body}</dd></div>
            <div><dt>{t("Form", "Shape")}</dt><dd>{radiusLabel(current.radius)}</dd></div>
            <div><dt>{t("Áhersla", "Accent")}</dt><dd><i className="design-dot" style={{ background: current.tokens.accent }} /> {current.tokens.accent}</dd></div>
          </dl>
          {hasCode && canEdit && (
            <div className={restylePending ? "design-restyle pending" : "design-restyle"}>
              {restylePending && <p>{t("Kóðinn notar enn fyrra útlit. Endurhönnun heldur öllu efni, síðum og gögnum.", "The code still uses the previous look. Restyling keeps all content, pages and data.")}</p>}
              <button type="button" className={restylePending ? "build-btn small" : "text-button"} onClick={() => void restyle()} disabled={locked}>
                <Wand2 size={13} /> {t(`Endurhanna appið í þessum stíl · ${editCredits} inneignir`, `Restyle the app in this style · ${editCredits} build credits`)}
              </button>
            </div>
          )}
        </div>
        <Specimen design={current} />
      </section>

      {message && <p className={`design-message ${message.tone}`} role={message.tone === "error" ? "alert" : "status"}>{message.text}</p>}
      {importNotes.length > 0 && (
        <ul className="design-notes" aria-label={t("Athugasemdir við innflutning", "Import notes")}>
          {importNotes.map(note => <li key={note}>{note}</li>)}
        </ul>
      )}
      {running && <p className="design-message info" role="status">{t("Smíði er í gangi — hönnun og myndir opnast aftur þegar henni lýkur.", "A build is running — design and images reopen when it finishes.")}</p>}
      <section className="design-section design-craft" aria-labelledby="design-craft-title">
        <header>
          <h3 id="design-craft-title">{t("Fínvinnsla", "Polish")}</h3>
          <p>{t("Sex reglur um viðbragð, hreyfingu, letur, efni, endurgjöf og aðgengi gilda sjálfkrafa um alla nýja kóðagerð, óháð hönnunarskilli. Fínpússun rýnir núverandi kóða eftir þeim og lagar það mikilvægasta — efni, síður, gögn og litir haldast óbreytt.", "Six rules for responsiveness, motion, typography, content, feedback and accessibility apply automatically to all new code, regardless of design skill. The polish pass reviews the current code against them and fixes what matters most — content, pages, data and colors stay unchanged.")}</p>
        </header>
        <ul className="craft-checks" aria-label={t("Það sem fínpússun fer yfir", "What the polish pass covers")}>
          {CRAFT_CHECKS.map(check => <li key={check}><Check size={12} aria-hidden="true" /> {check}</li>)}
        </ul>
        <div className="design-craft-footer">
          <small>{CRAFT_SOURCE_LABEL}</small>
          {hasCode && canEdit ? (
            <button type="button" className="build-btn small" onClick={() => void polish()} disabled={locked}>
              <Sparkles size={13} /> {t(`Rýna og fínpússa · ${editCredits} inneignir`, `Review and polish · ${editCredits} build credits`)}
            </button>
          ) : (
            <small>{hasCode ? t("Aðeins eigandi og ritstjórar geta fínpússað.", "Only the owner and editors can polish.") : t("Reglurnar fylgja fyrstu smíðinni.", "The rules come with the first build.")}</small>
          )}
        </div>
      </section>

      <section className={current.cinematic ? "design-section design-cinema active" : "design-section design-cinema"} aria-labelledby="design-cinema-title">
        <header>
          <h3 id="design-cinema-title"><Clapperboard size={15} aria-hidden="true" /> {t("Kvikmyndahamur", "Cinematic mode")}</h3>
          <p>
            {current.cinematic
              ? t(`„${current.name}“ er kvikmyndalegt skill: hver smíð byggir vefinn sem senur sem hreyfast með skruni.`, `“${current.name}” is a cinematic skill: every build turns the site into scenes that move with scrolling.`)
              : t("Breyttu forsíðunni í kvikmyndalega upplifun — senur, ljós og hreyfing — án þess að efni, síður eða gögn breytist.", "Turn the homepage into a cinematic experience — scenes, light and motion — without changing content, pages or data.")}
          </p>
        </header>
        <ul className="craft-checks" aria-label={t("Það sem kvikmyndahamur bætir við", "What cinematic mode adds")}>
          {CINEMATIC_CHECKS.map(check => <li key={check}><Check size={12} aria-hidden="true" /> {check}</li>)}
        </ul>
        <div className="cinema-scenes" aria-label={t("Senur í Visual Kit", "Scenes in the Visual Kit")}>
          {SCENE_USAGES.map(scene => {
            const asset = assets.find(item => item.usage === scene.usage && item.src);
            return (
              <div key={scene.usage} className={asset ? "cinema-scene ready" : "cinema-scene"}>
                {asset?.src ? <img src={asset.src} alt="" loading="lazy" /> : <span aria-hidden="true">{scene.index}</span>}
                <small>{scene.index} · {scene.labels[lang]}</small>
                {!asset && canEdit && (
                  <button type="button" className="text-button" onClick={() => void createVisual(scene.usage)} disabled={Boolean(generating) || locked} title={running ? t("Bíddu þar til smíðinni lýkur — þá byggir kóðinn á nýju senunni.", "Wait for the build to finish — then the code will use the new scene.") : undefined}>
                    {generating === scene.usage ? <Loader2 size={12} className="spin" /> : <ImagePlus size={12} />} {t("Búa til", "Generate")}
                  </button>
                )}
              </div>
            );
          })}
        </div>
        <div className="design-craft-footer">
          <small>{t("Hreyfisafnið @amplify/motion keyrir í sandkassanum og virðir „minni hreyfingu“.", "The @amplify/motion library runs in the sandbox and respects “reduced motion”.")}</small>
          {hasCode && canEdit ? (
            <button type="button" className="build-btn small" onClick={() => void makeCinematic()} disabled={locked}>
              <Clapperboard size={13} /> {current.cinematic ? t("Endurbyggja senurnar", "Rebuild the scenes") : t("Gera kvikmyndalegt", "Make it cinematic")} · {editCredits} {t("inneignir", "build credits")}
            </button>
          ) : (
            <small>{hasCode ? t("Aðeins eigandi og ritstjórar geta breytt kóðanum.", "Only the owner and editors can edit the code.") : t("Veldu kvikmyndalegt skill áður en fyrsta smíð hefst.", "Choose a cinematic skill before the first build.")}</small>
          )}
        </div>
      </section>

      <section className="design-section design-direction" aria-labelledby="design-direction-title">
        <header>
          <h3 id="design-direction-title"><Sparkles size={15} aria-hidden="true" /> {t("Listræn stefna", "Art direction")}</h3>
          <p>
            {direction
              ? t(`„${direction.name}“ — ${direction.movement}. Stefnan er hönnunarforskrift verkefnisins: kóðagerðin fylgir hugmyndinni, uppbyggingunni, einkennunum og röddinni.`, `“${direction.name}” — ${direction.movement}. The direction is the project's design spec: the code follows the concept, structure, signature and voice.`)
              : t("Listræni stjórnandinn mótar stefnu fyrir þetta tiltekna verkefni — hugmynd, liti, leturpörun, uppbyggingu, einkenni og rödd — eins og hönnunarstofa gerir áður en hönnun hefst.", "The art director shapes a direction for this specific project — concept, colors, type pairing, structure, signature and voice — the way a design studio does before design begins.")}
          </p>
        </header>
        {direction && (
          <div className="direction-brief">
            <div>
              <h4>{t("Meginreglur", "Principles")}</h4>
              <ul>{direction.principles.map(item => <li key={item}>{item}</li>)}</ul>
            </div>
            <div>
              <h4>{t("Einkenni", "Signature")}</h4>
              <ul>{direction.signature.map(item => <li key={item}>{item}</li>)}</ul>
            </div>
            <div>
              <h4>{t("Uppbygging forsíðu", "Homepage structure")}</h4>
              <ol>{direction.sections.map((section, index) => <li key={`${section.kind}-${index}`}><strong>{section.kind}</strong>{getSectionPattern(section.pattern) ? <em className="direction-pattern"> · {getSectionPattern(section.pattern)!.name}</em> : null} — {section.composition}</li>)}</ol>
            </div>
            <div>
              <h4>{t("Rödd", "Voice")}</h4>
              <p>{direction.voice}</p>
              {direction.voiceExamples.map(line => <blockquote key={line}>„{line}“</blockquote>)}
            </div>
          </div>
        )}
        {canEdit ? (
          <ArtDirectionPicker projectId={projectId} selected={direction ?? null} onSelect={value => void chooseDirection(value)} disabled={locked || designDirection.isPending} />
        ) : (
          <small>{t("Aðeins eigandi og ritstjórar geta breytt stefnunni.", "Only the owner and editors can change the direction.")}</small>
        )}
      </section>

      <section className="design-section" aria-labelledby="design-skills-title">
        <header>
          <h3 id="design-skills-title">{t("Skipta um hönnunarskill", "Switch design skill")}</h3>
          <p>{t("Hvert skill er heilt hönnunarkerfi: litir, letur, form, íhlutareglur, hreyfing og Visual Kit fyrir myndefni. Ókeypis að skipta.", "Each skill is a complete design system: colors, type, shapes, component rules, motion and a Visual Kit for imagery. Free to switch.")}</p>
        </header>
        <div className="skill-grid">
          {catalog.map(({ skill, design }) => {
            const active = current.source === "skill" && current.skillId === skill.id;
            return (
              <button
                key={skill.id}
                type="button"
                className={active ? "skill-card active" : "skill-card"}
                aria-pressed={active}
                onClick={() => void chooseSkill(skill.id)}
                disabled={locked || designSet.isPending}
              >
                <Specimen design={design} compact />
                <span className="skill-card-name">{skill.name} {active && <Check size={13} aria-label={t("Virkt", "Active")} />}</span>
                <span className="skill-card-tagline">{skill.tagline}</span>
                <span className="skill-card-for">{skill.bestFor.slice(0, 3).join(" · ")}</span>
              </button>
            );
          })}
        </div>
      </section>

      <section className="design-section" aria-labelledby="design-kit-title">
        <header>
          <h3 id="design-kit-title">{t("Visual Kit — myndefni í sama stíl", "Visual Kit — imagery in the same style")}</h3>
          <p>{t("Myndirnar fylgja listrænni stefnu skillsins og eru vistaðar með verkefninu. Þær nýtast í appinu og í markaðsefni.", "The images follow the skill's art direction and are saved with the project. They are used in the app and in marketing content.")}</p>
        </header>
        <div className="recipe-grid">
          {current.visual.recipes.map(recipe => (
            <div key={recipe.id} className="recipe-card">
              <span className={`recipe-frame aspect-${recipe.aspect.replace(":", "x")}`} aria-hidden="true" />
              <div>
                <strong>{recipe.label}</strong>
                <span>{recipe.description} · {recipe.aspect}</span>
              </div>
              <button type="button" className="text-button" onClick={() => void createVisual(recipe.id)} disabled={!canEdit || Boolean(generating)}>
                {generating === recipe.id ? <><Loader2 size={13} className="spin" /> {t("Býr til…", "Generating…")}</> : <><ImagePlus size={13} /> {t(`Búa til · ${data.visualCost} inneignir`, `Generate · ${data.visualCost} build credits`)}</>}
              </button>
            </div>
          ))}
        </div>
        <CommonsPhotoSearch
          projectId={projectId}
          canEdit={canEdit}
          onAdded={async label => { await refresh(); setMessage({ text: t(`${label} er komin í Visual Kit með heimildarlínu.`, `${label} was added to the Visual Kit with its credit line.`), tone: "ok" }); }}
          onError={text => setMessage({ text, tone: "error" })}
        />
        {generating && <p className="design-message info" role="status">{t("Myndin er í vinnslu — það tekur yfirleitt hálfa til tvær mínútur. Inneign er endurgreidd ef það mistekst.", "The image is being created — it usually takes half a minute to two minutes. Build credits are refunded if it fails.")}</p>}

        {assets.length > 0 ? (
          <div className="asset-gallery">
            {assets.map(asset => (
              <figure key={asset.id} className="asset-tile">
                <a href={asset.src ?? "#"} target="_blank" rel="noopener noreferrer" className={`asset-thumb aspect-${(asset.aspect ?? "16:9").replace(":", "x")}`}>
                  <img src={asset.src ?? ""} alt={asset.alt} loading="lazy" />
                </a>
                <figcaption>
                  <span>{asset.label}</span>
                  {hasCode && canEdit && (
                    <button type="button" className="text-button" onClick={() => void insertAsset(asset)} disabled={locked}>
                      <Sparkles size={12} /> {t("Setja inn í appið", "Insert into the app")}
                    </button>
                  )}
                  {canEdit && socialAccess && asset.src && (
                    <button type="button" className="text-button" onClick={() => setSharing({ kind: "visual", assetId: asset.id, label: asset.label, previewSrc: asset.src ?? null })}>
                      <Share2 size={12} /> {t("Deila á miðla", "Share to social")}
                    </button>
                  )}
                </figcaption>
              </figure>
            ))}
          </div>
        ) : (
          <p className="design-empty">{t("Engar myndir ennþá. Byrjaðu á hetjumynd — Amplify setur hana inn í forsíðuna fyrir þig.", "No images yet. Start with a hero image — Amplify places it in the homepage for you.")}</p>
        )}
        <Link href={`/projects/${projectId}/markadsefni`} className="design-link"><Megaphone size={13} /> {t("Nota Visual Kit í markaðsefni", "Use the Visual Kit in marketing content")}</Link>
        {sharing && socialAccess && (
          <SocialShareDialog open={Boolean(sharing)} onOpenChange={open => { if (!open) setSharing(null); }} projectId={projectId} source={sharing} />
        )}
      </section>

      <AssetPipelinePanel projectId={projectId} canEdit={canEdit} />
      <section className="design-section" aria-labelledby="design-md-title">
        <header>
          <h3 id="design-md-title">DESIGN.md</h3>
          <p>
            {t("Opið snið Google Labs (Apache-2.0) fyrir hönnunarkerfi sem gervigreindarverkfæri skilja — Stitch, Claude Code, Cursor og fleiri. Sæktu hönnun verkefnisins eða flyttu inn þína eigin; litir og letur eru aðlöguð að letursafni og WCAG-reglum Amplify.", "An open Google Labs format (Apache-2.0) for design systems that AI tools understand — Stitch, Claude Code, Cursor and more. Download your project's design or import your own; colors and type are adapted to Amplify's font library and WCAG rules.")}
          </p>
        </header>
        <div className="design-md-actions">
          <button type="button" className="text-button" onClick={downloadDesignMd}><Download size={13} /> {t("Sækja DESIGN.md", "Download DESIGN.md")}</button>
          <button type="button" className="text-button" onClick={() => void copyDesignMd()}>{copied ? <Check size={13} /> : <Copy size={13} />} {t("Afrita", "Copy")}</button>
          {canEdit && (
            <>
              <button type="button" className="text-button" onClick={() => fileInput.current?.click()} disabled={locked || designImport.isPending}>
                {designImport.isPending ? <Loader2 size={13} className="spin" /> : <FileUp size={13} />} {t("Flytja inn DESIGN.md", "Import DESIGN.md")}
              </button>
              <input
                ref={fileInput}
                type="file"
                accept=".md,text/markdown,text/plain"
                className="sr-only"
                tabIndex={-1}
                aria-hidden="true"
                onChange={event => void importFile(event.target.files?.[0])}
              />
            </>
          )}
        </div>
        <p className="design-fineprint">{t("Notaðu aðeins hönnunarkerfi sem þú átt eða hefur leyfi fyrir — ekki afrita vörumerki annarra.", "Only use design systems you own or have permission for — don't copy other brands.")}</p>
      </section>
    </div>
  );
}
