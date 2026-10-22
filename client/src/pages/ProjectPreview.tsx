import { useEffect, useMemo, useRef, useState } from "react";
import { formatIsDayLong, type DateLang } from "@shared/icelandicDate";
import { canonicalOrigin } from "@shared/canonicalHost";
import {
  ArrowLeft,
  ArrowRight,
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleHelp,
  Code2,
  Copy,
  Globe2,
  LayoutDashboard,
  Loader2,
  Menu,
  Plus,
  Save,
  Search,
  Sparkles,
  Users,
  X,
  Zap,
} from "lucide-react";
import { useLocation, useParams } from "wouter";
import { useAuth } from "@/_core/hooks/useAuth";
import { trpc } from "@/lib/trpc";
import GeneratedAppRenderer from "@/components/GeneratedAppRenderer";
import { FeedbackDialog } from "@/components/FeedbackDialog";
import { CodeFrame, type CodeFrameList, type CodeFrameRuntimeError, type CodeFrameSubmit } from "@/components/code/CodeFrame";
import { CodeBuildCta, CodeBuildFailed, CodeBuildProgress, CodeRuntimeError } from "@/components/code/CodeBuildBanner";
import { CodeSourceDialog } from "@/components/code/CodeSourceDialog";
import { toEntityData } from "@shared/entityData";
import { AUTO_FIX_NOTICE, decideAutoFix } from "@shared/selfCheck";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { appSpecSchema, isPlaceholderSpec } from "@shared/appSpec";
import { composeChangePrompt, isApprovalOnly } from "@shared/changeRequest";
import { BUILD_COST_CREDITS } from "@shared/const";
import { ModelPicker } from "@/components/ModelPicker";
import { useModelChoice } from "@/lib/modelChoice";
import { useLang, useT } from "@/lib/i18n";
import { track } from "@/lib/track";

type PreviewTab = "overview" | "sessions" | "customers";
type Text = { is: string; en: string };
type Session = { time: string; title: Text; teacher: Text; spots: Text };

const TAB_LABELS: Record<PreviewTab, Text> = {
  overview: { is: "Yfirlit", en: "Overview" },
  sessions: { is: "Tímar", en: "Sessions" },
  customers: { is: "Viðskiptavinir", en: "Customers" },
};

const DEFAULT_SESSIONS: Session[] = [
  { time: "08:00", title: { is: "Morgunjóga", en: "Morning yoga" }, teacher: { is: "Anna Jónsdóttir", en: "Anna Jonsdottir" }, spots: { is: "3 sæti laus", en: "3 seats open" } },
  { time: "10:30", title: { is: "Hatha flow", en: "Hatha flow" }, teacher: { is: "Elín Guðmundsdóttir", en: "Elin Gudmundsdottir" }, spots: { is: "Fullt", en: "Full" } },
  { time: "17:30", title: { is: "Kvöldstreita", en: "Evening unwind" }, teacher: { is: "Sigríður Magnús", en: "Sigridur Magnus" }, spots: { is: "7 sæti laus", en: "7 seats open" } },
  { time: "19:00", title: { is: "Mjúkt flæði", en: "Soft flow" }, teacher: { is: "Anna Jónsdóttir", en: "Anna Jonsdottir" }, spots: { is: "5 sæti laus", en: "5 seats open" } },
];

function formatDay(offset: number, lang: DateLang) {
  const date = new Date();
  date.setDate(date.getDate() + offset);
  const label = formatIsDayLong(date, lang);
  return label.charAt(0).toUpperCase() + label.slice(1);
}

function isBookingProject(project?: { prompt: string; suggestion: string | null }) {
  const text = `${project?.prompt ?? ""} ${project?.suggestion ?? ""}`.toLowerCase();
  // Matches booking-domain words in the user's prompt (Icelandic and English).
  return /b\u00f3kun|boka|j\u00f3g|yoga|t\u00edma|st\u00fad\u00ed\u00f3|studio|booking/.test(text);
}

