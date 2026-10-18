import { CodeFrame, type CodeFramePlaytestReport, type CodeFrameRuntimeError, type CodeFrameScreenshot, type CodeFrameSubmit } from "@/components/code/CodeFrame";
import { AlertTriangle, Eye, Loader2, Monitor, MousePointerClick, RefreshCw, Smartphone, Tablet, Wrench, X } from "lucide-react";
import type { ElementSelection } from "@shared/elementSelection";
import { useState } from "react";
import { useLang, useT } from "@/lib/i18n";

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
  /** Phase 70: "Velja hluta". */
  canInspect?: boolean;
  inspecting?: boolean;
  onToggleInspect?: () => void;
  onSelect?: (selection: ElementSelection) => void;
  onSelectCancel?: () => void;
  /** Phase 71: advisory website quality review. */
  reviewOnReady?: boolean;
  /** Phase 74: mount a hidden 390px frame of the same version and report its screenshot. */
  mobileProbe?: boolean;
  onMobileScreenshot?: (result: CodeFrameScreenshot) => void;
  siteReview?: string[] | null;
  /** Phase 73: art-direction score of the reviewed version (0–10), when the project has a direction. */
  siteReviewScore?: number | null;
  onFixReview?: () => void;
  onDismissReview?: () => void;
};

const DEVICES: Array<{ id: Device; labels: { is: string; en: string }; icon: typeof Monitor }> = [
  { id: "desktop", labels: { is: "Tölva", en: "Desktop" }, icon: Monitor },
  { id: "tablet", labels: { is: "Spjaldtölva", en: "Tablet" }, icon: Tablet },
  { id: "mobile", labels: { is: "Sími", en: "Phone" }, icon: Smartphone },
];

export function BuilderPreview({ mobileProbe, onMobileScreenshot, title, bundle, loading, firstBuild, firstBuildLabel, viewingOld, version, runtimeError, onRuntimeError, autoPlaytest, onPlaytest, autoReview, onScreenshot, onFix, fixing, fixError, canFix, onSubmit, appKey, canInspect, inspecting, onToggleInspect, onSelect, onSelectCancel, reviewOnReady, siteReview, siteReviewScore, onFixReview, onDismissReview }: BuilderPreviewProps) {
  const t = useT();
  const { lang } = useLang();
  const [device, setDevice] = useState<Device>("desktop");
  const [reloadKey, setReloadKey] = useState(0);
  const [route, setRoute] = useState("/");

  return (
    <section className="builder-preview" aria-label={t("Forskoðun", "Preview")}>
      <div className="builder-preview-bar">
        <div className="builder-devices" role="group" aria-label={t("Skjástærð", "Screen size")}>
          {DEVICES.map(item => {
            const Icon = item.icon;
            return (
              <button key={item.id} type="button" className={device === item.id ? "active" : ""} onClick={() => setDevice(item.id)} aria-pressed={device === item.id} title={item.labels[lang]}>
                <Icon size={14} aria-hidden="true" />
                <span className="sr-only">{item.labels[lang]}</span>
              </button>
            );
          })}
        </div>
        <div className="builder-address" aria-label={t("Slóð í appinu", "App address")}>
          <span className="builder-address-dot" aria-hidden="true" />
          <span>{route}</span>
          {version && <em>{t(`útgáfa ${version}`, `version ${version}`)}{viewingOld ? t(" · eldri", " · older") : ""}</em>}
        </div>
        {canInspect && (
          <button
            type="button"
            className={`builder-inspect ${inspecting ? "active" : ""}`}
            onClick={onToggleInspect}
            disabled={!bundle}
            aria-pressed={inspecting === true}
            title={t("Smelltu á hluta í forskoðuninni til að breyta honum (Esc hættir við)", "Click an element in the preview to edit it (Esc cancels)")}
          >
            <MousePointerClick size={14} aria-hidden="true" />
            <span>{inspecting ? t("Smelltu á hluta…", "Click an element…") : t("Velja hluta", "Select element")}</span>
          </button>
        )}
        <button type="button" className="icon-button builder-reload" onClick={() => { setReloadKey(key => key + 1); setRoute("/"); }} disabled={!bundle} aria-label={t("Endurhlaða forskoðun", "Reload preview")} title={t("Endurhlaða", "Reload")}>
          <RefreshCw size={14} />
        </button>
      </div>

      {runtimeError && (
        <div className="builder-runtime" role="alert">
          <AlertTriangle size={15} aria-hidden="true" />
          <div>
            <strong>{t("Appið rakst á villu í keyrslu", "The app hit a runtime error")}</strong>
            <p>{runtimeError.message}</p>
            {fixError && <p className="builder-runtime-error">{fixError}</p>}
          </div>
          {canFix && (
            <button type="button" className="build-btn small" onClick={onFix} disabled={fixing}>
              {fixing ? <><Loader2 size={13} className="spin" /> {t("Ræsi…", "Starting…")}</> : <><Wrench size={13} /> {t("Laga villu · ókeypis", "Fix error · free")}</>}
            </button>
          )}
        </div>
      )}

      {!runtimeError && siteReview && siteReview.length > 0 && (
        <div className="builder-review" role="status">
          <Eye size={15} aria-hidden="true" />
          <div>
            <strong>{t(`Gæðayfirferð fann ${siteReview.length} atriði til úrbóta`, `Quality review found ${siteReview.length} items to improve`)}{typeof siteReviewScore === "number" ? t(` · hönnunareinkunn ${siteReviewScore.toLocaleString("is-IS")}/10`, ` · design score ${siteReviewScore.toLocaleString("en-US")}/10`) : ""}</strong>
            <ul>{siteReview.map(issue => <li key={issue}>{issue}</li>)}</ul>
            {fixError && <p className="builder-runtime-error">{fixError}</p>}
          </div>
          <div className="builder-review-actions">
            {canFix && (
              <button type="button" className="build-btn small" onClick={onFixReview} disabled={fixing}>
                {fixing ? <><Loader2 size={13} className="spin" /> {t("Ræsi…", "Starting…")}</> : <><Wrench size={13} /> {t("Laga atriðin · ókeypis", "Fix the issues · free")}</>}
              </button>
            )}
            <button type="button" className="icon-button" onClick={onDismissReview} aria-label={t("Loka gæðayfirferð", "Close quality review")} title={t("Loka", "Close")}><X size={14} /></button>
          </div>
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
              inspecting={inspecting}
              reviewOnReady={reviewOnReady}
              onSelect={onSelect}
              onSelectCancel={onSelectCancel}
              className={`builder-frame${inspecting ? " is-inspecting" : ""}`}
            />
            {mobileProbe && onMobileScreenshot ? (
              <div className="builder-mobile-probe" aria-hidden="true">
                <CodeFrame
                  key={`m-${version ?? 0}-${reloadKey}`}
                  bundle={bundle.bundle}
                  css={bundle.css}
                  title={`${title} ${t("(farsími)", "(mobile)")}`}
                  onSubmit={onSubmit}
                  reviewOnReady
                  onScreenshot={onMobileScreenshot}
                  className="builder-mobile-probe-frame"
                />
              </div>
            ) : null}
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
            {loading ? <p><Loader2 size={14} className="spin" /> {t("Hleð forskoðun…", "Loading preview…")}</p> : <p>{t("Engin kóðaútgáfa er til ennþá.", "No code version yet.")}</p>}
          </div>
        )}
      </div>
    </section>
  );
}
