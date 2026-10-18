import { ArrowUpRight, BarChart3, Box, Command, CreditCard, LayoutTemplate, Plug, LogIn, MessageCircle, X } from "lucide-react";
import { Link } from "wouter";
import { LangSwitch, useT } from "@/lib/i18n";
import { initials } from "./homeData";

type HomeSidebarProps = {
  open: boolean;
  onClose: () => void;
  isAuthenticated: boolean;
  userName?: string | null;
  projectCount?: number;
  creditBalance?: number;
  isAdmin?: boolean;
  onLogin: () => void;
  onFeedback: () => void;
};

export function HomeSidebar({ open, onClose, isAuthenticated, userName, projectCount, creditBalance, isAdmin = false, onLogin, onFeedback }: HomeSidebarProps) {
  const t = useT();
  return (
    <aside className={open ? "sidebar open" : "sidebar"} aria-label={t("Hliðarvalmynd", "Sidebar")}>
      <div className="brand-row">
        <div className="brand-mark" aria-hidden="true"><span /><span /><span /></div>
        <span className="brand-name">AMPLIFY</span>
        <button className="icon-button mobile-close" onClick={onClose} aria-label={t("Loka valmynd", "Close menu")}><X size={18} /></button>
      </div>

      <div className="workspace-switcher">
        <div className="workspace-avatar" aria-hidden="true">A</div>
        <div><span>{t("Vinnustofan mín", "My studio")}</span><strong>Amplify / beta</strong></div>
      </div>

      <nav className="side-nav" aria-label={t("Aðalvalmynd", "Main menu")}>
        <span className="nav-label">{t("Vinnusvæði", "Workspace")}</span>
        <a className="nav-link active" href="#heim" aria-current="page" onClick={onClose}><Command size={16} />{t("Yfirlit", "Overview")}</a>
        <a className="nav-link" href="#verkefni" onClick={onClose}><Box size={16} />{t("Verkefni", "Projects")}<span className="nav-count">{isAuthenticated ? projectCount ?? "—" : "—"}</span></a>
        <a className="nav-link" href="#templates" onClick={onClose}><LayoutTemplate size={16} />{t("Sniðmát", "Templates")}</a>
        <span className="nav-label lower">{t("Vettvangur", "Platform")}</span>
        <Link className="nav-link" href="/inneign" onClick={onClose} aria-label={isAuthenticated ? t(`Inneignir: ${creditBalance ?? "hleð"} — kaupa meira`, `Credits: ${creditBalance ?? "loading"} — buy more`) : t("Inneignir og verð", "Credits and pricing")}>
          <CreditCard size={16} />{t("Inneignir", "Credits")}<span className="nav-count">{isAuthenticated ? creditBalance ?? "—" : "—"}</span>
        </Link>
        <Link className="nav-link" href="/tengingar" onClick={onClose}><Plug size={16} />{t("Tengingar · MCP", "Connections · MCP")}</Link>
        <Link className="nav-link" href="/greidslur" onClick={onClose}><CreditCard size={16} />{t("Greiðslur", "Payments")}</Link>
        <Link className="nav-link" href="/white-label" onClick={onClose}><Plug size={16} />White-label</Link>
        {isAdmin && (
          <Link className="nav-link" href="/kostnadur" onClick={onClose}><BarChart3 size={16} />{t("Kostnaður og framlegð", "Costs and margins")}</Link>
        )}
        <button type="button" className="nav-link nav-button" onClick={() => { onClose(); onFeedback(); }}><MessageCircle size={16} />{t("Senda ábendingu", "Send feedback")}</button>
      </nav>

      <div className="side-bottom">
        <LangSwitch className="sidebar-lang" />
        <button type="button" className="help-card help-button" onClick={() => { onClose(); onFeedback(); }}>
          <MessageCircle size={16} />
          <div><strong>{t("Beta-aðstoð", "Beta support")}</strong><span>{t("Lentirðu í vanda? Láttu okkur vita.", "Running into trouble? Let us know.")}</span></div>
          <ArrowUpRight size={14} />
        </button>
        {isAuthenticated ? (
          <div className="profile">
            <div className="profile-avatar" aria-hidden="true">{initials(userName)}</div>
            <div><strong>{userName || t("Amplify notandi", "Amplify user")}</strong><span>{t("Beta-aðgangur", "Beta access")}</span></div>
          </div>
        ) : (
          <button type="button" className="profile profile-button" onClick={onLogin}>
            <div className="profile-avatar" aria-hidden="true"><LogIn size={13} /></div>
            <div><strong>{t("Skrá inn", "Sign in")}</strong><span>{t("Með Manus-aðgangi", "With a Manus account")}</span></div>
          </button>
        )}
      </div>
    </aside>
  );
}
