import { useState, type ReactNode } from "react";
import { Link } from "wouter";
import { AlertTriangle, ArrowLeft, Info, Loader2, LogIn, ShieldAlert } from "lucide-react";
import {
  ECONOMICS_PERIODS,
  formatIskAmount,
  formatPercent,
  formatSeconds,
  formatTokens,
  formatUsd,
  modelLabel,
  modelProvider,
  type EconomicsPeriod,
} from "@shared/economics";
import { formatCount, formatIsk } from "@shared/creditPacks";
import { formatIsDateTime } from "@shared/icelandicDate";
import { useAuth } from "@/_core/hooks/useAuth";
import { startLogin } from "@/const";
import { trpc } from "@/lib/trpc";
import { AdminCredits } from "@/components/admin/AdminCredits";

const KIND_LABEL: Record<string, string> = { create: "Ný smíð", edit: "Breyting", fix: "Lagfæring" };
const STATUS_LABEL: Record<string, string> = { succeeded: "Tókst", failed: "Mistókst", running: "Í gangi" };
const CATEGORY_LABEL: Record<string, string> = {
  suggestion: "Smiðsgreind",
  design_plan: "Hönnunaráætlun",
  architect: "App-arkitekt",
  codegen: "Kóðagerð",
  visual: "Visual Kit",
  marketing_copy: "Markaðstexti",
};
const PROVIDER_LABEL: Record<string, string> = { openrouter: "OpenRouter", manus: "Manus" };

function marginTone(margin: number | null) {
  if (margin === null) return "";
  if (margin >= 0.8) return "is-good";
  if (margin >= 0.5) return "is-warn";
  return "is-bad";
}

function Shell({ children }: { children: ReactNode }) {
  return (
    <div className="credits-page econ-page">
      <header className="credits-top">
        <Link href="/stofa" className="credits-back">
          <ArrowLeft size={15} aria-hidden="true" />
          Til baka
        </Link>
        <span className="credits-brand">Amplify · Stjórnborð</span>
      </header>
      <main className="credits-main">{children}</main>
    </div>
  );
}

