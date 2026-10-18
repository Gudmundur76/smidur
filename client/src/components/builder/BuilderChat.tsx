import { useModelChoice } from "@/lib/modelChoice";
import { ModelPicker } from "@/components/ModelPicker";
import { AlertTriangle, ArrowUp, Check, CircleDashed, Clapperboard, FileCode2, Globe2, Image as ImageIcon, Loader2, Minus, MousePointerClick, Palette, PencilLine, RotateCcw, Sparkles, Wrench, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import type { BuilderBuild, BuilderProgressFile } from "./types";
import { decodeSelectionRequest, selectionLabel, type ElementSelection } from "@shared/elementSelection";
import { useLang, useT } from "@/lib/i18n";

type BuilderChatProps = {
  builds: BuilderBuild[];
  canEdit: boolean;
  hasCode: boolean;
  running: boolean;
  sending: boolean;
  sendError: string;
  credits: number;
  onSend: (request: string) => Promise<boolean>;
  /** Phase 70: element picked with "Velja hluta"; sent with the next edit. */
  selection?: ElementSelection | null;
  onClearSelection?: () => void;
  onRetry: (build: BuilderBuild) => void;
  retrying: boolean;
  onOpenVersion: (version: number) => void;
  activeVersion?: number;
};

const QUICK_EDITS: Array<{ is: string; en: string }> = [
  { is: "Bættu við kafla með algengum spurningum", en: "Add a section with frequently asked questions" },
  { is: "Gerðu forsíðuna líflegri með sterkari fyrirsögn", en: "Make the homepage livelier with a stronger headline" },
  { is: "Bættu við verðskrá með þremur pökkum", en: "Add a pricing table with three tiers" },
  { is: "Bættu við fyrirspurnarformi neðst á síðunni", en: "Add a contact form at the bottom of the page" },
];

const PHASES: ReadonlyArray<{ id: string; labels: { is: string; en: string } }> = [
  { id: "planning", labels: { is: "Skipulag", en: "Planning" } },
  { id: "writing", labels: { is: "Kóði", en: "Code" } },
  { id: "compiling", labels: { is: "Þýðing", en: "Compiling" } },
  { id: "done", labels: { is: "Tilbúið", en: "Done" } },
] as const;

function useNow(active: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [active]);
  return now;
}

function formatDuration(ms: number, t: (is: string, en: string) => string) {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 60) return t(`${seconds} sek.`, `${seconds} sec`);
  return t(`${Math.floor(seconds / 60)} mín. ${seconds % 60} sek.`, `${Math.floor(seconds / 60)} min ${seconds % 60} sec`);
}

