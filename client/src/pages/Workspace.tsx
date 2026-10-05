import { useMemo, useState } from "react";
import {
  ArrowLeft,
  ArrowUpRight,
  Check,
  CircleHelp,
  Clock3,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageCircle,
  Sparkles,
  WandSparkles,
  X,
  Zap,
} from "lucide-react";
import { useLocation, useParams } from "wouter";
import { useAuth } from "@/_core/hooks/useAuth";
import { trpc } from "@/lib/trpc";

function formatDate(value: Date | string | null) {
  if (!value) return "—";
  return new Intl.DateTimeFormat("is-IS", { day: "numeric", month: "long", year: "numeric" }).format(new Date(value));
}

function StatusPill({ children }: { children: React.ReactNode }) {
  return <span className="status-pill"><i />{children}</span>;
}

export default function Workspace() {
  const { id } = useParams<{ id: string }>();
  const [, setLocation] = useLocation();
  const auth = useAuth({ redirectOnUnauthenticated: true });
  const [mobileOpen, setMobileOpen] = useState(false);
  const [notice, setNotice] = useState("");
  const projectId = Number(id);
  const projectQuery = trpc.projects.byId.useQuery(
    { id: projectId },
    { enabled: Number.isInteger(projectId) && projectId > 0, retry: false },
  );
  const credits = trpc.credits.balance.useQuery(undefined, { retry: false });

  const project = projectQuery.data;
  const projectDate = useMemo(() => formatDate(project?.createdAt ?? null), [project?.createdAt]);

  if (auth.loading || projectQuery.isLoading) {
    return <div className="workspace-loading"><div className="loading-orbit" /><span>Sæki verkefnið úr Neon…</span></div>;
  }

  if (!auth.user) return null;

  if (!project || projectQuery.isError) {
    return (
      <div className="workspace-error">
        <StatusPill>Verkefni fannst ekki</StatusPill>
        <h1>Þetta verkefni er ekki aðgengilegt.</h1>
        <p>Það gæti hafa verið fjarlægt eða þú ert ekki með aðgang að því.</p>
        <button className="build-btn" onClick={() => setLocation("/")}><ArrowLeft size={16} />Til baka í yfirlit</button>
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
          <button className="icon-button mobile-close" onClick={() => setMobileOpen(false)} aria-label="Loka valmynd"><X size={18} /></button>
        </div>
        <div className="workspace-switcher"><div className="workspace-avatar">A</div><div><span>Vinnustofan mín</span><strong>Amplify / demo</strong></div></div>
        <nav className="side-nav" aria-label="Aðalvalmynd">
          <span className="nav-label">Vinnusvæði</span>
          <button className="nav-link" onClick={() => setLocation("/")}><LayoutDashboard size={16} />Yfirlit</button>
          <button className="nav-link active"><WandSparkles size={16} />Workspace<span className="nav-dot" /></button>
          <button className="nav-link" onClick={() => setNotice("Templates koma í næsta áfanga.")}><Sparkles size={16} />Templates</button>
          <span className="nav-label lower">Vettvangur</span>
          <button className="nav-link" onClick={() => setNotice("Innsýn verður tengd við raunveruleg notkunargögn.")}><Clock3 size={16} />Innsýn</button>
          <button className="nav-link" onClick={() => setNotice("Inneignasaga verður sýnileg hér í næsta áfanga.")}><Zap size={16} />Inneignir</button>
        </nav>
        <div className="side-bottom"><div className="help-card"><CircleHelp size={16} /><div><strong>Þarftu aðstoð?</strong><span>Við hjálpum þér af stað.</span></div></div><button className="profile profile-button" onClick={() => auth.logout()}><div className="profile-avatar">{auth.user.name?.slice(0, 2).toUpperCase() || "A"}</div><div><strong>{auth.user.name || "Amplify notandi"}</strong><span>Skrá út</span></div><LogOut size={14} /></button></div>
      </aside>
      {mobileOpen && <button className="scrim" aria-label="Loka valmynd" onClick={() => setMobileOpen(false)} />}
      <main className="main-content workspace-main">
        <header className="topbar"><button className="mobile-menu icon-button" onClick={() => setMobileOpen(true)} aria-label="Opna valmynd"><Menu size={21} /></button><div className="breadcrumb"><button className="back-link" onClick={() => setLocation("/")}><ArrowLeft size={14} />Yfirlit</button><span className="slash">/</span><strong>{project.name}</strong></div><div className="top-actions"><div className="credits-mini"><Zap size={14} />{credits.data ?? "—"} <span>inneignir</span></div></div></header>
        <section className="workspace-hero" aria-labelledby="workspace-title">
          <div className="hero-kicker"><StatusPill>Uppkast tilbúið</StatusPill><span className="kicker-line" /><span>Vistað {projectDate}</span></div>
          <div className="workspace-heading"><div><h1 id="workspace-title">{project.name}</h1><p>Frá hugmynd að skýru byggingarplani — eitt skref í einu.</p></div><span className="draft-badge"><i />Draft</span></div>
        </section>
        <section className="workspace-grid">
          <article className="workspace-card brief-card">
            <div className="workspace-card-heading"><span className="card-icon"><Sparkles size={16} /></span><div><span className="eyebrow">Hugmyndin þín</span><h2>Þetta er uppkastið</h2></div></div>
            <div className="brief-prompt">{project.prompt}</div>
            <div className="brief-meta"><span><Clock3 size={13} />Vistuð sem uppkast</span><span><Zap size={13} />{6} inneignir notaðar</span></div>
          </article>
          <aside className="workspace-card next-card">
            <div className="workspace-card-heading"><span className="card-icon lime"><WandSparkles size={16} /></span><div><span className="eyebrow">Næsta skref</span><h2>Gerðu hugmyndina raunverulega</h2></div></div>
            <p>Farðu yfir tillöguna, veldu fyrsta skjáinn og byrjaðu svo að byggja með Amplify.</p>
            <button className="build-btn full-width" onClick={() => setLocation(`/projects/${project.id}/preview`)}>Samþykkja og byrja <ArrowUpRight size={16} /></button>
          </aside>
        </section>
        <section className="workspace-detail-grid">
          <article className="workspace-card suggestion-detail-card">
            <div className="suggestion-heading"><span><Sparkles size={15} />Tillaga frá Smiðsgreind</span><small>Server-staðfest</small></div>
            <div className="suggestion-body">{project.suggestion || "Engin tillaga fannst fyrir þetta verkefni."}</div>
            <div className="suggestion-footer"><span><Check size={14} />Tillagan er vistuð í Neon</span><button className="text-button" onClick={() => setLocation("/")}>Breyta prompt <ArrowUpRight size={14} /></button></div>
          </article>
          <article className="workspace-card steps-card">
            <div className="workspace-card-heading"><span className="card-icon"><Check size={16} /></span><div><span className="eyebrow">Byggingarplan</span><h2>Þrjú einföld skref</h2></div></div>
            <ol className="build-steps"><li className="complete"><span>1</span><div><strong>Hugmynd vistuð</strong><small>Prompt og tillaga eru örugglega geymd.</small></div><Check size={15} /></li><li className="complete"><span>2</span><div><strong>Preview tilbúið</strong><small>Fyrsta gagnvirka útgáfan er komin upp.</small></div><Check size={15} /></li><li><span>3</span><div><strong>Fínstilla með prompti</strong><small>Segðu Amplify hvað á að breytast næst.</small></div></li></ol>
          </article>
        </section>
        {notice && <div className="workspace-notice"><Sparkles size={14} />{notice}</div>}
        <footer className="footer"><span>AMPLIFY / WORKSPACE</span><span>Byggt fyrir íslenskar hugmyndir</span><span><MessageCircle size={14} /> Fáðu aðstoð</span></footer>
      </main>
    </div>
  );
}