export default function Economics() {
  const { user, isAuthenticated, loading } = useAuth();
  const isAdmin = user?.role === "admin";
  const [days, setDays] = useState<EconomicsPeriod>(30);
  const report = trpc.admin.economics.useQuery({ days }, { enabled: isAdmin, retry: false, refetchOnWindowFocus: false });
  const telegram = trpc.admin.telegramStudio.useQuery({ days }, { enabled: isAdmin, retry: false, refetchOnWindowFocus: false });

  if (loading) {
    return (
      <Shell>
        <p className="credits-empty" role="status">
          <Loader2 size={16} className="spin" aria-hidden="true" /> Sæki aðgang…
        </p>
      </Shell>
    );
  }
  if (!isAuthenticated) {
    return (
      <Shell>
        <div className="econ-gate">
          <LogIn size={20} aria-hidden="true" />
          <h1>Skráðu þig inn</h1>
          <p>Kostnaðar- og framlegðaryfirlitið er aðeins fyrir stjórnendur Amplify.</p>
          <button type="button" className="credits-buy" onClick={() => startLogin("/kostnadur")}>
            Skrá inn
          </button>
        </div>
      </Shell>
    );
  }
  if (!isAdmin) {
    return (
      <Shell>
        <div className="econ-gate">
          <ShieldAlert size={20} aria-hidden="true" />
          <h1>Aðeins fyrir stjórnendur</h1>
          <p>Þessi síða sýnir rekstrartölur Amplify og er ekki aðgengileg venjulegum notendum.</p>
          <Link href="/stofa" className="credits-buy">
            Aftur á forsíðu
          </Link>
        </div>
      </Shell>
    );
  }

  const data = report.data;
  const totals = data?.totals;

  return (
    <Shell>
      <section className="credits-hero econ-hero" aria-labelledby="econ-title">
        <div>
          <span className="eyebrow">Stjórnborð · aðeins stjórnendur</span>
          <h1 id="econ-title">
            Kostnaður og
            <br />
            <em>framlegð smíða.</em>
          </h1>
          <p>Heildarkostnaður gervigreindar — skipulag, arkitekt, kóði og myndir — borinn saman við nettóverð notaðra inneigna. Endurgreiddar inneignir skila engum tekjum; Stripe- og provider-gjöld eru sýnd sér sem áætlun.</p>
        </div>
        <div className="econ-period" role="group" aria-label="Tímabil">
          {ECONOMICS_PERIODS.map(period => (
            <button key={period} type="button" className={period === days ? "is-active" : ""} aria-pressed={period === days} onClick={() => setDays(period)}>
              {period} dagar
            </button>
          ))}
        </div>
      </section>

      {report.isLoading && (
        <p className="credits-empty" role="status">
          <Loader2 size={16} className="spin" aria-hidden="true" /> Reikna yfirlit…
        </p>
      )}
      {report.error && (
        <div className="credits-notice is-error" role="alert">
          <AlertTriangle size={16} aria-hidden="true" />
          {report.error.message}
        </div>
      )}

      {data && totals && (
        <>
          <section className="econ-kpis" aria-label="Lykiltölur">
            <article className="econ-kpi">
              <span>Nettótekjur af notkun</span>
              <strong>{formatIskAmount(totals.revenueIsk)}</strong>
              <small>{formatCount(totals.creditsEarned)} inneignir · án vsk og áætlaðra PayPal-gjalda</small>
            </article>
            <article className="econ-kpi">
              <span>AI-kostnaður alls</span>
              <strong>{formatIskAmount(totals.costIsk)}</strong>
              <small>{formatUsd(totals.costUsd)}{data.aiUsage.estimatedEvents + data.marketingImages.estimated > 0 ? " · að hluta áætlað" : ""}</small>
            </article>
            <article className={`econ-kpi is-feature ${marginTone(totals.margin)}`}>
              <span>Framlegð</span>
              <strong>{formatPercent(totals.margin)}</strong>
              <small>{formatIskAmount(totals.profitIsk)} eftir AI og áætluðum greiðslugjöldum</small>
            </article>
            <article className="econ-kpi">
              <span>Inneignir notaðar</span>
              <strong>{formatCount(data.credits.consumed)}</strong>
              <small>{formatCount(data.credits.refunded)} endurgreiddar af {formatCount(data.credits.charged)}</small>
            </article>
            <article className="econ-kpi">
              <span>Smíðar</span>
              <strong>
                {formatCount(totals.succeeded)}
                <em> / {formatCount(totals.builds)}</em>
              </strong>
              <small>
                tókust · {formatCount(totals.failed)} mistókust{totals.running ? ` · ${totals.running} í gangi` : ""}
              </small>
            </article>
            <article className="econ-kpi">
              <span>Meðalkostnaður á smíð</span>
              <strong>{totals.avgCostIsk === null ? "—" : formatIskAmount(totals.avgCostIsk)}</strong>
              <small>allar mældar AI-aðgerðir smíðarinnar · tími {formatSeconds(totals.avgSeconds)}</small>
            </article>
          </section>

          {(totals.unmeasured > 0 || totals.estimated > 0 || totals.unmeasuredCalls > 0 || data.aiUsage.unmeasuredEvents > 0 || data.marketingImages.unmeasured > 0 || data.truncated) && (
            <div className="credits-notice" role="note">
              <Info size={16} aria-hidden="true" />
              <span>
                {totals.unmeasured > 0 && <>{formatCount(totals.unmeasured)} smíðar eru frá því fyrir kostnaðarmælingu og eru ekki taldar með. </>}
                {(totals.estimated > 0 || data.aiUsage.estimatedEvents > 0 || data.marketingImages.estimated > 0) && <>Hluti Manus-kostnaðar er áætlaður út frá listaverði; álagning Manus er ekki þekkt. </>}
                {(totals.unmeasuredCalls > 0 || data.aiUsage.unmeasuredEvents > 0 || data.marketingImages.unmeasured > 0) && <>{formatCount(totals.unmeasuredCalls + data.aiUsage.unmeasuredEvents + data.marketingImages.unmeasured)} köll hafa engan kostnaðargrunn og eru talin sem 0 kr. </>}
                {data.truncated && <>Aðeins nýjustu 5.000 smíðarnar eru taldar.</>}
              </span>
            </div>
          )}

          <div className="econ-grid">
            <section className="credits-history econ-section" aria-labelledby="econ-models-title">
              <h2 id="econ-models-title">Eftir líkani</h2>
              {data.byModel.length === 0 ? (
                <p className="credits-empty">Engar mældar smíðar á tímabilinu.</p>
              ) : (
                <div className="credits-table-wrap">
                  <table className="credits-table econ-table">
                    <thead>
                      <tr>
                        <th scope="col">Líkan</th>
                        <th scope="col">Smíðar</th>
                        <th scope="col">Tókust</th>
                        <th scope="col">Meðaltími</th>
                        <th scope="col">Meðalkostn.</th>
                        <th scope="col">Alls</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.byModel.map(row => (
                        <tr key={row.model ?? "unknown"}>
                          <td>
                            <span className="econ-model">{modelLabel(row.model)}</span>
                            <span className="econ-provider">
                              {modelProvider(row.model)}
                              {row.estimated ? " · áætlað" : ""}
                            </span>
                          </td>
                          <td>{formatCount(row.builds)}</td>
                          <td>{formatPercent(row.builds ? row.succeeded / row.builds : null)}</td>
                          <td>{formatSeconds(row.avgSeconds)}</td>
                          <td>{formatIskAmount(row.avgCostIsk)}</td>
                          <td>{formatIskAmount(row.costIsk)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <aside className="econ-side" aria-label="Forsendur og staða">
              <section className="econ-card">
                <h2>OpenRouter</h2>
                {data.openRouter ? (
                  <>
                    <p className="econ-card-figure">{data.openRouter.remainingUsd === null ? "Ótakmarkað" : formatUsd(data.openRouter.remainingUsd)}</p>
                    <p className="econ-card-note">
                      eftir á lyklinum{data.openRouter.limitUsd !== null ? ` af ${formatUsd(data.openRouter.limitUsd)}` : ""} · notað alls {formatUsd(data.openRouter.usageUsd)}
                    </p>
                    {data.openRouter.remainingUsd !== null && data.openRouter.remainingUsd < 5 && (
                      <p className="econ-card-warn">Lítið eftir: smíðar falla þá yfir á Manus-líkönin.</p>
                    )}
                  </>
                ) : (
                  <p className="econ-card-note">Lykill ekki stilltur eða staða ekki tiltæk. Smíðar nota Manus-líkönin.</p>
                )}
              </section>
              <section className="econ-card">
                <h2>Greidd kaup á tímabilinu</h2>
                <p className="econ-card-figure">{formatIsk(data.purchases.amountIsk)}</p>
                <p className="econ-card-note">
                  {formatCount(data.purchases.count)} kaup · {formatCount(data.purchases.credits)} inneignir<br />
                  {formatIskAmount(data.purchases.amountExVatIsk)} án vsk · áætluð PayPal-gjöld {formatIskAmount(data.purchases.estimatedStripeFeesIsk)}
                </p>
              </section>
              {telegram.data && (
                <section className="econ-card" aria-label="Telegram Game Studio">
                  <h2>Telegram Game Studio</h2>
                  <p className="econ-card-figure">{formatUsd(telegram.data.revenueUsd)}</p>
                  <p className="econ-card-note">
                    {formatCount(telegram.data.starsSold)} Stars · {formatCount(telegram.data.purchases)} kaup · {formatCount(telegram.data.buyers)} kaupendur · {formatCount(telegram.data.telegramUsers)} notendur<br />
                    {formatCount(telegram.data.builds)} smíðar ({formatCount(telegram.data.failedBuilds)} mistókust) · AI-kostnaður {formatUsd(telegram.data.aiCostUsd)}<br />
                    Framlegð {formatUsd(telegram.data.marginUsd)}
                    {telegram.data.costCoverage !== null && <> · tekjur {telegram.data.costCoverage.toFixed(1)}× kostnaður</>}
                    {telegram.data.avgCreateCostUsd !== null && <> · meðalsmíð {formatUsd(telegram.data.avgCreateCostUsd)}</>}
                  </p>
                  {telegram.data.costCoverage !== null && telegram.data.costCoverage < 2 && (
                    <p className="econ-card-warn">Tekjur ná ekki tvöföldum kostnaði — endurskoða pakkaverð í shared/telegramStudio.ts.</p>
                  )}
                  <p className="econ-card-note">
                    {telegram.data.packs.map(pack => `${pack.title}: ${pack.stars}⭐ = ${pack.credits} inn. (${pack.sold} seld)`).join(" · ")}<br />
                    1 Star ≈ {formatUsd(telegram.data.starNetUsd)} nettó eftir hlut Telegram.
                  </p>
                </section>
              )}
              <section className="econ-card">
                <h2>Forsendur</h2>
                <dl className="econ-assumptions">
                  <div>
                    <dt>Virði inneignar</dt>
                    <dd>
                      {formatIskAmount(data.assumptions.creditValueIsk)} nettó
                      <small>{data.assumptions.creditValueSource === "purchases" ? "meðalverð greiddra kaupa" : "listaverð Grunns"}</small>
                    </dd>
                  </div>
                  <div>
                    <dt>Virði fyrir PayPal-gjöld</dt>
                    <dd>
                      {formatIskAmount(data.assumptions.creditValueBeforeFeesIsk)}
                      <small>án vsk, áður en greiðslugjöld eru dregin frá</small>
                    </dd>
                  </div>
                  <div>
                    <dt>Gengi USD</dt>
                    <dd>
                      {formatIskAmount(data.assumptions.usdIsk)}
                      <small>{data.assumptions.usdIskSource === "env" ? "úr stillingu USD_ISK_RATE" : "sjálfgefið gengi"}</small>
                    </dd>
                  </div>
                  <div>
                    <dt>Gjöld</dt>
                    <dd>
                      PayPal {formatPercent(data.assumptions.stripeFeeRate)} + {formatIskAmount(data.assumptions.stripeFixedFeeIsk)} á kaup · OpenRouter {formatPercent(data.assumptions.openRouterFeeRate)}
                      <small>OpenRouter-gjaldið er áætlað úthlutun á kaupgjaldi; það er ekki markup á API-notkun</small>
                    </dd>
                  </div>
                  <div>
                    <dt>Áætluð Manus-mynd</dt>
                    <dd>
                      {data.assumptions.estimatedImageCostUsd === null ? "Ómæld" : formatUsd(data.assumptions.estimatedImageCostUsd)}
                      <small>listaverðsáætlun; hægt að breyta með MANUS_IMAGE_ESTIMATED_COST_USD</small>
                    </dd>
                  </div>
                </dl>
              </section>
            </aside>
          </div>

          <section className="credits-history econ-section" aria-labelledby="econ-ai-title">
            <div className="econ-section-head">
              <h2 id="econ-ai-title">AI-notkun eftir tegund</h2>
              <span>{formatCount(data.aiUsage.events)} köll · {formatTokens(data.aiUsage.promptTokens + data.aiUsage.completionTokens)} tákn</span>
            </div>
            <div className="econ-usage-grid">
              <div className="credits-table-wrap">
                <table>
                  <thead>
                    <tr><th>Tegund</th><th>Köll</th><th>Kostnaður</th><th>Áætlun</th></tr>
                  </thead>
                  <tbody>
                    {data.aiUsage.byCategory.map(row => (
                      <tr key={row.key}>
                        <td>{CATEGORY_LABEL[row.key] ?? row.key}</td>
                        <td>{formatCount(row.events)}</td>
                        <td>{formatIskAmount(row.costIsk)}</td>
                        <td>{row.unmeasured > 0 ? "Ómælt" : row.estimated ? "Áætlað" : "Mælt"}</td>
                      </tr>
                    ))}
                    {data.marketingImages.jobs > 0 && (
                      <tr>
                        <td>Markaðsmyndir</td>
                        <td>{formatCount(data.marketingImages.jobs)}</td>
                        <td>{formatIskAmount(data.marketingImages.costIsk)}</td>
                        <td>{data.marketingImages.unmeasured > 0 ? "Ómælt" : data.marketingImages.estimated > 0 ? "Áætlað" : "Mælt"}</td>
                      </tr>
                    )}
                    {data.aiUsage.byCategory.length === 0 && data.marketingImages.jobs === 0 && (
                      <tr><td colSpan={4} className="credits-empty">Engin mæld AI-notkun á tímabilinu.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
              <div className="credits-table-wrap">
                <table>
                  <thead>
                    <tr><th>Provider</th><th>Köll</th><th>Kostnaður</th><th>Áætlun</th></tr>
                  </thead>
                  <tbody>
                    {data.aiUsage.byProvider.map(row => (
                      <tr key={row.key}>
                        <td>{PROVIDER_LABEL[row.key] ?? row.key}</td>
                        <td>{formatCount(row.events)}</td>
                        <td>{formatIskAmount(row.costIsk)}</td>
                        <td>{row.unmeasured > 0 ? "Ómælt" : row.estimated ? "Áætlað" : "Mælt"}</td>
                      </tr>
                    ))}
                    {data.aiUsage.byProvider.length === 0 && (
                      <tr><td colSpan={4} className="credits-empty">Engin provider-færsla.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </section>

          <section className="credits-history econ-section" aria-labelledby="econ-recent-title">
            <h2 id="econ-recent-title">Nýjustu smíðar</h2>
            {data.recent.length === 0 ? (
              <p className="credits-empty">Engar smíðar á tímabilinu.</p>
            ) : (
              <div className="credits-table-wrap">
                <table className="credits-table econ-table">
                  <thead>
                    <tr>
                      <th scope="col">Dagsetning</th>
                      <th scope="col">Verkefni</th>
                      <th scope="col">Tegund</th>
                      <th scope="col">Staða</th>
                      <th scope="col">Líkan</th>
                      <th scope="col">Tími</th>
                      <th scope="col">Tokens inn / út</th>
                      <th scope="col">Kostnaður</th>
                      <th scope="col">Tekjur</th>
                      <th scope="col">Framlegð</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.recent.map(row => (
                      <tr key={row.id}>
                        <td>{formatIsDateTime(row.createdAt)}</td>
                        <td>
                          <Link href={`/projects/${row.projectId}`} className="econ-project">
                            {row.projectName}
                          </Link>
                        </td>
                        <td>{KIND_LABEL[row.kind] ?? row.kind}</td>
                        <td>
                          <span className={`credits-status is-${row.status === "succeeded" ? "paid" : row.status === "failed" ? "failed" : "pending"}`}>{STATUS_LABEL[row.status] ?? row.status}</span>
                        </td>
                        <td>{row.model ? modelLabel(row.model) : "—"}</td>
                        <td>{formatSeconds(row.seconds)}</td>
                        <td>{row.measured ? `${formatTokens(row.promptTokens)} / ${formatTokens(row.completionTokens)}` : "ekki mælt"}</td>
                        <td>{row.measured ? `${formatIskAmount(row.costIsk)}${row.estimated ? "*" : ""}` : "—"}</td>
                        <td>{row.revenueIsk > 0 ? formatIskAmount(row.revenueIsk) : "—"}</td>
                        <td className={marginTone(row.margin)}>{row.measured ? (row.revenueIsk > 0 ? formatPercent(row.margin) : "tap") : "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {data.recent.some(row => row.estimated) && <p className="econ-footnote">* Áætlað út frá listaverði Manus-líkans.</p>}
          </section>
        </>
      )}
      {user && <AdminCredits currentOpenId={user.openId} layoutReady={!report.isLoading} />}
    </Shell>
  );
}
