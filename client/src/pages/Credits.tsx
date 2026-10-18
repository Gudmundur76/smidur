import { useEffect, useRef, useState } from "react";
import { Link, useSearch } from "wouter";
import { ArrowLeft, Check, CreditCard, Loader2, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { BUILD_COST_CREDITS, VISUAL_ASSET_COST_CREDITS } from "@shared/const";
import { CREDIT_PACKS, buildsForCredits, formatCount, formatEur, formatUsd, formatIsk, type CreditPackId } from "@shared/creditPacks";
import { formatIsDateTime } from "@shared/icelandicDate";
import { useAuth } from "@/_core/hooks/useAuth";
import { startLogin } from "@/const";
import { trpc } from "@/lib/trpc";
import { StripeCheckout } from "@/components/billing/StripeCheckout";
import { LangSwitch, useLang, useT } from "@/lib/i18n";

type ConfirmState = "idle" | "checking" | "paid" | "pending" | "expired" | "failed" | "error";

const STATUS_LABEL: Record<string, { is: string; en: string }> = {
  paid: { is: "Greitt", en: "Paid" },
  pending: { is: "Í vinnslu", en: "Processing" },
  expired: { is: "Ekki lokið", en: "Not completed" },
  failed: { is: "Mistókst", en: "Failed" },
};

const CONFIRM_INTERVAL_MS = 2500;
const CONFIRM_MAX_ATTEMPTS = 12;

export default function Credits() {
  const { isAuthenticated, loading: authLoading } = useAuth();
  const t = useT();
  const { lang } = useLang();
  const search = useSearch();
  const params = new URLSearchParams(search);
  // Stripe returns to /inneign?kaup=<checkout session id> (embedded and hosted checkout alike).
  const returnedSession = params.get("kaup");
  const cancelled = params.get("stada") === "haett";

  const utils = trpc.useUtils();
  const packsQuery = trpc.billing.packs.useQuery(undefined, { retry: false });
  const balance = trpc.credits.balance.useQuery(undefined, { enabled: isAuthenticated, retry: false });
  const purchases = trpc.billing.purchases.useQuery(undefined, { enabled: isAuthenticated, retry: false });
  const stripeConfirm = trpc.billing.confirm.useMutation();
  const confirmRef = useRef((id: string) => stripeConfirm.mutateAsync({ sessionId: id }));
  confirmRef.current = (id: string) => stripeConfirm.mutateAsync({ sessionId: id });

    const [selectedPack, setSelectedPack] = useState<CreditPackId | null>(null);
  const [justPaid, setJustPaid] = useState<number | null>(null);
  const checkoutRef = useRef<HTMLElement>(null);
  const [confirmState, setConfirmState] = useState<ConfirmState>("idle");
  const [confirmedCredits, setConfirmedCredits] = useState<number | null>(null);

  const stripeReady = packsQuery.data?.stripe === true;
  const publishableKey = packsQuery.data?.stripePublishableKey ?? null;
  const stripeTest = packsQuery.data?.stripeTest === true;
  const billingReady = packsQuery.isLoading || (stripeReady && Boolean(publishableKey));
  const selected = CREDIT_PACKS.find(pack => pack.id === selectedPack) ?? null;

  const choose = (packId: CreditPackId) => {
    if (!isAuthenticated) {
      startLogin("/inneign");
      return;
    }
    setJustPaid(null);
    setSelectedPack(packId);
    requestAnimationFrame(() => checkoutRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };

  const handlePaid = (credits: number) => {
    setSelectedPack(null);
    setJustPaid(credits);
    void utils.credits.balance.invalidate();
    void utils.billing.purchases.invalidate();
    toast.success(t(`Greiðsla staðfest — ${credits} inneignir bættust við.`, `Payment confirmed — ${credits} build credits added.`));
  };

  useEffect(() => {
    if (!returnedSession || !isAuthenticated) return;
    let stopped = false;
    let attempts = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const run = async () => {
      attempts += 1;
      try {
        const result = await confirmRef.current(returnedSession);
        if (stopped) return;
        if (result.status === "paid") {
          setConfirmedCredits(result.credits);
          setConfirmState("paid");
          void utils.credits.balance.invalidate();
          void utils.billing.purchases.invalidate();
          return;
        }
        if (result.status === "expired" || result.status === "failed") {
          setConfirmState(result.status);
          void utils.billing.purchases.invalidate();
          return;
        }
        if (attempts < CONFIRM_MAX_ATTEMPTS) {
          setConfirmState("checking");
          timer = setTimeout(run, CONFIRM_INTERVAL_MS);
        } else {
          setConfirmState("pending");
        }
      } catch {
        if (!stopped) setConfirmState("error");
      }
    };
    setConfirmState("checking");
    void run();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }, [returnedSession, isAuthenticated, utils]);

  const rows = purchases.data ?? [];

  return (
    <div className="credits-page">
      <header className="credits-top">
        <Link href="/stofa" className="credits-back">
          <ArrowLeft size={15} aria-hidden="true" />
          {t("Til baka", "Back")}
        </Link>
        <span className="credits-brand">Amplify</span>
        <LangSwitch className="credits-lang" />
      </header>

      <main className="credits-main">
        <section className="credits-hero" aria-labelledby="credits-title">
          <div>
            <span className="eyebrow">{t("Inneign · greitt eftir notkun", "Build credits · pay as you go")}</span>
            <h1 id="credits-title">
              {t("Byggðu meira.", "Build more.")}
              <br />
              <em>{t("Borgaðu fyrir það sem þú notar.", "Pay for what you use.")}</em>
            </h1>
            <p>
              {t(`Hver bygging kostar ${BUILD_COST_CREDITS} inneignir og hver mynd í Visual Kit ${VISUAL_ASSET_COST_CREDITS}. Engin binding — keyptu meira þegar þú þarft.`, `Each build costs ${BUILD_COST_CREDITS} credits and each Visual Kit image ${VISUAL_ASSET_COST_CREDITS}. No lock-in — buy more when you need it.`)}
            </p>
          </div>
          <div className="credits-balance" aria-live="polite">
            <span>{t("Staðan þín", "Your balance")}</span>
            <strong>{isAuthenticated ? balance.data ?? "—" : "—"}</strong>
            <small>{t("inneignir", "credits")}</small>
          </div>
        </section>

        {returnedSession && !isAuthenticated && !authLoading && (
          <div className="credits-notice" role="status">
            {t("Skráðu þig inn til að sjá stöðu greiðslunnar.", "Sign in to see the payment status.")}
            <button
              type="button"
              className="credits-inline-login"
              onClick={() => startLogin(`/inneign?kaup=${encodeURIComponent(returnedSession)}`)}
            >
              {t("Skrá inn", "Sign in")}
            </button>
          </div>
        )}
        {returnedSession && isAuthenticated && (
          <div className={`credits-notice ${confirmState === "paid" ? "is-success" : confirmState === "error" || confirmState === "failed" ? "is-error" : ""}`} role="status">
            {confirmState === "paid" && (
              <>
                <Check size={16} aria-hidden="true" />
                {t(`Greiðsla staðfest — ${confirmedCredits ?? ""} inneignir bættust við aðganginn þinn.`, `Payment confirmed — ${confirmedCredits ?? ""} build credits added to your account.`)}
              </>
            )}
            {(confirmState === "checking" || confirmState === "idle") && (
              <>
                <Loader2 size={16} className="spin" aria-hidden="true" />
                {t("Staðfesti greiðsluna hjá Stripe…", "Confirming the payment with Stripe…")}
              </>
            )}
            {confirmState === "pending" && <>{t("Greiðslan er enn í vinnslu. Inneignin bætist sjálfkrafa við þegar Stripe staðfestir hana.", "The payment is still processing. Credits are added automatically once Stripe confirms it.")}</>}
            {confirmState === "expired" && <>{t("Greiðslusíðan rann út áður en greitt var. Engin upphæð var gjaldfærð.", "The checkout session expired before payment. No amount was charged.")}</>}
            {confirmState === "failed" && <>{t("Ekki tókst að staðfesta greiðsluna. Hafðu samband ef upphæð var gjaldfærð.", "Could not confirm the payment. Contact us if you were charged.")}</>}
            {confirmState === "error" && <>{t("Ekki tókst að sækja stöðu greiðslunnar. Endurhlaðið síðuna eftir smástund.", "Could not fetch the payment status. Reload the page in a moment.")}</>}
          </div>
        )}
        {cancelled && !returnedSession && (
          <div className="credits-notice" role="status">
            {t("Hætt var við greiðsluna. Engin upphæð var gjaldfærð.", "The payment was cancelled. No amount was charged.")}
          </div>
        )}
        {stripeTest && (
          <div className="credits-notice is-test" role="note">
            <CreditCard size={16} aria-hidden="true" />
            {t("Prófunarhamur: engar raunverulegar greiðslur. Notaðu kortið", "Test mode: no real payments. Use the card")} <code>4242 4242 4242 4242</code>{t(", hvaða framtíðardagsetningu sem er og hvaða CVC sem er.", ", any future expiry date and any CVC.")}
          </div>
        )}
        {justPaid !== null && (
          <div className="credits-notice is-success" role="status">
            <Check size={16} aria-hidden="true" />
            {t(`Greiðsla staðfest — ${justPaid} inneignir bættust við aðganginn þinn.`, `Payment confirmed — ${justPaid} build credits added to your account.`)}
          </div>
        )}
        {!billingReady && (
          <div className="credits-notice is-error" role="status">
            {t("Greiðslur eru ekki virkar enn. Reyndu aftur síðar.", "Payments are not available yet. Try again later.")}
          </div>
        )}

        {selected && isAuthenticated && publishableKey ? (
          <section ref={checkoutRef} className="credits-checkout" aria-labelledby="credits-checkout-title">
            <ol className="credits-steps" aria-label={t("Skref", "Steps")}>
              <li className="is-done">
                <span>01</span>{t("Pakki", "Pack")}
              </li>
              <li className="is-current" aria-current="step">
                <span>02</span>{t("Greiðsla", "Payment")}
              </li>
              <li>
                <span>03</span>{t("Inneign", "Credits")}
              </li>
            </ol>
            <div className="credits-checkout-grid">
              <div className="credits-checkout-summary">
                <span className="eyebrow">{t("Pöntunin þín", "Your order")}</span>
                <h2 id="credits-checkout-title">{t(selected.name, selected.nameEn)}</h2>
                <dl className="credits-checkout-lines">
                  <div>
                    <dt>{t("Inneignir", "Credits")}</dt>
                    <dd>{formatCount(selected.credits, lang)}</dd>
                  </div>
                  <div>
                    <dt>{t("Dugar í", "Covers")}</dt>
                    <dd>≈ {buildsForCredits(selected.credits)} {t("byggingar", "builds")}</dd>
                  </div>
                  <div className="is-total">
                    <dt>{t("Samtals", "Total")}</dt>
                    <dd>{lang === "en" ? formatUsd(selected.priceUsdCents) : formatIsk(selected.priceIsk)}</dd>
                  </div>
                </dl>
                <p className="credits-checkout-note">{t("Verð í íslenskum krónum, virðisaukaskattur innifalinn. Engin áskrift, engin binding.", "Prices include VAT. No subscription, no lock-in.")}</p>
                <button type="button" className="credits-checkout-close" onClick={() => setSelectedPack(null)}>
                  <ArrowLeft size={14} aria-hidden="true" /> {t("Breyta pakka", "Change pack")}
                </button>
              </div>
              <div className="credits-checkout-pay">
                <div className="credits-checkout-pay-head">
                  <strong>{t("Greiðsluupplýsingar", "Payment details")}</strong>
                  <span>
                    <ShieldCheck size={13} aria-hidden="true" /> {t("Dulkóðað", "Encrypted")}
                  </span>
                </div>
                <StripeCheckout publishableKey={publishableKey} packId={selected.id} currency={lang === "en" ? "usd" : "isk"} />
              </div>
            </div>
          </section>
        ) : (
          <section className="credits-packs" aria-label={t("Inneignapakkar", "Credit packs")}>
            {CREDIT_PACKS.map(pack => {
                        return (
                <article key={pack.id} className={`credits-pack${pack.highlight ? " is-highlight" : ""}`}>
                  {pack.highlight && <span className="credits-pack-flag">{t("Vinsælast", "Most popular")}</span>}
                  <h2>{t(pack.name, pack.nameEn)}</h2>
                  <p className="credits-pack-amount">
                    <strong>{formatCount(pack.credits, lang)}</strong> {t("inneignir", "credits")}
                  </p>
                  <p className="credits-pack-builds">≈ {buildsForCredits(pack.credits)} {t("byggingar", "builds")}</p>
                  <p className="credits-pack-desc">{t(pack.description, pack.descriptionEn)}</p>
                  <p className="credits-pack-price">{lang === "en" ? formatUsd(pack.priceUsdCents) : formatIsk(pack.priceIsk)}</p>
                  <button
                    type="button"
                    className={`credits-buy${selectedPack === pack.id ? " is-selected" : ""}`}
                    onClick={() => choose(pack.id)}
                    disabled={!billingReady || authLoading}
                        aria-pressed={selectedPack === pack.id}
                  >
                    {!isAuthenticated ? (
                      t("Skráðu þig inn til að kaupa", "Sign in to buy")
                    ) : selectedPack === pack.id ? (
                      <>
                        <Check size={15} aria-hidden="true" /> {t("Valið", "Selected")}
                      </>
                    ) : (
                      t(`Kaupa ${pack.name}`, `Buy ${pack.nameEn}`)
                    )}
                  </button>
                </article>
              );
            })}
          </section>
        )}

        {isAuthenticated && (
          <section className="credits-history" aria-labelledby="credits-history-title">
            <h2 id="credits-history-title">{t("Kaupsaga", "Purchase history")}</h2>
            {purchases.isLoading ? (
              <p className="credits-empty">{t("Sæki kaupsögu…", "Loading purchases…")}</p>
            ) : rows.length === 0 ? (
              <p className="credits-empty">{t("Engin kaup enn. Fyrstu inneignirnar fylgdu nýskráningu.", "No purchases yet. Your first build credits came with sign-up.")}</p>
            ) : (
              <div className="credits-table-wrap">
                <table className="credits-table">
                  <thead>
                    <tr>
                      <th scope="col">{t("Dagsetning", "Date")}</th>
                      <th scope="col">{t("Pakki", "Pack")}</th>
                      <th scope="col">{t("Inneignir", "Credits")}</th>
                      <th scope="col">{t("Upphæð", "Amount")}</th>
                      <th scope="col">{t("Staða", "Status")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map(row => (
                      <tr key={row.id}>
                        <td>{formatIsDateTime(row.paidAt ?? row.createdAt, lang)}</td>
                        <td>{t(row.packName, CREDIT_PACKS.find(pack => pack.name === row.packName)?.nameEn ?? row.packName)}</td>
                        <td>{formatCount(row.credits, lang)}</td>
                        <td>{row.currency === "usd" && row.amountMinor ? formatUsd(row.amountMinor) : row.currency === "eur" && row.amountMinor ? formatEur(row.amountMinor, lang) : formatIsk(row.amountIsk, lang)}</td>
                        <td>
                          <span className={`credits-status is-${row.status}`}>{STATUS_LABEL[row.status] ? STATUS_LABEL[row.status][lang] : row.status}</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}

        <p className="credits-fineprint">
          <ShieldCheck size={14} aria-hidden="true" />
          {t("Greiðslur fara fram hjá Stripe og eru gjaldfærðar í íslenskum krónum. Amplify sér hvorki né geymir kortaupplýsingar.", "Payments are handled by Stripe and charged in ISK. Amplify never sees or stores card details.")}
        </p>
      </main>
    </div>
  );
}
