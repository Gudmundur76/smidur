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
import { AdminPromoCodes } from "@/components/admin/AdminPromoCodes";
import { useLang, useT } from "@/lib/i18n";

type Text = { is: string; en: string };

const KIND_LABEL: Record<string, Text> = {
  create: { is: "Ný smíð", en: "New build" },
  edit: { is: "Breyting", en: "Edit" },
  fix: { is: "Lagfæring", en: "Fix" },
};
const STATUS_LABEL: Record<string, Text> = {
  succeeded: { is: "Tókst", en: "Succeeded" },
  failed: { is: "Mistókst", en: "Failed" },
  running: { is: "Í gangi", en: "Running" },
};
const CATEGORY_LABEL: Record<string, Text> = {
  suggestion: { is: "Smiðsgreind", en: "Amplify AI" },
  design_plan: { is: "Hönnunaráætlun", en: "Design plan" },
  architect: { is: "App-arkitekt", en: "App architect" },
  codegen: { is: "Kóðagerð", en: "Code generation" },
  visual: { is: "Visual Kit", en: "Visual Kit" },
  marketing_copy: { is: "Markaðstexti", en: "Marketing copy" },
};
const PROVIDER_LABEL: Record<string, Text> = {
  openrouter: { is: "OpenRouter", en: "OpenRouter" },
  manus: { is: "Manus", en: "Manus" },
};

function marginTone(margin: number | null) {
  if (margin === null) return "";
  if (margin >= 0.8) return "is-good";
  if (margin >= 0.5) return "is-warn";
  return "is-bad";
}

function Shell({ children }: { children: ReactNode }) {
  const t = useT();
  return (
    <div className="credits-page econ-page">
      <header className="credits-top">
        <Link href="/stofa" className="credits-back">
          <ArrowLeft size={15} aria-hidden="true" />
          {t("Til baka", "Back")}
        </Link>
        <span className="credits-brand">{t("Amplify · Stjórnborð", "Amplify · Admin")}</span>
      </header>
      <main className="credits-main">{children}</main>
    </div>
  );
}

