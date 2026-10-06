import { useEffect, useMemo, useState } from "react";
import {
  ArrowUpRight,
  BarChart3,
  Bell,
  Box,
  Check,
  ChevronDown,
  CircleHelp,
  Command,
  CreditCard,
  LayoutTemplate,
  Menu,
  MessageCircle,
  Plus,
  Settings2,
  Sparkles,
  SquareArrowOutUpRight,
  WandSparkles,
  X,
  Zap,
} from "lucide-react";
import { useLocation } from "wouter";
import { trpc } from "@/lib/trpc";

type Template = {
  name: string;
  type: string;
  tag: string;
  description: string;
  accent: string;
  icon: string;
};

const templates: Template[] = [
  { name: "Náttúra", type: "Vefsíður", tag: "Ritstjórn", description: "Vefur sem gefur vörumerkinu andrými.", accent: "moss", icon: "✦" },
  { name: "Flæði", type: "Innri kerfi", tag: "Vinnusvæði", description: "Skýr yfirsýn yfir verkefni og teymi.", accent: "blue", icon: "↗" },
  { name: "Hringurinn", type: "Bókun", tag: "Þjónusta", description: "Bókaðu tíma án þess að elta fólk.", accent: "sand", icon: "○" },
  { name: "Lína", type: "Vefsíður", tag: "Áskrift", description: "Hrein lendingarsíða fyrir næsta skref.", accent: "plum", icon: "⌁" },
  { name: "Kjarni", type: "Innri kerfi", tag: "Gögn", description: "Gögnin þín, á einum stað.", accent: "copper", icon: "▦" },
];

const prompts = [
  "Bókunarkerfi fyrir jógastúdíó",
  "Vefsíða fyrir íslenska arkitektastofu",
  "Einfalt CRM fyrir þjónustufyrirtæki",
];

function formatProjectDate(value: Date | string | null) {
  if (!value) return "Nýtt";
  return new Intl.DateTimeFormat("is-IS", { day: "numeric", month: "short" }).format(new Date(value));
}

function StatusPill({ children }: { children: React.ReactNode }) {
  return <span className="status-pill"><i />{children}</span>;
}

