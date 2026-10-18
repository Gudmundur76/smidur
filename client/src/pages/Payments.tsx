import { useEffect, useMemo, useState } from "react";
import { Link } from "wouter";
import { ArrowLeft, CreditCard, ExternalLink, Loader2, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { APP_CURRENCIES, productSlugFrom, toMinorUnits, validateAmount, type AppCurrency } from "@shared/appPayments";
import { formatIsDateTime } from "@shared/icelandicDate";
import { useAuth } from "@/_core/hooks/useAuth";
import { startLogin } from "@/const";
import { trpc } from "@/lib/trpc";
import { useLang, useT } from "@/lib/i18n";

const COUNTRY_LABELS: Record<string, { is: string; en: string }> = {
  IS: { is: "Ísland", en: "Iceland" }, DK: { is: "Danmörk", en: "Denmark" }, NO: { is: "Noregur", en: "Norway" }, SE: { is: "Svíþjóð", en: "Sweden" },
  FI: { is: "Finnland", en: "Finland" }, DE: { is: "Þýskaland", en: "Germany" }, GB: { is: "Bretland", en: "United Kingdom" }, IE: { is: "Írland", en: "Ireland" },
  NL: { is: "Holland", en: "Netherlands" }, FR: { is: "Frakkland", en: "France" }, ES: { is: "Spánn", en: "Spain" }, IT: { is: "Ítalía", en: "Italy" },
  PL: { is: "Pólland", en: "Poland" }, US: { is: "Bandaríkin", en: "United States" }, CA: { is: "Kanada", en: "Canada" }, CH: { is: "Sviss", en: "Switzerland" },
};
const STATUS_LABELS: Record<string, { is: string; en: string }> = {
  pending: { is: "Í bið", en: "Pending" }, paid: { is: "Greitt", en: "Paid" }, expired: { is: "Rann út", en: "Expired" }, refunded: { is: "Endurgreitt", en: "Refunded" },
};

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
  const t = useT();
  const { lang } = useLang();
  const status = trpc.payments.status.useQuery({ refresh: new URLSearchParams(window.location.search).get("stripe") === "return" }, { retry: false });
  const [country, setCountry] = useState("IS");
  const onboard = trpc.payments.onboard.useMutation({
    onSuccess: result => window.location.assign(result.url),
    onError: error => toast.error(messageOf(error, t("Ekki tókst að opna Stripe.", "Could not open Stripe."))),
  });
  const dashboard = trpc.payments.dashboard.useMutation({
    onSuccess: result => window.open(result.url, "_blank", "noopener"),
    onError: error => toast.error(messageOf(error, t("Ekki tókst að opna Stripe-stjórnborðið.", "Could not open the Stripe dashboard."))),
  });
  useEffect(() => {
    if (status.data?.country) setCountry(status.data.country);
  }, [status.data?.country]);
  if (status.isLoading) return <section className="pay-card"><Loader2 className="spin" size={18} aria-hidden="true" /> {t("Sæki stöðu…", "Loading status…")}</section>;
  if (status.error) return <section className="pay-card"><p role="alert">{messageOf(status.error, t("Ekki tókst að sækja stöðu.", "Could not load the status."))}</p></section>;
  const s = status.data!;
  const ready = s.connected && s.chargesEnabled && s.payoutsEnabled;
  return (
    <section className="pay-card" aria-labelledby="payout-title">
      <div className="pay-card-head">
        <h2 id="payout-title">{t("Útborgunarreikningur", "Payout account")}</h2>
        <span className={`pay-badge ${ready ? "is-ok" : s.connected ? "is-wait" : ""}`}>
          {ready ? t("Tilbúið", "Ready") : s.connected ? t("Vantar upplýsingar", "Information missing") : t("Ekki tengt", "Not connected")}
        </span>
      </div>
      {!s.configured ? (
        <p>{t("Greiðslur eru ekki virkar á þessum þjóni enn.", "Payments are not enabled on this server yet.")}</p>
      ) : (
        <>
          <p>
            {t(`Kaupendur greiða í gegnum Stripe Checkout og peningurinn fer beint inn á þinn Stripe-reikning. Amplify tekur ${s.feePercent}% þóknun af hverri sölu; Stripe-gjöld bætast við samkvæmt verðskrá Stripe.`, `Buyers pay through Stripe Checkout and the money goes straight to your Stripe account. Amplify takes a ${s.feePercent}% fee on each sale; Stripe fees are added on top per Stripe's pricing.`)}
          </p>
          <div className="pay-row">
            {!s.connected && (
              <label className="pay-field">
                <span>{t("Land fyrirtækis", "Business country")}</span>
                <select value={country} onChange={event => setCountry(event.target.value)}>
                  {s.countries.map(code => <option key={code} value={code}>{COUNTRY_LABELS[code] ? COUNTRY_LABELS[code][lang] : code}</option>)}
                </select>
              </label>
            )}
            {!ready && (
              <button type="button" className="btn-primary" disabled={onboard.isPending} onClick={() => onboard.mutate({ country: country as never, returnPath: "/greidslur" })}>
                {onboard.isPending ? <Loader2 className="spin" size={15} aria-hidden="true" /> : <CreditCard size={15} aria-hidden="true" />}
                {s.connected ? t("Klára skráningu hjá Stripe", "Finish setup with Stripe") : t("Tengja Stripe", "Connect Stripe")}
              </button>
            )}
            {s.connected && (
              <button type="button" className="btn-ghost" disabled={dashboard.isPending} onClick={() => dashboard.mutate()}>
                <ExternalLink size={15} aria-hidden="true" /> {t("Stripe-stjórnborð", "Stripe dashboard")}
              </button>
            )}
          </div>
        </>
      )}
    </section>
  );
}

