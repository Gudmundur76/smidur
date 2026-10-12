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
import { SocialShareDialog, type ShareSourceInput } from "@/components/social/SocialShareDialog";
import { ArtDirectionPicker } from "@/components/design/ArtDirectionPicker";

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
  const vars = designPreviewVars(design) as CSSProperties;
  return (
    <div className={compact ? "skill-specimen compact" : "skill-specimen"} style={vars} aria-hidden="true">
      <span className="skill-specimen-kicker">{design.mode === "dark" ? "Dökkt" : "Ljóst"} · {radiusLabel(design.radius)}</span>
      <strong className={design.displayCase === "uppercase" ? "upper" : ""}>Þú býrð til.</strong>
      {!compact && <p>Íslenskir stafir: Þ Ð Æ Ö á é í ó ú ý — {design.fonts.display} og {design.fonts.body}.</p>}
      <div className="skill-specimen-row">
        <span className="skill-specimen-btn">Hafa samband</span>
        <span className="skill-swatches">
          {[design.tokens.background, design.tokens.surface, design.tokens.text, design.tokens.muted, design.tokens.accent].map((color, index) => (
            <i key={`${color}-${index}`} style={{ background: color }} />
          ))}
        </span>
      </div>
    </div>
  );
}

const SCENE_USAGES: ReadonlyArray<{ usage: VisualUsage; label: string; index: string }> = [
  { usage: "hero", label: "Upphafssena", index: "01" },
  { usage: "atmosphere", label: "Sena 2", index: "02" },
  { usage: "detail", label: "Nærmynd", index: "03" },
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
      setMessage({ text: `Hönnunarskillið „${saved.design.name}“ er vistað.${hasCode ? " Endurhannaðu appið til að kóðinn fylgi því." : ""}`, tone: "ok" });
    } catch (error) {
      setMessage({ text: errorText(error, "Ekki tókst að vista hönnunina."), tone: "error" });
    }
  };

  const chooseDirection = async (direction: ArtDirection | null) => {
    if (!direction || locked || designDirection.isPending) return;
    try {
      const saved = await designDirection.mutateAsync({ projectId, direction });
      await refresh();
      setImportNotes([]);
      setRestylePending(hasCode);
      setMessage({ text: `Listræna stefnan „${saved.design.name}“ er vistuð.${hasCode ? " Endurhannaðu appið til að kóðinn fylgi henni." : ""}`, tone: "ok" });
    } catch (error) {
      setMessage({ text: errorText(error, "Ekki tókst að vista stefnuna."), tone: "error" });
    }
  };

  const restyle = async () => {
    if (!current || locked) return;
    const ok = await onRequestEdit(restyleRequest(current));
    if (ok) {
      setRestylePending(false);
      setMessage({ text: "Endurhönnun er hafin — fylgstu með í samtalinu.", tone: "ok" });
    }
  };

  const polish = async () => {
    if (!current || locked) return;
    const ok = await onRequestEdit(polishRequest());
    if (ok) setMessage({ text: "Fínpússun er hafin — fylgstu með í samtalinu.", tone: "ok" });
  };
  const makeCinematic = async () => {
    if (!current || locked) return;
    const ok = await onRequestEdit(cinematicRequest());
    if (ok) setMessage({ text: "Kvikmyndahamur er hafinn — Amplify byggir senurnar og þú sérð framvinduna í samtalinu.", tone: "ok" });
  };
  const createVisual = async (recipeId: VisualUsage) => {
    if (!canEdit || generating) return;
    setGenerating(recipeId);
    try {
      const asset = await generate.mutateAsync({ projectId, recipeId, requestId: crypto.randomUUID() });
      await refresh();
      setMessage({ text: `${asset.label} er tilbúin í Visual Kit.`, tone: "ok" });
    } catch (error) {
      setMessage({ text: errorText(error, "Ekki tókst að búa til myndina."), tone: "error" });
    } finally {
      setGenerating(null);
    }
  };

  const insertAsset = async (asset: { label: string; usage?: VisualUsage | null; src?: string | null; alt: string }) => {
    if (locked || !asset.src) return;
    const ok = await onRequestEdit(insertAssetRequest({ label: asset.label, usage: asset.usage ?? undefined, src: asset.src, alt: asset.alt }));
    if (ok) setMessage({ text: "Amplify setur myndina inn í appið — fylgstu með í samtalinu.", tone: "ok" });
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
      setMessage({ text: "Ekki tókst að afrita — notaðu „Sækja DESIGN.md“.", tone: "error" });
    }
  };

  const importFile = async (file: File | undefined) => {
    if (!file || locked) return;
    if (file.size > DESIGN_MD_MAX * 4) {
      setMessage({ text: "Skráin er of stór fyrir DESIGN.md.", tone: "error" });
      return;
    }
    const text = await file.text();
    if (text.length > DESIGN_MD_MAX) {
      setMessage({ text: "DESIGN.md skráin er of stór (hámark 60.000 stafir).", tone: "error" });
      return;
    }
    try {
      const result = await designImport.mutateAsync({ projectId, markdown: text });
      await refresh();
      setImportNotes(result.notes);
      setRestylePending(hasCode);
      setMessage({ text: `DESIGN.md „${result.design.name}“ er flutt inn sem hönnun verkefnisins.`, tone: "ok" });
    } catch (error) {
      setMessage({ text: errorText(error, "Ekki tókst að lesa DESIGN.md."), tone: "error" });
    } finally {
      if (fileInput.current) fileInput.current.value = "";
    }
  };

  if (designQuery.isLoading) {
    return <div className="builder-placeholder"><p><Loader2 size={14} className="spin" /> Hleð hönnun…</p></div>;
  }
  if (!data || !current) {
    return <div className="builder-placeholder"><p>{designQuery.error?.message ?? "Ekki tókst að sækja hönnun verkefnisins."}</p></div>;
  }

  const sourceLabel = current.source === "design-md" ? "Innflutt DESIGN.md"
    : current.source === "direction" ? (data.chosenBy === "user" ? "Listræn stefna · þú valdir" : "Listræn stefna · mótuð fyrir verkefnið")
    : data.chosenBy === "user" ? "Þú valdir" : "Valið sjálfkrafa út frá lýsingunni";
  const direction = current.direction;
  const assets = data.assets;

  return (
    <div className="design-panel">
      <section className="design-current" aria-labelledby="design-current-title">
        <div className="design-current-text">
          <span className="design-eyebrow"><Palette size={13} /> Hönnunarskill · {sourceLabel}</span>
          <h2 id="design-current-title">{current.name}</h2>
          <p>{current.guidance.overview}</p>
          <dl className="design-facts">
            <div><dt>Letur</dt><dd>{current.fonts.display} / {current.fonts.body}</dd></div>
            <div><dt>Form</dt><dd>{radiusLabel(current.radius)}</dd></div>
            <div><dt>Áhersla</dt><dd><i className="design-dot" style={{ background: current.tokens.accent }} /> {current.tokens.accent}</dd></div>
          </dl>
          {hasCode && canEdit && (
            <div className={restylePending ? "design-restyle pending" : "design-restyle"}>
              {restylePending && <p>Kóðinn notar enn fyrra útlit. Endurhönnun heldur öllu efni, síðum og gögnum.</p>}
              <button type="button" className={restylePending ? "build-btn small" : "text-button"} onClick={() => void restyle()} disabled={locked}>
                <Wand2 size={13} /> Endurhanna appið í þessum stíl · {editCredits} inneignir
              </button>
            </div>
          )}
        </div>
        <Specimen design={current} />
      </section>

      {message && <p className={`design-message ${message.tone}`} role={message.tone === "error" ? "alert" : "status"}>{message.text}</p>}
      {importNotes.length > 0 && (
        <ul className="design-notes" aria-label="Athugasemdir við innflutning">
          {importNotes.map(note => <li key={note}>{note}</li>)}
        </ul>
      )}
      {running && <p className="design-message info" role="status">Smíði er í gangi — hönnun og myndir opnast aftur þegar henni lýkur.</p>}
      <section className="design-section design-craft" aria-labelledby="design-craft-title">
        <header>
          <h3 id="design-craft-title">Fínvinnsla</h3>
          <p>Sex reglur um viðbragð, hreyfingu, letur, efni, endurgjöf og aðgengi gilda sjálfkrafa um alla nýja kóðagerð, óháð hönnunarskilli. Fínpússun rýnir núverandi kóða eftir þeim og lagar það mikilvægasta — efni, síður, gögn og litir haldast óbreytt.</p>
        </header>
        <ul className="craft-checks" aria-label="Það sem fínpússun fer yfir">
          {CRAFT_CHECKS.map(check => <li key={check}><Check size={12} aria-hidden="true" /> {check}</li>)}
        </ul>
        <div className="design-craft-footer">
          <small>{CRAFT_SOURCE_LABEL}</small>
          {hasCode && canEdit ? (
            <button type="button" className="build-btn small" onClick={() => void polish()} disabled={locked}>
              <Sparkles size={13} /> Rýna og fínpússa · {editCredits} inneignir
            </button>
          ) : (
            <small>{hasCode ? "Aðeins eigandi og ritstjórar geta fínpússað." : "Reglurnar fylgja fyrstu smíðinni."}</small>
          )}
        </div>
      </section>

      <section className={current.cinematic ? "design-section design-cinema active" : "design-section design-cinema"} aria-labelledby="design-cinema-title">
        <header>
          <h3 id="design-cinema-title"><Clapperboard size={15} aria-hidden="true" /> Kvikmyndahamur</h3>
          <p>
            {current.cinematic
              ? `„${current.name}“ er kvikmyndalegt skill: hver smíð byggir vefinn sem senur sem hreyfast með skruni.`
              : "Breyttu forsíðunni í kvikmyndalega upplifun — senur, ljós og hreyfing — án þess að efni, síður eða gögn breytist."}
          </p>
        </header>
        <ul className="craft-checks" aria-label="Það sem kvikmyndahamur bætir við">
          {CINEMATIC_CHECKS.map(check => <li key={check}><Check size={12} aria-hidden="true" /> {check}</li>)}
        </ul>
        <div className="cinema-scenes" aria-label="Senur í Visual Kit">
          {SCENE_USAGES.map(scene => {
            const asset = assets.find(item => item.usage === scene.usage && item.src);
            return (
              <div key={scene.usage} className={asset ? "cinema-scene ready" : "cinema-scene"}>
                {asset?.src ? <img src={asset.src} alt="" loading="lazy" /> : <span aria-hidden="true">{scene.index}</span>}
                <small>{scene.index} · {scene.label}</small>
                {!asset && canEdit && (
                  <button type="button" className="text-button" onClick={() => void createVisual(scene.usage)} disabled={Boolean(generating) || locked} title={running ? "Bíddu þar til smíðinni lýkur — þá byggir kóðinn á nýju senunni." : undefined}>
                    {generating === scene.usage ? <Loader2 size={12} className="spin" /> : <ImagePlus size={12} />} Búa til
                  </button>
                )}
              </div>
            );
          })}
        </div>
        <div className="design-craft-footer">
          <small>Hreyfisafnið @amplify/motion keyrir í sandkassanum og virðir „minni hreyfingu“.</small>
          {hasCode && canEdit ? (
            <button type="button" className="build-btn small" onClick={() => void makeCinematic()} disabled={locked}>
              <Clapperboard size={13} /> {current.cinematic ? "Endurbyggja senurnar" : "Gera kvikmyndalegt"} · {editCredits} inneignir
            </button>
          ) : (
            <small>{hasCode ? "Aðeins eigandi og ritstjórar geta breytt kóðanum." : "Veldu kvikmyndalegt skill áður en fyrsta smíð hefst."}</small>
          )}
        </div>
      </section>

      <section className="design-section design-direction" aria-labelledby="design-direction-title">
        <header>
          <h3 id="design-direction-title"><Sparkles size={15} aria-hidden="true" /> Listræn stefna</h3>
          <p>
            {direction
              ? `„${direction.name}“ — ${direction.movement}. Stefnan er hönnunarforskrift verkefnisins: kóðagerðin fylgir hugmyndinni, uppbyggingunni, einkennunum og röddinni.`
              : "Listræni stjórnandinn mótar stefnu fyrir þetta tiltekna verkefni — hugmynd, liti, leturpörun, uppbyggingu, einkenni og rödd — eins og hönnunarstofa gerir áður en hönnun hefst."}
          </p>
        </header>
        {direction && (
          <div className="direction-brief">
            <div>
              <h4>Meginreglur</h4>
              <ul>{direction.principles.map(item => <li key={item}>{item}</li>)}</ul>
            </div>
            <div>
              <h4>Einkenni</h4>
              <ul>{direction.signature.map(item => <li key={item}>{item}</li>)}</ul>
            </div>
            <div>
              <h4>Uppbygging forsíðu</h4>
              <ol>{direction.sections.map((section, index) => <li key={`${section.kind}-${index}`}><strong>{section.kind}</strong>{getSectionPattern(section.pattern) ? <em className="direction-pattern"> · {getSectionPattern(section.pattern)!.name}</em> : null} — {section.composition}</li>)}</ol>
            </div>
            <div>
              <h4>Rödd</h4>
              <p>{direction.voice}</p>
              {direction.voiceExamples.map(line => <blockquote key={line}>„{line}“</blockquote>)}
            </div>
          </div>
        )}
        {canEdit ? (
          <ArtDirectionPicker projectId={projectId} selected={direction ?? null} onSelect={value => void chooseDirection(value)} disabled={locked || designDirection.isPending} />
        ) : (
          <small>Aðeins eigandi og ritstjórar geta breytt stefnunni.</small>
        )}
      </section>

      <section className="design-section" aria-labelledby="design-skills-title">
        <header>
          <h3 id="design-skills-title">Skipta um hönnunarskill</h3>
          <p>Hvert skill er heilt hönnunarkerfi: litir, letur, form, íhlutareglur, hreyfing og Visual Kit fyrir myndefni. Ókeypis að skipta.</p>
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
                <span className="skill-card-name">{skill.name} {active && <Check size={13} aria-label="Virkt" />}</span>
                <span className="skill-card-tagline">{skill.tagline}</span>
                <span className="skill-card-for">{skill.bestFor.slice(0, 3).join(" · ")}</span>
              </button>
            );
          })}
        </div>
      </section>

      <section className="design-section" aria-labelledby="design-kit-title">
        <header>
          <h3 id="design-kit-title">Visual Kit — myndefni í sama stíl</h3>
          <p>Myndirnar fylgja listrænni stefnu skillsins og eru vistaðar með verkefninu. Þær nýtast í appinu og í markaðsefni.</p>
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
                {generating === recipe.id ? <><Loader2 size={13} className="spin" /> Býr til…</> : <><ImagePlus size={13} /> Búa til · {data.visualCost} inneignir</>}
              </button>
            </div>
          ))}
        </div>
        {generating && <p className="design-message info" role="status">Myndin er í vinnslu — það tekur yfirleitt hálfa til tvær mínútur. Inneign er endurgreidd ef það mistekst.</p>}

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
                      <Sparkles size={12} /> Setja inn í appið
                    </button>
                  )}
                  {canEdit && asset.src && (
                    <button type="button" className="text-button" onClick={() => setSharing({ kind: "visual", assetId: asset.id, label: asset.label, previewSrc: asset.src ?? null })}>
                      <Share2 size={12} /> Deila á miðla
                    </button>
                  )}
                </figcaption>
              </figure>
            ))}
          </div>
        ) : (
          <p className="design-empty">Engar myndir ennþá. Byrjaðu á hetjumynd — Amplify setur hana inn í forsíðuna fyrir þig.</p>
        )}
        <Link href={`/projects/${projectId}/markadsefni`} className="design-link"><Megaphone size={13} /> Nota Visual Kit í markaðsefni</Link>
        {sharing && (
          <SocialShareDialog open={Boolean(sharing)} onOpenChange={open => { if (!open) setSharing(null); }} projectId={projectId} source={sharing} />
        )}
      </section>

      <section className="design-section" aria-labelledby="design-md-title">
        <header>
          <h3 id="design-md-title">DESIGN.md</h3>
          <p>
            Opið snið Google Labs (Apache-2.0) fyrir hönnunarkerfi sem gervigreindarverkfæri skilja — Stitch, Claude Code, Cursor og fleiri.
            Sæktu hönnun verkefnisins eða flyttu inn þína eigin; litir og letur eru aðlöguð að letursafni og WCAG-reglum Amplify.
          </p>
        </header>
        <div className="design-md-actions">
          <button type="button" className="text-button" onClick={downloadDesignMd}><Download size={13} /> Sækja DESIGN.md</button>
          <button type="button" className="text-button" onClick={() => void copyDesignMd()}>{copied ? <Check size={13} /> : <Copy size={13} />} Afrita</button>
          {canEdit && (
            <>
              <button type="button" className="text-button" onClick={() => fileInput.current?.click()} disabled={locked || designImport.isPending}>
                {designImport.isPending ? <Loader2 size={13} className="spin" /> : <FileUp size={13} />} Flytja inn DESIGN.md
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
        <p className="design-fineprint">Notaðu aðeins hönnunarkerfi sem þú átt eða hefur leyfi fyrir — ekki afrita vörumerki annarra.</p>
      </section>
    </div>
  );
}
