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

const BUILD_STATUS: Record<string, string> = { succeeded: "Tókst", failed: "Mistókst", running: "Í gangi" };

function Shell({ projectId, children }: { projectId: number; children: ReactNode }) {
  return (
    <div className="credits-page econ-page insights-page">
      <header className="credits-top">
        <Link href={Number.isFinite(projectId) ? `/projects/${projectId}` : "/"} className="credits-back">
          <ArrowLeft size={15} aria-hidden="true" />
          Til baka á vinnusvæðið
        </Link>
        <span className="credits-brand">Amplify · Innsýn</span>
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
          aria-label={`Dagleg þróun: ${formatCount(totalViews)} heimsóknir og ${formatCount(totalSubmissions)} innsendingar á ${days.length} dögum.`}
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
                <title>{`${formatIsDayKeyShort(day)}: ${formatCount(views[index])} heimsóknir, ${formatCount(submissions[index])} innsendingar`}</title>
                <rect x={index * slot} y={0} width={slot} height={height} className="insights-hit" />
                <rect x={index * slot + 1.5} y={height - viewHeight} width={6} height={viewHeight} className="insights-bar-views" />
                <rect x={index * slot + 7.5} y={height - submissionHeight} width={3.5} height={submissionHeight} className="insights-bar-submissions" />
              </g>
            );
          })}
        </svg>
        {empty && <p className="insights-chart-empty">Engin umferð á tímabilinu enn.</p>}
      </div>
      <div className="insights-chart-axis" aria-hidden="true">
        <span>{formatIsDayKeyShort(days[0])}</span>
        <span>{formatIsDayKeyShort(days[middle])}</span>
        <span>{formatIsDayKeyShort(days[days.length - 1])}</span>
      </div>
      <figcaption className="insights-legend">
        <span><i className="is-views" aria-hidden="true" />Heimsóknir á birtu síðuna</span>
        <span><i className="is-submissions" aria-hidden="true" />Innsendingar úr formum</span>
      </figcaption>
    </figure>
  );
}

