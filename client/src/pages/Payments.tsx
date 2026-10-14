import { useEffect, useMemo, useState } from "react";
import { Link } from "wouter";
import { ArrowLeft, CreditCard, ExternalLink, Loader2, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { APP_CURRENCIES, productSlugFrom, toMinorUnits, validateAmount, type AppCurrency } from "@shared/appPayments";
import { formatIsDateTime } from "@shared/icelandicDate";
import { useAuth } from "@/_core/hooks/useAuth";
import { startLogin } from "@/const";
import { trpc } from "@/lib/trpc";

const COUNTRY_LABELS: Record<string, string> = {
  IS: "Ísland", DK: "Danmörk", NO: "Noregur", SE: "Svíþjóð", FI: "Finnland", DE: "Þýskaland", GB: "Bretland", IE: "Írland",
  NL: "Holland", FR: "Frakkland", ES: "Spánn", IT: "Ítalía", PL: "Pólland", US: "Bandaríkin", CA: "Kanada", CH: "Sviss",
};
const STATUS_LABELS: Record<string, string> = { pending: "Í bið", paid: "Greitt", expired: "Rann út", refunded: "Endurgreitt" };

function messageOf(error: unknown, fallback: string) {
  return error && typeof error === "object" && "message" in error && typeof (error as { message: unknown }).message === "string"
    ? (error as { message: string }).message
    : fallback;
}

/** "4.900" kr → 4900; "12,50" or "12.50" € → 12.5. ISK has no decimals, so dots/commas are thousand separators. */
export function parsePrice(text: string, currency: AppCurrency): number {
  const clean = text.replace(/\s/g, "");
  if (!clean) return NaN;
  return Number(currency === "isk" ? clean.replace(/[.,]/g, "") : clean.replace(",", "."));
}

function PayoutCard() {
  const status = trpc.payments.status.useQuery({ refresh: new URLSearchParams(window.location.search).get("stripe") === "return" }, { retry: false });
  const [country, setCountry] = useState("IS");
  const onboard = trpc.payments.onboard.useMutation({
    onSuccess: result => window.location.assign(result.url),
    onError: error => toast.error(messageOf(error, "Ekki tókst að opna Stripe.")),
  });
  const dashboard = trpc.payments.dashboard.useMutation({
    onSuccess: result => window.open(result.url, "_blank", "noopener"),
    onError: error => toast.error(messageOf(error, "Ekki tókst að opna Stripe-stjórnborðið.")),
  });
  useEffect(() => {
    if (status.data?.country) setCountry(status.data.country);
  }, [status.data?.country]);
  if (status.isLoading) return <section className="pay-card"><Loader2 className="spin" size={18} aria-hidden="true" /> Sæki stöðu…</section>;
  if (status.error) return <section className="pay-card"><p role="alert">{messageOf(status.error, "Ekki tókst að sækja stöðu.")}</p></section>;
  const s = status.data!;
  const ready = s.connected && s.chargesEnabled && s.payoutsEnabled;
  return (
    <section className="pay-card" aria-labelledby="payout-title">
      <div className="pay-card-head">
        <h2 id="payout-title">Útborgunarreikningur</h2>
        <span className={`pay-badge ${ready ? "is-ok" : s.connected ? "is-wait" : ""}`}>
          {ready ? "Tilbúið" : s.connected ? "Vantar upplýsingar" : "Ekki tengt"}
        </span>
      </div>
      {!s.configured ? (
        <p>Greiðslur eru ekki virkar á þessum þjóni enn.</p>
      ) : (
        <>
          <p>
            Kaupendur greiða í gegnum Stripe Checkout og peningurinn fer beint inn á þinn Stripe-reikning. Amplify tekur {s.feePercent}% þóknun af hverri sölu; Stripe-gjöld bætast við samkvæmt verðskrá Stripe.
          </p>
          <div className="pay-row">
            {!s.connected && (
              <label className="pay-field">
                <span>Land fyrirtækis</span>
                <select value={country} onChange={event => setCountry(event.target.value)}>
                  {s.countries.map(code => <option key={code} value={code}>{COUNTRY_LABELS[code] ?? code}</option>)}
                </select>
              </label>
            )}
            {!ready && (
              <button type="button" className="btn-primary" disabled={onboard.isPending} onClick={() => onboard.mutate({ country: country as never, returnPath: "/greidslur" })}>
                {onboard.isPending ? <Loader2 className="spin" size={15} aria-hidden="true" /> : <CreditCard size={15} aria-hidden="true" />}
                {s.connected ? "Klára skráningu hjá Stripe" : "Tengja Stripe"}
              </button>
            )}
            {s.connected && (
              <button type="button" className="btn-ghost" disabled={dashboard.isPending} onClick={() => dashboard.mutate()}>
                <ExternalLink size={15} aria-hidden="true" /> Stripe-stjórnborð
              </button>
            )}
          </div>
        </>
      )}
    </section>
  );
}

function ProductForm({ projectId, onSaved }: { projectId: number; onSaved: () => void }) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [price, setPrice] = useState("");
  const [currency, setCurrency] = useState<AppCurrency>("isk");
  const save = trpc.payments.saveProduct.useMutation({
    onSuccess: () => {
      toast.success("Vara vistuð.");
      setName(""); setDescription(""); setPrice("");
      onSaved();
    },
    onError: error => toast.error(messageOf(error, "Ekki tókst að vista vöruna.")),
  });
  const major = parsePrice(price, currency);
  const amount = Number.isFinite(major) && price.trim() ? toMinorUnits(major, currency) : NaN;
  const problem = Number.isFinite(amount) ? validateAmount(amount, currency) : null;
  return (
    <form
      className="pay-form"
      onSubmit={event => {
        event.preventDefault();
        if (!name.trim() || !Number.isFinite(amount) || problem) return;
        save.mutate({ projectId, product: { slug: productSlugFrom(name), name: name.trim(), description: description.trim(), amount, currency, active: true } });
      }}
    >
      <label className="pay-field"><span>Heiti vöru</span><input value={name} onChange={e => setName(e.target.value)} maxLength={120} required /></label>
      <label className="pay-field pay-wide"><span>Lýsing</span><input value={description} onChange={e => setDescription(e.target.value)} maxLength={500} /></label>
      <label className="pay-field"><span>Verð</span><input value={price} onChange={e => setPrice(e.target.value)} inputMode="decimal" placeholder="4900" required /></label>
      <label className="pay-field">
        <span>Gjaldmiðill</span>
        <select value={currency} onChange={e => setCurrency(e.target.value as AppCurrency)}>
          {APP_CURRENCIES.map(code => <option key={code} value={code}>{code.toUpperCase()}</option>)}
        </select>
      </label>
      <button type="submit" className="btn-primary" disabled={save.isPending || !name.trim() || !Number.isFinite(amount) || Boolean(problem)}>
        {save.isPending ? <Loader2 className="spin" size={15} aria-hidden="true" /> : <Plus size={15} aria-hidden="true" />} Bæta við
      </button>
      {problem && <p className="pay-hint" role="alert">{problem}</p>}
    </form>
  );
}

