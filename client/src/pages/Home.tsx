import type { ArtDirection } from "@shared/designSkills";
import { useEffect, useRef, useState } from "react";
import { Globe2, Menu, MessageCircle, WandSparkles, Zap } from "lucide-react";
import { useLocation } from "wouter";
import { FeedbackDialog } from "@/components/FeedbackDialog";
import { HomeSidebar } from "@/components/home/HomeSidebar";
import { ProjectsSection } from "@/components/home/ProjectsSection";
import type { GameLook } from "@shared/gameArt";
import { PromptComposer, type ComposerDesignChoice, type ComposerEngine, type ComposerNotice, type ComposerVisualPack } from "@/components/home/PromptComposer";
import { RebuildComposer, type SiteImportSummary } from "@/components/home/RebuildComposer";
import { defaultRebuildInstruction, displayHost, extractUrlFromText, normalizeSiteUrl } from "@shared/siteImport";
import { TemplatesSection } from "@/components/home/TemplatesSection";
import { DRAFT_PROMPT_STORAGE_KEY, formatToday, pick, type Template } from "@/components/home/homeData";
import { startLogin } from "@/const";
import { useLang, useT } from "@/lib/i18n";
import { trpc } from "@/lib/trpc";
import { useModelChoice } from "@/lib/modelChoice";
import { DEFAULT_LOCALE, DEFAULT_MARKET, type SupportedLocale, type SupportedMarket } from "@shared/locales";
import { track } from "@/lib/track";

const MIN_PROMPT_LENGTH = 10;
const REBUILD_URL_STORAGE_KEY = "amplify.rebuildUrl";
type ComposerMode = "idea" | "rebuild";

function readStoredRebuildUrl() {
  try {
    return sessionStorage.getItem(REBUILD_URL_STORAGE_KEY) ?? "";
  } catch {
    return "";
  }
}
function writeStoredRebuildUrl(value: string | null) {
  try {
    if (value) sessionStorage.setItem(REBUILD_URL_STORAGE_KEY, value);
    else sessionStorage.removeItem(REBUILD_URL_STORAGE_KEY);
  } catch {
    // sessionStorage unavailable; the address simply is not restored after login.
  }
}
/** "/stofa?endurgera=haf-afl.is" opens the rebuild composer with the address filled in. */
function readRebuildDeepLink() {
  try {
    const value = new URLSearchParams(window.location.search).get("endurgera");
    return value && value.length <= 2048 ? value : "";
  } catch {
    return "";
  }
}

function readStoredPrompt() {
  try {
    return sessionStorage.getItem(DRAFT_PROMPT_STORAGE_KEY) ?? "";
  } catch {
    return "";
  }
}

function writeStoredPrompt(value: string | null) {
  try {
    if (value) sessionStorage.setItem(DRAFT_PROMPT_STORAGE_KEY, value);
    else sessionStorage.removeItem(DRAFT_PROMPT_STORAGE_KEY);
  } catch {
    // sessionStorage unavailable (private mode); the prompt simply is not restored.
  }
}

function focusComposer() {
  const textarea = document.getElementById("amplify-prompt");
  textarea?.scrollIntoView({ behavior: "smooth", block: "center" });
  (textarea as HTMLTextAreaElement | null)?.focus({ preventScroll: true });
}

function StatusPill({ children }: { children: React.ReactNode }) {
  return <span className="status-pill"><i />{children}</span>;
}