export default function Insights() {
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
          <h1>Verkefnið fannst ekki</h1>
          <p>Slóðin vísar ekki á gilt verkefni.</p>
          <Link href="/stofa" className="credits-buy">Aftur á forsíðu</Link>
        </div>
      </Shell>
    );
  }
  if (loading) {
    return (
      <Shell projectId={projectId}>
        <p className="credits-empty" role="status">
          <Loader2 size={16} className="spin" aria-hidden="true" /> Sæki aðgang…
        </p>
      </Shell>
    );
  }
  if (!isAuthenticated) {
    return (
      <Shell projectId={projectId}>
        <div className="econ-gate">
          <LogIn size={20} aria-hidden="true" />
          <h1>Skráðu þig inn</h1>
          <p>Innsýn verkefnis er aðeins aðgengileg þeim sem hafa aðgang að verkefninu.</p>
          <button type="button" className="credits-buy" onClick={() => startLogin(`/projects/${projectId}/innsyn`)}>
            Skrá inn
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
          <h1>{report.error.data?.code === "NOT_FOUND" ? "Enginn aðgangur" : "Innsýn tókst ekki"}</h1>
          <p>{report.error.message}</p>
          <button type="button" className="credits-buy" onClick={() => report.refetch()}>Reyna aftur</button>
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
          <span className="eyebrow">Innsýn · {data ? data.project.name : "verkefni"}</span>
          <h1 id="insights-title">
            Hvernig gengur
            <br />
            <em>síðan þín?</em>
          </h1>
          <p>Heimsóknir á birtu síðuna, innsendingar úr formum og hvernig vinnan við verkefnið hefur gengið. Tölurnar uppfærast í hvert sinn sem þú opnar síðuna.</p>
        </div>
        <div className="econ-period" role="group" aria-label="Tímabil">
          {INSIGHTS_PERIODS.map(period => (
            <button key={period} type="button" className={period === days ? "is-active" : ""} aria-pressed={period === days} onClick={() => setDays(period)}>
              {period} dagar
            </button>
          ))}
        </div>
      </section>

      {report.isLoading && (
        <p className="credits-empty" role="status">
          <Loader2 size={16} className="spin" aria-hidden="true" /> Tek saman innsýn…
        </p>
      )}

      {data && totals && (
        <>
          <div className={`insights-status ${published ? "is-live" : ""}`}>
            <Globe2 size={16} aria-hidden="true" />
            {published ? (
              <span>
                Birt síða · útgáfa {data.project.publishedVersion}
                {data.project.publishedAt ? ` · birt ${formatIsDateTime(data.project.publishedAt)}` : ""}
              </span>
            ) : (
              <span>Síðan er ekki birt enn. Heimsóknir eru taldar þegar hún hefur verið birt.</span>
            )}
            {published ? (
              <a href={`/share/${data.project.publicSlug}`} target="_blank" rel="noreferrer" className="insights-status-link">
                Opna birta síðu <ExternalLink size={13} aria-hidden="true" />
              </a>
            ) : (
              <Link href={`/projects/${projectId}`} className="insights-status-link">Fara á vinnusvæðið</Link>
            )}
            {report.isFetching && <Loader2 size={14} className="spin" aria-label="Uppfæri" />}
          </div>

          <section className="econ-kpis" aria-label="Lykiltölur">
            <article className="econ-kpi">
              <span>Heimsóknir</span>
              <strong>{formatCount(totals.views)}</strong>
              <Change value={totals.viewsChange} label={`miðað við ${days} daga á undan`} />
            </article>
            <article className="econ-kpi">
              <span>Innsendingar úr formum</span>
              <strong>{formatCount(totals.submissions)}</strong>
              <Change value={totals.submissionsChange} label="af birtu síðunni" />
            </article>
            <article className="econ-kpi is-feature">
              <span>Umbreyting</span>
              <strong>{formatRate(totals.conversion)}</strong>
              <small>innsendingar á hverja heimsókn{totals.previousConversion !== null ? ` · áður ${formatRate(totals.previousConversion)}` : ""}</small>
            </article>
            <article className="econ-kpi">
              <span>Smíðar</span>
              <strong>
                {formatCount(data.builds.succeeded)}
                <em> / {formatCount(data.builds.total)}</em>
              </strong>
              <small>tókust · meðaltími {formatSeconds(data.builds.avgSeconds)}</small>
            </article>
            <article className="econ-kpi">
              <span>Inneignir notaðar</span>
              <strong>{formatCount(data.credits.spentPeriod)}</strong>
              <small>{formatCount(data.credits.spentTotal)} alls á verkefnið</small>
            </article>
          </section>

          <section className="credits-history econ-section" aria-labelledby="insights-trend-title">
            <div className="insights-section-head">
              <h2 id="insights-trend-title">Dagleg þróun</h2>
              <span>{formatCount(totals.records)} færslur skráðar alls á tímabilinu</span>
            </div>
            <TrendChart days={data.series.days} views={data.series.views} submissions={data.series.submissions} />
            {published && (
              <p className="econ-footnote">
                <Info size={13} aria-hidden="true" />{" "}
                {data.viewsTrackedSince
                  ? `Heimsóknir eru taldar frá ${formatIsDayKeyShort(data.viewsTrackedSince)}. Hver gestur er talinn einu sinni í hverri vafralotu; engar persónugreinanlegar upplýsingar eru geymdar.`
                  : "Engin heimsókn hefur verið talin enn. Hver gestur er talinn einu sinni í hverri vafralotu; engar persónugreinanlegar upplýsingar eru geymdar."}
              </p>
            )}
          </section>

          <div className="econ-grid">
            <section className="credits-history econ-section" aria-labelledby="insights-latest-title">
              <div className="insights-section-head">
                <h2 id="insights-latest-title">Nýjustu innsendingar</h2>
                {data.entities.length > 0 && <span>{data.entities.map(entity => `${entity.label}: ${formatCount(entity.total)}`).join(" · ")}</span>}
              </div>
              {data.latest.length === 0 ? (
                <div className="insights-empty">
                  <Inbox size={18} aria-hidden="true" />
                  <p>Engar innsendingar enn. Þegar gestir fylla út form á síðunni birtast þær hér.</p>
                </div>
              ) : (
                <ul className="insights-records">
                  {data.latest.map(record => (
                    <li key={record.id} className="insights-record">
                      <div className="insights-record-head">
                        <strong>{record.entityLabel}</strong>
                        <span className={`insights-badge ${record.public ? "is-public" : ""}`}>{record.public ? "Af birtri síðu" : "Skráð innanhúss"}</span>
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
                        <p className="econ-card-note">Reitir þessarar færslu eru ekki lengur í gagnalíkaninu.</p>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <aside className="econ-side" aria-label="Verkefnið">
              <section className="econ-card">
                <h2><Rocket size={14} aria-hidden="true" /> Smíðar</h2>
                {data.builds.last ? (
                  <>
                    <p className="econ-card-figure">{BUILD_STATUS[data.builds.last.status] ?? data.builds.last.status}</p>
                    <p className="econ-card-note">
                      Síðasta smíð {formatIsDateTime(data.builds.last.createdAt)}
                      {data.builds.failed > 0 ? ` · ${formatCount(data.builds.failed)} mistókust á tímabilinu (endurgreitt)` : ""}
                      {data.builds.running > 0 ? ` · ${formatCount(data.builds.running)} í gangi` : ""}
                    </p>
                    {data.builds.models.length > 0 && (
                      <p className="econ-card-note">Líkön: {data.builds.models.map(item => `${modelLabel(item.model)} (${item.builds})`).join(", ")}</p>
                    )}
                  </>
                ) : (
                  <p className="econ-card-note">Engin kóðasmíð enn. Smíðaðu fyrstu útgáfuna á forskoðunarsíðunni.</p>
                )}
              </section>
              <section className="econ-card">
                <h2><Activity size={14} aria-hidden="true" /> Útgáfur</h2>
                <p className="econ-card-figure">{formatCount(data.project.versions)}</p>
                <p className="econ-card-note">
                  Núverandi útgáfa {data.project.currentVersion}
                  {data.project.publishedVersion ? ` · birt útgáfa ${data.project.publishedVersion}` : " · ekki birt"}
                </p>
              </section>
              <section className="econ-card">
                <h2><Megaphone size={14} aria-hidden="true" /> Markaðsefni</h2>
                <p className="econ-card-figure">{formatCount(data.marketing.campaigns)}</p>
                <p className="econ-card-note">herferðir · {formatCount(data.marketing.images)} myndir búnar til</p>
                <Link href={`/projects/${projectId}/markadsefni`} className="insights-card-link">Opna markaðsefni</Link>
              </section>
            </aside>
          </div>

          <AppUsersPanel projectId={projectId} />
          <section className="credits-history econ-section" aria-labelledby="insights-activity-title">
            <h2 id="insights-activity-title">Nýleg virkni</h2>
            {data.activity.length === 0 ? (
              <p className="credits-empty">Engin virkni skráð enn.</p>
            ) : (
              <ol className="insights-activity">
                {data.activity.map(item => (
                  <li key={item.id}>
                    <span className="insights-activity-dot" aria-hidden="true" />
                    <strong>{item.label}</strong>
                    <span>{item.eventType === "entity.public_submitted" ? "Gestur á birtri síðu" : item.actorName ?? "Notandi"}</span>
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
