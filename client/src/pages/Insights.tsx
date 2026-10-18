import { AppUsersPanel } from "@/components/AppUsersPanel";
import { useState, type ReactNode } from "react";
import { Link, useParams } from "wouter";
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  ExternalLink,
  Globe2,
  Inbox,
  Info,
  Loader2,
  LogIn,
  Megaphone,
  Rocket,
} from "lucide-react";
import {
  INSIGHTS_PERIODS,
  changeTone,
  formatChange,
  formatRate,
  type InsightsPeriod,
} from "@shared/insights";
import { formatSeconds, modelLabel } from "@shared/economics";
import { formatCount } from "@shared/creditPacks";
import { formatIsDateTime, formatIsDayKeyShort } from "@shared/icelandicDate";
import { useAuth } from "@/_core/hooks/useAuth";
import { startLogin } from "@/const";
import { trpc } from "@/lib/trpc";
import { useLang, useT } from "@/lib/i18n";

const BUILD_STATUS: Record<string, { is: string; en: string }> = {
  succeeded: { is: "Tókst", en: "Succeeded" },
  failed: { is: "Mistókst", en: "Failed" },
  running: { is: "Í gangi", en: "Running" },
};

function Shell({ projectId, children }: { projectId: number; children: ReactNode }) {
  const t = useT();
  return (
    <div className="credits-page econ-page insights-page">
      <header className="credits-top">
        <Link href={Number.isFinite(projectId) ? `/projects/${projectId}` : "/"} className="credits-back">
          <ArrowLeft size={15} aria-hidden="true" />
          {t("Til baka á vinnusvæðið", "Back to workspace")}
        </Link>
        <span className="credits-brand">Amplify · {t("Innsýn", "Insights")}</span>
      </header>
      <main className="credits-main">{children}</main>
    </div>
  );
}

function Change({ value, label }: { value: number | null; label: string }) {
  if (value === null) return <small>{label}</small>;
  return (
    <small>
      <span className={`insights-change ${changeTone(value)}`}>{formatChange(value)}</span> {label}
    </small>
  );
}

function TrendChart({ days, views, submissions }: { days: string[]; views: number[]; submissions: number[] }) {
  const t = useT();
  const max = Math.max(1, ...views, ...submissions);
  const slot = 12;
  const width = days.length * slot;
  const height = 140;
  const scale = (value: number) => (value / max) * (height - 6);
  const totalViews = views.reduce((sum, value) => sum + value, 0);
  const totalSubmissions = submissions.reduce((sum, value) => sum + value, 0);
  const empty = totalViews === 0 && totalSubmissions === 0;
  const middle = Math.floor((days.length - 1) / 2);

  return (
    <figure className="insights-chart">
      <div className="insights-chart-plot">
        <span className="insights-chart-max" aria-hidden="true">{formatCount(max)}</span>
        <svg
          viewBox={`0 0 ${width} ${height}`}
          preserveAspectRatio="none"
          role="img"
          aria-label={t(`Dagleg þróun: ${formatCount(totalViews)} heimsóknir og ${formatCount(totalSubmissions)} innsendingar á ${days.length} dögum.`, `Daily trend: ${formatCount(totalViews)} visits and ${formatCount(totalSubmissions)} submissions over ${days.length} days.`)}
        >
          {[0.25, 0.5, 0.75].map(step => (
            <line key={step} x1={0} x2={width} y1={height - step * (height - 6)} y2={height - step * (height - 6)} className="insights-grid" vectorEffect="non-scaling-stroke" />
          ))}
          <line x1={0} x2={width} y1={height - 0.5} y2={height - 0.5} className="insights-axis" vectorEffect="non-scaling-stroke" />
          {days.map((day, index) => {
            const viewHeight = scale(views[index]);
            const submissionHeight = scale(submissions[index]);
            return (
              <g key={day}>
                <title>{t(`${formatIsDayKeyShort(day)}: ${formatCount(views[index])} heimsóknir, ${formatCount(submissions[index])} innsendingar`, `${formatIsDayKeyShort(day)}: ${formatCount(views[index])} visits, ${formatCount(submissions[index])} submissions`)}</title>
                <rect x={index * slot} y={0} width={slot} height={height} className="insights-hit" />
                <rect x={index * slot + 1.5} y={height - viewHeight} width={6} height={viewHeight} className="insights-bar-views" />
                <rect x={index * slot + 7.5} y={height - submissionHeight} width={3.5} height={submissionHeight} className="insights-bar-submissions" />
              </g>
            );
          })}
        </svg>
        {empty && <p className="insights-chart-empty">{t("Engin umferð á tímabilinu enn.", "No traffic in this period yet.")}</p>}
      </div>
      <div className="insights-chart-axis" aria-hidden="true">
        <span>{formatIsDayKeyShort(days[0])}</span>
        <span>{formatIsDayKeyShort(days[middle])}</span>
        <span>{formatIsDayKeyShort(days[days.length - 1])}</span>
      </div>
      <figcaption className="insights-legend">
        <span><i className="is-views" aria-hidden="true" />{t("Heimsóknir á birtu síðuna", "Visits to the published site")}</span>
        <span><i className="is-submissions" aria-hidden="true" />{t("Innsendingar úr formum", "Form submissions")}</span>
      </figcaption>
    </figure>
  );
}

