import { useState } from "react";
import { ArrowUpRight, Check, LogIn, Plus } from "lucide-react";
import { useLang, useT } from "@/lib/i18n";
import { formatProjectDate } from "./homeData";

type ProjectSummary = { id: number; name: string; prompt: string; updatedAt: Date | string | null };

type ProjectsSectionProps = {
  isAuthenticated: boolean;
  isLoading: boolean;
  hasError: boolean;
  projects: ProjectSummary[];
  onOpen: (projectId: number) => void;
  onNewProject: () => void;
  onLogin: () => void;
};

const PREVIEW_COUNT = 2;

export function ProjectsSection({ isAuthenticated, isLoading, hasError, projects, onOpen, onNewProject, onLogin }: ProjectsSectionProps) {
  const t = useT();
  const { lang } = useLang();
  const [showAll, setShowAll] = useState(false);
  const visible = showAll ? projects : projects.slice(0, PREVIEW_COUNT);
  const canExpand = projects.length > PREVIEW_COUNT;

  return (
    <section className="projects-section" id="verkefni" aria-labelledby="projects-title">
      <div className="section-heading">
        <div><span className="eyebrow">{t("Nýlegt", "Recent")}</span><h2 id="projects-title">{t("Verkefnin þín", "Your projects")}</h2></div>
        {canExpand && (
          <button type="button" className="section-link" onClick={() => setShowAll(value => !value)} aria-expanded={showAll}>
            {showAll ? t("Sýna færri", "Show fewer") : t(`Sjá öll verkefni (${projects.length})`, `See all projects (${projects.length})`)} <ArrowUpRight size={15} />
          </button>
        )}
      </div>
      <div className={showAll ? "project-grid expanded" : "project-grid"}>
        {!isAuthenticated ? (
          <button type="button" className="empty-projects empty-login" onClick={onLogin}>
            <LogIn size={17} />
            <strong>{t("Skráðu þig inn til að sjá verkefnin þín", "Sign in to see your projects")}</strong>
            <span>{t("Verkefni, útgáfur og inneignir eru vistuð á þínum aðgangi.", "Projects, versions and build credits are saved to your account.")}</span>
          </button>
        ) : (
          <>
            {visible.map((project, index) => (
              <ProjectCard
                key={project.id}
                index={index}
                name={project.name}
                subtitle={project.prompt}
                time={formatProjectDate(project.updatedAt, lang)}
                onOpen={() => onOpen(project.id)}
              />
            ))}
            {!isLoading && !hasError && projects.length === 0 && (
              <div className="empty-projects"><Check size={17} /><strong>{t("Fyrsta verkefnið þitt bíður", "Your first project is waiting")}</strong><span>{t("Byrjaðu með hugmyndinni hér að ofan.", "Start with the idea above.")}</span></div>
            )}
            {hasError && (
              <div className="empty-projects"><strong>{t("Ekki tókst að sækja verkefnin", "Couldn't load your projects")}</strong><span>{t("Endurhlaðið síðunni eftir smástund.", "Reload the page in a moment.")}</span></div>
            )}
          </>
        )}
        <button type="button" className="new-project" onClick={onNewProject}>
          <span><Plus size={19} /></span><strong>{t("Nýtt verkefni", "New project")}</strong><small>{t("Byrjaðu með hugmynd", "Start with an idea")}</small>
        </button>
      </div>
    </section>
  );
}

function ProjectCard({ index, name, subtitle, time, onOpen }: { index: number; name: string; subtitle: string; time: string; onOpen: () => void }) {
  const t = useT();
  const art = index % 2 === 0 ? "ring" : "north";
  return (
    <button type="button" className="project-card" onClick={onOpen} aria-label={t(`Opna ${name}`, `Open ${name}`)}>
      <div className={`project-art ${art}`}>
        <span className="art-orbit" />
        <span className="art-type">{t("VERKEFNI", "PROJECT")} / {String(index + 1).padStart(2, "0")}</span>
        <ArrowUpRight className="art-arrow" size={18} />
      </div>
      <div className="project-meta">
        <div><strong>{name}</strong><span>{subtitle}</span></div>
        <small>{time}</small>
      </div>
    </button>
  );
}
