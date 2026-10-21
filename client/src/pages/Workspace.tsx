import { useMemo, useState } from "react";
import { formatIsDateLong, formatIsDateTime, type DateLang } from "@shared/icelandicDate";
import { Archive, ArrowLeft, ArrowUpRight, Box, Check, CircleHelp, Clock3, Code2, Image, LayoutDashboard, LineChart, Link2, LogOut, Menu, MessageCircle, Monitor, ShieldCheck, Smartphone, Sparkles, UserPlus, WandSparkles, X, Zap } from "lucide-react";
import { useLocation, useParams } from "wouter";
import { useAuth } from "@/_core/hooks/useAuth";
import { linkCurrentNeonIdentity } from "@/lib/neonLinking";
import { invalidateNeonToken, neonAuthClient } from "@/lib/neonAuth";
import { trpc } from "@/lib/trpc";
import { appSpecSchema } from "@shared/appSpec";
import { VISUAL_TEMPLATES, visualTemplate, type VisualTemplateId } from "@shared/visualKit";
import { BUILD_COST_CREDITS, VISUAL_ASSET_COST_CREDITS } from "@shared/const";
import { FeedbackDialog } from "@/components/FeedbackDialog";
import { LangSwitch, useLang, useT } from "@/lib/i18n";

function formatDate(value: Date | string | null, lang: DateLang) {
  if (!value) return "—";
  return formatIsDateLong(value, lang);
}

function StatusPill({ children }: { children: React.ReactNode }) {
  return <span className="status-pill"><i />{children}</span>;
}

const ROLE_LABELS: Record<string, { is: string; en: string }> = {
  owner: { is: "Eigandi", en: "Owner" },
  editor: { is: "Ritstjóri", en: "Editor" },
  viewer: { is: "Lesandi", en: "Viewer" },
};