export default function Insights() {
  const t = useT();
  const { lang } = useLang();
  const params = useParams<{ id: string }>();
  const projectId = Number(params.id);
  const validId = Number.isInteger(projectId) && projectId > 0;
  const { isAuthenticated, loading } = useAuth();
  const [days, setDays] = useState<InsightsPeriod>(30);
  const report = trpc.insights.project.useQuery(
    { projectId, days },
    { enabled: isAuthenticated && validId, retry: false, refetchOnWindowFocus: false, placeholderData: previous => previous },
  );

  if (!validId) {
    return (
      <Shell projectId={projectId}>
        <div className="econ-gate">
          <AlertTriangle size={20} aria-hidden="true" />
          <h1>{t("Verkefnið fannst ekki", "Project not found")}</h1>
          <p>{t("Slóðin vísar ekki á gilt verkefni.", "The URL does not point to a valid project.")}</p>
          <Link href="/stofa" className="credits-buy">{t("Aftur á forsíðu", "Back to home")}</Link>
        </div>
      </Shell>
    );
  }
  if (loading) {
    return (
      <Shell projectId={projectId}>
        <p className="credits-empty" role="status">
          <Loader2 size={16} className="spin" aria-hidden="true" /> {t("Sæki aðgang…", "Fetching access…")}
        </p>
      </Shell>
    );
  }
  if (!isAuthenticated) {
    return (
      <Shell projectId={projectId}>
        <div className="econ-gate">
          <LogIn size={20} aria-hidden="true" />
          <h1>{t("Skráðu þig inn", "Sign in")}</h1>
          <p>{t("Innsýn verkefnis er aðeins aðgengileg þeim sem hafa aðgang að verkefninu.", "Project insights are only available to people with access to the project.")}</p>
          <button type="button" className="credits-buy" onClick={() => startLogin(`/projects/${projectId}/innsyn`)}>
            {t("Skrá inn", "Sign in")}
          </button>
        </div>
      </Shell>
    );
  }
  if (report.error && !report.data) {
    return (
      <Shell projectId={projectId}>
        <div className="econ-gate">
          <AlertTriangle size={20} aria-hidden="true" />
          <h1>{report.error.data?.code === "NOT_FOUND" ? t("Enginn aðgangur", "No access") : t("Innsýn tókst ekki", "Insights failed")}</h1>
          <p>{report.error.message}</p>
          <button type="button" className="credits-buy" onClick={() => report.refetch()}>{t("Reyna aftur", "Try again")}</button>
        </div>
      </Shell>
    );
  }

  const data = report.data;
  const totals = data?.totals;
  const published = Boolean(data?.project.publicSlug);

  return (
    <Shell projectId={projectId}>
      <section className="credits-hero econ-hero" aria-labelledby="insights-title">
        <div>
          <span className="eyebrow">{t("Innsýn", "Insights")} · {data ? data.project.name : t("verkefni", "project")}</span>
          <h1 id="insights-title">
            {t("Hvernig gengur", "How is")}
            <br />
            <em>{t("síðan þín?", "your site doing?")}</em>
          </h1>
          <p>{t("Heimsóknir á birtu síðuna, innsendingar úr formum og hvernig vinnan við verkefnið hefur gengið. Tölurnar uppfærast í hvert sinn sem þú opnar síðuna.", "Visits to the published site, form submissions and how the work on the project has been going. The numbers refresh each time you open the page.")}</p>
        </div>
        <div className="econ-period" role="group" aria-label={t("Tímabil", "Period")}>
          {INSIGHTS_PERIODS.map(period => (
            <button key={period} type="button" className={period === days ? "is-active" : ""} aria-pressed={period === days} onClick={() => setDays(period)}>
              {t(`${period} dagar`, `${period} days`)}
            </button>
          ))}
        </div>
      </section>

      {report.isLoading && (
        <p className="credits-empty" role="status">
          <Loader2 size={16} className="spin" aria-hidden="true" /> {t("Tek saman innsýn…", "Compiling insights…")}
        </p>
      )}

      {data && totals && (
        <>
          <div className={`insights-status ${published ? "is-live" : ""}`}>
            <Globe2 size={16} aria-hidden="true" />
            {published ? (
              <span>
                {t(`Birt síða · útgáfa ${data.project.publishedVersion}`, `Published site · version ${data.project.publishedVersion}`)}
                {data.project.publishedAt ? t(` · birt ${formatIsDateTime(data.project.publishedAt)}`, ` · published ${formatIsDateTime(data.project.publishedAt)}`) : ""}
              </span>
            ) : (
              <span>{t("Síðan er ekki birt enn. Heimsóknir eru taldar þegar hún hefur verið birt.", "The site is not published yet. Visits are counted once it has been published.")}</span>
            )}
            {published ? (
              <a href={`/share/${data.project.publicSlug}`} target="_blank" rel="noreferrer" className="insights-status-link">
                {t("Opna birta síðu", "Open published site")} <ExternalLink size={13} aria-hidden="true" />
              </a>
            ) : (
              <Link href={`/projects/${projectId}`} className="insights-status-link">{t("Fara á vinnusvæðið", "Go to workspace")}</Link>
            )}
            {report.isFetching && <Loader2 size={14} className="spin" aria-label={t("Uppfæri", "Updating")} />}
          </div>

          <section className="econ-kpis" aria-label={t("Lykiltölur", "Key metrics")}>
            <article className="econ-kpi">
              <span>{t("Heimsóknir", "Visits")}</span>
              <strong>{formatCount(totals.views)}</strong>
              <Change value={totals.viewsChange} label={t(`miðað við ${days} daga á undan`, `vs the previous ${days} days`)} />
            </article>
            <article className="econ-kpi">
              <span>{t("Innsendingar úr formum", "Form submissions")}</span>
              <strong>{formatCount(totals.submissions)}</strong>
              <Change value={totals.submissionsChange} label={t("af birtu síðunni", "from the published site")} />
            </article>
            <article className="econ-kpi is-feature">
              <span>{t("Umbreyting", "Conversion")}</span>
              <strong>{formatRate(totals.conversion)}</strong>
              <small>{t("innsendingar á hverja heimsókn", "submissions per visit")}{totals.previousConversion !== null ? t(` · áður ${formatRate(totals.previousConversion)}`, ` · previously ${formatRate(totals.previousConversion)}`) : ""}</small>
            </article>
            <article className="econ-kpi">
              <span>{t("Smíðar", "Builds")}</span>
              <strong>
                {formatCount(data.builds.succeeded)}
                <em> / {formatCount(data.builds.total)}</em>
              </strong>
              <small>{t("tókust · meðaltími", "succeeded · average time")} {formatSeconds(data.builds.avgSeconds)}</small>
            </article>
            <article className="econ-kpi">
              <span>{t("Inneignir notaðar", "Build credits used")}</span>
              <strong>{formatCount(data.credits.spentPeriod)}</strong>
              <small>{t(`${formatCount(data.credits.spentTotal)} alls á verkefnið`, `${formatCount(data.credits.spentTotal)} total on the project`)}</small>
            </article>
          </section>

          <section className="credits-history econ-section" aria-labelledby="insights-trend-title">
            <div className="insights-section-head">
              <h2 id="insights-trend-title">{t("Dagleg þróun", "Daily trend")}</h2>
              <span>{t(`${formatCount(totals.records)} færslur skráðar alls á tímabilinu`, `${formatCount(totals.records)} records logged in the period`)}</span>
            </div>
            <TrendChart days={data.series.days} views={data.series.views} submissions={data.series.submissions} />
            {published && (
              <p className="econ-footnote">
                <Info size={13} aria-hidden="true" />{" "}
                {data.viewsTrackedSince
                  ? t(`Heimsóknir eru taldar frá ${formatIsDayKeyShort(data.viewsTrackedSince)}. Hver gestur er talinn einu sinni í hverri vafralotu; engar persónugreinanlegar upplýsingar eru geymdar.`, `Visits are counted from ${formatIsDayKeyShort(data.viewsTrackedSince)}. Each visitor is counted once per browser session; no personally identifiable information is stored.`)
                  : t("Engin heimsókn hefur verið talin enn. Hver gestur er talinn einu sinni í hverri vafralotu; engar persónugreinanlegar upplýsingar eru geymdar.", "No visits have been counted yet. Each visitor is counted once per browser session; no personally identifiable information is stored.")}
              </p>
            )}
          </section>

          <div className="econ-grid">
            <section className="credits-history econ-section" aria-labelledby="insights-latest-title">
              <div className="insights-section-head">
                <h2 id="insights-latest-title">{t("Nýjustu innsendingar", "Latest submissions")}</h2>
                {data.entities.length > 0 && <span>{data.entities.map(entity => `${entity.label}: ${formatCount(entity.total)}`).join(" · ")}</span>}
              </div>
              {data.latest.length === 0 ? (
                <div className="insights-empty">
                  <Inbox size={18} aria-hidden="true" />
                  <p>{t("Engar innsendingar enn. Þegar gestir fylla út form á síðunni birtast þær hér.", "No submissions yet. When visitors fill out forms on the site, they appear here.")}</p>
                </div>
              ) : (
                <ul className="insights-records">
                  {data.latest.map(record => (
                    <li key={record.id} className="insights-record">
                      <div className="insights-record-head">
                        <strong>{record.entityLabel}</strong>
                        <span className={`insights-badge ${record.public ? "is-public" : ""}`}>{record.public ? t("Af birtri síðu", "From the published site") : t("Skráð innanhúss", "Logged internally")}</span>
                        <time dateTime={new Date(record.createdAt).toISOString()}>{formatIsDateTime(record.createdAt)}</time>
                      </div>
                      {record.fields.length > 0 ? (
                        <dl>
                          {record.fields.map(field => (
                            <div key={field.label}>
                              <dt>{field.label}</dt>
                              <dd>{field.value}</dd>
                            </div>
                          ))}
                        </dl>
                      ) : (
                        <p className="econ-card-note">{t("Reitir þessarar færslu eru ekki lengur í gagnalíkaninu.", "The fields of this entry are no longer in the data model.")}</p>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <aside className="econ-side" aria-label={t("Verkefnið", "The project")}>
              <section className="econ-card">
                <h2><Rocket size={14} aria-hidden="true" /> {t("Smíðar", "Builds")}</h2>
                {data.builds.last ? (
                  <>
                    <p className="econ-card-figure">{BUILD_STATUS[data.builds.last.status]?.[lang] ?? data.builds.last.status}</p>
                    <p className="econ-card-note">
                      {t(`Síðasta smíð ${formatIsDateTime(data.builds.last.createdAt)}`, `Last build ${formatIsDateTime(data.builds.last.createdAt)}`)}
                      {data.builds.failed > 0 ? t(` · ${formatCount(data.builds.failed)} mistókust á tímabilinu (endurgreitt)`, ` · ${formatCount(data.builds.failed)} failed in the period (refunded)`) : ""}
                      {data.builds.running > 0 ? t(` · ${formatCount(data.builds.running)} í gangi`, ` · ${formatCount(data.builds.running)} running`) : ""}
                    </p>
                    {data.builds.models.length > 0 && (
                      <p className="econ-card-note">{t("Líkön:", "Models:")} {data.builds.models.map(item => `${modelLabel(item.model)} (${item.builds})`).join(", ")}</p>
                    )}
                  </>
                ) : (
                  <p className="econ-card-note">{t("Engin kóðasmíð enn. Smíðaðu fyrstu útgáfuna á forskoðunarsíðunni.", "No code build yet. Build the first version on the preview page.")}</p>
                )}
              </section>
              <section className="econ-card">
                <h2><Activity size={14} aria-hidden="true" /> {t("Útgáfur", "Versions")}</h2>
                <p className="econ-card-figure">{formatCount(data.project.versions)}</p>
                <p className="econ-card-note">
                  {t(`Núverandi útgáfa ${data.project.currentVersion}`, `Current version ${data.project.currentVersion}`)}
                  {data.project.publishedVersion ? t(` · birt útgáfa ${data.project.publishedVersion}`, ` · published version ${data.project.publishedVersion}`) : t(" · ekki birt", " · not published")}
                </p>
              </section>
              <section className="econ-card">
                <h2><Megaphone size={14} aria-hidden="true" /> {t("Markaðsefni", "Marketing content")}</h2>
                <p className="econ-card-figure">{formatCount(data.marketing.campaigns)}</p>
                <p className="econ-card-note">{t("herferðir", "campaigns")} · {t(`${formatCount(data.marketing.images)} myndir búnar til`, `${formatCount(data.marketing.images)} images created`)}</p>
                <Link href={`/projects/${projectId}/markadsefni`} className="insights-card-link">{t("Opna markaðsefni", "Open marketing content")}</Link>
              </section>
            </aside>
          </div>

          <AppUsersPanel projectId={projectId} />
          <section className="credits-history econ-section" aria-labelledby="insights-activity-title">
            <h2 id="insights-activity-title">{t("Nýleg virkni", "Recent activity")}</h2>
            {data.activity.length === 0 ? (
              <p className="credits-empty">{t("Engin virkni skráð enn.", "No activity logged yet.")}</p>
            ) : (
              <ol className="insights-activity">
                {data.activity.map(item => (
                  <li key={item.id}>
                    <span className="insights-activity-dot" aria-hidden="true" />
                    <strong>{item.label}</strong>
                    <span>{item.eventType === "entity.public_submitted" ? t("Gestur á birtri síðu", "Visitor on the published site") : item.actorName ?? t("Notandi", "User")}</span>
                    <time dateTime={new Date(item.createdAt).toISOString()}>{formatIsDateTime(item.createdAt)}</time>
                  </li>
                ))}
              </ol>
            )}
          </section>
        </>
      )}
    </Shell>
  );
}
