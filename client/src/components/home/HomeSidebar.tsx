import { ArrowUpRight, BarChart3, Box, Command, CreditCard, LayoutTemplate, Plug, LogIn, MessageCircle, X } from "lucide-react";
import { Link } from "wouter";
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
  return (
    <aside className={open ? "sidebar open" : "sidebar"} aria-label="Hliðarvalmynd">
      <div className="brand-row">
        <div className="brand-mark" aria-hidden="true"><span /><span /><span /></div>
        <span className="brand-name">AMPLIFY</span>
        <button className="icon-button mobile-close" onClick={onClose} aria-label="Loka valmynd"><X size={18} /></button>
      </div>

      <div className="workspace-switcher">
        <div className="workspace-avatar" aria-hidden="true">A</div>
        <div><span>Vinnustofan mín</span><strong>Amplify / beta</strong></div>
      </div>

      <nav className="side-nav" aria-label="Aðalvalmynd">
        <span className="nav-label">Vinnusvæði</span>
        <a className="nav-link active" href="#heim" aria-current="page" onClick={onClose}><Command size={16} />Yfirlit</a>
        <a className="nav-link" href="#verkefni" onClick={onClose}><Box size={16} />Verkefni<span className="nav-count">{isAuthenticated ? projectCount ?? "—" : "—"}</span></a>
        <a className="nav-link" href="#templates" onClick={onClose}><LayoutTemplate size={16} />Sniðmát</a>
        <span className="nav-label lower">Vettvangur</span>
        <Link className="nav-link" href="/inneign" onClick={onClose} aria-label={isAuthenticated ? `Inneignir: ${creditBalance ?? "hleð"} — kaupa meira` : "Inneignir og verð"}>
          <CreditCard size={16} />Inneignir<span className="nav-count">{isAuthenticated ? creditBalance ?? "—" : "—"}</span>
        </Link>
        <Link className="nav-link" href="/tengingar" onClick={onClose}><Plug size={16} />Tengingar · MCP</Link>
        <Link className="nav-link" href="/greidslur" onClick={onClose}><CreditCard size={16} />Greiðslur</Link>
        <Link className="nav-link" href="/white-label" onClick={onClose}><Plug size={16} />White-label</Link>
        {isAdmin && (
          <Link className="nav-link" href="/kostnadur" onClick={onClose}><BarChart3 size={16} />Kostnaður og framlegð</Link>
        )}
        <button type="button" className="nav-link nav-button" onClick={() => { onClose(); onFeedback(); }}><MessageCircle size={16} />Senda ábendingu</button>
      </nav>

      <div className="side-bottom">
        <button type="button" className="help-card help-button" onClick={() => { onClose(); onFeedback(); }}>
          <MessageCircle size={16} />
          <div><strong>Beta-aðstoð</strong><span>Lentirðu í vanda? Láttu okkur vita.</span></div>
          <ArrowUpRight size={14} />
        </button>
        {isAuthenticated ? (
          <div className="profile">
            <div className="profile-avatar" aria-hidden="true">{initials(userName)}</div>
            <div><strong>{userName || "Amplify notandi"}</strong><span>Beta-aðgangur</span></div>
          </div>
        ) : (
          <button type="button" className="profile profile-button" onClick={onLogin}>
            <div className="profile-avatar" aria-hidden="true"><LogIn size={13} /></div>
            <div><strong>Skrá inn</strong><span>Með Manus-aðgangi</span></div>
          </button>
        )}
      </div>
    </aside>
  );
}