export default function Workspace() {
  const { id } = useParams<{ id: string }>();
  const [, setLocation] = useLocation();
  const t = useT();
  const { lang } = useLang();
  const auth = useAuth({ redirectOnUnauthenticated: true });
  const [mobileOpen, setMobileOpen] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [briefOpen, setBriefOpen] = useState(false);
  const [notice, setNotice] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<"editor" | "viewer">("viewer");
  const [inviteToken, setInviteToken] = useState("");
  const [acceptToken, setAcceptToken] = useState("");
  const [neonEmail, setNeonEmail] = useState("");
  const [neonPassword, setNeonPassword] = useState("");
  const [neonMode, setNeonMode] = useState<"signin" | "signup">("signin");
  const [neonBusy, setNeonBusy] = useState(false);
  const [neonNotice, setNeonNotice] = useState("");
  const [selectedTemplateId, setSelectedTemplateId] = useState<VisualTemplateId>(VISUAL_TEMPLATES[0].id);
  const [selectedAssetId, setSelectedAssetId] = useState("");
  const projectId = Number(id);
  const projectQuery = trpc.projects.byId.useQuery(
    { id: projectId },
    { enabled: Number.isInteger(projectId) && projectId > 0, retry: false },
  );
  const project = projectQuery.data;
  const isOwner = project?.ownerOpenId === auth.user?.openId;
  const credits = trpc.credits.balance.useQuery(undefined, { retry: false });
  const neonIdentity = trpc.auth.identity.useQuery(undefined, { retry: false });
  const unlinkNeon = trpc.auth.unlinkNeon.useMutation({ onSuccess: () => { setNeonNotice(t("Neon identity hefur verið aftengd.", "The Neon identity has been disconnected.")); void neonIdentity.refetch(); }, onError: error => setNotice(error.message) });
  const activity = trpc.audit.recent.useQuery({ projectId, limit: 8 }, { enabled: Number.isInteger(projectId) && projectId > 0, retry: false });
  const versions = trpc.projects.versions.useQuery({ projectId }, { enabled: Number.isInteger(projectId) && projectId > 0, retry: false });
  const members = trpc.collaborators.members.useQuery({ projectId }, { enabled: Number.isInteger(projectId) && projectId > 0, retry: false });
  const invites = trpc.collaborators.invites.useQuery({ projectId }, { enabled: isOwner, retry: false });
  const adminUsers = trpc.admin.users.useQuery(undefined, { enabled: auth.user?.role === "admin", retry: false });
  const setRole = trpc.admin.setRole.useMutation({ onSuccess: () => void adminUsers.refetch(), onError: error => setNotice(error.message) });
  const createInvite = trpc.collaborators.createInvite.useMutation({ onSuccess: result => { setInviteToken(result.token); setInviteEmail(""); void invites.refetch(); void activity.refetch(); } });
  const revokeInvite = trpc.collaborators.revokeInvite.useMutation({ onSuccess: () => { setNotice(t("Boðið hefur verið afturkallað.", "The invite has been revoked.")); void invites.refetch(); void activity.refetch(); }, onError: error => setNotice(error.message) });
  const resendInvite = trpc.collaborators.resendInvite.useMutation({ onSuccess: result => { setInviteToken(result.token); setNotice(t("Nýtt boð er tilbúið — token hefur verið endurnýjað.", "A new invite is ready — the token has been refreshed.")); void invites.refetch(); void activity.refetch(); }, onError: error => setNotice(error.message) });
  const acceptInvite = trpc.collaborators.acceptInvite.useMutation({ onSuccess: result => { setAcceptToken(""); setNotice(t("Boðið samþykkt — þú ert nú collaborator.", "Invite accepted — you are now a collaborator.")); void members.refetch(); void activity.refetch(); setLocation(`/projects/${result.projectId}`); } });
  const updateMemberRole = trpc.collaborators.updateRole.useMutation({ onSuccess: () => { void members.refetch(); void activity.refetch(); }, onError: error => setNotice(error.message) });
  const removeMember = trpc.collaborators.remove.useMutation({ onSuccess: () => { void members.refetch(); void activity.refetch(); }, onError: error => setNotice(error.message) });
  const generateVisual = trpc.visualAssets.generate.useMutation({ onSuccess: asset => { setNotice(t(`${asset.label} er tilbúið og vistað í storage.`, `${asset.label} is ready and saved to storage.`)); void versions.refetch(); void credits.refetch(); }, onError: error => setNotice(error.message) });
  const archiveVisual = trpc.visualAssets.archive.useMutation({ onSuccess: () => { setSelectedAssetId(""); setNotice(t("Asset falið úr Visual Kit gallery. Storage-gögnunum var ekki eytt.", "Asset hidden from the Visual Kit gallery. The storage file was not deleted.")); void versions.refetch(); }, onError: error => setNotice(error.message) });
  const [modelUploading, setModelUploading] = useState(false);
  const uploadModel = async (file: File) => {
    setModelUploading(true);
    try {
      const params = new URLSearchParams({ projectId: String(projectId), label: file.name.replace(/\.glb$/i, "").slice(0, 80) });
      const res = await fetch(`/api/visual-model-upload?${params}`, { method: "POST", body: file, credentials: "include", headers: { "Content-Type": "application/octet-stream" } });
      const data = (await res.json()) as { ok?: boolean; asset?: { label: string; clips: string[] }; error?: string };
      if (!res.ok || !data.ok) throw new Error(data.error ?? t("Upphleðsla mistókst.", "Upload failed."));
      setNotice(t(
        `${data.asset?.label ?? "Líkan"} skráð í Visual Kit${data.asset?.clips.length ? ` — klippur: ${data.asset.clips.join(", ")}` : ""}. Bætist í „3D-MÓDEL TIL ÞÁTTA“ í næstu leikjasmíð.`,
        `${data.asset?.label ?? "Model"} registered in the Visual Kit${data.asset?.clips.length ? ` — clips: ${data.asset.clips.join(", ")}` : ""}. It appears under "3D MODELS FOR SCENES" in your next game build.`,
      ));
      void versions.refetch();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : t("Upphleðsla mistókst.", "Upload failed."));
    } finally {
      setModelUploading(false);
    }
  };

  const projectDate = useMemo(() => formatDate(project?.createdAt ?? null, lang), [project?.createdAt, lang]);
  const visualKit = useMemo(() => {
    const current = versions.data?.find(version => version.version === project?.currentVersion) ?? versions.data?.[0];
    const parsed = current ? appSpecSchema.safeParse(current.spec) : null;
    return parsed?.success ? parsed.data.visualKit : undefined;
  }, [project?.currentVersion, versions.data]);
  const selectedTemplate = visualTemplate(selectedTemplateId);
  const visibleAssets = visualKit?.assets.filter(asset => asset.kind !== "model" && !asset.archived && asset.status === "generated" && asset.src) ?? [];
  // Phase 56: GLB models live in the same Visual Kit but are not <img>-renderable — own section.
  const modelAssets = visualKit?.assets.filter(asset => asset.kind === "model" && !asset.archived && asset.src) ?? [];
  const selectedAsset = visibleAssets.find(asset => asset.id === selectedAssetId) ?? visibleAssets[0];

  const roleLabel = (role: string) => (ROLE_LABELS[role] ? ROLE_LABELS[role][lang] : role);

  const handleNeonLink = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!neonAuthClient) {
      setNeonNotice(t("Neon Auth er ekki stillt í þessu runtime.", "Neon Auth is not configured in this runtime."));
      return;
    }
    setNeonBusy(true);
    setNeonNotice("");
    try {
      const result = neonMode === "signup"
        ? await neonAuthClient.signUp.email({ name: neonEmail.split("@")[0] || t("Amplify notandi", "Amplify user"), email: neonEmail, password: neonPassword })
        : await neonAuthClient.signIn.email({ email: neonEmail, password: neonPassword });
      invalidateNeonToken();
      if (result.error) throw new Error(result.error.message);
      await linkCurrentNeonIdentity();
      setNeonPassword("");
      setNeonNotice(t("Neon identity tengd við þennan Amplify account.", "Neon identity linked to this Amplify account."));
      void neonIdentity.refetch();
    } catch (error) {
      setNeonNotice(error instanceof Error ? error.message : t("Ekki tókst að tengja Neon identity.", "Could not link the Neon identity."));
    } finally {
      setNeonBusy(false);
    }
  };

  if (auth.loading || projectQuery.isLoading) {
    return <div className="workspace-loading"><div className="loading-orbit" /><span>{t("Sæki verkefnið úr Neon…", "Loading the project from Neon…")}</span></div>;
  }

  if (!auth.user) return null;

  if (!project || projectQuery.isError) {
    return (
      <div className="workspace-error">
        <StatusPill>{t("Verkefni fannst ekki", "Project not found")}</StatusPill>
        <h1>{t("Þetta verkefni er ekki aðgengilegt.", "This project is not accessible.")}</h1>
        <p>{t("Það gæti hafa verið fjarlægt eða þú ert ekki með aðgang að því.", "It may have been removed, or you do not have access to it.")}</p>
        <button className="build-btn" onClick={() => setLocation("/stofa")}><ArrowLeft size={16} />{t("Til baka í yfirlit", "Back to overview")}</button>
      </div>
    );
  }

  return (
    <div className="app-shell workspace-shell">
      <div className="ambient ambient-one" />
      <div className="ambient ambient-two" />
      <aside className={mobileOpen ? "sidebar open" : "sidebar"}>
        <div className="brand-row">
          <div className="brand-mark" aria-hidden="true"><span /><span /><span /></div>
          <span className="brand-name">AMPLIFY</span>
          <button className="icon-button mobile-close" onClick={() => setMobileOpen(false)} aria-label={t("Loka valmynd", "Close menu")}><X size={18} /></button>
        </div>
        <div className="workspace-switcher"><div className="workspace-avatar">A</div><div><span>{t("Vinnustofan mín", "My workspace")}</span><strong>Amplify / beta</strong></div></div>
        <nav className="side-nav" aria-label={t("Aðalvalmynd", "Main menu")}>
          <span className="nav-label">{t("Vinnusvæði", "Workspace")}</span>
          <button className="nav-link" onClick={() => setLocation("/stofa")}><LayoutDashboard size={16} />{t("Yfirlit", "Overview")}</button>
          <button className="nav-link" onClick={() => setLocation(`/projects/${id}/smidja`)}><Code2 size={16} />{t("Smiðja", "Builder")}</button>
          <button className="nav-link active"><WandSparkles size={16} />{t("Vinnusvæði", "Workspace")}<span className="nav-dot" /></button>
          <button className="nav-link" onClick={() => setLocation("/#templates")}><Sparkles size={16} />{t("Sniðmát", "Templates")}</button>
          <span className="nav-label lower">{t("Vettvangur", "Platform")}</span>
          <button className="nav-link" onClick={() => setLocation(`/projects/${id}/innsyn`)}><LineChart size={16} />{t("Innsýn", "Insights")}</button>
          <button className="nav-link" onClick={() => setLocation("/inneign")}><Zap size={16} />{t("Inneignir", "Credits")}</button>
        </nav>
        <div className="side-bottom"><div className="help-card"><CircleHelp size={16} /><div><strong>{t("Þarftu aðstoð?", "Need help?")}</strong><span>{t("Við hjálpum þér af stað.", "We'll help you get started.")}</span></div></div><button className="profile profile-button" onClick={() => auth.logout()}><div className="profile-avatar">{auth.user.name?.slice(0, 2).toUpperCase() || "A"}</div><div><strong>{auth.user.name || t("Amplify notandi", "Amplify user")}</strong><span>{t("Skrá út", "Sign out")}</span></div><LogOut size={14} /></button></div>
      </aside>
      {mobileOpen && <button className="scrim" aria-label={t("Loka valmynd", "Close menu")} onClick={() => setMobileOpen(false)} />}
      <main className="main-content workspace-main">
        <header className="topbar"><button className="mobile-menu icon-button" onClick={() => setMobileOpen(true)} aria-label={t("Opna valmynd", "Open menu")}><Menu size={21} /></button><div className="breadcrumb"><button className="back-link" onClick={() => setLocation("/stofa")}><ArrowLeft size={14} />{t("Yfirlit", "Overview")}</button><span className="slash crumb-extra">/</span><strong className="crumb-extra">{project.name}</strong></div><div className="top-actions"><LangSwitch /><button type="button" className="top-action" onClick={() => setFeedbackOpen(true)} aria-label={t("Senda ábendingu", "Send feedback")}><MessageCircle size={17} /></button><div className="credits-mini" aria-label={t(`${credits.data ?? "—"} inneignir`, `${credits.data ?? "—"} credits`)}><Zap size={14} />{credits.data ?? "—"} <span>{t("inneignir", "credits")}</span></div></div></header>
        <section className="workspace-hero" aria-labelledby="workspace-title">
          <div className="hero-kicker"><StatusPill>{t("Uppkast tilbúið", "Draft ready")}</StatusPill><span className="kicker-line" /><span>{t(`Vistað ${projectDate}`, `Saved ${projectDate}`)}</span></div>
          <div className="workspace-heading"><div><h1 id="workspace-title">{project.name}</h1><p>{t("Frá hugmynd að skýru byggingarplani — eitt skref í einu.", "From idea to a clear build plan — one step at a time.")}</p></div><span className="draft-badge"><i />{t("Uppkast", "Draft")}</span></div>
        </section>
        <section className="workspace-grid">
          <article className="workspace-card brief-card">
            <div className="workspace-card-heading"><span className="card-icon"><Sparkles size={16} /></span><div><span className="eyebrow">{t("Hugmyndin þín", "Your idea")}</span><h2>{t("Þetta er uppkastið", "This is the draft")}</h2></div></div>
            <div className={`brief-prompt${briefOpen ? "" : " clamped"}`}>{project.prompt}</div>
            {project.prompt.length > 360 && <button type="button" className="brief-more" onClick={() => setBriefOpen(v => !v)} aria-expanded={briefOpen}>{briefOpen ? t("Sýna minna", "Show less") : t("Sýna allt", "Show more")}</button>}
            <div className="brief-meta"><span><Clock3 size={13} />{t("Vistuð sem uppkast", "Saved as draft")}</span><span><Zap size={13} />{t(`${BUILD_COST_CREDITS} inneignir notaðar`, `${BUILD_COST_CREDITS} credits used`)}</span></div>
          </article>
          <aside className="workspace-card next-card">
            <div className="workspace-card-heading"><span className="card-icon lime"><WandSparkles size={16} /></span><div><span className="eyebrow">{t("Næsta skref", "Next step")}</span><h2>{t("Gerðu hugmyndina raunverulega", "Turn the idea into something real")}</h2></div></div>
            <p>{t("Opnaðu smiðjuna: spjallaðu við Amplify, fylgstu með kóðanum verða til og breyttu honum sjálf/ur.", "Open the builder: chat with Amplify, watch the code come to life and edit it yourself.")}</p>
            <button className="build-btn full-width" onClick={() => setLocation(`/projects/${project.id}/smidja`)}>{t("Opna smiðju", "Open the builder")} <ArrowUpRight size={16} /></button>
            <button className="text-button" onClick={() => setLocation(`/projects/${project.id}/preview`)}>{t("Eldri forskoðun og síðusmiður", "Preview and page builder")} <ArrowUpRight size={14} /></button>
          </aside>
        </section>
        <section className="workspace-detail-grid">
          <article className="workspace-card suggestion-detail-card">
            <div className="suggestion-heading"><span><Sparkles size={15} />{t("Tillaga frá Smiðsgreind", "Suggestion from Amplify AI")}</span><small>{t("Staðfest af þjóni", "Confirmed by the server")}</small></div>
            <div className="suggestion-body">{project.suggestion || t("Engin tillaga fannst fyrir þetta verkefni.", "No suggestion found for this project.")}</div>
            <div className="suggestion-footer"><span><Check size={14} />{t("Tillagan er vistuð í Neon", "The suggestion is saved in Neon")}</span><button className="text-button" onClick={() => setLocation("/stofa")}>{t("Breyta lýsingu", "Edit description")} <ArrowUpRight size={14} /></button></div>
          </article>
          <article className="workspace-card steps-card">
            <div className="workspace-card-heading"><span className="card-icon"><Check size={16} /></span><div><span className="eyebrow">{t("Byggingarplan", "Build plan")}</span><h2>{t("Þrjú einföld skref", "Three simple steps")}</h2></div></div>
            <ol className="build-steps"><li className="complete"><span>1</span><div><strong>{t("Hugmynd vistuð", "Idea saved")}</strong><small>{t("Prompt og tillaga eru örugglega geymd.", "The prompt and suggestion are safely stored.")}</small></div><Check size={15} /></li><li className="complete"><span>2</span><div><strong>{t("Preview tilbúið", "Preview ready")}</strong><small>{t("Fyrsta gagnvirka útgáfan er komin upp.", "The first interactive version is live.")}</small></div><Check size={15} /></li><li><span>3</span><div><strong>{t("Fínstilla með lýsingu", "Refine with a description")}</strong><small>{t("Segðu Amplify hvað á að breytast næst.", "Tell Amplify what should change next.")}</small></div></li></ol>
          </article>
        </section>
        <section className="marketing-cta" aria-labelledby="marketing-cta-title">
          <div><span className="eyebrow">{t("Markaðsefni", "Marketing creatives")}</span><h2 id="marketing-cta-title">{t("Auglýsingar tilbúnar til birtingar.", "Ads ready to publish.")}</h2><p>{t("Íslenskur texti, myndir og öll helstu snið fyrir Instagram, Facebook, Google Display, vef og fréttabréf — í einni zip-skrá.", "Copy, images and all the key formats for Instagram, Facebook, Google Display, web and newsletters — in a single zip file.")}</p></div>
          <button type="button" className="build-btn" onClick={() => setLocation(`/projects/${project.id}/markadsefni`)}>{t("Opna markaðsstúdíó", "Open the marketing studio")} <ArrowUpRight size={16} /></button>
        </section>
        <section className="visual-kit-section" aria-labelledby="visual-kit-title">
          <div className="visual-kit-heading"><div><span className="eyebrow">Amplify Visual Kit</span><h2 id="visual-kit-title">{t("Sami myndheimur fyrir appið þitt.", "One consistent visual world for your app.")}</h2><p>{t("Veldu sjónræna stefnu núna. Myndagerðin kemur næst — alltaf með sama þema, litaspjaldi og myndskurði.", "Pick your visual direction now. Image generation comes next — always with the same theme, palette and crop.")}</p></div><span className="draft-badge"><i />{t("Fyrsta útgáfa", "First release")}</span></div>
          <div className="visual-kit-layout">
            <article className="workspace-card visual-kit-direction">
              <div className="visual-kit-direction-top"><span className="card-icon lime"><Image size={16} /></span><div><span className="eyebrow">{t("Stefnan sem er virk", "Active direction")}</span><h3>{visualKit?.themeId === "amplify-editorial" ? "Editorial Ink" : visualKit?.themeId === "amplify-ember" ? "Warm Ember" : "Amplify Nordic"}</h3></div></div>
              <p>{visualKit?.direction ?? t("Nordic editorial: rólegt ljós, skýr hierarchy og ein ríkjandi sjónræn áhersla.", "Nordic editorial: calm light, clear hierarchy and one dominant visual focus.")}</p>
              <div className="visual-palette" aria-label={t("Litaspjald Visual Kit", "Visual Kit palette")}>{(visualKit?.palette ?? ["#f4f6ef", "#273125", "#9fbe5c"]).map(color => <span key={color} style={{ backgroundColor: color }} title={color} />)}</div>
              <div className="visual-kit-meta"><span><Image size={13} />{t(`${visualKit?.assets.length ?? 0} myndir vistaðar`, `${visualKit?.assets.length ?? 0} images saved`)}</span><span>{t(`${VISUAL_ASSET_COST_CREDITS} inneignir / mynd`, `${VISUAL_ASSET_COST_CREDITS} credits / image`)}</span></div>
              {(visualKit?.assets.filter(asset => asset.kind !== "model").length ?? 0) > 0 && <div className="visual-asset-strip">{visualKit?.assets.filter(asset => asset.kind !== "model").slice(-3).map(asset => asset.src ? <img key={asset.id} src={asset.src} alt={asset.alt} /> : null)}</div>}
            </article>
            <div className="visual-template-rail" aria-label={t("Visual Kit sniðmát", "Visual Kit templates")}>{VISUAL_TEMPLATES.map(template => <button key={template.id} className={selectedTemplateId === template.id ? "visual-template selected" : "visual-template"} onClick={() => setSelectedTemplateId(template.id)}><span className="visual-template-index">0{VISUAL_TEMPLATES.indexOf(template) + 1}</span><span><strong>{template.label}</strong><small>{template.category}</small><em>{template.description}</em></span></button>)}</div>
          </div>
          {visibleAssets.length > 0 && <div className="visual-gallery" aria-labelledby="visual-gallery-title"><div className="visual-gallery-heading"><div><span className="eyebrow">Asset gallery</span><h3 id="visual-gallery-title">{t("Valin sjónræn kerfiseining", "Selected visual asset")}</h3></div><span>{t(`${visibleAssets.length} virk ${visibleAssets.length === 1 ? "mynd" : "myndir"}`, `${visibleAssets.length} active ${visibleAssets.length === 1 ? "image" : "images"}`)}</span></div><div className="visual-gallery-grid">{visibleAssets.map(asset => <button key={asset.id} className={selectedAsset?.id === asset.id ? "visual-gallery-card selected" : "visual-gallery-card"} onClick={() => setSelectedAssetId(asset.id)}><img src={asset.src} alt={asset.alt} /><span><strong>{asset.label}</strong><small>{visualRoleLabel(asset.role, lang)}</small></span></button>)}</div>{selectedAsset && <div className="visual-crop-panel"><div><span className="eyebrow">Crop contract</span><h4>{selectedAsset.label}</h4><p>{selectedAsset.variationBudget}</p></div><div className="crop-previews"><div><span><Monitor size={12} />Desktop</span><img src={selectedAsset.src} alt={`${selectedAsset.alt} desktop crop`} /></div><div><span><Smartphone size={12} />Mobile</span><img src={selectedAsset.src} alt={`${selectedAsset.alt} mobile crop`} /></div></div><button className="text-button danger" onClick={() => archiveVisual.mutate({ projectId, assetId: selectedAsset.id })} disabled={archiveVisual.isPending}><Archive size={14} /> {t("Fela úr gallery", "Hide from gallery")}</button></div>}</div>}
          <div className="visual-models" aria-labelledby="visual-models-title">
            <div className="visual-gallery-heading"><div><span className="eyebrow">{t("3D-líkön", "3D models")}</span><h3 id="visual-models-title">{t("Leikjalíkön (GLB)", "Game models (GLB)")}</h3></div><span>{t(`${modelAssets.length} skráð`, `${modelAssets.length} registered`)}</span></div>
            <p className="workspace-muted">{t("Líkön sem þú hleður upp birtast í leikjasmíðinni undir „3D-MÓDEL TIL ÞÁTTA“ — leikurinn hleður þeim inn með GLTFLoader og hreyfir klippur með createAnimator.", "Models you upload appear in the game builder under '3D MODELS FOR SCENES' — the game loads them with GLTFLoader and animates clips with createAnimator.")}</p>
            {modelAssets.length > 0 && <ul className="visual-model-list">{modelAssets.map(asset => <li key={asset.id}><Box size={14} /><strong>{asset.label}</strong><span className="visual-model-clips">{asset.clips?.length ? asset.clips.join(" · ") : t("engar hreyfikleppur", "no animation clips")}</span></li>)}</ul>}
            <label className={`build-btn visual-model-upload${modelUploading ? " disabled" : ""}`}>
              <input type="file" accept=".glb,model/gltf-binary" hidden disabled={modelUploading} onChange={event => { const file = event.target.files?.[0]; if (file) void uploadModel(file); event.target.value = ""; }} />
              <Box size={14} /> {modelUploading ? t("Hleð upp líkani…", "Uploading model…") : t("Hlaða upp GLB-líkani · ókeypis", "Upload a GLB model · free")}
            </label>
          </div>
          <div className="visual-kit-footer"><span><Sparkles size={14} />{selectedTemplate.label} · {selectedTemplate.crop.textSafe}</span><button className="build-btn" onClick={() => generateVisual.mutate({ projectId, templateId: selectedTemplate.id, requestId: crypto.randomUUID() })} disabled={generateVisual.isPending}>{generateVisual.isPending ? t("Býr til mynd…", "Generating image…") : t(`Búa til mynd · ${VISUAL_ASSET_COST_CREDITS} inneignir`, `Generate image · ${VISUAL_ASSET_COST_CREDITS} credits`)} <ArrowUpRight size={14} /></button></div>
        </section>
        <section className="workspace-ops-grid">
          <article className="workspace-card activity-card">
            <div className="workspace-card-heading"><span className="card-icon lime"><Clock3 size={16} /></span><div><span className="eyebrow">{t("Atvikaskrá", "Activity log")}</span><h2>{t("Virkni", "Activity")}</h2></div></div>
            {activity.isLoading && <p className="workspace-muted">{t("Sæki virkni…", "Loading activity…")}</p>}
            {activity.isError && <p className="workspace-muted">{t("Atvikaskráin er ekki aðgengileg eins og er.", "The activity log is not available right now.")}</p>}
            {!activity.isLoading && !activity.isError && activity.data?.length === 0 && <p className="workspace-muted">{t("Engin virkni enn.", "No activity yet.")}</p>}
            <div className="activity-list">{activity.data?.map(event => <div className="activity-item" key={event.id}><span className="activity-dot" /><div><strong>{eventLabel(event.eventType, lang)}</strong><small>{formatDateTime(event.createdAt, lang)}</small></div></div>)}</div>
          </article>
          <article className="workspace-card collaborators-card">
            <div className="workspace-card-heading"><span className="card-icon lime"><UserPlus size={16} /></span><div><span className="eyebrow">{t("Teymi", "Team")}</span><h2>{t("Samstarfsfólk", "Collaborators")}</h2></div></div>
            <p className="workspace-muted">{t("Eigandi, ritstjórar og lesendur halda aðgangi að sama verkefni án þess að deila lykli.", "Owners, editors and viewers share access to the same project without sharing a key.")}</p>
            <div className="member-list">
              {members.isLoading && <p className="workspace-muted">{t("Sæki samstarfsfólk…", "Loading collaborators…")}</p>}
              {members.data?.map(member => <div className="member-row" key={member.userOpenId}><div><strong>{member.name || member.email || member.userOpenId}</strong><small>{member.email || roleLabel(member.role)}</small></div><div className="member-actions"><span className={`member-role ${member.role}`}>{roleLabel(member.role)}</span>{isOwner && member.role !== "owner" && <><select value={member.role} onChange={event => updateMemberRole.mutate({ projectId, memberOpenId: member.userOpenId, role: event.target.value as "editor" | "viewer" })} disabled={updateMemberRole.isPending}><option value="viewer">{t("Lesandi", "Viewer")}</option><option value="editor">{t("Ritstjóri", "Editor")}</option></select><button className="icon-button" aria-label={t("Fjarlægja collaborator", "Remove collaborator")} onClick={() => removeMember.mutate({ projectId, memberOpenId: member.userOpenId })} disabled={removeMember.isPending}><X size={14} /></button></>}</div></div>)}
            </div>
            {isOwner && <form className="invite-form" onSubmit={event => { event.preventDefault(); if (inviteEmail.trim()) createInvite.mutate({ projectId, email: inviteEmail, role: inviteRole }); }}><div className="invite-fields"><input aria-label={t("Netfang samstarfsaðila", "Collaborator email")} type="email" placeholder={t("netfang@fyrirtaeki.is", "name@example.com")} value={inviteEmail} onChange={event => setInviteEmail(event.target.value)} required /><select aria-label={t("Hlutverk samstarfsaðila", "Collaborator role")} value={inviteRole} onChange={event => setInviteRole(event.target.value as "editor" | "viewer")}><option value="viewer">{t("Lesandi", "Viewer")}</option><option value="editor">{t("Ritstjóri", "Editor")}</option></select><button className="build-btn" type="submit" disabled={createInvite.isPending}><UserPlus size={14} /> {t("Bjóða", "Invite")}</button></div>{createInvite.error && <small className="form-error">{createInvite.error.message}</small>}</form>}
            {inviteToken && <div className="invite-token"><strong>{t("Boð tilbúið", "Invite ready")}</strong><span>{t("Límdu þennan token í invite-link eða sendu honum öruggt:", "Paste this token into an invite link or send it securely:")}</span><code>{inviteToken}</code><button className="text-button" onClick={() => void navigator.clipboard?.writeText(inviteToken)}>{t("Afrita token", "Copy token")}</button></div>}
            {isOwner && invites.data && invites.data.length > 0 && <div className="pending-invites"><span className="eyebrow">{t("Boð í bið", "Pending invites")}</span>{invites.data.map(invite => <div className="pending-invite-row" key={invite.id}><div><span>{invite.email}</span><small>{roleLabel(invite.role)} · {t(`rennur út ${formatDate(invite.expiresAt, lang)}`, `expires ${formatDate(invite.expiresAt, lang)}`)}</small></div><div className="pending-invite-actions"><button className="text-button" onClick={() => resendInvite.mutate({ projectId, inviteId: invite.id })} disabled={resendInvite.isPending}>{t("Senda aftur", "Resend")}</button><button className="text-button danger" onClick={() => revokeInvite.mutate({ projectId, inviteId: invite.id })} disabled={revokeInvite.isPending}>{t("Afturkalla", "Revoke")}</button></div></div>)}</div>}
            <form className="accept-invite-form" onSubmit={event => { event.preventDefault(); if (acceptToken.trim()) acceptInvite.mutate({ token: acceptToken.trim() }); }}><span className="eyebrow">{t("Ertu með boðskóða?", "Have an invite code?")}</span><div className="invite-fields"><input aria-label={t("Boðskóði", "Invite code")} placeholder={t("Límdu boðskóðann hér", "Paste the invite code here")} value={acceptToken} onChange={event => setAcceptToken(event.target.value)} /><button className="text-button" type="submit" disabled={acceptInvite.isPending}>{t("Samþykkja boð", "Accept invite")}</button></div>{acceptInvite.error && <small className="form-error">{acceptInvite.error.message}</small>}</form>
          </article>
          {auth.user.role === "admin" && <article className="workspace-card roles-card"><div className="workspace-card-heading"><span className="card-icon"><ShieldCheck size={16} /></span><div><span className="eyebrow">Admin</span><h2>{t("Aðgangsstýring", "Access control")}</h2></div></div><p className="workspace-muted">{t("Stjórnaðu hlutverki notenda án þess að breyta þínu eigin hlutverki.", "Manage user roles without changing your own role.")}</p><div className="role-list">{adminUsers.data?.map(user => <div className="role-row" key={user.openId}><div><strong>{user.name || user.email || user.openId}</strong><small>{user.role === "admin" ? t("Stjórnandi", "Admin") : t("Notandi", "User")}</small></div>{user.openId === auth.user?.openId ? <span className="role-self">{t("Þú", "You")}</span> : <button className="role-toggle" onClick={() => setRole.mutate({ targetOpenId: user.openId, role: user.role === "admin" ? "user" : "admin" })} disabled={setRole.isPending}>{user.role === "admin" ? t("Gera notanda", "Make user") : t("Gera stjórnanda", "Make admin")}</button>}</div>)}</div></article>}
          <article className="workspace-card neon-link-card"><div className="workspace-card-heading"><span className="card-icon lime"><Link2 size={16} /></span><div><span className="eyebrow">{t("Auðkenni", "Identity")}</span><h2>{t("Tengja Neon Auth", "Link Neon Auth")}</h2></div></div>{neonIdentity.data ? <div className="neon-linked-status"><strong><Check size={14} /> {t("Neon identity tengd", "Neon identity linked")}</strong><span>{neonIdentity.data.email || t("Email ekki gefið upp", "No email provided")} · {t(`síðast séð ${formatDateTime(neonIdentity.data.lastSeenAt, lang)}`, `last seen ${formatDateTime(neonIdentity.data.lastSeenAt, lang)}`)}</span><button className="text-button danger" type="button" onClick={() => { if (window.confirm(t("Aftengja Neon identity frá þessum Amplify account?", "Disconnect the Neon identity from this Amplify account?"))) unlinkNeon.mutate(); }} disabled={unlinkNeon.isPending}>{unlinkNeon.isPending ? t("Aftengir…", "Disconnecting…") : t("Aftengja Neon identity", "Disconnect Neon identity")}</button></div> : <p className="workspace-muted">{t("Skráðu þig inn í Neon Auth í sama browser session. Aðeins þá er Neon identity tengd við þennan Manus account.", "Sign in to Neon Auth in the same browser session. Only then is the Neon identity linked to this Amplify account.")}</p>}{!neonIdentity.data && neonAuthClient ? <form className="neon-link-form" onSubmit={handleNeonLink}><input aria-label={t("Neon Auth netfang", "Neon Auth email")} type="email" placeholder={t("netfang@fyrirtaeki.is", "name@example.com")} value={neonEmail} onChange={event => setNeonEmail(event.target.value)} required /><input aria-label={t("Neon Auth lykilorð", "Neon Auth password")} type="password" placeholder={t("Lykilorð", "Password")} minLength={8} value={neonPassword} onChange={event => setNeonPassword(event.target.value)} required /><div className="neon-link-actions"><button className="build-btn" type="submit" disabled={neonBusy}>{neonBusy ? t("Tengir…", "Linking…") : neonMode === "signin" ? t("Skrá inn og tengja", "Sign in and link") : t("Stofna og tengja", "Create and link")}</button><button className="text-button" type="button" onClick={() => setNeonMode(neonMode === "signin" ? "signup" : "signin")}>{neonMode === "signin" ? t("Nýr Neon-aðgangur", "New Neon account") : t("Er með aðgang", "I have an account")}</button></div></form> : !neonIdentity.data && <span className="workspace-muted">{t("VITE_NEON_AUTH_URL vantar í runtime.", "VITE_NEON_AUTH_URL is missing from the runtime.")}</span>}{neonNotice && <small className="form-error neon-notice">{neonNotice}</small>}</article>
        </section>
        {notice && <div className="workspace-notice"><Sparkles size={14} />{notice}</div>}
        <footer className="footer"><span>AMPLIFY / WORKSPACE</span><span>{t("Byggt fyrir íslenskar hugmyndir", "Built for ideas everywhere")}</span><button type="button" className="footer-link" onClick={() => setFeedbackOpen(true)}><MessageCircle size={14} /> {t("Senda ábendingu", "Send feedback")}</button></footer>
      </main>
      <FeedbackDialog open={feedbackOpen} onOpenChange={setFeedbackOpen} isAuthenticated={Boolean(auth.user)} projectId={project.id} />
    </div>
  );
}