export default function Economics() {
  const { user, isAuthenticated, loading } = useAuth();
  const t = useT();
  const { lang } = useLang();
  const isAdmin = user?.role === "admin";
  const [days, setDays] = useState<EconomicsPeriod>(30);
  const report = trpc.admin.economics.useQuery({ days }, { enabled: isAdmin, retry: false, refetchOnWindowFocus: false });
  const telegram = trpc.admin.telegramStudio.useQuery({ days }, { enabled: isAdmin, retry: false, refetchOnWindowFocus: false });

  if (loading) {
    return (
      <Shell>
        <p className="credits-empty" role="status">
          <Loader2 size={16} className="spin" aria-hidden="true" /> {t("Sæki aðgang…", "Loading access…")}
        </p>
      </Shell>
    );
  }
  if (!isAuthenticated) {
    return (
      <Shell>
        <div className="econ-gate">
          <LogIn size={20} aria-hidden="true" />
          <h1>{t("Skráðu þig inn", "Sign in")}</h1>
          <p>{t("Kostnaðar- og framlegðaryfirlitið er aðeins fyrir stjórnendur Amplify.", "The cost and margin overview is for Amplify admins only.")}</p>
          <button type="button" className="credits-buy" onClick={() => startLogin("/kostnadur")}>
            {t("Skrá inn", "Sign in")}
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
          <h1>{t("Aðeins fyrir stjórnendur", "Admins only")}</h1>
          <p>{t("Þessi síða sýnir rekstrartölur Amplify og er ekki aðgengileg venjulegum notendum.", "This page shows Amplify operating figures and is not available to regular users.")}</p>
          <Link href="/stofa" className="credits-buy">
            {t("Aftur á forsíðu", "Back to overview")}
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
          <span className="eyebrow">{t("Stjórnborð · aðeins stjórnendur", "Admin dashboard · admins only")}</span>
          <h1 id="econ-title">
            {t("Kostnaður og", "Build cost and")}
            <br />
            <em>{t("framlegð smíða.", "margin.")}</em>
          </h1>
          <p>{t("Heildarkostnaður gervigreindar — skipulag, arkitekt, kóði og myndir — borinn saman við nettóverð notaðra inneigna. Endurgreiddar inneignir skila engum tekjum; Stripe- og provider-gjöld eru sýnd sér sem áætlun.", "Total AI cost — planning, architecture, code and images — compared with the net price of the credits used. Refunded credits bring no revenue; Stripe and provider fees are shown separately as estimates.")}</p>
        </div>
        <div className="econ-period" role="group" aria-label={t("Tímabil", "Period")}>
          {ECONOMICS_PERIODS.map(period => (
            <button key={period} type="button" className={period === days ? "is-active" : ""} aria-pressed={period === days} onClick={() => setDays(period)}>
              {t(`${period} dagar`, `${period} days`)}
            </button>
          ))}
        </div>
      </section>

      {report.isLoading && (
        <p className="credits-empty" role="status">
          <Loader2 size={16} className="spin" aria-hidden="true" /> {t("Reikna yfirlit…", "Computing the overview…")}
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
          <section className="econ-kpis" aria-label={t("Lykiltölur", "Key figures")}>
            <article className="econ-kpi">
              <span>{t("Nettótekjur af notkun", "Net revenue from usage")}</span>
              <strong>{formatIskAmount(totals.revenueIsk, lang)}</strong>
              <small>{t(`${formatCount(totals.creditsEarned)} inneignir · án vsk og áætlaðra Stripe-gjalda`, `${formatCount(totals.creditsEarned, lang)} credits · excl. VAT and estimated Stripe fees`)}</small>
            </article>
            <article className="econ-kpi">
              <span>{t("AI-kostnaður alls", "Total AI cost")}</span>
              <strong>{formatIskAmount(totals.costIsk, lang)}</strong>
              <small>{formatUsd(totals.costUsd, lang)}{data.aiUsage.estimatedEvents + data.marketingImages.estimated > 0 ? t(" · að hluta áætlað", " · partly estimated") : ""}</small>
            </article>
            <article className={`econ-kpi is-feature ${marginTone(totals.margin)}`}>
              <span>{t("Framlegð", "Margin")}</span>
              <strong>{formatPercent(totals.margin, lang)}</strong>
              <small>{t(`${formatIskAmount(totals.profitIsk)} eftir AI og áætluðum greiðslugjöldum`, `${formatIskAmount(totals.profitIsk, lang)} after AI and estimated payment fees`)}</small>
            </article>
            <article className="econ-kpi">
              <span>{t("Inneignir notaðar", "Credits used")}</span>
              <strong>{formatCount(data.credits.consumed, lang)}</strong>
              <small>{t(`${formatCount(data.credits.refunded)} endurgreiddar af ${formatCount(data.credits.charged)}`, `${formatCount(data.credits.refunded, lang)} refunded of ${formatCount(data.credits.charged, lang)}`)}</small>
            </article>
            <article className="econ-kpi">
              <span>{t("Smíðar", "Builds")}</span>
              <strong>
                {formatCount(totals.succeeded, lang)}
                <em> / {formatCount(totals.builds, lang)}</em>
              </strong>
              <small>
                {t(
                  `tókust · ${formatCount(totals.failed)} mistókust${totals.running ? ` · ${totals.running} í gangi` : ""}`,
                  `succeeded · ${formatCount(totals.failed, lang)} failed${totals.running ? ` · ${totals.running} running` : ""}`,
                )}
              </small>
            </article>
            <article className="econ-kpi">
              <span>{t("Meðalkostnaður á smíð", "Average cost per build")}</span>
              <strong>{totals.avgCostIsk === null ? "—" : formatIskAmount(totals.avgCostIsk, lang)}</strong>
              <small>{t(`allar mældar AI-aðgerðir smíðarinnar · tími ${formatSeconds(totals.avgSeconds)}`, `all measured AI operations of the build · time ${formatSeconds(totals.avgSeconds, lang)}`)}</small>
            </article>
          </section>

          {(totals.unmeasured > 0 || totals.estimated > 0 || totals.unmeasuredCalls > 0 || data.aiUsage.unmeasuredEvents > 0 || data.marketingImages.unmeasured > 0 || data.truncated) && (
            <div className="credits-notice" role="note">
              <Info size={16} aria-hidden="true" />
              <span>
                {totals.unmeasured > 0 && <>{t(`${formatCount(totals.unmeasured)} smíðar eru frá því fyrir kostnaðarmælingu og eru ekki taldar með.`, `${formatCount(totals.unmeasured, lang)} builds predate cost tracking and are not counted.`)} </>}
                {(totals.estimated > 0 || data.aiUsage.estimatedEvents > 0 || data.marketingImages.estimated > 0) && <>{t("Hluti Manus-kostnaðar er áætlaður út frá listaverði; álagning Manus er ekki þekkt.", "Part of the Manus cost is estimated from list prices; the Manus markup is not known.")} </>}
                {(totals.unmeasuredCalls > 0 || data.aiUsage.unmeasuredEvents > 0 || data.marketingImages.unmeasured > 0) && <>{t(`${formatCount(totals.unmeasuredCalls + data.aiUsage.unmeasuredEvents + data.marketingImages.unmeasured)} köll hafa engan kostnaðargrunn og eru talin sem 0 kr.`, `${formatCount(totals.unmeasuredCalls + data.aiUsage.unmeasuredEvents + data.marketingImages.unmeasured, lang)} calls have no cost basis and count as 0.`)} </>}
                {data.truncated && <>{t("Aðeins nýjustu 5.000 smíðarnar eru taldar.", "Only the 5,000 most recent builds are counted.")}</>}
              </span>
            </div>
          )}

          <div className="econ-grid">
            <section className="credits-history econ-section" aria-labelledby="econ-models-title">
              <h2 id="econ-models-title">{t("Eftir líkani", "By model")}</h2>
              {data.byModel.length === 0 ? (
                <p className="credits-empty">{t("Engar mældar smíðar á tímabilinu.", "No measured builds in this period.")}</p>
              ) : (
                <div className="credits-table-wrap">
                  <table className="credits-table econ-table">
                    <thead>
                      <tr>
                        <th scope="col">{t("Líkan", "Model")}</th>
                        <th scope="col">{t("Smíðar", "Builds")}</th>
                        <th scope="col">{t("Tókust", "Succeeded")}</th>
                        <th scope="col">{t("Meðaltími", "Avg time")}</th>
                        <th scope="col">{t("Meðalkostn.", "Avg cost")}</th>
                        <th scope="col">{t("Alls", "Total")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.byModel.map(row => (
                        <tr key={row.model ?? "unknown"}>
                          <td>
                            <span className="econ-model">{modelLabel(row.model)}</span>
                            <span className="econ-provider">
                              {modelProvider(row.model)}
                              {row.estimated ? t(" · áætlað", " · estimated") : ""}
                            </span>
                          </td>
                          <td>{formatCount(row.builds, lang)}</td>
                          <td>{formatPercent(row.builds ? row.succeeded / row.builds : null, lang)}</td>
                          <td>{formatSeconds(row.avgSeconds, lang)}</td>
                          <td>{formatIskAmount(row.avgCostIsk, lang)}</td>
                          <td>{formatIskAmount(row.costIsk, lang)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <aside className="econ-side" aria-label={t("Forsendur og staða", "Assumptions and status")}>
              <section className="econ-card">
                <h2>OpenRouter</h2>
                {data.openRouter ? (
                  <>
                    <p className="econ-card-figure">{data.openRouter.remainingUsd === null ? t("Ótakmarkað", "Unlimited") : formatUsd(data.openRouter.remainingUsd, lang)}</p>
                    <p className="econ-card-note">
                      {t(
                        `eftir á lyklinum${data.openRouter.limitUsd !== null ? ` af ${formatUsd(data.openRouter.limitUsd)}` : ""} · notað alls ${formatUsd(data.openRouter.usageUsd)}`,
                        `left on the key${data.openRouter.limitUsd !== null ? ` of ${formatUsd(data.openRouter.limitUsd, lang)}` : ""} · ${formatUsd(data.openRouter.usageUsd, lang)} used in total`,
                      )}
                    </p>
                    {data.openRouter.remainingUsd !== null && data.openRouter.remainingUsd < 5 && (
                      <p className="econ-card-warn">{t("Lítið eftir: smíðar falla þá yfir á Manus-líkönin.", "Running low: builds then fall back to Manus models.")}</p>
                    )}
                  </>
                ) : (
                  <p className="econ-card-note">{t("Lykill ekki stilltur eða staða ekki tiltæk. Smíðar nota Manus-líkönin.", "No key configured or status unavailable. Builds use Manus models.")}</p>
                )}
              </section>
              <section className="econ-card">
                <h2>{t("Greidd kaup á tímabilinu", "Paid purchases in this period")}</h2>
                <p className="econ-card-figure">{formatIsk(data.purchases.amountIsk, lang)}</p>
                <p className="econ-card-note">
                  {t(`${formatCount(data.purchases.count)} kaup · ${formatCount(data.purchases.credits)} inneignir`, `${formatCount(data.purchases.count, lang)} purchases · ${formatCount(data.purchases.credits, lang)} credits`)}<br />
                  {t(`${formatIskAmount(data.purchases.amountExVatIsk)} án vsk · áætluð Stripe-gjöld ${formatIskAmount(data.purchases.estimatedStripeFeesIsk)}`, `${formatIskAmount(data.purchases.amountExVatIsk, lang)} excl. VAT · estimated Stripe fees ${formatIskAmount(data.purchases.estimatedStripeFeesIsk, lang)}`)}
                </p>
              </section>
              {telegram.data && (
                <section className="econ-card" aria-label="Telegram Game Studio">
                  <h2>Telegram Game Studio</h2>
                  <p className="econ-card-figure">{formatUsd(telegram.data.revenueUsd, lang)}</p>
                  <p className="econ-card-note">
                    {t(`${formatCount(telegram.data.starsSold)} Stars · ${formatCount(telegram.data.purchases)} kaup · ${formatCount(telegram.data.buyers)} kaupendur · ${formatCount(telegram.data.telegramUsers)} notendur`, `${formatCount(telegram.data.starsSold, lang)} Stars · ${formatCount(telegram.data.purchases, lang)} purchases · ${formatCount(telegram.data.buyers, lang)} buyers · ${formatCount(telegram.data.telegramUsers, lang)} users`)}<br />
                    {t(`${formatCount(telegram.data.builds)} smíðar (${formatCount(telegram.data.failedBuilds)} mistókust) · AI-kostnaður ${formatUsd(telegram.data.aiCostUsd)}`, `${formatCount(telegram.data.builds, lang)} builds (${formatCount(telegram.data.failedBuilds, lang)} failed) · AI cost ${formatUsd(telegram.data.aiCostUsd, lang)}`)}<br />
                    {t(`Framlegð ${formatUsd(telegram.data.marginUsd)}`, `Margin ${formatUsd(telegram.data.marginUsd, lang)}`)}
                    {telegram.data.costCoverage !== null && <>{t(` · tekjur ${telegram.data.costCoverage.toFixed(1)}× kostnaður`, ` · revenue ${telegram.data.costCoverage.toFixed(1)}× cost`)}</>}
                    {telegram.data.avgCreateCostUsd !== null && <>{t(` · meðalsmíð ${formatUsd(telegram.data.avgCreateCostUsd)}`, ` · avg build ${formatUsd(telegram.data.avgCreateCostUsd, lang)}`)}</>}
                  </p>
                  {telegram.data.costCoverage !== null && telegram.data.costCoverage < 2 && (
                    <p className="econ-card-warn">{t("Tekjur ná ekki tvöföldum kostnaði — endurskoða pakkaverð í shared/telegramStudio.ts.", "Revenue does not cover twice the cost — revisit pack pricing in shared/telegramStudio.ts.")}</p>
                  )}
                  <p className="econ-card-note">
                    {telegram.data.packs.map(pack => (lang === "en" ? `${pack.title}: ${pack.stars}⭐ = ${pack.credits} cr. (${pack.sold} sold)` : `${pack.title}: ${pack.stars}⭐ = ${pack.credits} inn. (${pack.sold} seld)`)).join(" · ")}<br />
                    {t(`1 Star ≈ ${formatUsd(telegram.data.starNetUsd)} nettó eftir hlut Telegram.`, `1 Star ≈ ${formatUsd(telegram.data.starNetUsd, lang)} net after Telegram's share.`)}
                  </p>
                </section>
              )}
              <section className="econ-card">
                <h2>{t("Forsendur", "Assumptions")}</h2>
                <dl className="econ-assumptions">
                  <div>
                    <dt>{t("Virði inneignar", "Credit value")}</dt>
                    <dd>
                      {t(`${formatIskAmount(data.assumptions.creditValueIsk)} nettó`, `${formatIskAmount(data.assumptions.creditValueIsk, lang)} net`)}
                      <small>{data.assumptions.creditValueSource === "purchases" ? t("meðalverð greiddra kaupa", "average price of paid purchases") : t("listaverð Grunns", "list price of the Starter pack")}</small>
                    </dd>
                  </div>
                  <div>
                    <dt>{t("Virði fyrir Stripe", "Value before Stripe")}</dt>
                    <dd>
                      {formatIskAmount(data.assumptions.creditValueBeforeFeesIsk, lang)}
                      <small>{t("án vsk, áður en greiðslugjöld eru dregin frá", "excl. VAT, before payment fees are deducted")}</small>
                    </dd>
                  </div>
                  <div>
                    <dt>{t("Gengi USD", "USD rate")}</dt>
                    <dd>
                      {formatIskAmount(data.assumptions.usdIsk, lang)}
                      <small>{data.assumptions.usdIskSource === "env" ? t("úr stillingu USD_ISK_RATE", "from the USD_ISK_RATE setting") : t("sjálfgefið gengi", "default rate")}</small>
                    </dd>
                  </div>
                  <div>
                    <dt>{t("Gjöld", "Fees")}</dt>
                    <dd>
                      Stripe {formatPercent(data.assumptions.stripeFeeRate, lang)} + {formatIskAmount(data.assumptions.stripeFixedFeeIsk, lang)} {t("á kaup", "per purchase")} · OpenRouter {formatPercent(data.assumptions.openRouterFeeRate, lang)}
                      <small>{t("OpenRouter-gjaldið er áætlað úthlutun á kaupgjaldi; það er ekki markup á API-notkun", "The OpenRouter fee is an estimated allocation of the purchase fee; it is not a markup on API usage")}</small>
                    </dd>
                  </div>
                  <div>
                    <dt>{t("Áætluð Manus-mynd", "Estimated Manus image")}</dt>
                    <dd>
                      {data.assumptions.estimatedImageCostUsd === null ? t("Ómæld", "Unmeasured") : formatUsd(data.assumptions.estimatedImageCostUsd, lang)}
                      <small>{t("listaverðsáætlun; hægt að breyta með MANUS_IMAGE_ESTIMATED_COST_USD", "list-price estimate; adjustable via MANUS_IMAGE_ESTIMATED_COST_USD")}</small>
                    </dd>
                  </div>
                </dl>
              </section>
            </aside>
          </div>

          <section className="credits-history econ-section" aria-labelledby="econ-ai-title">
            <div className="econ-section-head">
              <h2 id="econ-ai-title">{t("AI-notkun eftir tegund", "AI usage by type")}</h2>
              <span>{t(`${formatCount(data.aiUsage.events)} köll · ${formatTokens(data.aiUsage.promptTokens + data.aiUsage.completionTokens)} tákn`, `${formatCount(data.aiUsage.events, lang)} calls · ${formatTokens(data.aiUsage.promptTokens + data.aiUsage.completionTokens, lang)} tokens`)}</span>
            </div>
            <div className="econ-usage-grid">
              <div className="credits-table-wrap">
                <table>
                  <thead>
                    <tr><th>{t("Tegund", "Type")}</th><th>{t("Köll", "Calls")}</th><th>{t("Kostnaður", "Cost")}</th><th>{t("Áætlun", "Estimate")}</th></tr>
                  </thead>
                  <tbody>
                    {data.aiUsage.byCategory.map(row => (
                      <tr key={row.key}>
                        <td>{CATEGORY_LABEL[row.key] ? CATEGORY_LABEL[row.key][lang] : row.key}</td>
                        <td>{formatCount(row.events, lang)}</td>
                        <td>{formatIskAmount(row.costIsk, lang)}</td>
                        <td>{row.unmeasured > 0 ? t("Ómælt", "Unmeasured") : row.estimated ? t("Áætlað", "Estimated") : t("Mælt", "Measured")}</td>
                      </tr>
                    ))}
                    {data.marketingImages.jobs > 0 && (
                      <tr>
                        <td>{t("Markaðsmyndir", "Marketing images")}</td>
                        <td>{formatCount(data.marketingImages.jobs, lang)}</td>
                        <td>{formatIskAmount(data.marketingImages.costIsk, lang)}</td>
                        <td>{data.marketingImages.unmeasured > 0 ? t("Ómælt", "Unmeasured") : data.marketingImages.estimated > 0 ? t("Áætlað", "Estimated") : t("Mælt", "Measured")}</td>
                      </tr>
                    )}
                    {data.aiUsage.byCategory.length === 0 && data.marketingImages.jobs === 0 && (
                      <tr><td colSpan={4} className="credits-empty">{t("Engin mæld AI-notkun á tímabilinu.", "No measured AI usage in this period.")}</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
              <div className="credits-table-wrap">
                <table>
                  <thead>
                    <tr><th>Provider</th><th>{t("Köll", "Calls")}</th><th>{t("Kostnaður", "Cost")}</th><th>{t("Áætlun", "Estimate")}</th></tr>
                  </thead>
                  <tbody>
                    {data.aiUsage.byProvider.map(row => (
                      <tr key={row.key}>
                        <td>{PROVIDER_LABEL[row.key] ? PROVIDER_LABEL[row.key][lang] : row.key}</td>
                        <td>{formatCount(row.events, lang)}</td>
                        <td>{formatIskAmount(row.costIsk, lang)}</td>
                        <td>{row.unmeasured > 0 ? t("Ómælt", "Unmeasured") : row.estimated ? t("Áætlað", "Estimated") : t("Mælt", "Measured")}</td>
                      </tr>
                    ))}
                    {data.aiUsage.byProvider.length === 0 && (
                      <tr><td colSpan={4} className="credits-empty">{t("Engin provider-færsla.", "No provider entry.")}</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </section>

          <section className="credits-history econ-section" aria-labelledby="econ-recent-title">
            <h2 id="econ-recent-title">{t("Nýjustu smíðar", "Latest builds")}</h2>
            {data.recent.length === 0 ? (
              <p className="credits-empty">{t("Engar smíðar á tímabilinu.", "No builds in this period.")}</p>
            ) : (
              <div className="credits-table-wrap">
                <table className="credits-table econ-table">
                  <thead>
                    <tr>
                      <th scope="col">{t("Dagsetning", "Date")}</th>
                      <th scope="col">{t("Verkefni", "Project")}</th>
                      <th scope="col">{t("Tegund", "Type")}</th>
                      <th scope="col">{t("Staða", "Status")}</th>
                      <th scope="col">{t("Líkan", "Model")}</th>
                      <th scope="col">{t("Tími", "Time")}</th>
                      <th scope="col">{t("Tokens inn / út", "Tokens in / out")}</th>
                      <th scope="col">{t("Kostnaður", "Cost")}</th>
                      <th scope="col">{t("Tekjur", "Revenue")}</th>
                      <th scope="col">{t("Framlegð", "Margin")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.recent.map(row => (
                      <tr key={row.id}>
                        <td>{formatIsDateTime(row.createdAt, lang)}</td>
                        <td>
                          <Link href={`/projects/${row.projectId}`} className="econ-project">
                            {row.projectName}
                          </Link>
                        </td>
                        <td>{KIND_LABEL[row.kind] ? KIND_LABEL[row.kind][lang] : row.kind}</td>
                        <td>
                          <span className={`credits-status is-${row.status === "succeeded" ? "paid" : row.status === "failed" ? "failed" : "pending"}`}>{STATUS_LABEL[row.status] ? STATUS_LABEL[row.status][lang] : row.status}</span>
                        </td>
                        <td>{row.model ? modelLabel(row.model) : "—"}</td>
                        <td>{formatSeconds(row.seconds, lang)}</td>
                        <td>{row.measured ? `${formatTokens(row.promptTokens, lang)} / ${formatTokens(row.completionTokens, lang)}` : t("ekki mælt", "not measured")}</td>
                        <td>{row.measured ? `${formatIskAmount(row.costIsk, lang)}${row.estimated ? "*" : ""}` : "—"}</td>
                        <td>{row.revenueIsk > 0 ? formatIskAmount(row.revenueIsk, lang) : "—"}</td>
                        <td className={marginTone(row.margin)}>{row.measured ? (row.revenueIsk > 0 ? formatPercent(row.margin, lang) : t("tap", "loss")) : "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {data.recent.some(row => row.estimated) && <p className="econ-footnote">{t("* Áætlað út frá listaverði Manus-líkans.", "* Estimated from the Manus model list price.")}</p>}
          </section>
        </>
      )}
      {user && <AdminCredits currentOpenId={user.openId} layoutReady={!report.isLoading} />}
      {user && <AdminPromoCodes />}
    </Shell>
  );
}
