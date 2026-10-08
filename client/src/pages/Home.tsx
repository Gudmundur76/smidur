import { useEffect, useRef, useState } from "react";
import { Menu, MessageCircle, Zap } from "lucide-react";
import { useLocation } from "wouter";
import { FeedbackDialog } from "@/components/FeedbackDialog";
import { HomeSidebar } from "@/components/home/HomeSidebar";
import { ProjectsSection } from "@/components/home/ProjectsSection";
import { PromptComposer, type ComposerNotice } from "@/components/home/PromptComposer";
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

  const aiSuggestion = trpc.ai.suggest.useMutation({
    onSuccess: () => setNotice({ text: "Tillagan er tilbúin — skoðaðu hana hér fyrir neðan.", tone: "info" }),
    onError: error => {
      if (error.data?.code === "UNAUTHORIZED") {
        setNotice({ text: "Skráðu þig inn til að nota AI-byggjarann.", tone: "warning" });
        return;
      }
      setNotice({ text: error.data?.code === "TOO_MANY_REQUESTS" ? error.message : "Ekki tókst að móta tillöguna. Prófaðu aftur.", tone: "warning" });
    },
  });

  const createDraft = trpc.projects.createDraft.useMutation({
    onSuccess: project => {
      writeStoredPrompt(null);
      setLocation(`/projects/${project.id}`);
    },
    onError: error => setNotice({
      text: error.data?.code === "PRECONDITION_FAILED" || error.data?.code === "BAD_REQUEST" ? error.message : "Ekki tókst að vista tillöguna. Prófaðu aftur.",
      tone: "warning",
    }),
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
      setNotice({ text: "Augnablik — athuga innskráningu…", tone: "info" });
      return;
    }
    if (!isAuthenticated) {
      setNotice({ text: "Sendi þig á innskráningu — hugmyndin bíður hér þegar þú kemur til baka.", tone: "info" });
      login();
      return;
    }
    if (aiSuggestion.isPending) return;
    setRequestId(crypto.randomUUID());
    createDraft.reset();
    setNotice({ text: "Amplify er að móta fyrsta uppkastið…", tone: "info" });
    aiSuggestion.mutate({ prompt: trimmed });
  };

  const { choice: modelChoice } = useModelChoice();
  const saveSuggestion = () => {
    const data = aiSuggestion.data;
    const suggestedPrompt = aiSuggestion.variables?.prompt;
    if (!data?.suggestion || !data.suggestionToken || !suggestedPrompt || createDraft.isPending || createDraft.isSuccess) return;
    createDraft.mutate({
      prompt: suggestedPrompt,
      suggestion: data.suggestion,
      suggestionToken: data.suggestionToken,
      idempotencyKey: requestId,
      designPlan: data.designPlan,
      modelChoice,
    });
  };

  const handlePromptChange = (value: string) => {
    setPrompt(value);
    if (createDraft.isSuccess) createDraft.reset();
  };

  const pickIdea = (value: string) => {
    setPrompt(value);
    setNotice(null);
    createDraft.reset();
  };

  const useTemplate = (template: Template) => {
    setPrompt(`${template.name}: ${template.description}`);
    setNotice({ text: `${template.name} grunnurinn er kominn í reitinn — bættu við smáatriðum og ýttu á Byggja.`, tone: "info" });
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
          <p className="hero-lede">Lýstu hugmyndinni þinni á íslensku. Amplify breytir henni í fallegt, nothæft app — með þér í hverju skrefi.</p>
          <PromptComposer
            prompt={prompt}
            onPromptChange={handlePromptChange}
            onPickIdea={pickIdea}
            onBuild={runBuild}
            isBuilding={aiSuggestion.isPending}
            isAuthenticated={isAuthenticated}
            notice={notice}
            suggestion={aiSuggestion.data?.suggestion}
            designPlan={aiSuggestion.data?.designPlan}
            onSave={saveSuggestion}
            isSaving={createDraft.isPending}
            isSaved={createDraft.isSuccess}
          />
        </section>

        <ProjectsSection
          isAuthenticated={isAuthenticated}
          isLoading={projects.isLoading}
          hasError={Boolean(projects.error)}
          projects={projects.data ?? []}
          onOpen={projectId => setLocation(`/projects/${projectId}`)}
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
