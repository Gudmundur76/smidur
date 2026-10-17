import { useEffect, useRef, useState } from "react";
import { Link, useSearch } from "wouter";
import { ArrowLeft, Check, CreditCard, Loader2, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { BUILD_COST_CREDITS, VISUAL_ASSET_COST_CREDITS } from "@shared/const";
import { CREDIT_PACKS, buildsForCredits, formatCount, formatEur, formatIsk, type CreditPackId } from "@shared/creditPacks";
import { formatIsDateTime } from "@shared/icelandicDate";
import { useAuth } from "@/_core/hooks/useAuth";
import { startLogin } from "@/const";
import { trpc } from "@/lib/trpc";
import { StripeCheckout } from "@/components/billing/StripeCheckout";

type ConfirmState = "idle" | "checking" | "paid" | "pending" | "expired" | "failed" | "error";

const STATUS_LABEL: Record<string, string> = {
  paid: "Greitt",
  pending: "Í vinnslu",
  expired: "Ekki lokið",
  failed: "Mistókst",
};

const CONFIRM_INTERVAL_MS = 2500;
const CONFIRM_MAX_ATTEMPTS = 12;

export default function Credits() {
  const { isAuthenticated, loading: authLoading } = useAuth();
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
    toast.success(`Greiðsla staðfest — ${credits} inneignir bættust við.`);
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
          Til baka
        </Link>
        <span className="credits-brand">Amplify</span>
      </header>

      <main className="credits-main">
        <section className="credits-hero" aria-labelledby="credits-title">
          <div>
            <span className="eyebrow">Inneign · greitt eftir notkun</span>
            <h1 id="credits-title">
              Byggðu meira.
              <br />
              <em>Borgaðu fyrir það sem þú notar.</em>
            </h1>
            <p>
              Hver bygging kostar {BUILD_COST_CREDITS} inneignir og hver mynd í Visual Kit {VISUAL_ASSET_COST_CREDITS}. Engin binding — keyptu
              meira þegar þú þarft.
            </p>
          </div>
          <div className="credits-balance" aria-live="polite">
            <span>Staðan þín</span>
            <strong>{isAuthenticated ? balance.data ?? "—" : "—"}</strong>
            <small>inneignir</small>
          </div>
        </section>

        {returnedSession && !isAuthenticated && !authLoading && (
          <div className="credits-notice" role="status">
            Skráðu þig inn til að sjá stöðu greiðslunnar.
            <button
              type="button"
              className="credits-inline-login"
              onClick={() => startLogin(`/inneign?kaup=${encodeURIComponent(returnedSession)}`)}
            >
              Skrá inn
            </button>
          </div>
        )}
        {returnedSession && isAuthenticated && (
          <div className={`credits-notice ${confirmState === "paid" ? "is-success" : confirmState === "error" || confirmState === "failed" ? "is-error" : ""}`} role="status">
            {confirmState === "paid" && (
              <>
                <Check size={16} aria-hidden="true" />
                Greiðsla staðfest — {confirmedCredits ?? ""} inneignir bættust við aðganginn þinn.
              </>
            )}
            {(confirmState === "checking" || confirmState === "idle") && (
              <>
                <Loader2 size={16} className="spin" aria-hidden="true" />
                Staðfesti greiðsluna hjá Stripe…
              </>
            )}
            {confirmState === "pending" && <>Greiðslan er enn í vinnslu. Inneignin bætist sjálfkrafa við þegar Stripe staðfestir hana.</>}
            {confirmState === "expired" && <>Greiðslusíðan rann út áður en greitt var. Engin upphæð var gjaldfærð.</>}
            {confirmState === "failed" && <>Ekki tókst að staðfesta greiðsluna. Hafðu samband ef upphæð var gjaldfærð.</>}
            {confirmState === "error" && <>Ekki tókst að sækja stöðu greiðslunnar. Endurhlaðið síðuna eftir smástund.</>}
          </div>
        )}
        {cancelled && !returnedSession && (
          <div className="credits-notice" role="status">
            Hætt var við greiðsluna. Engin upphæð var gjaldfærð.
          </div>
        )}
        {stripeTest && (
          <div className="credits-notice is-test" role="note">
            <CreditCard size={16} aria-hidden="true" />
            Prófunarhamur: engar raunverulegar greiðslur. Notaðu kortið <code>4242 4242 4242 4242</code>, hvaða framtíðardagsetningu sem er og hvaða CVC sem er.
          </div>
        )}
        {justPaid !== null && (
          <div className="credits-notice is-success" role="status">
            <Check size={16} aria-hidden="true" />
            Greiðsla staðfest — {justPaid} inneignir bættust við aðganginn þinn.
          </div>
        )}
        {!billingReady && (
          <div className="credits-notice is-error" role="status">
            Greiðslur eru ekki virkar enn. Reyndu aftur síðar.
          </div>
        )}

        {selected && isAuthenticated && publishableKey ? (
          <section ref={checkoutRef} className="credits-checkout" aria-labelledby="credits-checkout-title">
            <ol className="credits-steps" aria-label="Skref">
              <li className="is-done">
                <span>01</span>Pakki
              </li>
              <li className="is-current" aria-current="step">
                <span>02</span>Greiðsla
              </li>
              <li>
                <span>03</span>Inneign
              </li>
            </ol>
            <div className="credits-checkout-grid">
              <div className="credits-checkout-summary">
                <span className="eyebrow">Pöntunin þín</span>
                <h2 id="credits-checkout-title">{selected.name}</h2>
                <dl className="credits-checkout-lines">
                  <div>
                    <dt>Inneignir</dt>
                    <dd>{formatCount(selected.credits)}</dd>
                  </div>
                  <div>
                    <dt>Dugar í</dt>
                    <dd>≈ {buildsForCredits(selected.credits)} byggingar</dd>
                  </div>
                  <div className="is-total">
                    <dt>Samtals</dt>
                    <dd>{formatIsk(selected.priceIsk)}</dd>
                  </div>
                </dl>
                <p className="credits-checkout-note">Verð í íslenskum krónum, virðisaukaskattur innifalinn. Engin áskrift, engin binding.</p>
                <button type="button" className="credits-checkout-close" onClick={() => setSelectedPack(null)}>
                  <ArrowLeft size={14} aria-hidden="true" /> Breyta pakka
                </button>
              </div>
              <div className="credits-checkout-pay">
                <div className="credits-checkout-pay-head">
                  <strong>Greiðsluupplýsingar</strong>
                  <span>
                    <ShieldCheck size={13} aria-hidden="true" /> Dulkóðað
                  </span>
                </div>
                <StripeCheckout publishableKey={publishableKey} packId={selected.id} />
              </div>
            </div>
          </section>
        ) : (
          <section className="credits-packs" aria-label="Inneignapakkar">
            {CREDIT_PACKS.map(pack => {
                        return (
                <article key={pack.id} className={`credits-pack${pack.highlight ? " is-highlight" : ""}`}>
                  {pack.highlight && <span className="credits-pack-flag">Vinsælast</span>}
                  <h2>{pack.name}</h2>
                  <p className="credits-pack-amount">
                    <strong>{formatCount(pack.credits)}</strong> inneignir
                  </p>
                  <p className="credits-pack-builds">≈ {buildsForCredits(pack.credits)} byggingar</p>
                  <p className="credits-pack-desc">{pack.description}</p>
                  <p className="credits-pack-price">{formatIsk(pack.priceIsk)}</p>
                  <button
                    type="button"
                    className={`credits-buy${selectedPack === pack.id ? " is-selected" : ""}`}
                    onClick={() => choose(pack.id)}
                    disabled={!billingReady || authLoading}
                        aria-pressed={selectedPack === pack.id}
                  >
                    {!isAuthenticated ? (
                      "Skráðu þig inn til að kaupa"
                    ) : selectedPack === pack.id ? (
                      <>
                        <Check size={15} aria-hidden="true" /> Valið
                      </>
                    ) : (
                      `Kaupa ${pack.name}`
                    )}
                  </button>
                </article>
              );
            })}
          </section>
        )}

        {isAuthenticated && (
          <section className="credits-history" aria-labelledby="credits-history-title">
            <h2 id="credits-history-title">Kaupsaga</h2>
            {purchases.isLoading ? (
              <p className="credits-empty">Sæki kaupsögu…</p>
            ) : rows.length === 0 ? (
              <p className="credits-empty">Engin kaup enn. Fyrstu inneignirnar fylgdu nýskráningu.</p>
            ) : (
              <div className="credits-table-wrap">
                <table className="credits-table">
                  <thead>
                    <tr>
                      <th scope="col">Dagsetning</th>
                      <th scope="col">Pakki</th>
                      <th scope="col">Inneignir</th>
                      <th scope="col">Upphæð</th>
                      <th scope="col">Staða</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map(row => (
                      <tr key={row.id}>
                        <td>{formatIsDateTime(row.paidAt ?? row.createdAt)}</td>
                        <td>{row.packName}</td>
                        <td>{formatCount(row.credits)}</td>
                        <td>{row.currency === "eur" && row.amountMinor ? formatEur(row.amountMinor) : formatIsk(row.amountIsk)}</td>
                        <td>
                          <span className={`credits-status is-${row.status}`}>{STATUS_LABEL[row.status] ?? row.status}</span>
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
          Greiðslur fara fram hjá Stripe og eru gjaldfærðar í íslenskum krónum. Amplify sér hvorki né geymir kortaupplýsingar.
        </p>
      </main>
    </div>
  );
}
