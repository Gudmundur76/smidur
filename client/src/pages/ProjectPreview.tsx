import { useEffect, useMemo, useRef, useState } from "react";
import { formatIsDayLong } from "@shared/icelandicDate";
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

type PreviewTab = "Yfirlit" | "Tímar" | "Viðskiptavinir";
type Session = { time: string; title: string; teacher: string; spots: string };

const DEFAULT_SESSIONS: Session[] = [
  { time: "08:00", title: "Morgunjóga", teacher: "Anna Jónsdóttir", spots: "3 sæti laus" },
  { time: "10:30", title: "Hatha flow", teacher: "Elín Guðmundsdóttir", spots: "Fullt" },
  { time: "17:30", title: "Kvöldstreita", teacher: "Sigríður Magnús", spots: "7 sæti laus" },
  { time: "19:00", title: "Mjúkt flæði", teacher: "Anna Jónsdóttir", spots: "5 sæti laus" },
];

const dayFormatter = { format: formatIsDayLong };

function formatDay(offset: number) {
  const date = new Date();
  date.setDate(date.getDate() + offset);
  const label = dayFormatter.format(date);
  return label.charAt(0).toUpperCase() + label.slice(1);
}

function isBookingProject(project?: { prompt: string; suggestion: string | null }) {
  const text = `${project?.prompt ?? ""} ${project?.suggestion ?? ""}`.toLowerCase();
  return /bókun|boka|jóg|yoga|tíma|stúdíó|studio|booking/.test(text);
}