function ProductForm({ projectId, onSaved }: { projectId: number; onSaved: () => void }) {
  const t = useT();
  const { lang } = useLang();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [price, setPrice] = useState("");
  const [currency, setCurrency] = useState<AppCurrency>("isk");
  const save = trpc.payments.saveProduct.useMutation({
    onSuccess: () => {
      toast.success(t("Vara vistuð.", "Product saved."));
      setName(""); setDescription(""); setPrice("");
      onSaved();
    },
    onError: error => toast.error(messageOf(error, t("Ekki tókst að vista vöruna.", "Could not save the product."))),
  });
  const major = parsePrice(price, currency);
  const amount = Number.isFinite(major) && price.trim() ? toMinorUnits(major, currency) : NaN;
  const problem = Number.isFinite(amount) ? validateAmount(amount, currency, lang) : null;
  return (
    <form
      className="pay-form"
      onSubmit={event => {
        event.preventDefault();
        if (!name.trim() || !Number.isFinite(amount) || problem) return;
        save.mutate({ projectId, product: { slug: productSlugFrom(name), name: name.trim(), description: description.trim(), amount, currency, active: true } });
      }}
    >
      <label className="pay-field"><span>{t("Heiti vöru", "Product name")}</span><input value={name} onChange={e => setName(e.target.value)} maxLength={120} required /></label>
      <label className="pay-field pay-wide"><span>{t("Lýsing", "Description")}</span><input value={description} onChange={e => setDescription(e.target.value)} maxLength={500} /></label>
      <label className="pay-field"><span>{t("Verð", "Price")}</span><input value={price} onChange={e => setPrice(e.target.value)} inputMode="decimal" placeholder="4900" required /></label>
      <label className="pay-field">
        <span>{t("Gjaldmiðill", "Currency")}</span>
        <select value={currency} onChange={e => setCurrency(e.target.value as AppCurrency)}>
          {APP_CURRENCIES.map(code => <option key={code} value={code}>{code.toUpperCase()}</option>)}
        </select>
      </label>
      <button type="submit" className="btn-primary" disabled={save.isPending || !name.trim() || !Number.isFinite(amount) || Boolean(problem)}>
        {save.isPending ? <Loader2 className="spin" size={15} aria-hidden="true" /> : <Plus size={15} aria-hidden="true" />} {t("Bæta við", "Add")}
      </button>
      {problem && <p className="pay-hint" role="alert">{problem}</p>}
    </form>
  );
}

