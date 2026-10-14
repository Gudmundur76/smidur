import { getModelChoice } from "@shared/aiModels";
import { AlertTriangle, Code2, Loader2, RotateCcw, Wrench } from "lucide-react";
import { useEffect, useState } from "react";
import { ModelPicker } from "@/components/ModelPicker";
import { useModelChoice } from "@/lib/modelChoice";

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

const STAGE_LABELS: Record<string, string> = {
  queued: "Í biðröð",
  generating: "Skrifar kóðann",
  compiling: "Þýðir og prófar kóðann",
  fixing: "Lagar villur sem fundust",
  testing: "Prófunarvélmenni spilar leikinn",
  saving: "Vistar nýja útgáfu",
};

const KIND_LABELS: Record<string, string> = {
  create: "Amplify skrifar React-kóðann",
  edit: "Amplify breytir kóðanum",
  fix: "Amplify lagar villuna",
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

function formatElapsed(seconds: number) {
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return minutes > 0 ? `${minutes} mín. ${rest} sek.` : `${rest} sek.`;
}

type BuildProgressProps = { build: CodeBuildSummary };

export function CodeBuildProgress({ build }: BuildProgressProps) {
  const elapsed = useElapsedSeconds(build.createdAt, true);
  const model = build.modelChoice ? getModelChoice(build.modelChoice) : null;
  return (
    <div className="code-build-banner running" role="status" aria-live="polite">
      <Loader2 size={18} className="spin" aria-hidden="true" />
      <div>
        <strong>{KIND_LABELS[build.kind] ?? "Amplify byggir appið"}</strong>
        <p>
          {STAGE_LABELS[build.stage] ?? "Vinnur"}{model ? ` með ${model.label}` : ""} · {formatElapsed(elapsed)} — tekur yfirleitt {model?.speed ?? "1–3 mín."} og þú getur haldið áfram að skoða á meðan.
        </p>
      </div>
      <ol className="code-build-steps" aria-label="Stig byggingar">
        {["generating", "compiling", "saving"].map(step => {
          const order = ["queued", "generating", "compiling", "fixing", "testing", "saving"];
          const current = order.indexOf(build.stage);
          const position = order.indexOf(step);
          const state = current > position || (step === "compiling" && build.stage === "fixing") ? "done" : current === position ? "active" : "todo";
          return <li key={step} className={state}>{STAGE_LABELS[step]}</li>;
        })}
      </ol>
    </div>
  );
}

type BuildFailedProps = { build: CodeBuildSummary; onRetry: () => void; retryPending: boolean; onDismiss: () => void };

export function CodeBuildFailed({ build, onRetry, retryPending, onDismiss }: BuildFailedProps) {
  return (
    <div className="code-build-banner failed" role="alert">
      <AlertTriangle size={18} aria-hidden="true" />
      <div>
        <strong>Byggingin tókst ekki.</strong>
        <p>
          {build.error ?? "Óþekkt villa kom upp."}
          {build.creditsCharged > 0 ? " Inneignirnar hafa verið endurgreiddar." : " Engar inneignir voru notaðar."}
        </p>
      </div>
      <div className="code-build-actions">
        <button type="button" className="generated-text-button" onClick={onDismiss}>Loka</button>
        <button type="button" className="generated-primary" onClick={onRetry} disabled={retryPending}>
          {retryPending ? <><Loader2 size={14} className="spin" /> Ræsi…</> : <><RotateCcw size={14} /> Reyna aftur</>}
        </button>
      </div>
    </div>
  );
}

type BuildCtaProps = { onBuild: () => void; pending: boolean; error?: string };

export function CodeBuildCta({ onBuild, pending, error }: BuildCtaProps) {
  const { credits } = useModelChoice();
  return (
    <div className="code-build-banner cta" role="region" aria-label="Byggja sem kóða">
      <Code2 size={18} aria-hidden="true" />
      <div>
        <strong>Þetta er forskoðun byggð úr áætlun.</strong>
        <p>Láttu Amplify skrifa raunverulegan React-kóða úr henni — app sem þú getur breytt með prompti, skoðað frumkóðann og birt.</p>
        {error && <p className="code-build-error" role="alert">{error}</p>}
      </div>
      <div className="code-build-cta-actions">
        <ModelPicker disabled={pending} />
        <button type="button" className="generated-primary" onClick={onBuild} disabled={pending}>
          {pending ? <><Loader2 size={14} className="spin" /> Ræsi…</> : <><Code2 size={14} /> Byggja sem kóða · {credits} inneignir</>}
        </button>
      </div>
    </div>
  );
}

type RuntimeErrorProps = { message: string; onFix: () => void; pending: boolean; error?: string };

export function CodeRuntimeError({ message, onFix, pending, error }: RuntimeErrorProps) {
  return (
    <div className="code-build-banner failed" role="alert">
      <AlertTriangle size={18} aria-hidden="true" />
      <div>
        <strong>Appið rakst á villu í keyrslu.</strong>
        <p className="code-runtime-message">{message}</p>
        {error && <p className="code-build-error">{error}</p>}
      </div>
      <button type="button" className="generated-primary" onClick={onFix} disabled={pending}>
        {pending ? <><Loader2 size={14} className="spin" /> Ræsi…</> : <><Wrench size={14} /> Laga villu · ókeypis</>}
      </button>
    </div>
  );
}