export default function Home() {
  const [, setLocation] = useLocation();
  const t = useT();
  const { lang } = useLang();
  const [prompt, setPrompt] = useState(readStoredPrompt);
  const [mobileOpen, setMobileOpen] = useState(false);
  const utils = trpc.useUtils();
  const [codeInput, setCodeInput] = useState("");
  const [codeError, setCodeError] = useState("");
  const redeem = trpc.beta.redeem.useMutation();
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [notice, setNotice] = useState<ComposerNotice>(null);
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const [queuedStart, setQueuedStart] = useState(false);
  // Phase 34: "Endurgera vef" — recreate an existing public website from its address.
  const [initialRebuildUrl] = useState(() => readRebuildDeepLink() || readStoredRebuildUrl());
  const [mode, setMode] = useState<ComposerMode>(initialRebuildUrl ? "rebuild" : "idea");
  const [siteUrl, setSiteUrl] = useState(initialRebuildUrl);
  const [instruction, setInstruction] = useState("");
  const [attested, setAttested] = useState(false);
  const [summary, setSummary] = useState<SiteImportSummary | null>(null);
  const [importImages, setImportImages] = useState(true);
  // Links such as "/#templates" (from the workspace sidebar) scroll to their section after client-side navigation.
  useEffect(() => {
    const target = window.location.hash.slice(1);
    if (!/^[a-z0-9-]{1,40}$/.test(target)) return;
    const frame = requestAnimationFrame(() => document.getElementById(target)?.scrollIntoView({ behavior: "smooth", block: "start" }));
    return () => cancelAnimationFrame(frame);
  }, []);
  const restoredPromptHandled = useRef(false);

  const currentUser = trpc.auth.me.useQuery(undefined, { retry: false });
  const isAuthenticated = Boolean(currentUser.data);
  const credits = trpc.credits.balance.useQuery(undefined, { retry: false, enabled: isAuthenticated });
  const projects = trpc.projects.list.useQuery(undefined, { retry: false, enabled: isAuthenticated });
  const betaAccess = trpc.beta.checkAccess.useQuery(undefined, { retry: false, enabled: isAuthenticated });
  const isAdmin = currentUser.data?.role === "admin";

  const { choice: modelChoice } = useModelChoice();
  const [designChoice, setDesignChoice] = useState<ComposerDesignChoice>("auto");
  const [direction, setDirection] = useState<ArtDirection | null>(null);
  const [visualPack, setVisualPack] = useState<ComposerVisualPack>("none");
  const [targetLocale, setTargetLocale] = useState<SupportedLocale>(DEFAULT_LOCALE);
  // Phase 51: two separate command frames — websites/apps vs the game engine.
  const [composerMode, setComposerMode] = useState<ComposerEngine>("web");
  const [gameLook, setGameLook] = useState<GameLook>("auto");
  const [animatedCharacters, setAnimatedCharacters] = useState(true);
  const [targetMarket, setTargetMarket] = useState<SupportedMarket>(DEFAULT_MARKET);
  const inspectSite = trpc.siteImport.inspect.useMutation({
    onSuccess: result => {
      setSummary(result);
      setImportImages(result.images.selected > 0);
      setRequestId(crypto.randomUUID());
      setNotice(null);
      writeStoredRebuildUrl(null);
    },
    onError: error => {
      if (error.data?.code === "UNAUTHORIZED") {
        setNotice({ text: t("Skráðu þig inn til að endurgera vef.", "Sign in to rebuild a site."), tone: "warning" });
        return;
      }
      const known = ["TOO_MANY_REQUESTS", "BAD_REQUEST"];
      setNotice({ text: known.includes(error.data?.code ?? "") ? error.message : t("Ekki tókst að lesa vefinn. Prófaðu aftur.", "Couldn't read the site. Try again."), tone: "warning" });
    },
  });
  const startProject = trpc.projects.start.useMutation({
    onSuccess: result => {
      track("build-start", { surface: "web" });
      writeStoredPrompt(null);
      writeStoredRebuildUrl(null);
      // A new key for the next project; retries of this one reuse the same key (no double charge).
      setRequestId(crypto.randomUUID());
      setLocation(`/projects/${result.projectId}/smidja`);
    },
    onError: error => {
      if (error.data?.code === "UNAUTHORIZED") {
        setNotice({ text: t("Skráðu þig inn til að nota AI-byggjarann.", "Sign in to use the AI builder."), tone: "warning" });
        return;
      }
      const known = ["TOO_MANY_REQUESTS", "PRECONDITION_FAILED", "BAD_REQUEST", "PAYMENT_REQUIRED", "FORBIDDEN"];
      setNotice({ text: known.includes(error.data?.code ?? "") ? error.message : t("Ekki tókst að ræsa smíðina. Prófaðu aftur.", "Couldn't start the build. Try again."), tone: "warning" });
    },
  });

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === "Escape") setMobileOpen(false); };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // After returning from login, keep the idea the visitor typed and invite them to continue.
  useEffect(() => {
    if (restoredPromptHandled.current || !isAuthenticated) return;
    restoredPromptHandled.current = true;
    if (readStoredRebuildUrl()) {
      writeStoredRebuildUrl(null);
      setNotice({ text: t("Slóðin bíður — hakaðu við heimildina og ýttu á Skoða vef.", "Your web address is waiting — check the box and press Inspect site."), tone: "info" });
    } else if (readStoredPrompt()) {
      writeStoredPrompt(null);
      setNotice({ text: t("Hugmyndin þín bíður — ýttu á Byggja til að halda áfram.", "Your idea is waiting — press Build to continue."), tone: "info" });
    }
  }, [isAuthenticated]);

  const login = () => {
    writeStoredPrompt(prompt.trim() || null);
    writeStoredRebuildUrl(mode === "rebuild" ? siteUrl.trim() || null : null);
    startLogin(`/stofa${window.location.search}`);
  };

  const switchMode = (next: ComposerMode, url?: string, focusField = true) => {
    setMode(next);
    setNotice(null);
    setRequestId(crypto.randomUUID());
    if (url !== undefined) {
      setSiteUrl(url);
      setSummary(null);
    }
    if (focusField) requestAnimationFrame(() => document.getElementById(next === "rebuild" ? "amplify-rebuild-url" : "amplify-prompt")?.focus({ preventScroll: true }));
  };

  const runInspect = () => {
    const normalized = normalizeSiteUrl(siteUrl);
    if (!normalized) {
      setNotice({ text: t("Sláðu inn gilda vefslóð, t.d. haf-afl.is.", "Enter a valid web address, e.g. haf-afl.is."), tone: "warning" });
      return;
    }
    if (!attested) {
      setNotice({ text: t("Staðfestu fyrst að þú eigir vefinn eða hafir heimild til að nota efni hans.", "First confirm that you own this site or have permission to use its content."), tone: "warning" });
      return;
    }
    if (currentUser.isLoading) {
      setNotice({ text: t("Augnablik — athuga innskráningu…", "One moment — checking your session…"), tone: "info" });
      return;
    }
    if (!isAuthenticated) {
      setNotice({ text: t("Sendi þig á innskráningu — slóðin bíður hér þegar þú kemur til baka.", "Taking you to sign in — your web address will be waiting when you return."), tone: "info" });
      login();
      return;
    }
    if (inspectSite.isPending) return;
    setNotice(null);
    inspectSite.mutate({ url: normalized, attest: true });
  };

  const runRebuild = () => {
    if (!summary || startProject.isPending) return;
    const wish = instruction.trim();
    setNotice({ text: t("Ræsi smiðjuna…", "Starting the builder…"), tone: "info" });
    // The instruction sent to the AI builder follows the interface language (game/project prompts are English for English users).
    const rebuildBase = lang === "en"
      ? `Rebuild the ${summary.host} website as a modern, fast and accessible site. Keep all real content, pages and contact details, but give it a fresh, polished look.`
      : defaultRebuildInstruction(summary.host);
    startProject.mutate({
      prompt: wish.length >= MIN_PROMPT_LENGTH ? `${rebuildBase}\n\n${t("Óskir:", "Wishes:")} ${wish}` : rebuildBase,
      idempotencyKey: requestId,
      modelChoice,
      locale: targetLocale,
      market: targetMarket,
      designSkillId: designChoice === "auto" ? undefined : designChoice,
      visualPack: "none",
      importId: summary.importId,
      importImages,
    });
  };

  const runBuild = () => {
    const trimmed = prompt.trim();
    if (!trimmed) {
      setNotice({ text: t("Byrjaðu á að lýsa hugmyndinni þinni.", "Start by describing your idea."), tone: "warning" });
      focusComposer();
      return;
    }
    if (trimmed.length < MIN_PROMPT_LENGTH) {
      setNotice({ text: t("Lýstu hugmyndinni aðeins nánar — minnst 10 stafir.", "Describe your idea in a little more detail — at least 10 characters."), tone: "warning" });
      return;
    }
    if (currentUser.isLoading) {
      // Run automatically as soon as the session check finishes instead of dropping the click.
      setQueuedStart(true);
      setNotice({ text: t("Augnablik — athuga innskráningu…", "One moment — checking your session…"), tone: "info" });
      return;
    }
    if (!isAuthenticated) {
      setNotice({ text: t("Sendi þig á innskráningu — hugmyndin bíður hér þegar þú kemur til baka.", "Taking you to sign in — your idea will be waiting when you return."), tone: "info" });
      login();
      return;
    }
    if (startProject.isPending) return;
    setNotice({ text: t("Ræsi smiðjuna…", "Starting the builder…"), tone: "info" });
    startProject.mutate({
      prompt: trimmed,
      idempotencyKey: requestId,
      modelChoice,
      locale: targetLocale,
      market: targetMarket,
      designSkillId: designChoice === "auto" ? undefined : designChoice,
      direction: composerMode === "game" ? undefined : direction ?? undefined,
      visualPack,
      game: composerMode === "game" || undefined,
      ...(composerMode === "game" && gameLook !== "auto" ? { look: gameLook } : {}),
      ...(composerMode === "game" && gameLook !== "3d" && animatedCharacters ? { animated: true } : {}),
    });
  };

  useEffect(() => {
    if (!queuedStart || currentUser.isLoading) return;
    setQueuedStart(false);
    runBuild();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queuedStart, currentUser.isLoading]);

  // A bare address such as "haf-afl.is" (optionally phrased as a request to rebuild it) in the idea box suggests the rebuild mode.
  const detectedUrl = mode === "idea" && prompt.trim().length <= 160 ? extractUrlFromText(prompt) : null;

  const handlePromptChange = (value: string) => {
    setPrompt(value);
    // A different idea is a different start request.
    setRequestId(crypto.randomUUID());
  };

  const pickIdea = (value: string) => {
    setPrompt(value);
    setNotice(null);
    setRequestId(crypto.randomUUID());
  };

  const useTemplate = (template: Template) => {
    const templateName = pick(template.name, lang);
    setPrompt(`${templateName}: ${pick(template.description, lang)}`);
    setNotice({ text: t(`${templateName} grunnurinn er kominn í reitinn — bættu við smáatriðum og ýttu á Byggja.`, `${templateName} template is in the box — add a few details and press Build.`), tone: "info" });
    setRequestId(crypto.randomUUID());
    focusComposer();
  };

  if (currentUser.isLoading) {
    return (
      <main className="studio-gate" aria-live="polite">
        <div className="studio-gate-card">
          <span>Amplify Studio</span>
          <h1>{t("Sæki aðgang…", "Loading your studio…")}</h1>
        </div>
      </main>
    );
  }

  if (!isAuthenticated) {
    return (
      <main className="studio-gate">
        <div className="studio-gate-card">
          <span>Amplify Studio</span>
          <h1>{t("Stofan er lokuð á meðan beta er í undirbúningi.", "The studio is closed while we prepare the beta.")}</h1>
          <p>{t("Skráðu þig inn til að halda áfram í vinnusvæðið þitt. Opinber sölusíðan er á forsíðunni.", "Sign in to continue to your workspace. The public product page is on the home page.")}</p>
          <div className="studio-gate-actions">
            <button type="button" className="build-btn" onClick={login}>{t("Skrá inn", "Sign in")}</button>
            <a className="preview-btn" href="/">{t("Til baka á forsíðu", "Back to the home page")}</a>
          </div>
        </div>
      </main>
    );
  }
  if (!isAdmin && betaAccess.data === false) {
    return (
      <main className="studio-gate">
        <div className="studio-gate-card">
          <span>Amplify Studio</span>
          <h1>{t("Beta-inngangskóða þarf til að komast inn.", "A beta access code is required to get in.")}</h1>
          <p>{t("Kerfið er í lokuðu beta. Ertu með kóða? Settu hann hér inn — honum er eytt við notkun.", "The system is in closed beta. Have a code? Enter it here — it is consumed on first use.")}</p>
          <form
            className="beta-code-form"
            onSubmit={event => {
              event.preventDefault();
              redeem.mutate({ code: codeInput }, {
                onSuccess: result => {
                  if (result.ok) {
                    setCodeError("");
                    utils.beta.checkAccess.invalidate();
                  } else {
                    setCodeError(result.error ?? t("Kóðinn er ógildur.", "That code is invalid."));
                  }
                },
                onError: () => setCodeError(t("Kóða-innsendingin tókst ekki. Reyndu aftur.", "Couldn't submit the code. Try again.")),
              });
            }}
          >
            <input
              className="beta-code-input"
              value={codeInput}
              onChange={event => setCodeInput(event.target.value.toUpperCase())}
              placeholder="AMP-XXXX-XXXX"
              autoComplete="off"
              aria-label={t("Inngangskóði", "Access code")}
            />
            <button type="submit" className="build-btn" disabled={redeem.isPending || codeInput.trim().length < 6}>
              {redeem.isPending ? t("Athuga...", "Checking...") : t("Opna stofuna", "Open the studio")}
            </button>
          </form>
          {codeError && <p className="beta-code-error">{codeError}</p>}
          <div className="studio-gate-actions">
            <a className="preview-btn" href="/">{t("Til baka á forsíðu", "Back to the home page")}</a>
          </div>
        </div>
      </main>
    );
  }

  return (
    <div className="app-shell">
      <div className="ambient ambient-one" />
      <div className="ambient ambient-two" />
      <HomeSidebar
        open={mobileOpen}
        onClose={() => setMobileOpen(false)}
        isAuthenticated={isAuthenticated}
        userName={currentUser.data?.name}
        projectCount={projects.data?.length}
        creditBalance={credits.data}
        isAdmin={currentUser.data?.role === "admin"}
        onLogin={login}
        onFeedback={() => setFeedbackOpen(true)}
      />
      {mobileOpen && <button type="button" className="scrim" aria-label={t("Loka valmynd", "Close menu")} onClick={() => setMobileOpen(false)} />}

      <main className="main-content" id="heim">
        <header className="topbar">
          <button type="button" className="mobile-menu icon-button" onClick={() => setMobileOpen(true)} aria-label={t("Opna valmynd", "Open menu")} aria-expanded={mobileOpen}><Menu size={21} /></button>
          <div className="breadcrumb"><span>{t("Yfirlit", "Overview")}</span><span className="slash">/</span><strong>{t("Nýtt verkefni", "New project")}</strong></div>
          <div className="top-actions">
            <button type="button" className="top-action" onClick={() => setFeedbackOpen(true)} aria-label={t("Senda ábendingu", "Send feedback")}><MessageCircle size={17} /></button>
            {isAuthenticated ? (
              <div className="credits-mini" aria-label={t(`${credits.data ?? "—"} inneignir`, `${credits.data ?? "—"} build credits`)}><Zap size={14} />{credits.data ?? "—"} <span>{t("inneignir", "build credits")}</span></div>
            ) : (
              <button type="button" className="build-btn" onClick={login} disabled={currentUser.isLoading}>{t("Skrá inn", "Sign in")}</button>
            )}
          </div>
        </header>

        <section className="hero" aria-labelledby="hero-title">
          <div className="hero-kicker">
            <StatusPill>{t("Beta · byggjarinn er tilbúinn", "Beta · the builder is ready")}</StatusPill>
            <span className="kicker-line" />
            <span>{formatToday(lang)}</span>
          </div>
          <h1 id="hero-title">{t("Byggðu eitthvað", "Build something")}<br /><em>{t("sem skiptir máli.", "that matters.")}</em></h1>
          <p className="hero-lede">{t("Lýstu hugmyndinni á íslensku. Amplify skrifar alvöru React-kóða fyrir framan þig — þú fylgist með hverri skrá, sérð appið lifna við og getur breytt kóðanum sjálf/ur. Áttu vef nú þegar? Sláðu inn slóðina og Amplify endurgerir hann.", "Describe your idea in your own words. Amplify writes real React code in front of you — you follow every file, watch the app come alive and can edit the code yourself. Already have a website? Paste its address and Amplify rebuilds it.")}</p>
          <div
            className="composer-modes"
            role="tablist"
            aria-label={t("Hvernig viltu byrja?", "How do you want to start?")}
            onKeyDown={event => {
              if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
              event.preventDefault();
              const next: ComposerMode = event.key === "Home" ? "idea" : event.key === "End" ? "rebuild" : mode === "idea" ? "rebuild" : "idea";
              if (next !== mode) switchMode(next, undefined, false);
              document.getElementById(next === "idea" ? "mode-idea" : "mode-rebuild")?.focus();
            }}
          >
            <button type="button" role="tab" id="mode-idea" tabIndex={mode === "idea" ? 0 : -1} aria-selected={mode === "idea"} aria-controls="composer-panel" className={mode === "idea" ? "active" : undefined} onClick={() => mode !== "idea" && switchMode("idea")}>
              <WandSparkles size={14} aria-hidden="true" /> {t("Ný hugmynd", "New idea")}
            </button>
            <button type="button" role="tab" id="mode-rebuild" tabIndex={mode === "rebuild" ? 0 : -1} aria-selected={mode === "rebuild"} aria-controls="composer-panel" className={mode === "rebuild" ? "active" : undefined} onClick={() => mode !== "rebuild" && switchMode("rebuild")}>
              <Globe2 size={14} aria-hidden="true" /> {t("Endurgera vef", "Rebuild a site")}
            </button>
          </div>
          <div id="composer-panel" role="tabpanel" aria-labelledby={mode === "idea" ? "mode-idea" : "mode-rebuild"}>
          {mode === "rebuild" ? (
            <RebuildComposer
              url={siteUrl}
              onUrlChange={value => { setSiteUrl(value); setSummary(null); setRequestId(crypto.randomUUID()); }}
              instruction={instruction}
              onInstructionChange={value => { setInstruction(value); setRequestId(crypto.randomUUID()); }}
              attested={attested}
              onAttestedChange={setAttested}
              summary={summary}
              onInspect={runInspect}
              isInspecting={inspectSite.isPending}
              onBuild={runRebuild}
              isStarting={startProject.isPending}
              isAuthenticated={isAuthenticated}
              notice={notice}
              designChoice={designChoice}
              onDesignChoiceChange={value => { setDesignChoice(value); setRequestId(crypto.randomUUID()); }}
              importImages={importImages}
              onImportImagesChange={value => { setImportImages(value); setRequestId(crypto.randomUUID()); }}
              targetLocale={targetLocale}
              targetMarket={targetMarket}
              onTargetLocaleChange={value => { setTargetLocale(value); setRequestId(crypto.randomUUID()); }}
              onTargetMarketChange={value => { setTargetMarket(value); setRequestId(crypto.randomUUID()); }}
              onReset={() => { setSummary(null); setSiteUrl(""); setInstruction(""); setRequestId(crypto.randomUUID()); requestAnimationFrame(() => document.getElementById("amplify-rebuild-url")?.focus()); }}
            />
          ) : (
          <PromptComposer
            rebuildHint={detectedUrl ? { host: displayHost(detectedUrl), onUse: () => switchMode("rebuild", detectedUrl) } : null}
            prompt={prompt}
            onPromptChange={handlePromptChange}
            onPickIdea={pickIdea}
            onBuild={runBuild}
            isStarting={startProject.isPending}
            isAuthenticated={isAuthenticated}
            notice={notice}
            designChoice={designChoice}
            onDesignChoiceChange={value => { setDesignChoice(value); setDirection(null); setRequestId(crypto.randomUUID()); }}
            direction={direction}
            onDirectionChange={value => { setDirection(value); setRequestId(crypto.randomUUID()); }}
            visualPack={visualPack}
            onVisualPackChange={value => { setVisualPack(value); setRequestId(crypto.randomUUID()); }}
            targetLocale={targetLocale}
            targetMarket={targetMarket}
            composerMode={composerMode}
            onTargetLocaleChange={value => { setTargetLocale(value); setRequestId(crypto.randomUUID()); }}
            onTargetMarketChange={value => { setTargetMarket(value); setRequestId(crypto.randomUUID()); }}
            onComposerModeChange={value => { setComposerMode(value); setRequestId(crypto.randomUUID()); }}
            gameLook={gameLook}
            onGameLookChange={value => { setGameLook(value); setRequestId(crypto.randomUUID()); }}
            animatedCharacters={animatedCharacters}
            onAnimatedCharactersChange={value => { setAnimatedCharacters(value); setRequestId(crypto.randomUUID()); }}
          />
          )}
          </div>
        </section>

        <ProjectsSection
          isAuthenticated={isAuthenticated}
          isLoading={projects.isLoading}
          hasError={Boolean(projects.error)}
          projects={projects.data ?? []}
          onOpen={projectId => setLocation(`/projects/${projectId}/smidja`)}
          onNewProject={focusComposer}
          onLogin={login}
        />

        <TemplatesSection onUse={useTemplate} />

        <footer className="footer">
          <span>AMPLIFY / BETA</span>
          <span>{t("Byggt fyrir íslenskar hugmyndir", "Built for ideas from Iceland")}</span>
          <button type="button" className="footer-link" onClick={() => setFeedbackOpen(true)}><MessageCircle size={14} /> {t("Senda ábendingu", "Send feedback")}</button>
        </footer>
      </main>

      <FeedbackDialog open={feedbackOpen} onOpenChange={setFeedbackOpen} isAuthenticated={isAuthenticated} onLogin={login} />
    </div>
  );
}