function ProjectPayments({ projectId }: { projectId: number }) {
  const t = useT();
  const { lang } = useLang();
  const utils = trpc.useUtils();
  const products = trpc.payments.products.useQuery({ projectId }, { retry: false });
  const orders = trpc.payments.orders.useQuery({ projectId }, { retry: false });
  const remove = trpc.payments.deleteProduct.useMutation({
    onSuccess: () => utils.payments.products.invalidate({ projectId }),
    onError: error => toast.error(messageOf(error, t("Ekki tókst að eyða vörunni.", "Could not delete the product."))),
  });
  return (
    <>
      <section className="pay-card" aria-labelledby="products-title">
        <h2 id="products-title">{t("Vörur", "Products")}</h2>
        <p className="pay-hint">{t("Appið sækir vörurnar sjálft með", "The app fetches its own products with")} <code>payments.products()</code> {t("— verð eru aldrei harðkóðuð í kóðanum.", "— prices are never hard-coded.")}</p>
        <ProductForm projectId={projectId} onSaved={() => utils.payments.products.invalidate({ projectId })} />
        {products.isLoading ? <p>{t("Sæki vörur…", "Loading products…")}</p> : products.data && products.data.length > 0 ? (
          <ul className="pay-list">
            {products.data.map(product => (
              <li key={product.slug}>
                <div><strong>{product.name}</strong><span className="pay-mono">{product.slug}</span>{product.description && <small>{product.description}</small>}</div>
                <span className="pay-price">{product.price}</span>
                <button type="button" className="btn-icon" aria-label={t(`Eyða ${product.name}`, `Delete ${product.name}`)} onClick={() => remove.mutate({ projectId, slug: product.slug })}>
                  <Trash2 size={15} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        ) : <p className="pay-empty">{t("Engar vörur enn.", "No products yet.")}</p>}
      </section>
      <section className="pay-card" aria-labelledby="orders-title">
        <h2 id="orders-title">{t("Pantanir", "Orders")}</h2>
        {orders.data && orders.data.totals.length > 0 && (
          <div className="pay-totals">
            {orders.data.totals.map(total => (
              <div key={total.currency}><span>{t(`Selt (${total.currency.toUpperCase()})`, `Sold (${total.currency.toUpperCase()})`)}</span><strong>{total.paidLabel}</strong><small>{t("Þóknun", "Fees")} {total.feesLabel} · {t("Nettó", "Net")} {total.netLabel}</small></div>
            ))}
          </div>
        )}
        {orders.isLoading ? <p>{t("Sæki pantanir…", "Loading orders…")}</p> : orders.data && orders.data.orders.length > 0 ? (
          <ul className="pay-list">
            {orders.data.orders.map(order => (
              <li key={order.id}>
                <div><strong>{order.productName} × {order.quantity}</strong><small>{order.customerEmail ?? t("Óþekkt netfang", "Unknown email")} · {formatIsDateTime(new Date(order.createdAt), lang)}{order.livemode ? "" : t(" · prufa", " · test")}</small></div>
                <span className="pay-price">{order.total}</span>
                <span className={`pay-badge ${order.status === "paid" ? "is-ok" : order.status === "pending" ? "is-wait" : ""}`}>{STATUS_LABELS[order.status] ? STATUS_LABELS[order.status][lang] : order.status}</span>
              </li>
            ))}
          </ul>
        ) : <p className="pay-empty">{t("Engar pantanir enn.", "No orders yet.")}</p>}
      </section>
    </>
  );
}

export default function Payments() {
  const { user, loading, isAuthenticated } = useAuth();
  const t = useT();
  const projects = trpc.projects.list.useQuery(undefined, { retry: false, enabled: isAuthenticated });
  const owned = useMemo(() => (projects.data ?? []).filter(project => project.ownerOpenId === user?.openId), [projects.data, user?.openId]);
  const [projectId, setProjectId] = useState<number | null>(null);
  useEffect(() => {
    if (projectId === null && owned.length > 0) setProjectId(owned[0].id);
  }, [owned, projectId]);
  return (
    <div className="credits-page payments-page">
      <header className="credits-top">
        <Link href="/stofa" className="credits-back"><ArrowLeft size={15} aria-hidden="true" />{t("Til baka", "Back")}</Link>
        <span className="credits-brand">Amplify</span>
      </header>
      <main className="credits-main">
        <section className="credits-hero" aria-labelledby="payments-title">
          <div>
            <span className="eyebrow">{t("Greiðslur · Stripe", "Payments · Stripe")}</span>
            <h1 id="payments-title">{t("Seldu í gegnum öppin þín", "Sell through your apps")}</h1>
            <p>{t("Tengdu Stripe einu sinni, settu inn vörur fyrir hvert app og fylgstu með pöntunum. Öppin sýna greiðslusíðu Stripe — þú meðhöndlar aldrei kortanúmer.", "Connect Stripe once, add products for each app and keep an eye on orders. Apps show Stripe's checkout — you never handle card numbers.")}</p>
          </div>
        </section>
        {loading ? <p>{t("Hleð…", "Loading…")}</p> : !isAuthenticated ? (
          <section className="pay-card"><p>{t("Skráðu þig inn til að stilla greiðslur.", "Sign in to set up payments.")}</p><button type="button" className="btn-primary" onClick={() => startLogin("/greidslur")}>{t("Skrá inn", "Sign in")}</button></section>
        ) : (
          <>
            <PayoutCard />
            <section className="pay-card" aria-labelledby="project-title">
              <h2 id="project-title">{t("App", "App")}</h2>
              {owned.length === 0 ? <p className="pay-empty">{t("Þú átt engin verkefni enn.", "You have no projects yet.")}</p> : (
                <label className="pay-field">
                  <span>{t("Veldu app", "Choose an app")}</span>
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