export default function ProjectPreview() {
  const { id } = useParams<{ id: string }>();
  const [, setLocation] = useLocation();
  const auth = useAuth({ redirectOnUnauthenticated: true });
  const projectId = Number(id);
  const projectQuery = trpc.projects.byId.useQuery(
    { id: projectId },
    { enabled: Number.isInteger(projectId) && projectId > 0, retry: false },
  );
  const [mobileOpen, setMobileOpen] = useState(false);
  const [tab, setTab] = useState<PreviewTab>("Yfirlit");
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
      setRollbackMessage(result.charged ? `Síðurnar eru byggðar í útgáfu ${result.version.version}.` : `Síðurnar eru byggðar í útgáfu ${result.version.version}. Engin inneign var notuð.`);
      await Promise.all([projectQuery.refetch(), versionsQuery.refetch()]);
    },
  });
  const rollbackVersion = trpc.projects.rollback.useMutation({
    onSuccess: async version => {
      setActiveVersionId(version.id);
      setRollbackMessage(`Útgáfa ${version.version} er nú virk. Engin inneign var notuð.`);
      await Promise.all([projectQuery.refetch(), versionsQuery.refetch()]);
    },
    onError: error => setRollbackMessage(`Ekki tókst að endurheimta: ${error.message}`),
  });
  const publishProject = trpc.projects.publish.useMutation({ onSuccess: async result => { setPublishMessage(`/share/${result.project.publicSlug}`); await projectQuery.refetch(); }, onError: error => setRollbackMessage(`Ekki tókst að birta: ${error.message}`) });
  const unpublishProject = trpc.projects.unpublish.useMutation({ onSuccess: async () => { setPublishMessage(""); await projectQuery.refetch(); }, onError: error => setRollbackMessage(`Ekki tókst að fela útgáfuna: ${error.message}`) });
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
      setRollbackMessage(latestBuild.resultVersion ? `Kóðinn er tilbúinn í útgáfu ${latestBuild.resultVersion}.` : "Kóðinn er tilbúinn.");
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
    return <div className="preview-loading"><div className="loading-orbit" /><span>Hleð forskoðun…</span></div>;
  }
  if (!auth.user) return null;
  if (!projectQuery.data || projectQuery.isError) {
    return <div className="preview-error"><CircleHelp size={24} /><h1>Forskoðun fannst ekki.</h1><button type="button" className="build-btn" onClick={() => setLocation("/stofa")}>Til baka</button></div>;
  }

  const project = projectQuery.data;
  const firstName = auth.user.name?.trim().split(/\s+/)[0] || "þú";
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
      setEditNotice("Tillagan er þegar vistuð og þú þarft ekki að samþykkja hana. Lýstu því sem á að breytast, t.d. „bættu við verðskrá“ eða „notaðu dekkra þema“.");
      return;
    }
    setEditNotice("");
    if (currentIsCode) {
      if (buildRunning) {
        setEditNotice("Bygging er þegar í gangi. Bíddu þar til hún klárast og reyndu svo aftur.");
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
      return { ok: false, error: error instanceof Error ? error.message : "Ekki tókst að vista formið." };
    }
  };

  const listFromFrame: CodeFrameList = async entityId => {
    try {
      const result = await utils.entities.publicList.fetch({ projectId: project.id, entityId });
      return { ok: true, entries: result.entries };
    } catch {
      return { ok: false, error: "Stigataflan er ekki aðgengileg." };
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
  const publishLabel = publishProject.isPending ? "Birti…" : unpublishProject.isPending ? "Tek úr birtingu…" : project.publishedVersion ? "Taka úr birtingu" : "Birta";

  return (
    <div className="generated-preview-shell">
      <header className="generated-toolbar">
        <button type="button" className="preview-back" onClick={() => setLocation(`/projects/${project.id}`)}><ArrowLeft size={15} /> Til baka í vinnusvæði</button>
        <div className="preview-toolbar-center"><span className="preview-live-dot" /> Lifandi forskoðun <span>/</span> {project.name}</div>
        <div className="preview-toolbar-actions">
          <span><Zap size={13} /> Smíðað af Amplify</span>
          <button type="button" className="preview-publish" onClick={() => project.publishedVersion ? unpublishProject.mutate({ projectId: project.id }) : publishProject.mutate({ projectId: project.id })} disabled={publishProject.isPending || unpublishProject.isPending}><Globe2 size={13} /> {publishLabel}</button>
          <button type="button" className="preview-edit" onClick={openEditor}><Sparkles size={13} /> Breyta með prompti</button>
          <button type="button" className="preview-exit" onClick={() => setLocation(`/projects/${project.id}`)}>Loka forskoðun <X size={14} /></button>
        </div>
        <button type="button" className="preview-mobile-menu" onClick={() => setMobileOpen(!mobileOpen)} aria-label={mobileOpen ? "Loka valmynd forskoðunar" : "Opna valmynd forskoðunar"} aria-expanded={mobileOpen}>{mobileOpen ? <X size={18} /> : <Menu size={18} />}</button>
      </header>
      <div className="generated-canvas">
        <aside className={mobileOpen ? "generated-sidebar open" : "generated-sidebar"}>
          <div className="generated-brand"><span className="generated-brand-mark">H</span><div><strong>{bookingProject && !dynamicSpec ? "Hringurinn" : project.name}</strong><small>Smíðað app</small></div></div>
          <nav aria-label="Valmynd appsins">
            {isCodeVersion
              ? <button type="button" className="generated-nav active" onClick={() => setMobileOpen(false)}><span><Code2 size={15} /></span>Appið (React-kóði)</button>
              : dynamicSpec
              ? dynamicSpec.navigation.map(item => <button type="button" key={item.pageId} className={currentPageId === item.pageId ? "generated-nav active" : "generated-nav"} onClick={() => { setActivePageId(item.pageId); setMobileOpen(false); }}><span>{item.icon.includes("calendar") ? <CalendarDays size={15} /> : item.icon.includes("users") ? <Users size={15} /> : <LayoutDashboard size={15} />}</span>{item.label}</button>)
              : (["Yfirlit", "Tímar", "Viðskiptavinir"] as PreviewTab[]).map(item => <button type="button" key={item} className={tab === item ? "generated-nav active" : "generated-nav"} onClick={() => { setTab(item); setMobileOpen(false); }}><span>{item === "Yfirlit" ? <LayoutDashboard size={15} /> : item === "Tímar" ? <CalendarDays size={15} /> : <Users size={15} />}</span>{item}</button>)}
          </nav>
          <div className="generated-sidebar-bottom">
            <div className="generated-ai-note"><Sparkles size={15} /><span>Byggt úr íslensku prompti</span></div>
            {openSuggestion && <button type="button" className="generated-help" onClick={() => { setMobileOpen(false); openSuggestion(); }}><Sparkles size={14} /> Skoða tillögu</button>}
            {isCodeVersion && <button type="button" className="generated-help" onClick={() => setLocation(`/projects/${project.id}/smidja`)}><Code2 size={14} /> Opna í smiðju</button>}
            {isCodeVersion && <button type="button" className="generated-help" onClick={() => { setMobileOpen(false); setSourceOpen(true); }}><Code2 size={14} /> Skoða kóða</button>}
            <button type="button" className="generated-help" onClick={() => { setMobileOpen(false); setHelpOpen(true); }}><CircleHelp size={14} /> Aðstoð</button>
          </div>
        </aside>
        {mobileOpen && <button type="button" className="generated-scrim" aria-label="Loka valmynd" onClick={() => setMobileOpen(false)} />}
        <main className="generated-main">
          {versionsQuery.data && versionsQuery.data.length > 0 && <div className="version-strip"><span>Útgáfur</span>{versionsQuery.data.map(version => <button type="button" key={version.id} className={version.id === activeVersion?.id ? "version-chip active" : "version-chip"} onClick={() => { setActiveVersionId(version.id); setRollbackMessage(""); setTab("Yfirlit"); }}>{version.version}</button>)}{activeVersion && activeVersion.version !== project.currentVersion && <button type="button" className="version-restore" onClick={() => rollbackVersion.mutate({ projectId: project.id, versionId: activeVersion.id })} disabled={rollbackVersion.isPending}>{rollbackVersion.isPending ? "Endurheimti…" : "Endurheimta valda útgáfu"}</button>}</div>}
          {rollbackMessage && <div className="rollback-message"><Save size={13} /> {rollbackMessage}</div>}
          {publishMessage && <div className="publish-message"><Globe2 size={13} /> Opinber slóð: <button type="button" className="text-button" onClick={() => void copyPublicLink()}>{canonicalOrigin(window.location.href)}{publishMessage}</button><span aria-live="polite">{linkCopied ? <><Check size={12} /> Afritað</> : <Copy size={12} aria-hidden="true" />}</span></div>}
          {latestBuild && buildRunning && <CodeBuildProgress build={latestBuild} />}
          {latestBuild && latestBuild.status === "failed" && dismissedBuildId !== latestBuild.id && <CodeBuildFailed build={latestBuild} onDismiss={() => setDismissedBuildId(latestBuild.id)} retryPending={codeBuild.isPending} onRetry={() => (latestBuild.kind === "create" ? codeBuild.mutate({ projectId: project.id, modelChoice }) : (setDismissedBuildId(latestBuild.id), openEditor()))} />}
          {autoFixNotice && !runtimeError && <div className="rollback-message" role="status"><Loader2 size={13} className="spin" /> {AUTO_FIX_NOTICE}</div>}
          {isCodeVersion && runtimeError && !buildRunning && <CodeRuntimeError message={runtimeError.message} pending={codeEdit.isPending} error={codeEdit.error?.message} onFix={() => codeEdit.mutate({ projectId: project.id, mode: "fix", request: runtimeError.message, stack: runtimeError.stack })} />}
          {!buildRunning && !currentIsCode && !isCodeVersion && activeVersion?.version === project.currentVersion && dynamicSpec && !isPlaceholderSpec(dynamicSpec) && <CodeBuildCta onBuild={() => codeBuild.mutate({ projectId: project.id, modelChoice })} pending={codeBuild.isPending} error={codeBuild.error?.message} />}
          {activeVersion && !isCodeVersion && (!dynamicSpec || isPlaceholderSpec(dynamicSpec)) && <div className="rebuild-banner" role="region" aria-label="Byggja síðurnar">
            <div>
              <strong>Þessi útgáfa er aðeins byggingaráætlun.</strong>
              <p>Hún var vistuð áður en Amplify byggði síður sjálfkrafa. Láttu Amplify byggja síðurnar, kaflana og fyrirspurnarformið úr tillögunni. Það er gjaldfrjálst fyrir þessa útgáfu.</p>
              {rebuildVersion.error && <p className="rebuild-error" role="alert">{rebuildVersion.error.message}</p>}
            </div>
            <button type="button" className="generated-primary" disabled={rebuildVersion.isPending} onClick={() => rebuildVersion.mutate({ projectId: project.id, versionId: activeVersion.id })}>
              {rebuildVersion.isPending ? <><Loader2 size={15} className="spin" /> Byggi síðurnar… (um 30 sek.)</> : <><Sparkles size={15} /> Byggja síðurnar</>}
            </button>
          </div>}
          {isCodeVersion
            ? codeBundleQuery.data?.bundle
              ? <CodeFrame key={activeVersion?.id} bundle={codeBundleQuery.data.bundle} css={codeBundleQuery.data.css ?? ""} title={project.name} appKey={`p${project.id}`} onSubmit={submitFromFrame} onList={listFromFrame} onRuntimeError={handleRuntimeError} className="code-frame" />
              : <div className="code-frame-state">{codeBundleQuery.isLoading ? <><Loader2 size={16} className="spin" /> Hleð appinu…</> : "Kóði þessarar útgáfu fannst ekki."}</div>
            : dynamicSpec
            ? <GeneratedAppRenderer spec={dynamicSpec} projectId={project.id} projectName={project.name} activePageId={currentPageId} onPageChange={setActivePageId} onViewSuggestion={openSuggestion} onRequestEdit={openEditor} />
            : bookingProject
              ? <BookingApp tab={tab} onTabChange={setTab} booked={booked} onBook={setBooked} projectName={project.name} firstName={firstName} />
              : <GenericApp projectName={project.name} prompt={displayPrompt} onViewSuggestion={openSuggestion} onEdit={openEditor} />}
        </main>
      </div>

      <Dialog open={suggestionOpen} onOpenChange={setSuggestionOpen}>
        <DialogContent className="suggestion-viewer">
          <span className="generated-eyebrow">Tillaga frá Smiðsgreind{activeVersion ? ` · Útgáfa ${activeVersion.version}` : ""}</span>
          <DialogTitle className="suggestion-viewer-title">{project.name}</DialogTitle>
          <DialogDescription className="suggestion-viewer-prompt">„{displayPrompt}“</DialogDescription>
          <div className="suggestion-viewer-body" tabIndex={0} aria-label="Texti tillögunnar">{displaySuggestion}</div>
          <div className="suggestion-viewer-footer">
            <button type="button" className="generated-text-button" onClick={() => setSuggestionOpen(false)}>Loka</button>
            <button type="button" className="generated-primary" onClick={openEditor}><Sparkles size={14} /> Fínstilla með prompti</button>
          </div>
        </DialogContent>
      </Dialog>

      <CodeSourceDialog open={sourceOpen} onOpenChange={setSourceOpen} projectId={project.id} version={activeVersion?.version} />

      <FeedbackDialog open={helpOpen} onOpenChange={setHelpOpen} isAuthenticated={Boolean(auth.user)} projectId={project.id} />

      {editing && <div className="prompt-editor-scrim"><section className="prompt-editor" role="dialog" aria-modal="true" aria-labelledby="prompt-editor-title"><button type="button" className="prompt-editor-close" onClick={() => setEditing(false)} aria-label="Loka ritli"><X size={17} /></button><span className="generated-eyebrow">Ný útgáfa</span><h2 id="prompt-editor-title">Hvað á að breytast?</h2><p>Lýstu breytingunni. {currentIsCode ? "Amplify breytir kóðanum og vistar hann sem næstu útgáfu. Það tekur yfirleitt 1–3 mínútur." : "Amplify heldur núverandi hugmynd og byggir síðurnar upp á nýtt sem næstu útgáfu."}</p>{displayPrompt && <div className="prompt-editor-context"><span>Núverandi hugmynd</span><p>{displayPrompt.length > 220 ? `${displayPrompt.slice(0, 220)}…` : displayPrompt}</p></div>}<textarea value={editPrompt} onChange={event => { setEditPrompt(event.target.value); if (editNotice) setEditNotice(""); }} rows={4} aria-label="Hvað á að breytast?" placeholder="Til dæmis: Bættu við verðskrá og síðu með umsögnum viðskiptavina…" />{editNotice && <div className="prompt-editor-notice" role="status">{editNotice}</div>}<div className="prompt-editor-footer"><span><Zap size={13} /> {currentIsCode ? modelCredits : BUILD_COST_CREDITS} inneignir fyrir nýja útgáfu</span>{currentIsCode && <ModelPicker align="start" disabled={codeEdit.isPending} />}<button type="button" className="generated-primary" onClick={savePromptChange} disabled={!editPrompt.trim() || aiSuggestion.isPending || createVersion.isPending || codeEdit.isPending}>{codeEdit.isPending ? "Ræsi breytingu…" : aiSuggestion.isPending ? "Mótar…" : createVersion.isPending ? "Byggi síðurnar…" : <><Save size={14} /> Vista nýja útgáfu</>}</button></div>{(aiSuggestion.error || createVersion.error || codeEdit.error) && <div className="prompt-editor-error" role="alert">{codeEdit.error?.message ?? createVersion.error?.message ?? "Ekki tókst að móta nýja tillögu. Prófaðu aftur."}</div>}</section></div>}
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
  const [sessions, setSessions] = useState<Session[]>(DEFAULT_SESSIONS);
  const [dayOffset, setDayOffset] = useState(0);
  const [formOpen, setFormOpen] = useState(false);
  const [newTime, setNewTime] = useState("12:00");
  const [newTitle, setNewTitle] = useState("");
  const [insightOpen, setInsightOpen] = useState(false);

  const openForm = () => {
    onTabChange("Yfirlit");
    setFormOpen(true);
  };
  const addSession = () => {
    const title = newTitle.trim();
    if (!title || !/^\d{2}:\d{2}$/.test(newTime)) return;
    setSessions(current => [...current, { time: newTime, title, teacher: "Nýr kennari", spots: "8 sæti laus" }].sort((a, b) => a.time.localeCompare(b.time)));
    setNewTitle("");
    setFormOpen(false);
  };
  const openSpots = sessions.reduce((sum, session) => sum + (Number.parseInt(session.spots, 10) || 0), 0);

  return <div className="booking-app">
    <div className="generated-page-heading"><div><span className="generated-eyebrow">{projectName}</span><h1>{tab === "Yfirlit" ? `Velkomin aftur, ${firstName}.` : tab}</h1><p>Haltu utan um daginn þinn með rólegu yfirliti.</p></div><button type="button" className="generated-primary" onClick={openForm}><Plus size={15} /> Nýr tími</button></div>
    {tab === "Yfirlit" && <>
      {formOpen && <section className="generated-panel booking-new-session" aria-labelledby="new-session-title">
        <div className="generated-panel-heading"><div><span className="generated-eyebrow">Sýnidæmi · vistast aðeins í þessari forskoðun</span><h2 id="new-session-title">Nýr tími</h2></div><button type="button" className="prompt-editor-close" onClick={() => setFormOpen(false)} aria-label="Loka formi"><X size={15} /></button></div>
        <div className="booking-new-session-fields">
          <label><span>Klukkan</span><input type="time" value={newTime} onChange={event => setNewTime(event.target.value)} /></label>
          <label><span>Heiti tíma</span><input type="text" value={newTitle} onChange={event => setNewTitle(event.target.value)} placeholder="Til dæmis: Hádegisjóga" maxLength={60} /></label>
          <button type="button" className="generated-primary" onClick={addSession} disabled={!newTitle.trim()}><Check size={14} /> Bæta við</button>
        </div>
      </section>}
      <section className="generated-stats"><div><span>{dayOffset === 0 ? "Í dag" : "Valinn dagur"}</span><strong>{sessions.length} tímar</strong><small>{formatDay(dayOffset)}</small></div><div><span>Skráningar</span><strong>38</strong><small className="positive">+12% þessa viku</small></div><div><span>Laus sæti</span><strong>{openSpots}</strong><small>í {sessions.length} tímum</small></div></section>
      <section className="generated-content-grid">
        <article className="generated-panel schedule-panel">
          <div className="generated-panel-heading"><div><span className="generated-eyebrow">{formatDay(dayOffset)}</span><h2>Stundataflan þín</h2></div><div className="date-nav"><button type="button" aria-label="Fyrri dagur" onClick={() => setDayOffset(offset => offset - 1)}><ChevronLeft size={15} /></button><button type="button" aria-label="Næsti dagur" onClick={() => setDayOffset(offset => offset + 1)}><ChevronRight size={15} /></button></div></div>
          <div className="schedule-list">{sessions.map((session, index) => <div className="schedule-row" key={`${session.time}-${session.title}-${index}`}><time>{session.time}</time><div className="schedule-card"><div><strong>{session.title}</strong><span>{session.teacher}</span></div><span className={session.spots === "Fullt" ? "spots full" : "spots"}>{session.spots}</span><button type="button" className={booked === index ? "booked-button" : "book-button"} onClick={() => onBook(index)}>{booked === index ? <><Check size={13} /> Bókað</> : session.spots === "Fullt" ? "Biðlisti" : "Bóka"}</button></div></div>)}</div>
        </article>
        <aside className="generated-panel insight-panel">
          <div className="insight-orb"><Sparkles size={20} /></div>
          <span className="generated-eyebrow">Smiðsgreind innsýn</span>
          <h2>Góð byrjun á vikunni.</h2>
          <p>Þú ert með 12% fleiri skráningar en í síðustu viku. Kvöldtímar eru að fyllast hraðast.</p>
          <button type="button" className="generated-text-button" onClick={() => setInsightOpen(open => !open)} aria-expanded={insightOpen}>{insightOpen ? "Fela greiningu" : "Skoða greiningu"} <ArrowRight size={14} /></button>
          {insightOpen && <ul className="insight-breakdown">{sessions.map((session, index) => <li key={`${session.time}-${session.title}-${index}`}><span>{session.time} · {session.title}</span><strong>{session.spots === "Fullt" ? "100% nýting" : session.spots}</strong></li>)}</ul>}
        </aside>
      </section>
    </>}
    {tab === "Tímar" && <section className="generated-panel generated-empty-state"><CalendarDays size={28} /><h2>Allir tímar</h2><p>Stjórnaðu stundatöflunni, kennurum og lausum sætum hér.</p><button type="button" className="generated-primary" onClick={openForm}><Plus size={15} /> Stofna nýjan tíma</button></section>}
    {tab === "Viðskiptavinir" && <section className="generated-panel customer-panel"><div className="generated-panel-heading"><div><span className="generated-eyebrow">Yfirlit</span><h2>Viðskiptavinir</h2></div><div className="generated-search"><Search size={14} /> Leita</div></div>{["Guðrún Jónsdóttir", "Haukur Pálsson", "María Einarsdóttir"].map((name, index) => <div className="customer-row" key={name}><span className="customer-avatar">{name.slice(0, 1)}</span><div><strong>{name}</strong><small>{index + 2} bókanir í þessum mánuði</small></div><ArrowRight size={14} /></div>)}</section>}
  </div>;
}

function GenericApp({ projectName, prompt, onViewSuggestion, onEdit }: { projectName: string; prompt: string; onViewSuggestion?: () => void; onEdit: () => void }) {
  return <div className="booking-app generic-generated">
    <div className="generated-page-heading"><div><span className="generated-eyebrow">{projectName}</span><h1>Fyrsta útgáfan er tilbúin.</h1><p>Þetta er gagnvirk forskoðun byggð úr hugmyndinni þinni.</p></div>{onViewSuggestion && <button type="button" className="generated-primary" onClick={onViewSuggestion}><Sparkles size={15} /> Skoða tillögu</button>}</div>
    <section className="generated-content-grid">
      <article className="generated-panel generic-hero-panel"><span className="generated-eyebrow">Hugmyndin þín</span><h2>{prompt}</h2><p>Amplify hefur sett upp fyrstu upplýsingaskipan, valmynd og næstu aðgerðir. Næsta skref er að fínstilla útlit og virkni með nýju prompti.</p><div className="generic-lines"><i /><i /><i /></div></article>
      <article className="generated-panel generated-empty-state"><LayoutDashboard size={28} /><h2>Byggingarplan</h2><p>Veldu fyrsta skjáinn og segðu Amplify hvað á að breytast.</p><button type="button" className="generated-text-button" onClick={onEdit}>Breyta prompti <ArrowRight size={14} /></button></article>
    </section>
  </div>;
}