export default function Home() {
  const [, setLocation] = useLocation();
  const [prompt, setPrompt] = useState("");
  const [filter, setFilter] = useState("Allt");
  const [mobileOpen, setMobileOpen] = useState(false);
  const [notice, setNotice] = useState("");
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const currentUser = trpc.auth.me.useQuery(undefined, { retry: false });
  const credits = trpc.credits.balance.useQuery(undefined, { retry: false });
  const recentProjects = trpc.projects.list.useQuery(undefined, { retry: false });
  const aiSuggestion = trpc.ai.suggest.useMutation({
    onSuccess: () => {
      setNotice("Tillagan er tilbúin — skoðaðu hana hér fyrir neðan.");
    },
    onError: (error) => {
      if (error.data?.code === "UNAUTHORIZED") {
        setNotice("Skráðu þig inn til að nota AI-byggjarann.");
        return;
      }
      setNotice(error.data?.code === "TOO_MANY_REQUESTS" ? error.message : "Ekki tókst að móta tillöguna. Prófaðu aftur.");
    },
  });
  const createDraft = trpc.projects.createDraft.useMutation({
    onSuccess: (project) => {
      setLocation(`/projects/${project.id}`);
    },
    onError: (error) => setNotice(error.data?.code === "PRECONDITION_FAILED" ? error.message : "Ekki tókst að vista tillöguna. Prófaðu aftur."),
  });

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === "Escape") setMobileOpen(false); };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const filteredTemplates = useMemo(
    () => filter === "Allt" ? templates : templates.filter((template) => template.type === filter),
    [filter],
  );

  const runBuild = (mode: "build" | "preview") => {
    if (!prompt.trim()) {
      setNotice("Byrjaðu á að lýsa hugmyndinni þinni.");
      return;
    }
    if (mode === "preview") {
      setNotice("Forskoðun tilbúin — þú getur byrjað að fikta.");
      return;
    }
    if (aiSuggestion.isPending) return;
    setRequestId(crypto.randomUUID());
    setNotice("Amplify er að móta fyrsta uppkastið…");
    aiSuggestion.mutate({ prompt: prompt.trim() });
  };

  const saveSuggestion = () => {
    const suggestion = aiSuggestion.data?.suggestion;
    const suggestionToken = aiSuggestion.data?.suggestionToken;
    if (!suggestion || !suggestionToken || createDraft.isPending || createDraft.isSuccess) return;
    createDraft.mutate({ prompt: prompt.trim(), suggestion, suggestionToken, idempotencyKey: requestId, designPlan: aiSuggestion.data?.designPlan });
  };

  return (
    <div className="app-shell">
      <div className="ambient ambient-one" />
      <div className="ambient ambient-two" />
      <aside className={mobileOpen ? "sidebar open" : "sidebar"}>
        <div className="brand-row">
          <div className="brand-mark" aria-hidden="true"><span /><span /><span /></div>
          <span className="brand-name">AMPLIFY</span>
          <button className="icon-button mobile-close" onClick={() => setMobileOpen(false)} aria-label="Loka valmynd"><X size={18} /></button>
        </div>
        <div className="workspace-switcher"><div className="workspace-avatar">A</div><div><span>Vinnustofan mín</span><strong>Amplify / demo</strong></div><ChevronDown size={14} /></div>
        <nav className="side-nav" aria-label="Aðalvalmynd">
          <span className="nav-label">Vinnusvæði</span>
          <a className="nav-link active" href="#heim"><Command size={16} />Yfirlit<span className="nav-shortcut">⌘ 1</span></a>
          <a className="nav-link" href="#verkefni"><Box size={16} />Verkefni<span className="nav-count">{recentProjects.data?.length ?? "—"}</span></a>
          <a className="nav-link" href="#templates"><LayoutTemplate size={16} />Sniðmát</a>
          <a className="nav-link" href="#verkefni"><BarChart3 size={16} />Innsýn</a>
          <span className="nav-label lower">Vettvangur</span>
          <a className="nav-link" href="#verkefni"><CreditCard size={16} />Inneignir<span className="nav-dot" /></a>
          <a className="nav-link" href="#heim"><Settings2 size={16} />Stillingar</a>
        </nav>
        <div className="side-bottom"><div className="help-card"><CircleHelp size={16} /><div><strong>Þarftu aðstoð?</strong><span>Við hjálpum þér af stað.</span></div><ArrowUpRight size={14} /></div><div className="profile"><div className="profile-avatar">{(currentUser.data?.name ?? "A").slice(0, 2).toUpperCase()}</div><div><strong>{currentUser.data?.name ?? "Amplify notandi"}</strong><span>Viðskiptaáætlun</span></div><ChevronDown size={14} /></div></div>
      </aside>
      {mobileOpen && <button className="scrim" aria-label="Loka valmynd" onClick={() => setMobileOpen(false)} />}
      <main className="main-content" id="heim">
        <header className="topbar"><button className="mobile-menu icon-button" onClick={() => setMobileOpen(true)} aria-label="Opna valmynd"><Menu size={21} /></button><div className="breadcrumb"><span>Yfirlit</span><span className="slash">/</span><strong>Nýtt verkefni</strong></div><div className="top-actions"><button className="top-action" aria-label="Tilkynningar"><Bell size={17} /><i /></button><div className="credits-mini"><Zap size={14} />{credits.data ?? "—"} <span>inneignir</span></div></div></header>
        <section className="hero" aria-labelledby="hero-title">
          <div className="hero-kicker"><StatusPill>AI byggjarinn er tilbúinn</StatusPill><span className="kicker-line" /><span>{new Intl.DateTimeFormat("is-IS", { day: "numeric", month: "long", year: "numeric" }).format(new Date())}</span></div>
          <h1 id="hero-title">Byggðu eitthvað<br /><em>sem skiptir máli.</em></h1>
          <p className="hero-lede">Lýstu hugmyndinni þinni á íslensku. Amplify breytir henni í fallegt, nothæft app — með þér í hverju skrefi.</p>
          <div className="composer-wrap"><div className={aiSuggestion.isPending ? "composer building" : "composer"} aria-busy={aiSuggestion.isPending}><div className="composer-top"><span className="composer-label"><WandSparkles size={15} />Segðu Amplify hvað þú vilt byggja</span><span className="model-badge">Smiðsgreind <span>β</span></span></div><textarea value={prompt} maxLength={2000} onChange={(event) => { setPrompt(event.target.value); if (createDraft.isSuccess) createDraft.reset(); }} placeholder="Til dæmis: Búðu til bókunarkerfi fyrir litla snyrtistofu…" rows={3} aria-label="Lýstu appinu þínu" /><div className="composer-bottom"><div className="prompt-chips">{prompts.map((item) => <button key={item} onClick={() => { setPrompt(item); setNotice(""); createDraft.reset(); }}>{item}</button>)}</div><div className="composer-actions"><span className="credit-estimate"><Zap size={13} />~ 6 inneignir</span><button className="preview-btn" disabled title="Forskoðun verður virk í næsta áfanga"><SquareArrowOutUpRight size={15} />Forskoðun síðar</button><button className="build-btn" onClick={() => runBuild("build")} disabled={aiSuggestion.isPending}>{aiSuggestion.isPending ? "Mótar…" : <>Byggja <ArrowUpRight size={16} /></>}</button></div></div></div>{notice && <div className={notice.includes("Byrjaðu") || notice.includes("Ekki") || notice.includes("ekki") ? "composer-notice warning" : "composer-notice"} role="status" aria-live="polite"><Sparkles size={14} />{notice}</div>}{aiSuggestion.data?.suggestion && <div className="suggestion-card"><div className="suggestion-heading"><span><Sparkles size={15} />Tillaga frá Smiðsgreind</span><small>{createDraft.isSuccess ? "Vistuð í Neon" : "Fyrsta útgáfa"}</small></div><div className="suggestion-body">{aiSuggestion.data.suggestion}</div>{aiSuggestion.data.designPlan && <div className="planner-summary"><span className="planner-kicker">UX skipuleggjari</span><strong>{aiSuggestion.data.designPlan.themeId === "amplify-ember" ? "Hlýr glóð" : aiSuggestion.data.designPlan.themeId === "amplify-editorial" ? "Ritstjórnarblek" : "Amplify Norðurljós"}</strong><span>{aiSuggestion.data.designPlan.components.length} staðlaðir íhlutir · {aiSuggestion.data.designPlan.locale === "is-IS" ? "íslenskt viðmót" : "íslenskt viðmót"}</span></div>}<button className="suggestion-cta" onClick={saveSuggestion} disabled={createDraft.isPending || createDraft.isSuccess}>{createDraft.isPending ? "Vista…" : createDraft.isSuccess ? "Opna workspace…" : <>Nota þessa tillögu <ArrowUpRight size={15} /></>}</button></div>}</div>
        </section>
        <section className="projects-section" id="verkefni"><div className="section-heading"><div><span className="eyebrow">Nýlegt</span><h2>Verkefnin þín</h2></div><a href="#verkefni">Sjá öll verkefni <ArrowUpRight size={15} /></a></div><div className="project-grid">{recentProjects.data?.slice(0, 2).map((project, index) => <ProjectCard key={project.id} name={project.name} subtitle={project.prompt} time={formatProjectDate(project.updatedAt)} art={index % 2 === 0 ? "ring" : "north"} onOpen={() => setLocation(`/projects/${project.id}`)} />)}{!recentProjects.isLoading && !recentProjects.error && recentProjects.data?.length === 0 && <div className="empty-projects"><Check size={17} /><strong>Fyrsta verkefnið þitt bíður</strong><span>Byrjaðu með hugmyndinni hér að ofan.</span></div>}<button className="new-project" onClick={() => document.querySelector("textarea")?.focus()}><span><Plus size={19} /></span><strong>Nýtt verkefni</strong><small>Byrjaðu með hugmynd</small></button></div></section>
        <section className="templates-section" id="templates"><div className="section-heading"><div><span className="eyebrow">Byrjaðu hér</span><h2>Veldu þinn grunn</h2></div><div className="filter-tabs">{["Allt", "Vefsíður", "Innri kerfi", "Bókun"].map((item) => <button key={item} className={filter === item ? "selected" : ""} aria-pressed={filter === item} onClick={() => setFilter(item)}>{item}</button>)}</div></div><div className="template-grid">{filteredTemplates.map((template) => <TemplateCard key={template.name} template={template} onUse={() => { setPrompt(template.description); setNotice(`${template.name} grunnurinn er kominn í composer.`); document.querySelector("textarea")?.scrollIntoView({ behavior: "smooth", block: "center" }); }} />)}</div></section>
        <footer className="footer"><span>AMPLIFY / 01</span><span>Byggt fyrir íslenskar hugmyndir</span><span><MessageCircle size={14} /> Fáðu aðstoð</span></footer>
      </main>
    </div>
  );
}

function ProjectCard({ name, subtitle, time, art, onOpen }: { name: string; subtitle: string; time: string; art: string; onOpen: () => void }) {
  return <article className="project-card" onClick={onOpen} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") onOpen(); }} role="button" tabIndex={0} aria-label={`Opna ${name}`}><div className={`project-art ${art}`}><span className="art-orbit" /><span className="art-type">{art === "ring" ? "VERKEFNI / 01" : "VERKEFNI / 02"}</span><ArrowUpRight className="art-arrow" size={18} /></div><div className="project-meta"><div><strong>{name}</strong><span>{subtitle}</span></div><small>{time}</small></div></article>;
}

function TemplateCard({ template, onUse }: { template: Template; onUse: () => void }) {
  return <article className="template-card"><div className={`template-art ${template.accent}`}><span className="template-icon">{template.icon}</span><span className="template-tag">{template.tag}</span><div className="fake-lines"><i /><i /><i /></div></div><div className="template-meta"><div><strong>{template.name}</strong><span>{template.type}</span></div><button onClick={onUse} aria-label={`Nota ${template.name} grunn`}><Plus size={17} /></button></div></article>;
}
