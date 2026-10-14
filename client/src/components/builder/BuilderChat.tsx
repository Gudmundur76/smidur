import { useModelChoice } from "@/lib/modelChoice";
import { ModelPicker } from "@/components/ModelPicker";
import { AlertTriangle, ArrowUp, Check, CircleDashed, Clapperboard, FileCode2, Globe2, Image as ImageIcon, Loader2, Minus, MousePointerClick, Palette, PencilLine, RotateCcw, Sparkles, Wrench, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import type { BuilderBuild, BuilderProgressFile } from "./types";
import { decodeSelectionRequest, selectionLabel, type ElementSelection } from "@shared/elementSelection";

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

const QUICK_EDITS = [
  "Bættu við kafla með algengum spurningum",
  "Gerðu forsíðuna líflegri með sterkari fyrirsögn",
  "Bættu við verðskrá með þremur pökkum",
  "Bættu við fyrirspurnarformi neðst á síðunni",
];

const PHASES = [
  { id: "planning", label: "Skipulag" },
  { id: "writing", label: "Kóði" },
  { id: "compiling", label: "Þýðing" },
  { id: "done", label: "Tilbúið" },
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

function formatDuration(ms: number) {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 60) return `${seconds} sek.`;
  return `${Math.floor(seconds / 60)} mín. ${seconds % 60} sek.`;
}

function formatTime(value: string | Date) {
  return new Date(value).toLocaleTimeString("is-IS", { hour: "2-digit", minute: "2-digit" });
}

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(bytes < 10_240 ? 1 : 0)} KB`;
}

function runningLabel(build: BuilderBuild) {
  if (build.stage === "saving") return "Vistar útgáfuna";
  switch (build.progress?.phase) {
    case "planning": return "Skipuleggur verkefnið";
    case "writing": return build.progress.files.length ? "Skrifar kóðann" : "Hugsar um lausnina";
    case "fixing": return "Lagar þýðingarvillur";
    case "compiling": return "Þýðir og prófar kóðann";
    default: return "Í biðröð";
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
            <span className="builder-file-meta">{file.state === "deleted" ? "eytt" : writing ? `skrifar… ${formatBytes(file.bytes)}` : formatBytes(file.bytes)}</span>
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
          Handvirk kóðabreyting{build.resultVersion ? ` · útgáfa ${build.resultVersion}` : ""}
          {build.summary ? ` — ${build.summary}` : ""}
        </span>
        {build.resultVersion && (
          <button type="button" className="text-button" onClick={() => onOpenVersion(build.resultVersion as number)}>Skoða</button>
        )}
        <time dateTime={new Date(build.createdAt).toISOString()}>{formatTime(build.createdAt)}</time>
      </div>
    );
  }

  const files = progress?.files ?? [];
  const fixFiles = progress?.fixFiles ?? [];
  const label = modelLabel(build.modelChoice);
  const decodedRequest = decodeSelectionRequest(build.request);
  const requestText = build.kind === "fix" ? "Lagaðu villuna sem kom upp í forskoðuninni." : decodedRequest.text;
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
        <time dateTime={new Date(build.createdAt).toISOString()}>{build.mine ? "Þú" : "Samstarfsaðili"} · {formatTime(build.createdAt)}</time>
      </div>
      <div className={`builder-reply ${build.status}`} aria-live={running ? "polite" : undefined}>
        <header className="builder-reply-head">
          <span className="builder-mark" aria-hidden="true"><Sparkles size={13} /></span>
          <strong>
            {running ? runningLabel(build) : build.status === "succeeded" ? "Útgáfan er tilbúin" : "Smíðin tókst ekki"}
          </strong>
          <span className="builder-reply-time">{formatDuration(elapsed)}</span>
        </header>

        {(running || build.status === "succeeded") && (
          <ol className="builder-steps" aria-label="Framvinda">
            {PHASES.map((phase, index) => (
              <li key={phase.id} className={index < step ? "done" : index === step ? (running ? "active" : "done") : ""}>
                {index < step || (!running && index === step) ? <Check size={11} /> : index === step ? <Loader2 size={11} className="spin" /> : <CircleDashed size={11} />}
                <span>{phase.label}</span>
              </li>
            ))}
          </ol>
        )}

        {progress?.source && build.kind === "create" && <SourceRow source={progress.source} />}
        {progress?.brief && build.kind === "create" && <p className="builder-brief">{progress.brief}</p>}
        {progress?.design && build.kind === "create" && (
          <p className="builder-design-chip">
            <Palette size={12} aria-hidden="true" /> Hönnunarskill: <strong>{progress.design.name}</strong>
            <span>· {progress.design.chosenBy === "user" ? "þú valdir" : progress.design.chosenBy === "import" ? "DESIGN.md" : "valið út frá lýsingunni"}</span>
          </p>
        )}
        {progress?.visual && <VisualRow visual={progress.visual} />}
        {text && <p className="builder-plan">{text}{running && progress?.phase === "writing" && files.length === 0 && <span className="builder-caret" aria-hidden="true" />}</p>}
        {running && !text && !progress?.brief && <div className="builder-thinking" aria-hidden="true"><span /><span /><span /></div>}

        {files.length > 0 && <FileRows files={files} running={running && progress?.phase === "writing"} />}
        {fixFiles.length > 0 && (
          <>
            <p className="builder-subhead">Lagfæringar eftir þýðingu</p>
            <FileRows files={fixFiles} running={running && progress?.phase === "fixing"} />
          </>
        )}

        {build.status === "failed" && (
          <div className="builder-failure" role="alert">
            <AlertTriangle size={14} aria-hidden="true" />
            <span>{build.error || "Smíðin tókst ekki."}</span>
          </div>
        )}

        <footer className="builder-reply-foot">
          {build.status === "succeeded" && build.resultVersion && (
            <button
              type="button"
              className={activeVersion === build.resultVersion ? "builder-version-chip active" : "builder-version-chip"}
              onClick={() => onOpenVersion(build.resultVersion as number)}
            >
              Útgáfa {build.resultVersion}
            </button>
          )}
          {label && <span className="builder-meta">{label}</span>}
          {build.status !== "running" && (
            <span className="builder-meta">
              {build.creditsCharged === 0 ? "Ókeypis" : build.status === "failed" ? `${build.creditsCharged} inneignir endurgreiddar` : `${build.creditsCharged} inneignir`}
            </span>
          )}
          {canRetry && (
            <button type="button" className="text-button builder-retry" onClick={() => onRetry(build)} disabled={retrying}>
              {retrying ? <Loader2 size={13} className="spin" /> : <RotateCcw size={13} />} Reyna aftur
            </button>
          )}
        </footer>
      </div>
    </article>
  );
}

type BuildVisual = NonNullable<NonNullable<BuilderBuild["progress"]>["visual"]>;
const SCENE_LABELS = ["Upphafssena", "Sena 2", "Nærmynd"];
type BuildSource = NonNullable<NonNullable<BuilderBuild["progress"]>["source"]>;
/** Phase 34: the website being recreated and the photos/logo copied from it into the Visual Kit. */
function SourceRow({ source }: { source: BuildSource }) {
  const pages = `${source.pages} ${source.pages === 1 ? "síða" : "síður"}`;
  const caption = source.status === "importing"
    ? `Afrita myndir og merki af vefnum… ${source.imported}/${source.images || "…"}`
    : source.status === "waiting"
      ? `${source.images} myndir af vefnum verða afritaðar í Visual Kit.`
      : source.status === "done"
        ? `${source.imported} ${source.imported === 1 ? "mynd afrituð" : "myndir afritaðar"} í Visual Kit — kóðinn notar þær.`
        : source.status === "failed"
          ? "Ekki tókst að afrita myndir af vefnum. Smíðin notar textann og áferð í staðinn."
          : "Myndir af vefnum eru ekki notaðar.";
  const srcs = source.srcs ?? [];
  return (
    <div className={`builder-source ${source.status}`}>
      <p className="builder-source-head">
        <Globe2 size={13} aria-hidden="true" />
        <span>Endurgeri <strong>{source.name}</strong></span>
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
  const label = visual.label || "Hetjumynd";
  const count = Math.max(1, Math.min(3, visual.count ?? 1));
  const srcs = visual.srcs?.length ? visual.srcs : visual.src ? [visual.src] : [];
  if (count > 1) {
    const ready = srcs.length;
    const caption = visual.status === "waiting"
      ? `${label}: ${count} samfelldar senur verða til eftir skipulagið.`
      : visual.status === "generating"
        ? `Visual Kit tekur upp senurnar í einum stíl… ${ready}/${count}`
        : visual.status === "done"
          ? `${label}: ${ready}/${count} senur tilbúnar — kóðinn byggir senurnar á þeim.${ready < count ? " Ónotaðar myndir voru endurgreiddar." : ""}`
          : visual.status === "skipped"
            ? `${label} var sleppt — ekki næg inneign. Þú getur búið senurnar til í Hönnun.`
            : `${label} tókst ekki (endurgreitt). Smíðin heldur áfram án mynda.`;
    return (
      <div className={`builder-visual scenes ${visual.status}`}>
        <div className="builder-scene-strip" aria-hidden={ready === 0}>
          {Array.from({ length: count }, (_, index) => {
            const src = srcs[index];
            return (
              <figure key={index} className={src ? "ready" : visual.status === "generating" ? "pending" : "empty"}>
                {src ? <img src={src} alt="" loading="lazy" /> : visual.status === "generating" ? <Loader2 size={12} className="spin" aria-hidden="true" /> : null}
                <figcaption>{String(index + 1).padStart(2, "0")} · {SCENE_LABELS[index]}</figcaption>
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
        <span><ImageIcon size={12} aria-hidden="true" /> {label} tilbúin í Visual Kit — kóðinn notar hana.</span>
      </div>
    );
  }
  const text = visual.status === "waiting"
    ? `${label} verður til eftir skipulagið.`
    : visual.status === "generating"
      ? `Visual Kit býr til ${label.toLowerCase()} í stíl skillsins…`
      : visual.status === "skipped"
        ? `${label} var sleppt — ekki næg inneign. Þú getur búið hana til í Hönnun.`
        : `${label} tókst ekki (endurgreitt). Smíðin heldur áfram án hennar.`;
  return (
    <div className={`builder-visual ${visual.status}`}>
      {visual.status === "generating" ? <Loader2 size={12} className="spin" aria-hidden="true" /> : <ImageIcon size={12} aria-hidden="true" />}
      <span>{text}</span>
    </div>
  );
}
export function BuilderChat({ builds, canEdit, hasCode, running, sending, sendError, credits, onSend, selection, onClearSelection, onRetry, retrying, onOpenVersion, activeVersion }: BuilderChatProps) {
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
  const quickEdits = nextSteps.length > 0 ? nextSteps : QUICK_EDITS;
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
    ? "Þú hefur lesaðgang — eigandi eða ritstjóri getur beðið um breytingar."
    : !hasCode
      ? "Fyrsta útgáfan þarf að vera tilbúin áður en þú biður um breytingar."
      : running
        ? "Amplify er að vinna — þú getur skrifað næstu beiðni þegar þessi klárast."
        : selection
          ? "Hvað á að breyta í valda hlutanum? t.d. „gerðu þetta stærra og bættu við hnappi“"
          : "Lýstu breytingu, t.d. „bættu við verðskrá með þremur pökkum“";

  return (
    <section className="builder-chat" aria-label="Samtal við Amplify">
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
            <p>Hér birtist hvert skref þegar Amplify skipuleggur, skrifar og þýðir kóðann.</p>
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
            <span>Breyting á við: <strong>{selectionLabel(selection)}</strong>{selection.route !== "/" ? ` · ${selection.route}` : ""}</span>
            <button type="button" className="icon-button" onClick={onClearSelection} aria-label="Hætta við val" title="Hætta við val"><X size={13} /></button>
          </div>
        )}
        {qa?.ran && !running && (
          <details className="builder-qa" aria-label="Niðurstaða leikjaprófunar">
            <summary>
              <span className={`builder-qa-score ${qaTone}`}>{qa.score != null ? `${qa.score}/10` : "—"}</span>
              <span>Leikjaprófun{qa.repaired ? " · lagað sjálfkrafa" : ""}{qa.fps.desktop != null ? ` · ${Math.round(qa.fps.desktop)} fps` : ""}{qa.fps.mobile != null ? ` · sími ${Math.round(qa.fps.mobile)} fps` : ""}</span>
            </summary>
            {[...qa.hard, ...qa.issues].length > 0 ? (
              <ul>
                {[...qa.hard, ...qa.issues].map(line => <li key={line}>{line}</li>)}
              </ul>
            ) : <p>Engin atriði fundust.</p>}
            {canEdit && [...qa.hard, ...qa.issues].length > 0 && (
              <button type="button" onClick={() => setDraft(`Fix these playtest findings:\n${[...qa.hard, ...qa.issues].map(line => `- ${line}`).join("\n")}`)}>Setja í skipun</button>
            )}
          </details>
        )}
        {canEdit && hasCode && !running && !draft && !selection && (
          <div className="builder-quick" aria-label={nextSteps.length > 0 ? "Tillögur að næstu skrefum" : "Tillögur að breytingum"}>
            {nextSteps.length > 0 && <span className="builder-quick-label">Næstu skref</span>}
            {quickEdits.map(edit => (
              <button key={edit} type="button" onClick={() => setDraft(edit)}>{edit}</button>
            ))}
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
            aria-label="Beiðni um breytingu"
          />
          <div className="builder-input-bar">
            <ModelPicker align="start" disabled={disabled} />
            <span className="builder-cost">{credits} inneignir · endurgreitt ef smíðin mistekst</span>
            <button type="submit" className="builder-send" disabled={disabled || draft.trim().length < 3} aria-label="Senda beiðni">
              {sending || running ? <Loader2 size={16} className="spin" /> : <ArrowUp size={16} />}
            </button>
          </div>
        </div>
      </form>
    </section>
  );
}