function formatTime(value: string | Date) {
  return new Date(value).toLocaleTimeString("is-IS", { hour: "2-digit", minute: "2-digit" });
}

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(bytes < 10_240 ? 1 : 0)} KB`;
}

function runningLabel(build: BuilderBuild, t: (is: string, en: string) => string) {
  if (build.stage === "saving") return t("Vistar útgáfuna", "Saving the version");
  switch (build.progress?.phase) {
    case "planning": return t("Skipuleggur verkefnið", "Planning the project");
    case "writing": return build.progress.files.length ? t("Skrifar kóðann", "Writing the code") : t("Hugsar um lausnina", "Thinking through the solution");
    case "fixing": return t("Lagar þýðingarvillur", "Fixing compile errors");
    case "compiling": return t("Þýðir og prófar kóðann", "Compiling and testing the code");
    default: return t("Í biðröð", "Queued");
  }
}

function phaseIndex(build: BuilderBuild) {
  if (build.status === "succeeded") return 3;
  const phase = build.progress?.phase;
  if (phase === "planning" || !phase) return 0;
  if (phase === "writing") return 1;
  return 2;
}

function FileRows({ files, running }: { files: BuilderProgressFile[]; running: boolean }) {
  const t = useT();
  return (
    <ul className="builder-files">
      {files.map(file => {
        const writing = running && file.state === "writing";
        return (
          <li key={file.path} className={`builder-file ${writing ? "writing" : file.state}`}>
            <span className="builder-file-icon" aria-hidden="true">
              {writing ? <Loader2 size={12} className="spin" /> : file.state === "deleted" ? <Minus size={12} /> : <Check size={12} />}
            </span>
            <FileCode2 size={13} aria-hidden="true" />
            <span className="builder-file-path">{file.path.replace(/^src\//, "")}</span>
            <span className="builder-file-meta">{file.state === "deleted" ? t("eytt", "deleted") : writing ? t(`skrifar… ${formatBytes(file.bytes)}`, `writing… ${formatBytes(file.bytes)}`) : formatBytes(file.bytes)}</span>
          </li>
        );
      })}
    </ul>
  );
}

function BuildTurn({ build, latest, canEdit, retrying, onRetry, onOpenVersion, activeVersion, modelLabel }: {
  build: BuilderBuild;
  latest: boolean;
  canEdit: boolean;
  retrying: boolean;
  onRetry: (build: BuilderBuild) => void;
  onOpenVersion: (version: number) => void;
  activeVersion?: number;
  modelLabel: (choice: string | null) => string | null;
}) {
  const t = useT();
  const { lang } = useLang();
  const running = build.status === "running";
  const now = useNow(running);
  const progress = build.progress;
  const started = new Date(build.createdAt).getTime();
  const finished = build.finishedAt ? new Date(build.finishedAt).getTime() : null;
  const elapsed = (finished ?? now) - started;

  if (build.kind === "manual") {
    return (
      <div className="builder-system">
        <PencilLine size={13} aria-hidden="true" />
        <span>
          {t("Handvirk kóðabreyting", "Manual code change")}{build.resultVersion ? t(` · útgáfa ${build.resultVersion}`, ` · version ${build.resultVersion}`) : ""}
          {build.summary ? ` — ${build.summary}` : ""}
        </span>
        {build.resultVersion && (
          <button type="button" className="text-button" onClick={() => onOpenVersion(build.resultVersion as number)}>{t("Skoða", "View")}</button>
        )}
        <time dateTime={new Date(build.createdAt).toISOString()}>{formatTime(build.createdAt)}</time>
      </div>
    );
  }

  const files = progress?.files ?? [];
  const fixFiles = progress?.fixFiles ?? [];
  const label = modelLabel(build.modelChoice);
  const decodedRequest = decodeSelectionRequest(build.request);
  const requestText = build.kind === "fix" ? t("Lagaðu villuna sem kom upp í forskoðuninni.", "Fix the error that came up in the preview.") : decodedRequest.text;
  const requestTarget = build.kind === "fix" || !decodedRequest.selection ? null : selectionLabel(decodedRequest.selection);
  const text = build.status === "succeeded" ? (build.summary || progress?.plan || "") : (progress?.plan || "");
  const step = phaseIndex(build);
  const canRetry = latest && canEdit && build.status === "failed" && build.kind !== "fix";

  return (
    <article className="builder-turn">
      <div className="builder-user">
        {build.kind === "fix" && <Wrench size={13} aria-hidden="true" />}
        {requestTarget && <span className="builder-target-chip"><MousePointerClick size={11} aria-hidden="true" /> {requestTarget}</span>}
        <p>{requestText}</p>
        <time dateTime={new Date(build.createdAt).toISOString()}>{build.mine ? t("Þú", "You") : t("Samstarfsaðili", "Collaborator")} · {formatTime(build.createdAt)}</time>
      </div>
      <div className={`builder-reply ${build.status}`} aria-live={running ? "polite" : undefined}>
        <header className="builder-reply-head">
          <span className="builder-mark" aria-hidden="true"><Sparkles size={13} /></span>
          <strong>
            {running ? runningLabel(build, t) : build.status === "succeeded" ? t("Útgáfan er tilbúin", "The version is ready") : t("Smíðin tókst ekki", "The build failed")}
          </strong>
          <span className="builder-reply-time">{formatDuration(elapsed, t)}</span>
        </header>

        {(running || build.status === "succeeded") && (
          <ol className="builder-steps" aria-label={t("Framvinda", "Progress")}>
            {PHASES.map((phase, index) => (
              <li key={phase.id} className={index < step ? "done" : index === step ? (running ? "active" : "done") : ""}>
                {index < step || (!running && index === step) ? <Check size={11} /> : index === step ? <Loader2 size={11} className="spin" /> : <CircleDashed size={11} />}
                <span>{phase.labels[lang]}</span>
              </li>
            ))}
          </ol>
        )}

        {progress?.source && build.kind === "create" && <SourceRow source={progress.source} />}
        {progress?.brief && build.kind === "create" && <p className="builder-brief">{progress.brief}</p>}
        {progress?.design && build.kind === "create" && (
          <p className="builder-design-chip">
            <Palette size={12} aria-hidden="true" /> {t("Hönnunarskill:", "Design skill:")} <strong>{progress.design.name}</strong>
            <span>· {progress.design.chosenBy === "user" ? t("þú valdir", "you chose") : progress.design.chosenBy === "import" ? "DESIGN.md" : t("valið út frá lýsingunni", "chosen from the brief")}</span>
          </p>
        )}
        {progress?.visual && <VisualRow visual={progress.visual} />}
        {text && <p className="builder-plan">{text}{running && progress?.phase === "writing" && files.length === 0 && <span className="builder-caret" aria-hidden="true" />}</p>}
        {running && !text && !progress?.brief && <div className="builder-thinking" aria-hidden="true"><span /><span /><span /></div>}

        {files.length > 0 && <FileRows files={files} running={running && progress?.phase === "writing"} />}
        {fixFiles.length > 0 && (
          <>
            <p className="builder-subhead">{t("Lagfæringar eftir þýðingu", "Fixes after compilation")}</p>
            <FileRows files={fixFiles} running={running && progress?.phase === "fixing"} />
          </>
        )}

        {build.status === "failed" && (
          <div className="builder-failure" role="alert">
            <AlertTriangle size={14} aria-hidden="true" />
            <span>{build.error || t("Smíðin tókst ekki.", "The build failed.")}</span>
          </div>
        )}

        <footer className="builder-reply-foot">
          {build.status === "succeeded" && build.resultVersion && (
            <button
              type="button"
              className={activeVersion === build.resultVersion ? "builder-version-chip active" : "builder-version-chip"}
              onClick={() => onOpenVersion(build.resultVersion as number)}
            >
              {t(`Útgáfa ${build.resultVersion}`, `Version ${build.resultVersion}`)}
            </button>
          )}
          {label && <span className="builder-meta">{label}</span>}
          {build.status !== "running" && (
            <span className="builder-meta">
              {build.creditsCharged === 0 ? t("Ókeypis", "Free") : build.status === "failed" ? t(`${build.creditsCharged} inneignir endurgreiddar`, `${build.creditsCharged} build credits refunded`) : t(`${build.creditsCharged} inneignir`, `${build.creditsCharged} build credits`)}
            </span>
          )}
          {canRetry && (
            <button type="button" className="text-button builder-retry" onClick={() => onRetry(build)} disabled={retrying}>
              {retrying ? <Loader2 size={13} className="spin" /> : <RotateCcw size={13} />} {t("Reyna aftur", "Try again")}
            </button>
          )}
        </footer>
      </div>
    </article>
  );
}

type BuildVisual = NonNullable<NonNullable<BuilderBuild["progress"]>["visual"]>;
const SCENE_LABELS: ReadonlyArray<{ is: string; en: string }> = [
  { is: "Upphafssena", en: "Opening scene" },
  { is: "Sena 2", en: "Scene 2" },
  { is: "Nærmynd", en: "Close-up" },
];
type BuildSource = NonNullable<NonNullable<BuilderBuild["progress"]>["source"]>;
/** Phase 34: the website being recreated and the photos/logo copied from it into the Visual Kit. */
function SourceRow({ source }: { source: BuildSource }) {
  const t = useT();
  const pages = source.pages === 1 ? t(`${source.pages} síða`, `${source.pages} page`) : t(`${source.pages} síður`, `${source.pages} pages`);
  const caption = source.status === "importing"
    ? t(`Afrita myndir og merki af vefnum… ${source.imported}/${source.images || "…"}`, `Copying images and logo from the site… ${source.imported}/${source.images || "…"}`)
    : source.status === "waiting"
      ? t(`${source.images} myndir af vefnum verða afritaðar í Visual Kit.`, `${source.images} images from the site will be copied into the Visual Kit.`)
      : source.status === "done"
        ? t(`${source.imported} ${source.imported === 1 ? "mynd afrituð" : "myndir afritaðar"} í Visual Kit — kóðinn notar þær.`, `${source.imported} ${source.imported === 1 ? "image copied" : "images copied"} into the Visual Kit — the code uses them.`)
        : source.status === "failed"
          ? t("Ekki tókst að afrita myndir af vefnum. Smíðin notar textann og áferð í staðinn.", "Could not copy images from the site. The build uses text and textures instead.")
          : t("Myndir af vefnum eru ekki notaðar.", "Images from the site are not used.");
  const srcs = source.srcs ?? [];
  return (
    <div className={`builder-source ${source.status}`}>
      <p className="builder-source-head">
        <Globe2 size={13} aria-hidden="true" />
        <span>{t("Endurgeri", "Recreating")} <strong>{source.name}</strong></span>
        <span className="builder-source-meta">{source.host} · {pages}</span>
      </p>
      {srcs.length > 0 && (
        <div className="builder-source-strip" aria-hidden="true">
          {srcs.slice(0, 8).map(src => <img key={src} src={src} alt="" loading="lazy" />)}
        </div>
      )}
      <span role="status">{source.status === "importing" ? <Loader2 size={12} className="spin" aria-hidden="true" /> : <ImageIcon size={12} aria-hidden="true" />} {caption}</span>
    </div>
  );
}
function VisualRow({ visual }: { visual: BuildVisual }) {
  const t = useT();
  const { lang } = useLang();
  const label = visual.label || t("Hetjumynd", "Hero image");
  const count = Math.max(1, Math.min(3, visual.count ?? 1));
  const srcs = visual.srcs?.length ? visual.srcs : visual.src ? [visual.src] : [];
  if (count > 1) {
    const ready = srcs.length;
    const caption = visual.status === "waiting"
      ? t(`${label}: ${count} samfelldar senur verða til eftir skipulagið.`, `${label}: ${count} continuous scenes will be created after the plan.`)
      : visual.status === "generating"
        ? t(`Visual Kit tekur upp senurnar í einum stíl… ${ready}/${count}`, `The Visual Kit is capturing the scenes in one style… ${ready}/${count}`)
        : visual.status === "done"
          ? `${t(`${label}: ${ready}/${count} senur tilbúnar — kóðinn byggir senurnar á þeim.`, `${label}: ${ready}/${count} scenes ready — the code builds the scenes on them.`)}${ready < count ? t(" Ónotaðar myndir voru endurgreiddar.", " Unused images were refunded.") : ""}`
          : visual.status === "skipped"
            ? t(`${label} var sleppt — ekki næg inneign. Þú getur búið senurnar til í Hönnun.`, `${label} was skipped — not enough build credits. You can create the scenes in Design.`)
            : t(`${label} tókst ekki (endurgreitt). Smíðin heldur áfram án mynda.`, `${label} failed (refunded). The build continues without images.`);
    return (
      <div className={`builder-visual scenes ${visual.status}`}>
        <div className="builder-scene-strip" aria-hidden={ready === 0}>
          {Array.from({ length: count }, (_, index) => {
            const src = srcs[index];
            return (
              <figure key={index} className={src ? "ready" : visual.status === "generating" ? "pending" : "empty"}>
                {src ? <img src={src} alt="" loading="lazy" /> : visual.status === "generating" ? <Loader2 size={12} className="spin" aria-hidden="true" /> : null}
                <figcaption>{String(index + 1).padStart(2, "0")} · {(SCENE_LABELS[index] ?? SCENE_LABELS[0])[lang]}</figcaption>
              </figure>
            );
          })}
        </div>
        <span role="status">{visual.status === "generating" ? <Loader2 size={12} className="spin" aria-hidden="true" /> : <Clapperboard size={12} aria-hidden="true" />} {caption}</span>
      </div>
    );
  }
  if (visual.status === "done" && visual.src) {
    return (
      <div className="builder-visual done">
        <img src={visual.src} alt="" loading="lazy" />
        <span><ImageIcon size={12} aria-hidden="true" /> {t(`${label} tilbúin í Visual Kit — kóðinn notar hana.`, `${label} ready in the Visual Kit — the code uses it.`)}</span>
      </div>
    );
  }
  const text = visual.status === "waiting"
    ? t(`${label} verður til eftir skipulagið.`, `${label} will be created after the plan.`)
    : visual.status === "generating"
      ? t(`Visual Kit býr til ${label.toLowerCase()} í stíl skillsins…`, `The Visual Kit is creating the ${label.toLowerCase()} in the skill's style…`)
      : visual.status === "skipped"
        ? t(`${label} var sleppt — ekki næg inneign. Þú getur búið hana til í Hönnun.`, `${label} was skipped — not enough build credits. You can create it in Design.`)
        : t(`${label} tókst ekki (endurgreitt). Smíðin heldur áfram án hennar.`, `${label} failed (refunded). The build continues without it.`);
  return (
    <div className={`builder-visual ${visual.status}`}>
      {visual.status === "generating" ? <Loader2 size={12} className="spin" aria-hidden="true" /> : <ImageIcon size={12} aria-hidden="true" />}
      <span>{text}</span>
    </div>
  );
}
export function BuilderChat({ builds, canEdit, hasCode, running, sending, sendError, credits, onSend, selection, onClearSelection, onRetry, retrying, onOpenVersion, activeVersion }: BuilderChatProps) {
  const t = useT();
  const { lang } = useLang();
  const [draft, setDraft] = useState("");
  const threadRef = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);
  const { options } = useModelChoice();
  const modelLabel = useMemo(() => (choice: string | null) => {
    if (!choice) return null;
    return options.find(option => option.id === choice)?.label ?? null;
  }, [options]);
  const lastBuild = builds[builds.length - 1];
  // Phase 71: project-specific next-step suggestions from the latest successful build.
  const lastSucceeded = [...builds].reverse().find(build => build.status === "succeeded");
  const nextSteps = (lastSucceeded?.progress?.next ?? []).filter(item => typeof item === "string" && item.length > 0).slice(0, 3);
  const quickEdits: Array<string | { is: string; en: string }> = nextSteps.length > 0 ? nextSteps : QUICK_EDITS;
  const qa = lastSucceeded?.progress?.qa;
  const qaTone = !qa || qa.score == null ? "" : qa.hard.length > 0 || qa.score < 5 ? "bad" : qa.score < 7 ? "mid" : "good";
  const progressKey = lastBuild ? `${lastBuild.id}:${lastBuild.status}:${lastBuild.progress?.files.length ?? 0}:${lastBuild.progress?.plan.length ?? 0}` : "";

  useEffect(() => {
    const thread = threadRef.current;
    if (thread && stickToBottom.current) thread.scrollTop = thread.scrollHeight;
  }, [progressKey, builds.length]);

  const disabled = !canEdit || !hasCode || running || sending;
  const submit = async (event?: FormEvent) => {
    event?.preventDefault();
    const request = draft.trim();
    if (disabled || request.length < 3) return;
    const ok = await onSend(request);
    if (ok) setDraft("");
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void submit();
    }
  };

  const placeholder = !canEdit
    ? t("Þú hefur lesaðgang — eigandi eða ritstjóri getur beðið um breytingar.", "You have read access — the owner or an editor can request changes.")
    : !hasCode
      ? t("Fyrsta útgáfan þarf að vera tilbúin áður en þú biður um breytingar.", "The first version needs to be ready before you request changes.")
      : running
        ? t("Amplify er að vinna — þú getur skrifað næstu beiðni þegar þessi klárast.", "Amplify is working — you can write the next request when this one finishes.")
        : selection
          ? t("Hvað á að breyta í valda hlutanum? t.d. „gerðu þetta stærra og bættu við hnappi“", "What should change in the selected element? e.g. “make this bigger and add a button”")
          : t("Lýstu breytingu, t.d. „bættu við verðskrá með þremur pökkum“", "Describe a change, e.g. “add a pricing table with three tiers”");

  return (
    <section className="builder-chat" aria-label={t("Samtal við Amplify", "Chat with Amplify")}>
      <div
        className="builder-thread"
        ref={threadRef}
        onScroll={event => {
          const target = event.currentTarget;
          stickToBottom.current = target.scrollHeight - target.scrollTop - target.clientHeight < 80;
        }}
      >
        {builds.length === 0 && (
          <div className="builder-empty">
            <Sparkles size={18} aria-hidden="true" />
            <p>{t("Hér birtist hvert skref þegar Amplify skipuleggur, skrifar og þýðir kóðann.", "Every step appears here as Amplify plans, writes and compiles the code.")}</p>
          </div>
        )}
        {builds.map((build, index) => (
          <BuildTurn
            key={build.id}
            build={build}
            latest={index === builds.length - 1}
            canEdit={canEdit}
            retrying={retrying}
            onRetry={onRetry}
            onOpenVersion={onOpenVersion}
            activeVersion={activeVersion}
            modelLabel={modelLabel}
          />
        ))}
      </div>

      <form className="builder-composer" onSubmit={event => void submit(event)}>
        {selection && (
          <div className="builder-selection" role="status">
            <MousePointerClick size={13} aria-hidden="true" />
            <span>{t("Breyting á við:", "Change applies to:")} <strong>{selectionLabel(selection)}</strong>{selection.route !== "/" ? ` · ${selection.route}` : ""}</span>
            <button type="button" className="icon-button" onClick={onClearSelection} aria-label={t("Hætta við val", "Clear selection")} title={t("Hætta við val", "Clear selection")}><X size={13} /></button>
          </div>
        )}
        {qa?.ran && !running && (
          <details className="builder-qa" aria-label={t("Niðurstaða leikjaprófunar", "Playtest results")}>
            <summary>
              <span className={`builder-qa-score ${qaTone}`}>{qa.score != null ? `${qa.score}/10` : "—"}</span>
              <span>{t("Leikjaprófun", "Playtest")}{qa.repaired ? t(" · lagað sjálfkrafa", " · fixed automatically") : ""}{qa.fps.desktop != null ? ` · ${Math.round(qa.fps.desktop)} fps` : ""}{qa.fps.mobile != null ? t(` · sími ${Math.round(qa.fps.mobile)} fps`, ` · phone ${Math.round(qa.fps.mobile)} fps`) : ""}</span>
            </summary>
            {[...qa.hard, ...qa.issues].length > 0 ? (
              <ul>
                {[...qa.hard, ...qa.issues].map(line => <li key={line}>{line}</li>)}
              </ul>
            ) : <p>{t("Engin atriði fundust.", "No issues found.")}</p>}
            {canEdit && [...qa.hard, ...qa.issues].length > 0 && (
              <button type="button" onClick={() => setDraft(`Fix these playtest findings:\n${[...qa.hard, ...qa.issues].map(line => `- ${line}`).join("\n")}`)}>{t("Setja í skipun", "Add to prompt")}</button>
            )}
          </details>
        )}
        {canEdit && hasCode && !running && !draft && !selection && (
          <div className="builder-quick" aria-label={nextSteps.length > 0 ? t("Tillögur að næstu skrefum", "Suggested next steps") : t("Tillögur að breytingum", "Suggested edits")}>
            {nextSteps.length > 0 && <span className="builder-quick-label">{t("Næstu skref", "Next steps")}</span>}
            {quickEdits.map(edit => {
              const label = typeof edit === "string" ? edit : lang === "en" ? edit.en : edit.is;
              // Quick edits are sent to the AI unchanged; only the chip label is translated.
              const payload = typeof edit === "string" ? edit : edit.is;
              return <button key={label} type="button" onClick={() => setDraft(payload)}>{label}</button>;
            })}
          </div>
        )}
        {sendError && <p className="builder-send-error" role="alert">{sendError}</p>}
        <div className={disabled ? "builder-input disabled" : "builder-input"}>
          <textarea
            value={draft}
            onChange={event => setDraft(event.target.value.slice(0, 4000))}
            onKeyDown={onKeyDown}
            placeholder={placeholder}
            rows={3}
            disabled={!canEdit || !hasCode}
            aria-label={t("Beiðni um breytingu", "Change request")}
          />
          <div className="builder-input-bar">
            <ModelPicker align="start" disabled={disabled} />
            <span className="builder-cost">{credits} {t("inneignir · endurgreitt ef smíðin mistekst", "build credits · refunded if the build fails")}</span>
            <button type="submit" className="builder-send" disabled={disabled || draft.trim().length < 3} aria-label={t("Senda beiðni", "Send request")}>
              {sending || running ? <Loader2 size={16} className="spin" /> : <ArrowUp size={16} />}
            </button>
          </div>
        </div>
      </form>
    </section>
  );
}
