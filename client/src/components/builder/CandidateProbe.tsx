import { useEffect, useRef } from "react";
import { CodeFrame, type CodeFrameScreenshot } from "@/components/code/CodeFrame";
import { useT } from "@/lib/i18n";

export type CandidateShots = { desktop?: string; mobile?: string };

/**
 * Phase 75: renders the stored second alternative of an automatic design fix in two hidden
 * frames (desktop 1280×800 and phone 390×844), takes one screenshot of each and reports them.
 * The frames sit in the viewport with opacity 0 (like the Phase 74 mobile probe) so the browser
 * keeps painting them; nothing here is visible or interactive.
 */
export function CandidateProbe({ bundle, css, title, timeoutMs = 15000, onDone }: {
  bundle: string;
  css: string;
  title: string;
  timeoutMs?: number;
  onDone: (shots: CandidateShots) => void;
}) {
  const t = useT();
  const shots = useRef<CandidateShots>({});
  const seen = useRef({ desktop: false, mobile: false });
  const finished = useRef(false);
  const done = useRef(onDone);
  done.current = onDone;
  const finish = () => {
    if (finished.current) return;
    finished.current = true;
    done.current({ ...shots.current });
  };
  useEffect(() => {
    const timer = window.setTimeout(finish, timeoutMs);
    return () => window.clearTimeout(timer);
  }, [timeoutMs]);
  const record = (device: "desktop" | "mobile") => (shot: CodeFrameScreenshot) => {
    if (seen.current[device]) return;
    seen.current[device] = true;
    if (shot.ok && shot.image) shots.current[device] = shot.image;
    if (seen.current.desktop && seen.current.mobile) finish();
  };
  const noSubmit = async () => ({ ok: false as const, error: t("Tillaga í yfirferð.", "Candidate under review.") });
  return (
    <>
      <div className="builder-candidate-probe" aria-hidden="true">
        <CodeFrame bundle={bundle} css={css} title={`${title} ${t("(tillaga B)", "(candidate B)")}`} onSubmit={noSubmit} reviewOnReady onScreenshot={record("desktop")} className="builder-candidate-probe-frame" />
      </div>
      <div className="builder-mobile-probe" aria-hidden="true">
        <CodeFrame bundle={bundle} css={css} title={`${title} ${t("(tillaga B, farsími)", "(candidate B, mobile)")}`} onSubmit={noSubmit} reviewOnReady onScreenshot={record("mobile")} className="builder-mobile-probe-frame" />
      </div>
    </>
  );
}