function formatDateTime(value: Date | string, lang: DateLang) {
  return formatIsDateTime(value, lang);
}

const EVENT_LABELS: Record<string, { is: string; en: string }> = {
  "project.created": { is: "Verkefni stofnað", en: "Project created" },
  "project.version_created": { is: "Ný útgáfa búin til", en: "New version created" },
  "project.rollback": { is: "Útgáfa endurheimt", en: "Version restored" },
  "entity.created": { is: "Færsla stofnuð", en: "Record created" },
  "entity.updated": { is: "Færsla uppfærð", en: "Record updated" },
  "entity.deleted": { is: "Færslu eytt", en: "Record deleted" },
  "entity.bulk_deleted": { is: "Færslum eytt í hópi", en: "Records deleted in bulk" },
  "user.role_changed": { is: "Hlutverk notanda uppfært", en: "User role updated" },
};

const EVENT_FALLBACK: { is: string; en: string } = { is: "Activity skráð", en: "Activity recorded" };

function eventLabel(eventType: string, lang: DateLang) {
  return EVENT_LABELS[eventType] ? EVENT_LABELS[eventType][lang] : EVENT_FALLBACK[lang];
}

const VISUAL_ROLE_LABELS: Record<string, { is: string; en: string }> = {
  hero: { is: "Hero", en: "Hero" },
  product: { is: "Vara", en: "Product" },
  brand: { is: "Vörumerki", en: "Brand" },
  social: { is: "Social", en: "Social" },
  background: { is: "Bakgrunnur", en: "Background" },
  icon: { is: "Tákn", en: "Icon" },
};

function visualRoleLabel(role: string, lang: DateLang) {
  return VISUAL_ROLE_LABELS[role] ? VISUAL_ROLE_LABELS[role][lang] : role;
}
