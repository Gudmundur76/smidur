import { CodeFrame, type CodeFramePlaytestReport, type CodeFrameRuntimeError, type CodeFrameScreenshot, type CodeFrameSubmit } from "@/components/code/CodeFrame";
import { AlertTriangle, Loader2, Monitor, RefreshCw, Smartphone, Tablet, Wrench } from "lucide-react";
import { useState } from "react";

type Device = "desktop" | "tablet" | "mobile";

type BuilderPreviewProps = {
  /** Phase 69: `p<projectId>` so the preview app can use auth + data. */
  appKey?: string;
  title: string;
  bundle: { bundle: string; css: string } | null;
  loading: boolean;
  /** No code version exists yet and the first build is running. */
  firstBuild: boolean;
  /** Text shown while the first build runs. */
  firstBuildLabel: string;
  viewingOld: boolean;
  version?: number;
  runtimeError: CodeFrameRuntimeError | null;
  onRuntimeError: (error: CodeFrameRuntimeError) => void;
  /** Phase 50: game projects auto-playtest each mounted version. */
  autoPlaytest?: boolean;
  onPlaytest?: (report: CodeFramePlaytestReport) => void;
  /** Phase 52: after a clean playtest the frame is screenshotted for a vision review. */
  autoReview?: boolean;
  onScreenshot?: (result: CodeFrameScreenshot) => void;
  onFix: () => void;
  fixing: boolean;
  fixError: string;
  canFix: boolean;
  onSubmit: CodeFrameSubmit;
};

const DEVICES: Array<{ id: Device; label: string; icon: typeof Monitor }> = [
  { id: "desktop", label: "Tölva", icon: Monitor },
  { id: "tablet", label: "Spjaldtölva", icon: Tablet },
  { id: "mobile", label: "Sími", icon: Smartphone },
];

export function BuilderPreview({ title, bundle, loading, firstBuild, firstBuildLabel, viewingOld, version, runtimeError, onRuntimeError, autoPlaytest, onPlaytest, autoReview, onScreenshot, onFix, fixing, fixError, canFix, onSubmit, appKey }: BuilderPreviewProps) {
  const [device, setDevice] = useState<Device>("desktop");
  const [reloadKey, setReloadKey] = useState(0);
  const [route, setRoute] = useState("/");

  return (
    <section className="builder-preview" aria-label="Forskoðun">
      <div className="builder-preview-bar">
        <div className="builder-devices" role="group" aria-label="Skjástærð">
          {DEVICES.map(item => {
            const Icon = item.icon;
            return (
              <button key={item.id} type="button" className={device === item.id ? "active" : ""} onClick={() => setDevice(item.id)} aria-pressed={device === item.id} title={item.label}>
                <Icon size={14} aria-hidden="true" />
                <span className="sr-only">{item.label}</span>
              </button>
            );
          })}
        </div>
        <div className="builder-address" aria-label="Slóð í appinu">
          <span className="builder-address-dot" aria-hidden="true" />
          <span>{route}</span>
          {version && <em>útgáfa {version}{viewingOld ? " · eldri" : ""}</em>}
        </div>
        <button type="button" className="icon-button builder-reload" onClick={() => { setReloadKey(key => key + 1); setRoute("/"); }} disabled={!bundle} aria-label="Endurhlaða forskoðun" title="Endurhlaða">
          <RefreshCw size={14} />
        </button>
      </div>

      {runtimeError && (
        <div className="builder-runtime" role="alert">
          <AlertTriangle size={15} aria-hidden="true" />
          <div>
            <strong>Appið rakst á villu í keyrslu</strong>
            <p>{runtimeError.message}</p>
            {fixError && <p className="builder-runtime-error">{fixError}</p>}
          </div>
          {canFix && (
            <button type="button" className="build-btn small" onClick={onFix} disabled={fixing}>
              {fixing ? <><Loader2 size={13} className="spin" /> Ræsi…</> : <><Wrench size={13} /> Laga villu · ókeypis</>}
            </button>
          )}
        </div>
      )}

      <div className={`builder-stage device-${device}`}>
        {bundle ? (
          <div className="builder-device">
            <CodeFrame
              key={`${version ?? 0}-${reloadKey}`}
              bundle={bundle.bundle}
              css={bundle.css}
              title={title}
              onSubmit={onSubmit}
              appKey={appKey}
              onRuntimeError={onRuntimeError}
              autoPlaytest={autoPlaytest}
              onPlaytest={onPlaytest}
              autoReview={autoReview}
              onScreenshot={onScreenshot}
              onRoute={setRoute}
              className="builder-frame"
            />
          </div>
        ) : firstBuild ? (
          <div className="builder-placeholder building">
            <div className="builder-skeleton" aria-hidden="true">
              <span className="sk-nav" /><span className="sk-hero" /><span className="sk-line" /><span className="sk-line short" />
              <div className="sk-cards"><span /><span /><span /></div>
            </div>
            <p><Loader2 size={14} className="spin" /> {firstBuildLabel}</p>
          </div>
        ) : (
          <div className="builder-placeholder">
            {loading ? <p><Loader2 size={14} className="spin" /> Hleð forskoðun…</p> : <p>Engin kóðaútgáfa er til ennþá.</p>}
          </div>
        )}
      </div>
    </section>
  );
}