function ProjectPayments({ projectId }: { projectId: number }) {
  const utils = trpc.useUtils();
  const products = trpc.payments.products.useQuery({ projectId }, { retry: false });
  const orders = trpc.payments.orders.useQuery({ projectId }, { retry: false });
  const remove = trpc.payments.deleteProduct.useMutation({
    onSuccess: () => utils.payments.products.invalidate({ projectId }),
    onError: error => toast.error(messageOf(error, "Ekki tókst að eyða vörunni.")),
  });
  return (
    <>
      <section className="pay-card" aria-labelledby="products-title">
        <h2 id="products-title">Vörur</h2>
        <p className="pay-hint">Appið sækir vörurnar sjálft með <code>payments.products()</code> — verð eru aldrei harðkóðuð í kóðanum.</p>
        <ProductForm projectId={projectId} onSaved={() => utils.payments.products.invalidate({ projectId })} />
        {products.isLoading ? <p>Sæki vörur…</p> : products.data && products.data.length > 0 ? (
          <ul className="pay-list">
            {products.data.map(product => (
              <li key={product.slug}>
                <div><strong>{product.name}</strong><span className="pay-mono">{product.slug}</span>{product.description && <small>{product.description}</small>}</div>
                <span className="pay-price">{product.price}</span>
                <button type="button" className="btn-icon" aria-label={`Eyða ${product.name}`} onClick={() => remove.mutate({ projectId, slug: product.slug })}>
                  <Trash2 size={15} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        ) : <p className="pay-empty">Engar vörur enn.</p>}
      </section>
      <section className="pay-card" aria-labelledby="orders-title">
        <h2 id="orders-title">Pantanir</h2>
        {orders.data && orders.data.totals.length > 0 && (
          <div className="pay-totals">
            {orders.data.totals.map(total => (
              <div key={total.currency}><span>Selt ({total.currency.toUpperCase()})</span><strong>{total.paidLabel}</strong><small>Þóknun {total.feesLabel} · Nettó {total.netLabel}</small></div>
            ))}
          </div>
        )}
        {orders.isLoading ? <p>Sæki pantanir…</p> : orders.data && orders.data.orders.length > 0 ? (
          <ul className="pay-list">
            {orders.data.orders.map(order => (
              <li key={order.id}>
                <div><strong>{order.productName} × {order.quantity}</strong><small>{order.customerEmail ?? "Óþekkt netfang"} · {formatIsDateTime(new Date(order.createdAt))}{order.livemode ? "" : " · prufa"}</small></div>
                <span className="pay-price">{order.total}</span>
                <span className={`pay-badge ${order.status === "paid" ? "is-ok" : order.status === "pending" ? "is-wait" : ""}`}>{STATUS_LABELS[order.status] ?? order.status}</span>
              </li>
            ))}
          </ul>
        ) : <p className="pay-empty">Engar pantanir enn.</p>}
      </section>
    </>
  );
}

export default function Payments() {
  const { user, loading, isAuthenticated } = useAuth();
  const projects = trpc.projects.list.useQuery(undefined, { retry: false, enabled: isAuthenticated });
  const owned = useMemo(() => (projects.data ?? []).filter(project => project.ownerOpenId === user?.openId), [projects.data, user?.openId]);
  const [projectId, setProjectId] = useState<number | null>(null);
  useEffect(() => {
    if (projectId === null && owned.length > 0) setProjectId(owned[0].id);
  }, [owned, projectId]);
  return (
    <div className="credits-page payments-page">
      <header className="credits-top">
        <Link href="/stofa" className="credits-back"><ArrowLeft size={15} aria-hidden="true" />Til baka</Link>
        <span className="credits-brand">Amplify</span>
      </header>
      <main className="credits-main">
        <section className="credits-hero" aria-labelledby="payments-title">
          <div>
            <span className="eyebrow">Greiðslur · Stripe</span>
            <h1 id="payments-title">Seldu í gegnum öppin þín</h1>
            <p>Tengdu Stripe einu sinni, settu inn vörur fyrir hvert app og fylgstu með pöntunum. Öppin sýna greiðslusíðu Stripe — þú meðhöndlar aldrei kortanúmer.</p>
          </div>
        </section>
        {loading ? <p>Hleð…</p> : !isAuthenticated ? (
          <section className="pay-card"><p>Skráðu þig inn til að stilla greiðslur.</p><button type="button" className="btn-primary" onClick={() => startLogin("/greidslur")}>Skrá inn</button></section>
        ) : (
          <>
            <PayoutCard />
            <section className="pay-card" aria-labelledby="project-title">
              <h2 id="project-title">App</h2>
              {owned.length === 0 ? <p className="pay-empty">Þú átt engin verkefni enn.</p> : (
                <label className="pay-field">
                  <span>Veldu app</span>
                  <select value={projectId ?? ""} onChange={event => setProjectId(Number(event.target.value))}>
                    {owned.map(project => <option key={project.id} value={project.id}>{project.name}</option>)}
                  </select>
                </label>
              )}
            </section>
            {projectId !== null && <ProjectPayments key={projectId} projectId={projectId} />}
          </>
        )}
      </main>
    </div>
  );
}

