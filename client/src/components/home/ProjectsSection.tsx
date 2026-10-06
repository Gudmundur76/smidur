import { useState } from "react";
import { ArrowUpRight, Check, LogIn, Plus } from "lucide-react";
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
  const [showAll, setShowAll] = useState(false);
  const visible = showAll ? projects : projects.slice(0, PREVIEW_COUNT);
  const canExpand = projects.length > PREVIEW_COUNT;

  return (
    <section className="projects-section" id="verkefni" aria-labelledby="projects-title">
      <div className="section-heading">
        <div><span className="eyebrow">Nýlegt</span><h2 id="projects-title">Verkefnin þín</h2></div>
        {canExpand && (
          <button type="button" className="section-link" onClick={() => setShowAll(value => !value)} aria-expanded={showAll}>
            {showAll ? "Sýna færri" : `Sjá öll verkefni (${projects.length})`} <ArrowUpRight size={15} />
          </button>
        )}
      </div>
      <div className={showAll ? "project-grid expanded" : "project-grid"}>
        {!isAuthenticated ? (
          <button type="button" className="empty-projects empty-login" onClick={onLogin}>
            <LogIn size={17} />
            <strong>Skráðu þig inn til að sjá verkefnin þín</strong>
            <span>Verkefni, útgáfur og inneignir eru vistuð á þínum aðgangi.</span>
          </button>
        ) : (
          <>
            {visible.map((project, index) => (
              <ProjectCard
                key={project.id}
                index={index}
                name={project.name}
                subtitle={project.prompt}
                time={formatProjectDate(project.updatedAt)}
                onOpen={() => onOpen(project.id)}
              />
            ))}
            {!isLoading && !hasError && projects.length === 0 && (
              <div className="empty-projects"><Check size={17} /><strong>Fyrsta verkefnið þitt bíður</strong><span>Byrjaðu með hugmyndinni hér að ofan.</span></div>
            )}
            {hasError && (
              <div className="empty-projects"><strong>Ekki tókst að sækja verkefnin</strong><span>Endurhlaðið síðunni eftir smástund.</span></div>
            )}
          </>
        )}
        <button type="button" className="new-project" onClick={onNewProject}>
          <span><Plus size={19} /></span><strong>Nýtt verkefni</strong><small>Byrjaðu með hugmynd</small>
        </button>
      </div>
    </section>
  );
}

function ProjectCard({ index, name, subtitle, time, onOpen }: { index: number; name: string; subtitle: string; time: string; onOpen: () => void }) {
  const art = index % 2 === 0 ? "ring" : "north";
  return (
    <button type="button" className="project-card" onClick={onOpen} aria-label={`Opna ${name}`}>
      <div className={`project-art ${art}`}>
        <span className="art-orbit" />
        <span className="art-type">VERKEFNI / {String(index + 1).padStart(2, "0")}</span>
        <ArrowUpRight className="art-arrow" size={18} />
      </div>
      <div className="project-meta">
        <div><strong>{name}</strong><span>{subtitle}</span></div>
        <small>{time}</small>
      </div>
    </button>
  );
}