export default function ProjectPreview() {
  const { id } = useParams<{ id: string }>();
  const [, setLocation] = useLocation();
  const t = useT();
  const { lang } = useLang();
  const auth = useAuth({ redirectOnUnauthenticated: true });
  const projectId = Number(id);
  const projectQuery = trpc.projects.byId.useQuery(
    { id: projectId },
    { enabled: Number.isInteger(projectId) && projectId > 0, retry: false },
  );
  const [mobileOpen, setMobileOpen] = useState(false);
  const [tab, setTab] = useState<PreviewTab>("overview");
  const [booked, setBooked] = useState<number | null>(null);
  const [editing, setEditing] = useState(false);
  const [editPrompt, setEditPrompt] = useState("");
  const [editNotice, setEditNotice] = useState("");
  const [suggestionOpen, setSuggestionOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);
  const [activeVersionId, setActiveVersionId] = useState<number | null>(null);
  const [activePageId, setActivePageId] = useState<string | undefined>();
  const [rollbackMessage, setRollbackMessage] = useState("");
  const [publishMessage, setPublishMessage] = useState("");
  const versionsQuery = trpc.projects.versions.useQuery(
    { projectId },
    { enabled: Number.isInteger(projectId) && projectId > 0, retry: false },
  );
  const aiSuggestion = trpc.ai.suggest.useMutation();
  const createVersion = trpc.projects.createVersion.useMutation({
    onSuccess: async version => {
      setActiveVersionId(version.id);
      setEditing(false);
      setEditPrompt("");
      await versionsQuery.refetch();
    },
  });
  const rebuildVersion = trpc.projects.rebuild.useMutation({
    onSuccess: async result => {
      setActiveVersionId(result.version.id);
      setActivePageId(undefined);
      setRollbackMessage(result.charged
        ? t(`Síðurnar eru byggðar í útgáfu ${result.version.version}.`, `The pages are built in version ${result.version.version}.`)
        : t(`Síðurnar eru byggðar í útgáfu ${result.version.version}. Engin inneign var notuð.`, `The pages are built in version ${result.version.version}. No credits were used.`));
      await Promise.all([projectQuery.refetch(), versionsQuery.refetch()]);
    },
  });
  const rollbackVersion = trpc.projects.rollback.useMutation({
    onSuccess: async version => {
      setActiveVersionId(version.id);
      setRollbackMessage(t(`Útgáfa ${version.version} er nú virk. Engin inneign var notuð.`, `Version ${version.version} is now active. No credits were used.`));
      await Promise.all([projectQuery.refetch(), versionsQuery.refetch()]);
    },
    onError: error => setRollbackMessage(t(`Ekki tókst að endurheimta: ${error.message}`, `Could not restore: ${error.message}`)),
  });
  const publishProject = trpc.projects.publish.useMutation({ onSuccess: async result => { track("publish"); setPublishMessage(`/share/${result.project.publicSlug}`); await projectQuery.refetch(); }, onError: error => setRollbackMessage(t(`Ekki tókst að birta: ${error.message}`, `Could not publish: ${error.message}`)) });
  const unpublishProject = trpc.projects.unpublish.useMutation({ onSuccess: async () => { setPublishMessage(""); await projectQuery.refetch(); }, onError: error => setRollbackMessage(t(`Ekki tókst að fela útgáfuna: ${error.message}`, `Could not unpublish the release: ${error.message}`)) });
  const utils = trpc.useUtils();
  const buildStatusQuery = trpc.projects.buildStatus.useQuery(
    { projectId },
    {
      enabled: Number.isInteger(projectId) && projectId > 0,
      retry: false,
      refetchInterval: query => (query.state.data?.status === "running" ? 3000 : false),
    },
  );
  const latestBuild = buildStatusQuery.data ?? null;
  const buildRunning = latestBuild?.status === "running";
  const [dismissedBuildId, setDismissedBuildId] = useState<number | null>(null);
  const [runtimeError, setRuntimeError] = useState<CodeFrameRuntimeError | null>(null);
  // Phase 49 self-check: mount time + bounded auto-fix attempts per version.
  const frameMountedAt = useRef(0);
  const autoFixAttempts = useRef(new Map<number, number>());
  const [autoFixNotice, setAutoFixNotice] = useState(false);
  const [sourceOpen, setSourceOpen] = useState(false);
  const previousBuild = useRef<{ id: number; status: string } | null>(null);
  useEffect(() => {
    if (!latestBuild) return;
    const previous = previousBuild.current;
    previousBuild.current = { id: latestBuild.id, status: latestBuild.status };
    if (!previous || previous.id !== latestBuild.id || previous.status !== "running" || latestBuild.status === "running") return;
    if (latestBuild.status === "succeeded") {
      setActiveVersionId(null);
      setRuntimeError(null);
      setRollbackMessage(latestBuild.resultVersion ? t(`Kóðinn er tilbúinn í útgáfu ${latestBuild.resultVersion}.`, `The code is ready in version ${latestBuild.resultVersion}.`) : t("Kóðinn er tilbúinn.", "The code is ready."));
    }
    void Promise.all([projectQuery.refetch(), versionsQuery.refetch(), utils.projects.codeBundle.invalidate({ projectId })]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [latestBuild?.id, latestBuild?.status]);
  const afterBuildStart = async () => {
    setDismissedBuildId(null);
    setRuntimeError(null);
    setRollbackMessage("");
    await buildStatusQuery.refetch();
  };
  const { choice: modelChoice, credits: modelCredits } = useModelChoice();
  const codeBuild = trpc.projects.codeBuild.useMutation({ onSuccess: afterBuildStart });
  const codeEdit = trpc.projects.codeEdit.useMutation({
    onSuccess: async (_result, variables) => {
      if (variables.mode !== "fix") {
        setEditing(false);
        setEditPrompt("");
      }
      await afterBuildStart();
    },
  });
  // Phase 49: boot-time errors auto-fix once (bounded); later errors keep the manual button.
  const handleRuntimeError = (error: CodeFrameRuntimeError) => {
    const versionId = activeVersion?.id ?? 0;
    const attempts = autoFixAttempts.current.get(versionId) ?? 0;
    const decision = decideAutoFix({ errorAt: Date.now(), mountedAt: frameMountedAt.current, attempts, canFix: !buildRunning });
    if (decision.action === "auto-fix") {
      autoFixAttempts.current.set(versionId, attempts + 1);
      setAutoFixNotice(true);
      codeEdit.mutate(
        { projectId: project.id, mode: "fix", request: error.message, stack: error.stack },
        { onError: () => { setAutoFixNotice(false); setRuntimeError(error); } },
      );
      return;
    }
    setRuntimeError(error);
  };
  const createRecord = trpc.entities.create.useMutation();
  const activeVersion = versionsQuery.data?.find(version => version.id === activeVersionId)
    ?? versionsQuery.data?.find(version => version.version === projectQuery.data?.currentVersion)
    ?? versionsQuery.data?.[0];
  useEffect(() => {
    setRuntimeError(null);
    frameMountedAt.current = Date.now();
  }, [activeVersion?.id]);

  const isCodeVersion = activeVersion?.kind === "code";
  const currentIsCode = versionsQuery.data?.find(version => version.version === projectQuery.data?.currentVersion)?.kind === "code";
  const codeBundleQuery = trpc.projects.codeBundle.useQuery(
    { projectId, version: activeVersion?.version },
    { enabled: Boolean(isCodeVersion && activeVersion), retry: false, staleTime: 60_000 },
  );
  useEffect(() => setRuntimeError(null), [activeVersion?.id]);
  const displayPrompt = activeVersion?.prompt ?? projectQuery.data?.prompt ?? "";
  const displaySuggestion = activeVersion?.suggestion ?? projectQuery.data?.suggestion ?? null;
  const dynamicSpec = useMemo(() => {
    const result = activeVersion ? appSpecSchema.safeParse(activeVersion.spec) : null;
    return result?.success ? result.data : null;
  }, [activeVersion]);
  const currentPageId = dynamicSpec?.pages.some(page => page.id === activePageId) ? activePageId : dynamicSpec?.pages[0]?.id;
  const bookingProject = useMemo(() => isBookingProject({ prompt: displayPrompt, suggestion: displaySuggestion }), [displayPrompt, displaySuggestion]);

  if (auth.loading || projectQuery.isLoading) {
    return <div className="preview-loading"><div className="loading-orbit" /><span>{t("Hleð forskoðun…", "Loading preview…")}</span></div>;
  }
  if (!auth.user) return null;
  if (!projectQuery.data || projectQuery.isError) {
    return <div className="preview-error"><CircleHelp size={24} /><h1>{t("Forskoðun fannst ekki.", "Preview not found.")}</h1><button type="button" className="build-btn" onClick={() => setLocation("/stofa")}>{t("Til baka", "Back")}</button></div>;
  }

  const project = projectQuery.data;
  const firstName = auth.user.name?.trim().split(/\s+/)[0] || "";
  const openEditor = () => {
    setSuggestionOpen(false);
    setEditPrompt("");
    setEditNotice("");
    setEditing(true);
  };
  const openSuggestion = displaySuggestion ? () => setSuggestionOpen(true) : undefined;
  const savePromptChange = async () => {
    if (!editPrompt.trim() || aiSuggestion.isPending || createVersion.isPending || codeEdit.isPending) return;
    if (isApprovalOnly(editPrompt)) {
      setEditNotice(t("Tillagan er þegar vistuð og þú þarft ekki að samþykkja hana. Lýstu því sem á að breytast, t.d. „bættu við verðskrá“ eða „notaðu dekkra þema“.", "The suggestion is already saved and you don't need to approve it. Describe what should change, e.g. 'add a price list' or 'use a darker theme'."));
      return;
    }
    setEditNotice("");
    if (currentIsCode) {
      if (buildRunning) {
        setEditNotice(t("Bygging er þegar í gangi. Bíddu þar til hún klárast og reyndu svo aftur.", "A build is already running. Wait for it to finish, then try again."));
        return;
      }
      codeEdit.mutate({ projectId: project.id, mode: "edit", request: editPrompt.trim(), modelChoice });
      return;
    }
    const prompt = composeChangePrompt(displayPrompt, editPrompt);
    try {
      const result = await aiSuggestion.mutateAsync({ prompt });
      createVersion.mutate({ projectId: project.id, prompt, suggestion: result.suggestion, suggestionToken: result.suggestionToken, designPlan: result.designPlan });
    } catch {
      // The mutation error is rendered in the editor below.
    }
  };
  const submitFromFrame: CodeFrameSubmit = async (entityId, data) => {
    try {
      await createRecord.mutateAsync({ projectId: project.id, entityId, data: toEntityData(data) });
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : t("Ekki tókst að vista formið.", "Could not save the form.") };
    }
  };

  const listFromFrame: CodeFrameList = async entityId => {
    try {
      const result = await utils.entities.publicList.fetch({ projectId: project.id, entityId });
      return { ok: true, entries: result.entries };
    } catch {
      return { ok: false, error: t("Stigataflan er ekki aðgengileg.", "The list is not available.") };
    }
  };
  const copyPublicLink = async () => {
    try {
      await navigator.clipboard?.writeText(`${canonicalOrigin(window.location.href)}${publishMessage}`);
      setLinkCopied(true);
      window.setTimeout(() => setLinkCopied(false), 2000);
    } catch {
      setLinkCopied(false);
    }
  };
  const publishLabel = publishProject.isPending
    ? t("Birti…", "Publishing…")
    : unpublishProject.isPending
      ? t("Tek úr birtingu…", "Unpublishing…")
      : project.publishedVersion
        ? t("Taka úr birtingu", "Unpublish")
        : t("Birta", "Publish");

  return (
    <div className="generated-preview-shell">
      <header className="generated-toolbar">
        <button type="button" className="preview-back" onClick={() => setLocation(`/projects/${project.id}`)}><ArrowLeft size={15} /> {t("Til baka í vinnusvæði", "Back to workspace")}</button>
        <div className="preview-toolbar-center"><span className="preview-live-dot" /> {t("Lifandi forskoðun", "Live preview")} <span>/</span> {project.name}</div>
        <div className="preview-toolbar-actions">
          <span><Zap size={13} /> {t("Smíðað af Amplify", "Built by Amplify")}</span>
          <button type="button" className="preview-publish" onClick={() => project.publishedVersion ? unpublishProject.mutate({ projectId: project.id }) : publishProject.mutate({ projectId: project.id })} disabled={publishProject.isPending || unpublishProject.isPending}><Globe2 size={13} /> {publishLabel}</button>
          <button type="button" className="preview-edit" onClick={openEditor}><Sparkles size={13} /> {t("Breyta með prompti", "Edit with a prompt")}</button>
          <button type="button" className="preview-exit" onClick={() => setLocation(`/projects/${project.id}`)}>{t("Loka forskoðun", "Close preview")} <X size={14} /></button>
        </div>
        <button type="button" className="preview-mobile-menu" onClick={() => setMobileOpen(!mobileOpen)} aria-label={mobileOpen ? t("Loka valmynd forskoðunar", "Close preview menu") : t("Opna valmynd forskoðunar", "Open preview menu")} aria-expanded={mobileOpen}>{mobileOpen ? <X size={18} /> : <Menu size={18} />}</button>
      </header>
      <div className="generated-canvas">
        <aside className={mobileOpen ? "generated-sidebar open" : "generated-sidebar"}>
          <div className="generated-brand"><span className="generated-brand-mark">H</span><div><strong>{bookingProject && !dynamicSpec ? t("Hringurinn", "The Ring") : project.name}</strong><small>{t("Smíðað app", "Built app")}</small></div></div>
          <nav aria-label={t("Valmynd appsins", "App menu")}>
            {isCodeVersion
              ? <button type="button" className="generated-nav active" onClick={() => setMobileOpen(false)}><span><Code2 size={15} /></span>{t("Appið (React-kóði)", "The app (React code)")}</button>
              : dynamicSpec
              ? dynamicSpec.navigation.map(item => <button type="button" key={item.pageId} className={currentPageId === item.pageId ? "generated-nav active" : "generated-nav"} onClick={() => { setActivePageId(item.pageId); setMobileOpen(false); }}><span>{item.icon.includes("calendar") ? <CalendarDays size={15} /> : item.icon.includes("users") ? <Users size={15} /> : <LayoutDashboard size={15} />}</span>{item.label}</button>)
              : (["overview", "sessions", "customers"] as PreviewTab[]).map(item => <button type="button" key={item} className={tab === item ? "generated-nav active" : "generated-nav"} onClick={() => { setTab(item); setMobileOpen(false); }}><span>{item === "overview" ? <LayoutDashboard size={15} /> : item === "sessions" ? <CalendarDays size={15} /> : <Users size={15} />}</span>{TAB_LABELS[item][lang]}</button>)}
          </nav>
          <div className="generated-sidebar-bottom">
            <div className="generated-ai-note"><Sparkles size={15} /><span>{t("Byggt úr íslensku prompti", "Built from a prompt")}</span></div>
            {openSuggestion && <button type="button" className="generated-help" onClick={() => { setMobileOpen(false); openSuggestion(); }}><Sparkles size={14} /> {t("Skoða tillögu", "View suggestion")}</button>}
            {isCodeVersion && <button type="button" className="generated-help" onClick={() => setLocation(`/projects/${project.id}/smidja`)}><Code2 size={14} /> {t("Opna í smiðju", "Open in the builder")}</button>}
            {isCodeVersion && <button type="button" className="generated-help" onClick={() => { setMobileOpen(false); setSourceOpen(true); }}><Code2 size={14} /> {t("Skoða kóða", "View code")}</button>}
            <button type="button" className="generated-help" onClick={() => { setMobileOpen(false); setHelpOpen(true); }}><CircleHelp size={14} /> {t("Aðstoð", "Help")}</button>
          </div>
        </aside>
        {mobileOpen && <button type="button" className="generated-scrim" aria-label={t("Loka valmynd", "Close menu")} onClick={() => setMobileOpen(false)} />}
        <main className="generated-main">
          {versionsQuery.data && versionsQuery.data.length > 0 && <div className="version-strip"><span>{t("Útgáfur", "Versions")}</span>{versionsQuery.data.map(version => <button type="button" key={version.id} className={version.id === activeVersion?.id ? "version-chip active" : "version-chip"} onClick={() => { setActiveVersionId(version.id); setRollbackMessage(""); setTab("overview"); }}>{version.version}</button>)}{activeVersion && activeVersion.version !== project.currentVersion && <button type="button" className="version-restore" onClick={() => rollbackVersion.mutate({ projectId: project.id, versionId: activeVersion.id })} disabled={rollbackVersion.isPending}>{rollbackVersion.isPending ? t("Endurheimti…", "Restoring…") : t("Endurheimta valda útgáfu", "Restore the selected version")}</button>}</div>}
          {rollbackMessage && <div className="rollback-message"><Save size={13} /> {rollbackMessage}</div>}
          {publishMessage && <div className="publish-message"><Globe2 size={13} /> {t("Opinber slóð:", "Public URL:")} <button type="button" className="text-button" onClick={() => void copyPublicLink()}>{canonicalOrigin(window.location.href)}{publishMessage}</button><span aria-live="polite">{linkCopied ? <><Check size={12} /> {t("Afritað", "Copied")}</> : <Copy size={12} aria-hidden="true" />}</span></div>}
          {latestBuild && buildRunning && <CodeBuildProgress build={latestBuild} />}
          {latestBuild && latestBuild.status === "failed" && dismissedBuildId !== latestBuild.id && <CodeBuildFailed build={latestBuild} onDismiss={() => setDismissedBuildId(latestBuild.id)} retryPending={codeBuild.isPending} onRetry={() => (latestBuild.kind === "create" ? codeBuild.mutate({ projectId: project.id, modelChoice }) : (setDismissedBuildId(latestBuild.id), openEditor()))} />}
          {autoFixNotice && !runtimeError && <div className="rollback-message" role="status"><Loader2 size={13} className="spin" /> {t(AUTO_FIX_NOTICE, "Self-check found a runtime error — Amplify is fixing it automatically…")}</div>}
          {isCodeVersion && runtimeError && !buildRunning && <CodeRuntimeError message={runtimeError.message} pending={codeEdit.isPending} error={codeEdit.error?.message} onFix={() => codeEdit.mutate({ projectId: project.id, mode: "fix", request: runtimeError.message, stack: runtimeError.stack })} />}
          {!buildRunning && !currentIsCode && !isCodeVersion && activeVersion?.version === project.currentVersion && dynamicSpec && !isPlaceholderSpec(dynamicSpec) && <CodeBuildCta onBuild={() => codeBuild.mutate({ projectId: project.id, modelChoice })} pending={codeBuild.isPending} error={codeBuild.error?.message} />}
          {activeVersion && !isCodeVersion && (!dynamicSpec || isPlaceholderSpec(dynamicSpec)) && <div className="rebuild-banner" role="region" aria-label={t("Byggja síðurnar", "Build the pages")}>
            <div>
              <strong>{t("Þessi útgáfa er aðeins byggingaráætlun.", "This version is only a build plan.")}</strong>
              <p>{t("Hún var vistuð áður en Amplify byggði síður sjálfkrafa. Láttu Amplify byggja síðurnar, kaflana og fyrirspurnarformið úr tillögunni. Það er gjaldfrjálst fyrir þessa útgáfu.", "It was saved before Amplify built pages automatically. Let Amplify build the pages, sections and the inquiry form from the suggestion. This is free for this version.")}</p>
              {rebuildVersion.error && <p className="rebuild-error" role="alert">{rebuildVersion.error.message}</p>}
            </div>
            <button type="button" className="generated-primary" disabled={rebuildVersion.isPending} onClick={() => rebuildVersion.mutate({ projectId: project.id, versionId: activeVersion.id })}>
              {rebuildVersion.isPending ? <><Loader2 size={15} className="spin" /> {t("Byggi síðurnar… (um 30 sek.)", "Building the pages… (about 30 sec.)")}</> : <><Sparkles size={15} /> {t("Byggja síðurnar", "Build the pages")}</>}
            </button>
          </div>}
          {isCodeVersion
            ? codeBundleQuery.data?.bundle
              ? <CodeFrame key={activeVersion?.id} bundle={codeBundleQuery.data.bundle} css={codeBundleQuery.data.css ?? ""} title={project.name} appKey={`p${project.id}`} onSubmit={submitFromFrame} onList={listFromFrame} onRuntimeError={handleRuntimeError} className="code-frame" />
              : <div className="code-frame-state">{codeBundleQuery.isLoading ? <><Loader2 size={16} className="spin" /> {t("Hleð appinu…", "Loading the app…")}</> : t("Kóði þessarar útgáfu fannst ekki.", "Code for this version was not found.")}</div>
            : dynamicSpec
            ? <GeneratedAppRenderer spec={dynamicSpec} projectId={project.id} projectName={project.name} activePageId={currentPageId} onPageChange={setActivePageId} onViewSuggestion={openSuggestion} onRequestEdit={openEditor} />
            : bookingProject
              ? <BookingApp tab={tab} onTabChange={setTab} booked={booked} onBook={setBooked} projectName={project.name} firstName={firstName} />
              : <GenericApp projectName={project.name} prompt={displayPrompt} onViewSuggestion={openSuggestion} onEdit={openEditor} />}
        </main>
      </div>

      <Dialog open={suggestionOpen} onOpenChange={setSuggestionOpen}>
        <DialogContent className="suggestion-viewer">
          <span className="generated-eyebrow">{t(`Tillaga frá Smiðsgreind${activeVersion ? ` · Útgáfa ${activeVersion.version}` : ""}`, `Suggestion from Amplify AI${activeVersion ? ` · Version ${activeVersion.version}` : ""}`)}</span>
          <DialogTitle className="suggestion-viewer-title">{project.name}</DialogTitle>
          <DialogDescription className="suggestion-viewer-prompt">„{displayPrompt}“</DialogDescription>
          <div className="suggestion-viewer-body" tabIndex={0} aria-label={t("Texti tillögunnar", "Suggestion text")}>{displaySuggestion}</div>
          <div className="suggestion-viewer-footer">
            <button type="button" className="generated-text-button" onClick={() => setSuggestionOpen(false)}>{t("Loka", "Close")}</button>
            <button type="button" className="generated-primary" onClick={openEditor}><Sparkles size={14} /> {t("Fínstilla með prompti", "Refine with a prompt")}</button>
          </div>
        </DialogContent>
      </Dialog>

      <CodeSourceDialog open={sourceOpen} onOpenChange={setSourceOpen} projectId={project.id} version={activeVersion?.version} />

      <FeedbackDialog open={helpOpen} onOpenChange={setHelpOpen} isAuthenticated={Boolean(auth.user)} projectId={project.id} />

      {editing && <div className="prompt-editor-scrim"><section className="prompt-editor" role="dialog" aria-modal="true" aria-labelledby="prompt-editor-title"><button type="button" className="prompt-editor-close" onClick={() => setEditing(false)} aria-label={t("Loka ritli", "Close editor")}><X size={17} /></button><span className="generated-eyebrow">{t("Ný útgáfa", "New version")}</span><h2 id="prompt-editor-title">{t("Hvað á að breytast?", "What should change?")}</h2><p>{t("Lýstu breytingunni.", "Describe the change.")} {currentIsCode ? t("Amplify breytir kóðanum og vistar hann sem næstu útgáfu. Það tekur yfirleitt 1–3 mínútur.", "Amplify edits the code and saves it as the next version. This usually takes 1–3 minutes.") : t("Amplify heldur núverandi hugmynd og byggir síðurnar upp á nýtt sem næstu útgáfu.", "Amplify keeps the current idea and rebuilds the pages as the next version.")}</p>{displayPrompt && <div className="prompt-editor-context"><span>{t("Núverandi hugmynd", "Current idea")}</span><p>{displayPrompt.length > 220 ? `${displayPrompt.slice(0, 220)}…` : displayPrompt}</p></div>}<textarea value={editPrompt} onChange={event => { setEditPrompt(event.target.value); if (editNotice) setEditNotice(""); }} rows={4} aria-label={t("Hvað á að breytast?", "What should change?")} placeholder={t("Til dæmis: Bættu við verðskrá og síðu með umsögnum viðskiptavina…", "For example: add a price list and a page with customer reviews…")} />{editNotice && <div className="prompt-editor-notice" role="status">{editNotice}</div>}<div className="prompt-editor-footer"><span><Zap size={13} /> {t(`${currentIsCode ? modelCredits : BUILD_COST_CREDITS} inneignir fyrir nýja útgáfu`, `${currentIsCode ? modelCredits : BUILD_COST_CREDITS} credits for a new version`)}</span>{currentIsCode && <ModelPicker align="start" disabled={codeEdit.isPending} />}<button type="button" className="generated-primary" onClick={savePromptChange} disabled={!editPrompt.trim() || aiSuggestion.isPending || createVersion.isPending || codeEdit.isPending}>{codeEdit.isPending ? t("Ræsi breytingu…", "Starting the change…") : aiSuggestion.isPending ? t("Mótar…", "Drafting…") : createVersion.isPending ? t("Byggi síðurnar…", "Building the pages…") : <><Save size={14} /> {t("Vista nýja útgáfu", "Save new version")}</>}</button></div>{(aiSuggestion.error || createVersion.error || codeEdit.error) && <div className="prompt-editor-error" role="alert">{codeEdit.error?.message ?? createVersion.error?.message ?? t("Ekki tókst að móta nýja tillögu. Prófaðu aftur.", "Could not draft a new suggestion. Try again.")}</div>}</section></div>}
    </div>
  );
}

type BookingAppProps = {
  tab: PreviewTab;
  onTabChange: (tab: PreviewTab) => void;
  booked: number | null;
  onBook: (index: number) => void;
  projectName: string;
  firstName: string;
};

/** Sample booking app shown for older projects that have no stored app-spec. Changes stay in this preview. */
function BookingApp({ tab, onTabChange, booked, onBook, projectName, firstName }: BookingAppProps) {
  const t = useT();
  const { lang } = useLang();
  const [sessions, setSessions] = useState<Session[]>(DEFAULT_SESSIONS);
  const [dayOffset, setDayOffset] = useState(0);
  const [formOpen, setFormOpen] = useState(false);
  const [newTime, setNewTime] = useState("12:00");
  const [newTitle, setNewTitle] = useState("");
  const [insightOpen, setInsightOpen] = useState(false);

  const openForm = () => {
    onTabChange("overview");
    setFormOpen(true);
  };
  const addSession = () => {
    const title = newTitle.trim();
    if (!title || !/^\d{2}:\d{2}$/.test(newTime)) return;
    setSessions(current => [...current, { time: newTime, title: { is: title, en: title }, teacher: { is: "Nýr kennari", en: "New instructor" }, spots: { is: "8 sæti laus", en: "8 seats open" } }].sort((a, b) => a.time.localeCompare(b.time)));
    setNewTitle("");
    setFormOpen(false);
  };
  const openSpots = sessions.reduce((sum, session) => sum + (Number.parseInt(session.spots.is, 10) || 0), 0);

  return <div className="booking-app">
    <div className="generated-page-heading"><div><span className="generated-eyebrow">{projectName}</span><h1>{tab === "overview" ? (firstName ? t(`Velkomin aftur, ${firstName}.`, `Welcome back, ${firstName}.`) : t("Velkomin aftur.", "Welcome back.")) : TAB_LABELS[tab][lang]}</h1><p>{t("Haltu utan um daginn þinn með rólegu yfirliti.", "Keep track of your day with a calm overview.")}</p></div><button type="button" className="generated-primary" onClick={openForm}><Plus size={15} /> {t("Nýr tími", "New session")}</button></div>
    {tab === "overview" && <>
      {formOpen && <section className="generated-panel booking-new-session" aria-labelledby="new-session-title">
        <div className="generated-panel-heading"><div><span className="generated-eyebrow">{t("Sýnidæmi · vistast aðeins í þessari forskoðun", "Sample · saved only in this preview")}</span><h2 id="new-session-title">{t("Nýr tími", "New session")}</h2></div><button type="button" className="prompt-editor-close" onClick={() => setFormOpen(false)} aria-label={t("Loka formi", "Close form")}><X size={15} /></button></div>
        <div className="booking-new-session-fields">
          <label><span>{t("Klukkan", "Time")}</span><input type="time" value={newTime} onChange={event => setNewTime(event.target.value)} /></label>
          <label><span>{t("Heiti tíma", "Session name")}</span><input type="text" value={newTitle} onChange={event => setNewTitle(event.target.value)} placeholder={t("Til dæmis: Hádegisjóga", "For example: Lunchtime yoga")} maxLength={60} /></label>
          <button type="button" className="generated-primary" onClick={addSession} disabled={!newTitle.trim()}><Check size={14} /> {t("Bæta við", "Add")}</button>
        </div>
      </section>}
      <section className="generated-stats"><div><span>{dayOffset === 0 ? t("Í dag", "Today") : t("Valinn dagur", "Selected day")}</span><strong>{t(`${sessions.length} tímar`, `${sessions.length} sessions`)}</strong><small>{formatDay(dayOffset, lang)}</small></div><div><span>{t("Skráningar", "Bookings")}</span><strong>38</strong><small className="positive">{t("+12% þessa viku", "+12% this week")}</small></div><div><span>{t("Laus sæti", "Open spots")}</span><strong>{openSpots}</strong><small>{t(`í ${sessions.length} tímum`, `across ${sessions.length} sessions`)}</small></div></section>
      <section className="generated-content-grid">
        <article className="generated-panel schedule-panel">
          <div className="generated-panel-heading"><div><span className="generated-eyebrow">{formatDay(dayOffset, lang)}</span><h2>{t("Stundataflan þín", "Your schedule")}</h2></div><div className="date-nav"><button type="button" aria-label={t("Fyrri dagur", "Previous day")} onClick={() => setDayOffset(offset => offset - 1)}><ChevronLeft size={15} /></button><button type="button" aria-label={t("Næsti dagur", "Next day")} onClick={() => setDayOffset(offset => offset + 1)}><ChevronRight size={15} /></button></div></div>
          <div className="schedule-list">{sessions.map((session, index) => <div className="schedule-row" key={`${session.time}-${session.title.is}-${index}`}><time>{session.time}</time><div className="schedule-card"><div><strong>{session.title[lang]}</strong><span>{session.teacher[lang]}</span></div><span className={session.spots.is === "Fullt" ? "spots full" : "spots"}>{session.spots[lang]}</span><button type="button" className={booked === index ? "booked-button" : "book-button"} onClick={() => onBook(index)}>{booked === index ? <><Check size={13} /> {t("Bókað", "Booked")}</> : session.spots.is === "Fullt" ? t("Biðlisti", "Waitlist") : t("Bóka", "Book")}</button></div></div>)}</div>
        </article>
        <aside className="generated-panel insight-panel">
          <div className="insight-orb"><Sparkles size={20} /></div>
          <span className="generated-eyebrow">{t("Smiðsgreind innsýn", "Amplify AI insights")}</span>
          <h2>{t("Góð byrjun á vikunni.", "A good start to the week.")}</h2>
          <p>{t("Þú ert með 12% fleiri skráningar en í síðustu viku. Kvöldtímar eru að fyllast hraðast.", "You have 12% more bookings than last week. Evening sessions are filling up fastest.")}</p>
          <button type="button" className="generated-text-button" onClick={() => setInsightOpen(open => !open)} aria-expanded={insightOpen}>{insightOpen ? t("Fela greiningu", "Hide breakdown") : t("Skoða greiningu", "View breakdown")} <ArrowRight size={14} /></button>
          {insightOpen && <ul className="insight-breakdown">{sessions.map((session, index) => <li key={`${session.time}-${session.title.is}-${index}`}><span>{session.time} · {session.title[lang]}</span><strong>{session.spots.is === "Fullt" ? t("100% nýting", "100% booked") : session.spots[lang]}</strong></li>)}</ul>}
        </aside>
      </section>
    </>}
    {tab === "sessions" && <section className="generated-panel generated-empty-state"><CalendarDays size={28} /><h2>{t("Allir tímar", "All sessions")}</h2><p>{t("Stjórnaðu stundatöflunni, kennurum og lausum sætum hér.", "Manage the schedule, instructors and open spots here.")}</p><button type="button" className="generated-primary" onClick={openForm}><Plus size={15} /> {t("Stofna nýjan tíma", "Create a new session")}</button></section>}
    {tab === "customers" && <section className="generated-panel customer-panel"><div className="generated-panel-heading"><div><span className="generated-eyebrow">{t("Yfirlit", "Overview")}</span><h2>{t("Viðskiptavinir", "Customers")}</h2></div><div className="generated-search"><Search size={14} /> {t("Leita", "Search")}</div></div>{[{ is: "Guðrún Jónsdóttir", en: "Gudrun Jonsdottir" }, { is: "Haukur Pálsson", en: "Haukur Palsson" }, { is: "María Einarsdóttir", en: "Maria Einarsdottir" }].map((name, index) => <div className="customer-row" key={name.is}><span className="customer-avatar">{name[lang].slice(0, 1)}</span><div><strong>{name[lang]}</strong><small>{t(`${index + 2} bókanir í þessum mánuði`, `${index + 2} bookings this month`)}</small></div><ArrowRight size={14} /></div>)}</section>}
  </div>;
}

function GenericApp({ projectName, prompt, onViewSuggestion, onEdit }: { projectName: string; prompt: string; onViewSuggestion?: () => void; onEdit: () => void }) {
  const t = useT();
  return <div className="booking-app generic-generated">
    <div className="generated-page-heading"><div><span className="generated-eyebrow">{projectName}</span><h1>{t("Fyrsta útgáfan er tilbúin.", "The first version is ready.")}</h1><p>{t("Þetta er gagnvirk forskoðun byggð úr hugmyndinni þinni.", "This is an interactive preview built from your idea.")}</p></div>{onViewSuggestion && <button type="button" className="generated-primary" onClick={onViewSuggestion}><Sparkles size={15} /> {t("Skoða tillögu", "View suggestion")}</button>}</div>
    <section className="generated-content-grid">
      <article className="generated-panel generic-hero-panel"><span className="generated-eyebrow">{t("Hugmyndin þín", "Your idea")}</span><h2>{prompt}</h2><p>{t("Amplify hefur sett upp fyrstu upplýsingaskipan, valmynd og næstu aðgerðir. Næsta skref er að fínstilla útlit og virkni með nýju prompti.", "Amplify has set up the first information structure, menu and next actions. Next, refine the look and behaviour with a new prompt.")}</p><div className="generic-lines"><i /><i /><i /></div></article>
      <article className="generated-panel generated-empty-state"><LayoutDashboard size={28} /><h2>{t("Byggingarplan", "Build plan")}</h2><p>{t("Veldu fyrsta skjáinn og segðu Amplify hvað á að breytast.", "Pick the first screen and tell Amplify what should change.")}</p><button type="button" className="generated-text-button" onClick={onEdit}>{t("Breyta prompti", "Edit prompt")} <ArrowRight size={14} /></button></article>
    </section>
  </div>;
}
