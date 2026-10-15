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

type ConfirmState = "idle" | "checking" | "paid" | "pending" | "expired" | "failed" | "error";

const STATUS_LABEL: Record<string, string> = {
  paid: "Greitt",
  pending: "Í vinnslu",
  expired: "Ekki lokið",
  failed: "Mistókst",
};

const IS_TEST_MODE = (import.meta.env.VITE_STRIPE_PUBLISHABLE_KEY ?? "").startsWith("pk_test_");
const CONFIRM_INTERVAL_MS = 2500;
const CONFIRM_MAX_ATTEMPTS = 12;

type Provider = "stripe" | "paypal";
const PROVIDER_NAME: Record<Provider, string> = { stripe: "Stripe", paypal: "PayPal" };

function openPlaceholderTab(provider: Provider): Window | null {
  // Opened synchronously inside the click so popup blockers allow it; the
  // Stripe URL is assigned once the server has created the session.
  const tab = window.open("", "_blank");
  if (!tab) return null;
  try {
    tab.opener = null;
    tab.document.title = "Opna greiðslusíðu…";
    tab.document.body.style.cssText = "margin:0;background:#090a09;color:#f2f1ea;font:16px system-ui,sans-serif;display:grid;place-items:center;height:100vh";
    tab.document.body.textContent = `Opna örugga greiðslusíðu ${PROVIDER_NAME[provider]}…`;
  } catch {
    /* cosmetic only */
  }
  return tab;
}

export default function Credits() {
  const { isAuthenticated, loading: authLoading } = useAuth();
  const search = useSearch();
  const params = new URLSearchParams(search);
  // Stripe returns ?kaup=<session>; PayPal returns ?pp=1&token=<orderId>&PayerID=…
  const stripeSession = params.get("kaup");
  const paypalOrder = params.get("pp") === "1" ? params.get("token") : null;
  const returnedSession = stripeSession ?? paypalOrder;
  const returnedProvider: Provider = paypalOrder && !stripeSession ? "paypal" : "stripe";
  const cancelled = params.get("stada") === "haett";

  const utils = trpc.useUtils();
  const packsQuery = trpc.billing.packs.useQuery(undefined, { retry: false });
  const balance = trpc.credits.balance.useQuery(undefined, { enabled: isAuthenticated, retry: false });
  const purchases = trpc.billing.purchases.useQuery(undefined, { enabled: isAuthenticated, retry: false });
  const checkout = trpc.billing.checkout.useMutation();
  const confirm = trpc.billing.confirm.useMutation();
  const paypalCheckout = trpc.billing.paypalCheckout.useMutation();
  const paypalConfirm = trpc.billing.paypalConfirm.useMutation();
  const confirmRef = useRef((id: string) =>
    returnedProvider === "paypal" ? paypalConfirm.mutateAsync({ orderId: id }) : confirm.mutateAsync({ sessionId: id }),
  );
  confirmRef.current = (id: string) =>
    returnedProvider === "paypal" ? paypalConfirm.mutateAsync({ orderId: id }) : confirm.mutateAsync({ sessionId: id });

  const [pendingPack, setPendingPack] = useState<CreditPackId | null>(null);
  const [confirmState, setConfirmState] = useState<ConfirmState>("idle");
  const [confirmedCredits, setConfirmedCredits] = useState<number | null>(null);

  const billingReady = packsQuery.data?.configured !== false;
  const paypalReady = packsQuery.data?.paypal === true;
  const stripeReady = packsQuery.data?.stripe === true;
  const paypalSandbox = packsQuery.data?.paypalSandbox === true;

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

  const buy = async (packId: CreditPackId, provider: Provider) => {
    if (!isAuthenticated) {
      startLogin("/inneign");
      return;
    }
    const tab = openPlaceholderTab(provider);
    setPendingPack(packId);
    try {
      const input = { packId, returnOrigin: canonicalOrigin(window.location.href) };
      const { url } = provider === "paypal" ? await paypalCheckout.mutateAsync(input) : await checkout.mutateAsync(input);
      if (tab && !tab.closed) {
        tab.location.href = url;
        toast(`Greiðslusíða ${PROVIDER_NAME[provider]} opnaðist í nýjum flipa.`, {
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
              onClick={() => startLogin(returnedProvider === "paypal" ? `/inneign?pp=1&token=${encodeURIComponent(returnedSession)}` : `/inneign?kaup=${encodeURIComponent(returnedSession)}`)}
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
                Staðfesti greiðsluna hjá {PROVIDER_NAME[returnedProvider]}…
              </>
            )}
            {confirmState === "pending" && <>Greiðslan er enn í vinnslu. Inneignin bætist sjálfkrafa við þegar {PROVIDER_NAME[returnedProvider]} staðfestir hana.</>}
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
        {IS_TEST_MODE && stripeReady && !paypalReady && (
          <div className="credits-notice is-test" role="note">
            <CreditCard size={16} aria-hidden="true" />
            Prófunarhamur: engar raunverulegar greiðslur. Notaðu kortið <code>4242 4242 4242 4242</code>, hvaða framtíðardagsetningu sem er og hvaða CVC sem er.
          </div>
        )}
        {!billingReady && (
          <div className="credits-notice is-error" role="status">
            Greiðslur eru ekki virkar enn. Reyndu aftur síðar.
          </div>
        )}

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
                <p className="credits-pack-price">{formatIsk(pack.priceIsk)}</p>
                {paypalReady && <p className="credits-pack-builds">Greitt {formatEur(pack.priceEurCents)} með PayPal</p>}
                {(paypalReady || !stripeReady) && (
                  <button
                    type="button"
                    className="credits-buy"
                    onClick={() => void buy(pack.id, "paypal")}
                    disabled={!paypalReady || pendingPack !== null || authLoading}
                    aria-busy={busy}
                  >
                    {busy ? (
                      <>
                        <Loader2 size={15} className="spin" aria-hidden="true" />
                        Opna greiðslusíðu…
                      </>
                    ) : isAuthenticated ? (
                      `Kaupa ${pack.name} með PayPal`
                    ) : (
                      "Skráðu þig inn til að kaupa"
                    )}
                  </button>
                )}
                {stripeReady && (
                  <button
                    type="button"
                    className={paypalReady ? "credits-buy is-secondary" : "credits-buy"}
                    onClick={() => void buy(pack.id, "stripe")}
                    disabled={pendingPack !== null || authLoading}
                  >
                    {isAuthenticated ? `Greiða ${formatIsk(pack.priceIsk)} með korti` : "Skráðu þig inn til að kaupa"}
                  </button>
                )}
              </article>
            );
          })}
        </section>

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
          Greiðslur fara fram hjá {paypalReady ? "PayPal" : "Stripe"}. Amplify sér hvorki né geymir kort- eða aðgangsupplýsingar.
        </p>
      </main>
    </div>
  );
}
