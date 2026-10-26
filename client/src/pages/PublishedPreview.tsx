import { useEffect, useMemo, useState } from "react";
import { CircleHelp, Sparkles } from "lucide-react";
import { useParams } from "wouter";
import GeneratedAppRenderer from "@/components/GeneratedAppRenderer";
import { CodeFrame, type CodeFrameList, type CodeFrameSubmit } from "@/components/code/CodeFrame";
import { trpc } from "@/lib/trpc";
import { appSpecSchema } from "@shared/appSpec";
import { toEntityData } from "@shared/entityData";
import { isGameSpec } from "@shared/gameListing";
import { GameAbout } from "@/components/published/GameAbout";
import { getLang, useT } from "@/lib/i18n";

const SLUG_PATTERN = /^[a-z0-9-]{3,80}$/;

const RUNTIME_ERROR_PREFIX = { is: "[Amplify] Villa í birtu appi:", en: "[Amplify] Runtime error in a published app:" };

/** Phase 66: surface post-mount runtime errors of published apps (previously dropped silently). */
function reportPublishedRuntimeError(error: { message: string }) {
  console.warn(RUNTIME_ERROR_PREFIX[getLang()], error.message);
}

export default function PublishedPreview() {
  const { slug = "" } = useParams<{ slug: string }>();
  const t = useT();
  const [activePageId, setActivePageId] = useState<string>();
  const query = trpc.projects.shared.useQuery({ slug }, { enabled: SLUG_PATTERN.test(slug), retry: false });
  const submit = trpc.projects.sharedSubmit.useMutation();
  const utils = trpc.useUtils();
  const recordView = trpc.projects.sharedView.useMutation();
  const loaded = query.isSuccess;
  // Count one visit per browser session for the owner's Innsýn page. Only a daily total is stored.
  // Phase 71: installable PWA — register the slug-scoped service worker (production only;
  // Vite dev/HMR must never be cached).
  useEffect(() => {
    if (!import.meta.env.PROD || !SLUG_PATTERN.test(slug) || !("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register(`/share/${slug}/sw.js`, { scope: `/share/${slug}` }).catch(() => undefined);
  }, [slug]);
  useEffect(() => {
    if (!loaded) return;
    const key = `amplify:view:${slug}`;
    try {
      if (window.sessionStorage.getItem(key)) return;
      window.sessionStorage.setItem(key, "1");
    } catch {
      // Storage may be blocked; the server still limits repeated counting.
    }
    recordView.mutate({ slug });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, slug]);
  const version = query.data?.version;
  const isCode = version?.kind === "code" && Boolean(version.bundle);
  const gameListing = query.data?.project.listing;
  useEffect(() => {
    if (!gameListing) return;
    const previousLang = document.documentElement.lang;
    document.title = gameListing.title;
    document.documentElement.lang = "en";
    return () => { document.documentElement.lang = previousLang; };
  }, [gameListing]);
  const spec = useMemo(() => {
    const parsed = version ? appSpecSchema.safeParse(version.spec) : null;
    return parsed?.success ? parsed.data : null;
  }, [version]);

  const submitFromFrame: CodeFrameSubmit = async (entityId, data) => {
    try {
      await submit.mutateAsync({ slug, entityId, data: toEntityData(data) });
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : tg("Ekki tókst að senda formið.", "Could not submit the form.") };
    }
  };

  /** Web leaderboard: anonymous random browser id (never an account); failures are silent, a score is never worth an error dialog. */
  const scoreFromFrame = (score: number, nick?: string) => {
    let visitorId = "";
    try {
      visitorId = localStorage.getItem("amplify_vid") ?? "";
      if (!/^[a-f0-9]{16,32}$/.test(visitorId)) {
        visitorId = Array.from(crypto.getRandomValues(new Uint8Array(12)), b => b.toString(16).padStart(2, "0")).join("");
        localStorage.setItem("amplify_vid", visitorId);
      }
    } catch { return; }
    void fetch("/api/public/game-score", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ slug, visitorId, score, nick }), keepalive: true }).catch(() => undefined);
  };
  const listFromFrame: CodeFrameList = async entityId => {
    try {
      const result = await utils.entities.publicList.fetch({ slug, entityId });
      return { ok: true, entries: result.entries };
    } catch {
      return { ok: false, error: tg("Stigataflan er ekki aðgengileg.", "The list is not available.") };
    }
  };

  if (query.isLoading) {
    return <div className="preview-loading"><div className="loading-orbit" /><span className="sr-only" role="status">Loading…</span></div>;
  }
  if (query.isError || !query.data || (!isCode && !spec)) {
    return (
      <div className="preview-error">
        <CircleHelp size={24} />
        <h1>{t("Þetta app fannst ekki.", "This app was not found.")}</h1>
        <p>{t("Slóðin gæti verið útrunnin eða verkefnið ekki lengur birt.", "The link may have expired or the project is no longer published.")}</p>
      </div>
    );
  }

  const projectName = query.data.project.name;
  const listing = query.data.project.listing;
  const isGame = Boolean(listing) || isGameSpec(version?.spec);
  // Games are always English, whatever the visitor's site language.
  function tg(is: string, en: string) { return isGame ? en : t(is, en); }
  return (
    <div className={`published-shell${isCode ? " published-code" : ""}`}>
      <header className="published-header">
        <div><span className="generated-brand-mark">A</span><strong>{projectName}</strong></div>
        {isGame
          ? <a className="published-badge published-cta-link" href="/stofa?lang=en&utm_source=share&utm_medium=game"><Sparkles size={13} /> Make your own game</a>
          : <span className="published-badge"><Sparkles size={13} /> {t("Byggt með Amplify", "Built with Amplify")}</span>}
      </header>
      <main className="published-main">
        {isCode && version?.bundle
          ? <CodeFrame bundle={version.bundle} css={version.css ?? ""} title={projectName} onSubmit={submitFromFrame} onList={listFromFrame} onScore={isGame ? scoreFromFrame : undefined} onRuntimeError={reportPublishedRuntimeError} appKey={slug} className="code-frame published-code-frame" />
          : spec && <GeneratedAppRenderer spec={spec} projectId={0} projectName={projectName} activePageId={activePageId} onPageChange={setActivePageId} readOnly />}
      </main>
      {isGame && (
        <aside className="game-cta" aria-label="Play more and build your own">
          <div>
            <strong>Made with Amplify</strong>
            <span>Describe a game. Play it in minutes. Free to try.</span>
          </div>
          <nav>
            <a className="game-cta-primary" href="/stofa?lang=en&utm_source=share&utm_medium=game">Build your own game</a>
            <a href="https://t.me/Amplifygamebot?start=games" target="_blank" rel="noopener noreferrer">Play more on Telegram</a>
          </nav>
        </aside>
      )}
      {listing && <GameAbout name={projectName} listing={listing} />}
      <footer className="published-footer">{isGame ? <>Built with <a href="/">Amplify</a> · Free browser game</> : t("Byggt með Amplify · Opinber útgáfa", "Built with Amplify · Public release")}</footer>
    </div>
  );
}
