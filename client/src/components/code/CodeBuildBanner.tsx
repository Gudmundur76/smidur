import { getModelChoice } from "@shared/aiModels";
import { AlertTriangle, Code2, Loader2, RotateCcw, Wrench } from "lucide-react";
import { useEffect, useState } from "react";
import { ModelPicker } from "@/components/ModelPicker";
import { useModelChoice } from "@/lib/modelChoice";
import { useLang, useT } from "@/lib/i18n";

export type CodeBuildSummary = {
  id: number;
  kind: string;
  status: string;
  stage: string;
  creditsCharged: number;
  modelChoice?: string | null;
  error: string | null;
  createdAt: Date | string;
  resultVersion: number | null;
};

const STAGE_LABELS: Record<string, { is: string; en: string }> = {
  queued: { is: "Í biðröð", en: "Queued" },
  generating: { is: "Skrifar kóðann", en: "Writing the code" },
  compiling: { is: "Þýðir og prófar kóðann", en: "Compiling and testing the code" },
  fixing: { is: "Lagar villur sem fundust", en: "Fixing errors found" },
  testing: { is: "Prófunarvélmenni spilar leikinn", en: "Playtest bot plays the game" },
  saving: { is: "Vistar nýja útgáfu", en: "Saving the new version" },
};

const KIND_LABELS: Record<string, { is: string; en: string }> = {
  create: { is: "Amplify skrifar React-kóðann", en: "Amplify writes the React code" },
  edit: { is: "Amplify breytir kóðanum", en: "Amplify edits the code" },
  fix: { is: "Amplify lagar villuna", en: "Amplify fixes the error" },
};

function useElapsedSeconds(since: Date | string | undefined, active: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [active]);
  if (!since) return 0;
  return Math.max(0, Math.round((now - new Date(since).getTime()) / 1000));
}

function formatElapsed(seconds: number, t: (is: string, en: string) => string) {
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return minutes > 0 ? t(`${minutes} mín. ${rest} sek.`, `${minutes} min ${rest} sec`) : t(`${rest} sek.`, `${rest} sec`);
}

type BuildProgressProps = { build: CodeBuildSummary };

export function CodeBuildProgress({ build }: BuildProgressProps) {
  const t = useT();
  const { lang } = useLang();
  const elapsed = useElapsedSeconds(build.createdAt, true);
  const model = build.modelChoice ? getModelChoice(build.modelChoice) : null;
  return (
    <div className="code-build-banner running" role="status" aria-live="polite">
      <Loader2 size={18} className="spin" aria-hidden="true" />
      <div>
        <strong>{(KIND_LABELS[build.kind] ? KIND_LABELS[build.kind][lang] : null) ?? t("Amplify byggir appið", "Amplify is building the app")}</strong>
        <p>
          {STAGE_LABELS[build.stage] ? STAGE_LABELS[build.stage][lang] : t("Vinnur", "Working")}{model ? t(` með ${model.label}`, ` with ${model.label}`) : ""} · {formatElapsed(elapsed, t)} — {t("tekur yfirleitt", "usually takes")} {model?.speed ?? t("1–3 mín.", "1–3 min")} {t("og þú getur haldið áfram að skoða á meðan.", "and you can keep browsing meanwhile.")}
        </p>
      </div>
      <ol className="code-build-steps" aria-label={t("Stig byggingar", "Build stages")}>
        {["generating", "compiling", "saving"].map(step => {
          const order = ["queued", "generating", "compiling", "fixing", "testing", "saving"];
          const current = order.indexOf(build.stage);
          const position = order.indexOf(step);
          const state = current > position || (step === "compiling" && build.stage === "fixing") ? "done" : current === position ? "active" : "todo";
          return <li key={step} className={state}>{STAGE_LABELS[step][lang]}</li>;
        })}
      </ol>
    </div>
  );
}

type BuildFailedProps = { build: CodeBuildSummary; onRetry: () => void; retryPending: boolean; onDismiss: () => void };

export function CodeBuildFailed({ build, onRetry, retryPending, onDismiss }: BuildFailedProps) {
  const t = useT();
  return (
    <div className="code-build-banner failed" role="alert">
      <AlertTriangle size={18} aria-hidden="true" />
      <div>
        <strong>{t("Byggingin tókst ekki.", "The build failed.")}</strong>
        <p>
          {build.error ?? t("Óþekkt villa kom upp.", "An unknown error occurred.")}
          {build.creditsCharged > 0 ? t(" Inneignirnar hafa verið endurgreiddar.", " Your build credits have been refunded.") : t(" Engar inneignir voru notaðar.", " No build credits were used.")}
        </p>
      </div>
      <div className="code-build-actions">
        <button type="button" className="generated-text-button" onClick={onDismiss}>{t("Loka", "Dismiss")}</button>
        <button type="button" className="generated-primary" onClick={onRetry} disabled={retryPending}>
          {retryPending ? <><Loader2 size={14} className="spin" /> {t("Ræsi…", "Starting…")}</> : <><RotateCcw size={14} /> {t("Reyna aftur", "Try again")}</>}
        </button>
      </div>
    </div>
  );
}

type BuildCtaProps = { onBuild: () => void; pending: boolean; error?: string };

export function CodeBuildCta({ onBuild, pending, error }: BuildCtaProps) {
  const t = useT();
  const { credits } = useModelChoice();
  return (
    <div className="code-build-banner cta" role="region" aria-label={t("Byggja sem kóða", "Build as code")}>
      <Code2 size={18} aria-hidden="true" />
      <div>
        <strong>{t("Þetta er forskoðun byggð úr áætlun.", "This is a preview built from a plan.")}</strong>
        <p>{t("Láttu Amplify skrifa raunverulegan React-kóða úr henni — app sem þú getur breytt með prompti, skoðað frumkóðann og birt.", "Let Amplify write real React code from it — an app you can edit with prompts, inspect the source code of, and publish.")}</p>
        {error && <p className="code-build-error" role="alert">{error}</p>}
      </div>
      <div className="code-build-cta-actions">
        <ModelPicker disabled={pending} />
        <button type="button" className="generated-primary" onClick={onBuild} disabled={pending}>
          {pending ? <><Loader2 size={14} className="spin" /> {t("Ræsi…", "Starting…")}</> : <><Code2 size={14} /> {t("Byggja sem kóða", "Build as code")} · {credits} {t("inneignir", "build credits")}</>}
        </button>
      </div>
    </div>
  );
}

type RuntimeErrorProps = { message: string; onFix: () => void; pending: boolean; error?: string };

export function CodeRuntimeError({ message, onFix, pending, error }: RuntimeErrorProps) {
  const t = useT();
  return (
    <div className="code-build-banner failed" role="alert">
      <AlertTriangle size={18} aria-hidden="true" />
      <div>
        <strong>{t("Appið rakst á villu í keyrslu.", "The app hit a runtime error.")}</strong>
        <p className="code-runtime-message">{message}</p>
        {error && <p className="code-build-error">{error}</p>}
      </div>
      <button type="button" className="generated-primary" onClick={onFix} disabled={pending}>
        {pending ? <><Loader2 size={14} className="spin" /> {t("Ræsi…", "Starting…")}</> : <><Wrench size={14} /> {t("Laga villu · ókeypis", "Fix error · free")}</>}
      </button>
    </div>
  );
}
