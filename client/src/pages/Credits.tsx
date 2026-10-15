import { useEffect, useRef, useState } from "react";
import { Link, useSearch } from "wouter";
import { ArrowLeft, Check, CreditCard, Loader2, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { canonicalOrigin } from "@shared/canonicalHost";
import { BUILD_COST_CREDITS, VISUAL_ASSET_COST_CREDITS } from "@shared/const";
import { CREDIT_PACKS, buildsForCredits, formatCount, formatEur, formatIsk, type CreditPackId } from "@shared/creditPacks";
import { formatIsDateTime } from "@shared/icelandicDate";
import { useAuth } from "@/_core/hooks/useAuth";
import { startLogin } from "@/const";
import { trpc } from "@/lib/trpc";
import { PaypalCheckout } from "@/components/billing/PaypalCheckout";

type ConfirmState = "idle" | "checking" | "paid" | "pending" | "expired" | "failed" | "error";

const STATUS_LABEL: Record<string, string> = {
  paid: "Greitt",
  pending: "Í vinnslu",
  expired: "Ekki lokið",
  failed: "Mistókst",
};

const CONFIRM_INTERVAL_MS = 2500;
const CONFIRM_MAX_ATTEMPTS = 12;

function openPlaceholderTab(): Window | null {
  // Fallback only (on-page checkout failed): opened synchronously inside the click so
  // popup blockers allow it; the PayPal URL is assigned once the server created the order.
  const tab = window.open("", "_blank");
  if (!tab) return null;
  try {
    tab.opener = null;
    tab.document.title = "Opna greiðslusíðu…";
    tab.document.body.style.cssText = "margin:0;background:#090a09;color:#f2f1ea;font:16px system-ui,sans-serif;display:grid;place-items:center;height:100vh";
    tab.document.body.textContent = "Opna örugga greiðslusíðu PayPal…";
  } catch {
    /* cosmetic only */
  }
  return tab;
}

export default function Credits() {
  const { isAuthenticated, loading: authLoading } = useAuth();
  const search = useSearch();
  const params = new URLSearchParams(search);
  // Redirect fallback: PayPal returns ?pp=1&token=<orderId>&PayerID=…
  const returnedSession = params.get("pp") === "1" ? params.get("token") : null;
  const cancelled = params.get("stada") === "haett";

  const utils = trpc.useUtils();
  const packsQuery = trpc.billing.packs.useQuery(undefined, { retry: false });
  const balance = trpc.credits.balance.useQuery(undefined, { enabled: isAuthenticated, retry: false });
  const purchases = trpc.billing.purchases.useQuery(undefined, { enabled: isAuthenticated, retry: false });
  const paypalCheckout = trpc.billing.paypalCheckout.useMutation();
  const paypalConfirm = trpc.billing.paypalConfirm.useMutation();
  const confirmRef = useRef((id: string) => paypalConfirm.mutateAsync({ orderId: id }));
  confirmRef.current = (id: string) => paypalConfirm.mutateAsync({ orderId: id });

  const [pendingPack, setPendingPack] = useState<CreditPackId | null>(null);
  const [selectedPack, setSelectedPack] = useState<CreditPackId | null>(null);
  const [justPaid, setJustPaid] = useState<number | null>(null);
  const checkoutRef = useRef<HTMLElement>(null);
  const [confirmState, setConfirmState] = useState<ConfirmState>("idle");
  const [confirmedCredits, setConfirmedCredits] = useState<number | null>(null);

  const paypalReady = packsQuery.data?.paypal === true;
  const paypalClientId = packsQuery.data?.paypalClientId ?? null;
  const paypalSandbox = packsQuery.data?.paypalSandbox === true;
  const billingReady = packsQuery.isLoading || paypalReady;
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

  /** Fallback when the on-page buttons cannot load: approve on paypal.com instead. */
  const buyOnPaypal = async (packId: CreditPackId) => {
    if (!isAuthenticated) {
      startLogin("/inneign");
      return;
    }
    const tab = openPlaceholderTab();
    setPendingPack(packId);
    try {
      const { url } = await paypalCheckout.mutateAsync({ packId, returnOrigin: canonicalOrigin(window.location.href) });
      if (tab && !tab.closed) {
        tab.location.href = url;
        toast("Greiðslusíða PayPal opnaðist í nýjum flipa.", {
          description: "Inneignin bætist við um leið og greiðslan er staðfest.",
        });
      } else {
        window.location.assign(url);
      }
      void utils.billing.purchases.invalidate();
    } catch (error) {
      tab?.close();
      toast.error(error instanceof Error ? error.message : "Ekki tókst að opna greiðslusíðuna.");
    } finally {
      setPendingPack(null);
    }
  };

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
              onClick={() => startLogin(`/inneign?pp=1&token=${encodeURIComponent(returnedSession)}`)}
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
                Staðfesti greiðsluna hjá PayPal…
              </>
            )}
            {confirmState === "pending" && <>Greiðslan er enn í vinnslu. Inneignin bætist sjálfkrafa við þegar PayPal staðfestir hana.</>}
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
        {paypalSandbox && (
          <div className="credits-notice is-test" role="note">
            <CreditCard size={16} aria-hidden="true" />
            Prófunarhamur PayPal (sandbox): engar raunverulegar greiðslur. Notaðu prófunaraðgang úr PayPal Developer.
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

        {selected && isAuthenticated && paypalClientId ? (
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
                  <div>
                    <dt>Í krónum</dt>
                    <dd>≈ {formatIsk(selected.priceIsk)}</dd>
                  </div>
                  <div className="is-total">
                    <dt>Samtals</dt>
                    <dd>{formatEur(selected.priceEurCents)}</dd>
                  </div>
                </dl>
                <p className="credits-checkout-note">Virðisaukaskattur innifalinn. Gjaldfært í evrum — engin áskrift, engin binding.</p>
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
                <p className="credits-checkout-pay-hint">
                  <CreditCard size={14} aria-hidden="true" />
                  <span>
                    Veldu <b>Debit or Credit Card</b> til að greiða með korti hér á síðunni — enginn PayPal-aðgangur nauðsynlegur.
                  </span>
                </p>
                <PaypalCheckout clientId={paypalClientId} packId={selected.id} onPaid={handlePaid} onFallback={() => void buyOnPaypal(selected.id)} />
              </div>
            </div>
          </section>
        ) : (
          <section className="credits-packs" aria-label="Inneignapakkar">
            {CREDIT_PACKS.map(pack => {
              const busy = pendingPack === pack.id;
              return (
                <article key={pack.id} className={`credits-pack${pack.highlight ? " is-highlight" : ""}`}>
                  {pack.highlight && <span className="credits-pack-flag">Vinsælast</span>}
                  <h2>{pack.name}</h2>
                  <p className="credits-pack-amount">
                    <strong>{formatCount(pack.credits)}</strong> inneignir
                  </p>
                  <p className="credits-pack-builds">≈ {buildsForCredits(pack.credits)} byggingar</p>
                  <p className="credits-pack-desc">{pack.description}</p>
                  <p className="credits-pack-price">{formatEur(pack.priceEurCents)}</p>
                  <p className="credits-pack-builds">≈ {formatIsk(pack.priceIsk)}</p>
                  <button
                    type="button"
                    className={`credits-buy${selectedPack === pack.id ? " is-selected" : ""}`}
                    onClick={() => choose(pack.id)}
                    disabled={!billingReady || pendingPack !== null || authLoading}
                    aria-busy={busy}
                    aria-pressed={selectedPack === pack.id}
                  >
                    {busy ? (
                      <>
                        <Loader2 size={15} className="spin" aria-hidden="true" />
                        Opna greiðslusíðu…
                      </>
                    ) : !isAuthenticated ? (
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
          Greiðslur fara fram hjá PayPal og eru gjaldfærðar í evrum. Amplify sér hvorki né geymir kort- eða aðgangsupplýsingar.
        </p>
      </main>
    </div>
  );
}
