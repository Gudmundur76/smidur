import { useEffect, useRef, useState } from "react";
import { Menu, MessageCircle, Zap } from "lucide-react";
import { useLocation } from "wouter";
import { FeedbackDialog } from "@/components/FeedbackDialog";
import { HomeSidebar } from "@/components/home/HomeSidebar";
import { ProjectsSection } from "@/components/home/ProjectsSection";
import { PromptComposer, type ComposerDesignChoice, type ComposerNotice, type ComposerVisualPack } from "@/components/home/PromptComposer";
import { TemplatesSection } from "@/components/home/TemplatesSection";
import { DRAFT_PROMPT_STORAGE_KEY, formatToday, type Template } from "@/components/home/homeData";
import { startLogin } from "@/const";
import { trpc } from "@/lib/trpc";
import { useModelChoice } from "@/lib/modelChoice";

const MIN_PROMPT_LENGTH = 10;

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
  const [prompt, setPrompt] = useState(readStoredPrompt);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [notice, setNotice] = useState<ComposerNotice>(null);
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const [queuedStart, setQueuedStart] = useState(false);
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

  const { choice: modelChoice } = useModelChoice();
  const [designChoice, setDesignChoice] = useState<ComposerDesignChoice>("auto");
  const [visualPack, setVisualPack] = useState<ComposerVisualPack>("none");
  const startProject = trpc.projects.start.useMutation({
    onSuccess: result => {
      writeStoredPrompt(null);
      // A new key for the next project; retries of this one reuse the same key (no double charge).
      setRequestId(crypto.randomUUID());
      setLocation(`/projects/${result.projectId}/smidja`);
    },
    onError: error => {
      if (error.data?.code === "UNAUTHORIZED") {
        setNotice({ text: "Skráðu þig inn til að nota AI-byggjarann.", tone: "warning" });
        return;
      }
      const known = ["TOO_MANY_REQUESTS", "PRECONDITION_FAILED", "BAD_REQUEST", "PAYMENT_REQUIRED", "FORBIDDEN"];
      setNotice({ text: known.includes(error.data?.code ?? "") ? error.message : "Ekki tókst að ræsa smíðina. Prófaðu aftur.", tone: "warning" });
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
    if (readStoredPrompt()) {
      writeStoredPrompt(null);
      setNotice({ text: "Hugmyndin þín bíður — ýttu á Byggja til að halda áfram.", tone: "info" });
    }
  }, [isAuthenticated]);

  const login = () => {
    writeStoredPrompt(prompt.trim() || null);
    startLogin();
  };

  const runBuild = () => {
    const trimmed = prompt.trim();
    if (!trimmed) {
      setNotice({ text: "Byrjaðu á að lýsa hugmyndinni þinni.", tone: "warning" });
      focusComposer();
      return;
    }
    if (trimmed.length < MIN_PROMPT_LENGTH) {
      setNotice({ text: "Lýstu hugmyndinni aðeins nánar — minnst 10 stafir.", tone: "warning" });
      return;
    }
    if (currentUser.isLoading) {
      // Run automatically as soon as the session check finishes instead of dropping the click.
      setQueuedStart(true);
      setNotice({ text: "Augnablik — athuga innskráningu…", tone: "info" });
      return;
    }
    if (!isAuthenticated) {
      setNotice({ text: "Sendi þig á innskráningu — hugmyndin bíður hér þegar þú kemur til baka.", tone: "info" });
      login();
      return;
    }
    if (startProject.isPending) return;
    setNotice({ text: "Ræsi smiðjuna…", tone: "info" });
    startProject.mutate({
      prompt: trimmed,
      idempotencyKey: requestId,
      modelChoice,
      designSkillId: designChoice === "auto" ? undefined : designChoice,
      visualPack,
    });
  };

  useEffect(() => {
    if (!queuedStart || currentUser.isLoading) return;
    setQueuedStart(false);
    runBuild();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queuedStart, currentUser.isLoading]);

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
    setPrompt(`${template.name}: ${template.description}`);
    setNotice({ text: `${template.name} grunnurinn er kominn í reitinn — bættu við smáatriðum og ýttu á Byggja.`, tone: "info" });
    setRequestId(crypto.randomUUID());
    focusComposer();
  };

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
      {mobileOpen && <button type="button" className="scrim" aria-label="Loka valmynd" onClick={() => setMobileOpen(false)} />}

      <main className="main-content" id="heim">
        <header className="topbar">
          <button type="button" className="mobile-menu icon-button" onClick={() => setMobileOpen(true)} aria-label="Opna valmynd" aria-expanded={mobileOpen}><Menu size={21} /></button>
          <div className="breadcrumb"><span>Yfirlit</span><span className="slash">/</span><strong>Nýtt verkefni</strong></div>
          <div className="top-actions">
            <button type="button" className="top-action" onClick={() => setFeedbackOpen(true)} aria-label="Senda ábendingu"><MessageCircle size={17} /></button>
            {isAuthenticated ? (
              <div className="credits-mini" aria-label={`${credits.data ?? "—"} inneignir`}><Zap size={14} />{credits.data ?? "—"} <span>inneignir</span></div>
            ) : (
              <button type="button" className="build-btn" onClick={login} disabled={currentUser.isLoading}>Skrá inn</button>
            )}
          </div>
        </header>

        <section className="hero" aria-labelledby="hero-title">
          <div className="hero-kicker">
            <StatusPill>Beta · byggjarinn er tilbúinn</StatusPill>
            <span className="kicker-line" />
            <span>{formatToday()}</span>
          </div>
          <h1 id="hero-title">Byggðu eitthvað<br /><em>sem skiptir máli.</em></h1>
          <p className="hero-lede">Lýstu hugmyndinni á íslensku. Amplify skrifar alvöru React-kóða fyrir framan þig — þú fylgist með hverri skrá, sérð appið lifna við og getur breytt kóðanum sjálf/ur.</p>
          <PromptComposer
            prompt={prompt}
            onPromptChange={handlePromptChange}
            onPickIdea={pickIdea}
            onBuild={runBuild}
            isStarting={startProject.isPending}
            isAuthenticated={isAuthenticated}
            notice={notice}
            designChoice={designChoice}
            onDesignChoiceChange={value => { setDesignChoice(value); setRequestId(crypto.randomUUID()); }}
            visualPack={visualPack}
            onVisualPackChange={value => { setVisualPack(value); setRequestId(crypto.randomUUID()); }}
          />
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
          <span>Byggt fyrir íslenskar hugmyndir</span>
          <button type="button" className="footer-link" onClick={() => setFeedbackOpen(true)}><MessageCircle size={14} /> Senda ábendingu</button>
        </footer>
      </main>

      <FeedbackDialog open={feedbackOpen} onOpenChange={setFeedbackOpen} isAuthenticated={isAuthenticated} onLogin={login} />
    </div>
  );
}
