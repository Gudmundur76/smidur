import { useEffect, useState } from "react";
import { Link } from "wouter";
import { ArrowLeft, ExternalLink, Globe, Languages, Loader2, Plus, Save, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/_core/hooks/useAuth";
import { startLogin } from "@/const";
import { trpc } from "@/lib/trpc";
import { WL_CURRENCIES, WL_ENGINES, WL_PLANS, type WlEngine, type WlPlanId, type WlSettings } from "@shared/whiteLabel";
import { useLang, useT, type Lang } from "@/lib/i18n";

type Text = { is: string; en: string };

const ENGINE_LABEL: Record<WlEngine, Text> = { web: { is: "Vefsíður", en: "Websites" }, app: { is: "Öpp", en: "Web apps" }, game: { is: "Leikir", en: "Games" } };
const PLAN_SUMMARY: Record<string, Text> = {
  game: { is: "Vörumerktur leikjabyggjari: 2D/3D vafraleikir, enskt leikjaviðmót, eitt lén.", en: "Branded game builder: 2D web games, English game UI, one domain." },
  studio: { is: "Vefsíður, öpp og leikir undir þínu merki, hvaða viðmótstungumál sem er, þrjú lén.", en: "Websites, web apps and games under your brand, any interface language, three domains." },
  agency: { is: "Mikið magn: lægsta heildsöluverð, tíu lén og forgangur í smíðaröð.", en: "High volume: lowest wholesale price, ten domains and priority in the build queue." },
};
const COLOR_LABEL: Record<string, Text> = { primary: { is: "Aðallitur", en: "Primary" }, background: { is: "Bakgrunnur", en: "Background" }, surface: { is: "Flötur", en: "Surface" }, text: { is: "Texti", en: "Text" } };

const isk = (value: number, lang: Lang) => (lang === "en" ? `${value < 0 ? "−" : ""}${Math.abs(Math.round(value)).toLocaleString("en-US")} ISK` : `${Math.round(value) < 0 ? "−" : ""}${String(Math.abs(Math.round(value))).replace(/\B(?=(\d{3})+(?!\d))/g, ".")} kr.`);

function currentMonth() {
  const now = new Date();
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
}

export default function WhiteLabelAdmin() {
  const { isAuthenticated, loading } = useAuth();
  const t = useT();
  const { lang } = useLang();
  const mine = trpc.whiteLabel.mine.useQuery(undefined, { enabled: isAuthenticated, retry: false });
  const utils = trpc.useUtils();
  const [slug, setSlug] = useState("");
  const [name, setName] = useState("");
  const [plan, setPlan] = useState<WlPlanId>("studio");
  const create = trpc.whiteLabel.create.useMutation({
    onSuccess: () => {
      setSlug("");
      setName("");
      toast.success(t("White-label síðan var stofnuð í prufuham.", "The white-label site was created in trial mode."));
      void utils.whiteLabel.mine.invalidate();
    },
    onError: error => toast.error(error.message),
  });

  return (
    <div className="credits-page connections-page wl-admin">
      <header className="credits-top">
        <Link href="/stofa" className="credits-back"><ArrowLeft size={15} aria-hidden="true" /> {t("Til baka", "Back")}</Link>
        <span className="credits-brand">Amplify</span>
      </header>
      <main className="credits-main">
        <section className="credits-hero" aria-labelledby="wl-title">
          <div>
            <span className="eyebrow">{t("White-label · samstarf", "White-label · partners")}</span>
            <h1 id="wl-title">{t("Þinn eigin byggjari", "Your own builder")}<br /><em>{t("undir þínu nafni.", "under your name.")}</em></h1>
            <p>{t("Settu upp vörumerkta útgáfu af Amplify á þínu léni: veldu hvort hún smíðar vefsíður, öpp, leiki eða allt þrennt, á hvaða tungumáli sem er (enska sjálfgefið). Þú selur eigin inneign á eigin verði; Amplify sér um greiðslur, smíði og hýsingu og gerir upp mánaðarlega.", "Set up a branded version of Amplify on your own domain: choose whether it builds websites, web apps, games or all three, in any interface language (English by default). You sell your own build credits at your own prices; Amplify handles payments, builds and hosting and settles monthly.")}</p>
          </div>
        </section>

        <section className="connections-grid" aria-label={t("Áskriftarleiðir", "Subscription plans")}>
          {WL_PLANS.map(item => (
            <article key={item.id} className="connections-card">
              <h3>{item.name}</h3>
              <h2>{isk(item.monthlyIsk, lang)} <small className="connections-muted">{t("/ mán.", "/ mo.")}</small></h2>
              <p className="connections-muted">{PLAN_SUMMARY[item.id] ? PLAN_SUMMARY[item.id][lang] : item.summary}</p>
              <ul className="connections-tools">
                <li>{t("Heildsöluverð:", "Wholesale price:")} <strong>{item.wholesaleIsk} {t("kr. á inneign", "ISK per credit")}</strong> {t("sem viðskiptavinir þínir nota", "that your customers use")}</li>
                <li>{t("Vélar:", "Engines:")} {item.engines.map(engine => ENGINE_LABEL[engine][lang]).join(", ")}</li>
                <li>{t("Lén: allt að", "Domains: up to")} {item.maxDomains}</li>
                <li>{item.removableBadge ? t("Hægt að fela „Powered by Amplify“", "You can hide 'Powered by Amplify'") : t("„Powered by Amplify“ í fæti", "'Powered by Amplify' in the footer")}</li>
              </ul>
            </article>
          ))}
        </section>

        {!isAuthenticated && !loading && (
          <section className="connections-card">
            <p className="connections-muted">{t("Skráðu þig inn til að stofna white-label síðu.", "Sign in to create a white-label site.")}</p>
            <button type="button" className="connections-primary" onClick={() => startLogin("/white-label")}>{t("Skrá inn", "Sign in")}</button>
          </section>
        )}

        {isAuthenticated && (
          <section className="connections-card" aria-labelledby="wl-new">
            <h2 id="wl-new">{t("Ný white-label síða", "New white-label site")}</h2>
            <form
              className="connections-form"
              onSubmit={event => {
                event.preventDefault();
                create.mutate({ slug: slug.trim().toLowerCase(), name: name.trim(), plan });
              }}
            >
              <label><span>{t("Vörumerki", "Brand")}</span><input value={name} onChange={event => setName(event.target.value)} placeholder="Pixel Forge" maxLength={60} required /></label>
              <label><span>{t("Auðkenni (slóð)", "Identifier (URL)")}</span><input value={slug} onChange={event => setSlug(event.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ""))} placeholder="pixel-forge" maxLength={40} required /></label>
              <label><span>{t("Leið", "Plan")}</span>
                <select value={plan} onChange={event => setPlan(event.target.value as WlPlanId)}>
                  {WL_PLANS.map(item => <option key={item.id} value={item.id}>{item.name} — {isk(item.monthlyIsk, lang)}{t("/mán.", "/mo.")}</option>)}
                </select>
              </label>
              <p className="connections-muted">{t(`Opnast strax á amplify.is/w/${slug || "auðkenni"} í prufuham. Sala inneigna opnast þegar Amplify virkjar áskriftina.`, `Opens right away at amplify.is/w/${slug || "identifier"} in trial mode. Selling build credits starts once Amplify activates the subscription.`)}</p>
              <button type="submit" className="connections-primary" disabled={create.isPending || slug.length < 3 || name.trim().length < 2}>
                {create.isPending ? <Loader2 size={15} className="spin" /> : <Plus size={15} />} {t("Stofna síðu", "Create site")}
              </button>
            </form>
          </section>
        )}

        {mine.isLoading && isAuthenticated && <p className="connections-muted"><Loader2 size={14} className="spin" /> {t("Hleð…", "Loading…")}</p>}
        {(mine.data ?? []).map(tenant => <TenantEditor key={tenant.id} tenant={tenant} />)}
      </main>
    </div>
  );
}

type MineRow = {
  id: number;
  slug: string;
  plan: string;
  status: string;
  settings: WlSettings;
  domains: string[];
  messagesLocale: string | null;
  translatedKeys: number;
  isOwner: boolean;
};

function TenantEditor({ tenant }: { tenant: MineRow }) {
  const utils = trpc.useUtils();
  const t = useT();
  const { lang } = useLang();
  const [draft, setDraft] = useState<WlSettings>(tenant.settings);
  const [host, setHost] = useState("");
  const [month, setMonth] = useState(currentMonth());
  useEffect(() => setDraft(tenant.settings), [tenant.settings]);
  const planInfo = WL_PLANS.find(item => item.id === tenant.plan) ?? WL_PLANS[1];
  const refresh = () => void utils.whiteLabel.mine.invalidate();
  const update = trpc.whiteLabel.update.useMutation({
    onSuccess: result => {
      toast.success(result?.stale ? t("Vistað. Tungumálinu var breytt — smelltu á „Þýða viðmót“.", "Saved. The language changed — click 'Translate interface'.") : t("Stillingar vistaðar.", "Settings saved."));
      refresh();
    },
    onError: error => toast.error(error.message),
  });
  const translate = trpc.whiteLabel.translate.useMutation({
    onSuccess: result => { toast.success(t(`Þýtt: ${result?.translated ?? 0} af ${result?.total ?? 0} textum (${result?.locale}).`, `Translated: ${result?.translated ?? 0} of ${result?.total ?? 0} strings (${result?.locale}).`)); refresh(); },
    onError: error => toast.error(error.message),
  });
  const addDomain = trpc.whiteLabel.addDomain.useMutation({ onSuccess: () => { setHost(""); refresh(); }, onError: error => toast.error(error.message) });
  const removeDomain = trpc.whiteLabel.removeDomain.useMutation({ onSuccess: refresh, onError: error => toast.error(error.message) });
  const statement = trpc.whiteLabel.statement.useQuery({ id: tenant.id, month }, { retry: false });

  const branding = draft.branding;
  const setBranding = (patch: Partial<WlSettings["branding"]>) => setDraft(prev => ({ ...prev, branding: { ...prev.branding, ...patch } }));
  const toggleEngine = (engine: WlEngine) => setDraft(prev => {
    const has = prev.engines.includes(engine);
    const engines = has ? prev.engines.filter(item => item !== engine) : [...prev.engines, engine];
    return { ...prev, engines: engines.length ? engines : prev.engines };
  });
  const setPack = (index: number, patch: Partial<WlSettings["packs"][number]>) => setDraft(prev => ({ ...prev, packs: prev.packs.map((pack, i) => (i === index ? { ...pack, ...patch } : pack)) }));
  const translatedFor = tenant.messagesLocale === draft.locale ? tenant.translatedKeys : 0;
  const s = statement.data?.statement;

  return (
    <section className="connections-card wl-editor" aria-label={branding.name}>
      <div className="wl-editor-head">
        <div>
          <h2>{branding.name}</h2>
          <p className="connections-muted">{planInfo.name} · {t("staða:", "status:")} <strong>{tenant.status === "active" ? t("virk", "active") : tenant.status === "trial" ? t("prufa", "trial") : t("lokuð", "closed")}</strong></p>
        </div>
        <a className="connections-icon-btn wl-open" href={`/w/${tenant.slug}`} target="_blank" rel="noopener"><ExternalLink size={15} /> {t("Opna", "Open")}</a>
      </div>

      <h3>{t("Vörumerki", "Branding")}</h3>
      <div className="connections-form">
        <label><span>{t("Nafn", "Name")}</span><input value={branding.name} maxLength={60} onChange={event => setBranding({ name: event.target.value })} /></label>
        <label><span>{t("Slagorð (fyrirsögn)", "Tagline (headline)")}</span><input value={branding.tagline} maxLength={140} onChange={event => setBranding({ tagline: event.target.value })} /></label>
        <label><span>{t("Lógó (https:// slóð)", "Logo (https:// URL)")}</span><input value={branding.logoUrl ?? ""} onChange={event => setBranding({ logoUrl: event.target.value.trim() || null })} placeholder="https://…/logo.svg" /></label>
        <label><span>{t("Netfang þjónustu", "Support email")}</span><input type="email" value={branding.supportEmail ?? ""} onChange={event => setBranding({ supportEmail: event.target.value.trim() || null })} /></label>
        <label><span>{t("Leturgerð fyrirsagna", "Heading font")}</span><input value={branding.displayFont} maxLength={60} onChange={event => setBranding({ displayFont: event.target.value })} /></label>
        <div className="wl-colors">
          {(["primary", "background", "surface", "text"] as const).map(key => (
            <label key={key} title={key}>
              <span>{COLOR_LABEL[key][lang]}</span>
              <input type="color" value={branding[key]} onChange={event => setBranding({ [key]: event.target.value } as Partial<WlSettings["branding"]>)} />
            </label>
          ))}
        </div>
        {planInfo.removableBadge && (
          <label className="wl-check"><input type="checkbox" checked={branding.hideBadge} onChange={event => setBranding({ hideBadge: event.target.checked })} /> <span>{t("Fela „Powered by Amplify“", "Hide 'Powered by Amplify'")}</span></label>
        )}
      </div>

      <h3>{t("Vélar", "Engines")}</h3>
      <div className="wl-chips">
        {WL_ENGINES.map(engine => {
          const allowed = planInfo.engines.includes(engine);
          return (
            <label key={engine} className={`wl-check${allowed ? "" : " is-off"}`}>
              <input type="checkbox" disabled={!allowed} checked={allowed && draft.engines.includes(engine)} onChange={() => toggleEngine(engine)} />
              <span>{ENGINE_LABEL[engine][lang]}{allowed ? "" : t(" (ekki í leið)", " (not in plan)")}</span>
            </label>
          );
        })}
      </div>
      <p className="connections-muted">{t("Leikjaviðmót er alltaf á ensku. Vefir og öpp sem viðskiptavinir smíða fylgja tungumáli viðmótsins þar sem það er stutt.", "The game interface is always in English. Websites and web apps your customers build follow the interface language where supported.")}</p>

      <h3>{t("Tungumál og gjaldmiðill", "Language and currency")}</h3>
      <div className="connections-form">
        <label><span>{t("Tungumálskóði (BCP-47)", "Language code (BCP-47)")}</span><input value={draft.locale} onChange={event => setDraft(prev => ({ ...prev, locale: event.target.value.trim() }))} placeholder="en, de, pl, pt-BR" /></label>
        <label><span>{t("Heiti tungumáls", "Language name")}</span><input value={draft.languageName} onChange={event => setDraft(prev => ({ ...prev, languageName: event.target.value }))} placeholder="English" /></label>
        <label><span>{t("Gjaldmiðill", "Currency")}</span>
          <select value={draft.currency} onChange={event => setDraft(prev => ({ ...prev, currency: event.target.value as WlSettings["currency"] }))}>
            {WL_CURRENCIES.map(code => <option key={code} value={code}>{code.toUpperCase()}</option>)}
          </select>
        </label>
        <label><span>{t("VSK innifalinn í verði", "VAT included in the price")}</span><input type="number" min={0} max={30} step={0.5} value={Math.round(draft.vatRate * 1000) / 10} onChange={event => setDraft(prev => ({ ...prev, vatRate: Math.min(0.3, Math.max(0, Number(event.target.value) / 100)) }))} /></label>
        <label><span>{t("Gjafainneign nýrra notenda", "Signup build credits")}</span><input type="number" min={0} max={200} value={draft.signupCredits} onChange={event => setDraft(prev => ({ ...prev, signupCredits: Math.min(200, Math.max(0, Math.round(Number(event.target.value)))) }))} /></label>
        <div className="wl-translate">
          <button type="button" className="connections-icon-btn wl-open" onClick={() => translate.mutate({ id: tenant.id })} disabled={translate.isPending || draft.locale === "en" || draft.locale !== tenant.settings.locale}>
            {translate.isPending ? <Loader2 size={15} className="spin" /> : <Languages size={15} />} {t("Þýða viðmót", "Translate interface")}
          </button>
          <span className="connections-muted">{draft.locale === "en" ? t("Enska — engin þýðing þörf.", "English — no translation needed.") : draft.locale !== tenant.settings.locale ? t("Vistaðu fyrst, svo þýða.", "Save first, then translate.") : t(`${translatedFor} textar þýddir.`, `${translatedFor} strings translated.`)}</span>
        </div>
      </div>

      <h3>{t("Inneignarpakkar (þitt verð,", "Credit packs (your price,")} {draft.currency.toUpperCase()})</h3>
      <div className="wl-packs">
        {draft.packs.map((pack, index) => {
          const cost = pack.credits * planInfo.wholesaleIsk;
          return (
            <div key={pack.id} className="wl-pack-row">
              <input value={pack.name} maxLength={40} onChange={event => setPack(index, { name: event.target.value })} aria-label={t("Heiti pakka", "Pack name")} />
              <input type="number" min={10} max={100000} value={pack.credits} onChange={event => setPack(index, { credits: Math.max(10, Math.round(Number(event.target.value))) })} aria-label={t("Inneignir", "Credits")} />
              <input type="number" min={0.5} step={0.01} value={pack.price} onChange={event => setPack(index, { price: Math.max(0.5, Number(event.target.value)) })} aria-label={t("Verð", "Price")} />
              <span className="connections-muted">{t("Heildsala ef allt er notað:", "Wholesale if fully used:")} {isk(cost, lang)}</span>
            </div>
          );
        })}
      </div>

      <button type="button" className="connections-primary" onClick={() => update.mutate({ id: tenant.id, settings: draft })} disabled={update.isPending}>
        {update.isPending ? <Loader2 size={15} className="spin" /> : <Save size={15} />} {t("Vista stillingar", "Save settings")}
      </button>

      <h3>{t("Eigin lén", "Custom domains")}</h3>
      <ul className="connections-tools">
        {tenant.domains.length === 0 && <li>{t(`Engin lén tengd. Síðan er á amplify.is/w/${tenant.slug}.`, `No domains connected. The site is at amplify.is/w/${tenant.slug}.`)}</li>}
        {tenant.domains.map(domain => (
          <li key={domain} className="wl-domain">
            <span><Globe size={13} /> <code>{domain}</code></span>
            <button type="button" className="connections-icon-btn is-danger" aria-label={t(`Fjarlægja ${domain}`, `Remove ${domain}`)} onClick={() => removeDomain.mutate({ id: tenant.id, host: domain })}><Trash2 size={14} /></button>
          </li>
        ))}
      </ul>
      <form className="connections-form" onSubmit={event => { event.preventDefault(); addDomain.mutate({ id: tenant.id, host }); }}>
        <label><span>{t("Lén (t.d. builder.dæmi.is)", "Domain (e.g. builder.example.com)")}</span><input value={host} onChange={event => setHost(event.target.value.trim().toLowerCase())} placeholder="futhark.online" /></label>
        <button type="submit" className="connections-primary" disabled={addDomain.isPending || host.length < 4 || tenant.domains.length >= planInfo.maxDomains}>{t("Bæta við léni", "Add domain")}</button>
      </form>
      <p className="connections-muted">{t("Eftir skráningu: Amplify tengir lénið við hýsinguna og þú færð DNS-færslur (CNAME/A) til að setja hjá lénaskráningaraðila. Innskráning fer í gegnum amplify.is og flyst sjálfkrafa yfir á lénið þitt.", "After registration: Amplify connects the domain to the hosting and you receive DNS records (CNAME/A) to set with your registrar. Sign-in goes through amplify.is and carries over automatically to your domain.")}</p>

      <h3>{t("Uppgjör", "Statement")}</h3>
      <div className="connections-form">
        <label><span>{t("Mánuður", "Month")}</span><input type="month" value={month} onChange={event => setMonth(event.target.value || currentMonth())} /></label>
      </div>
      {statement.isLoading && <p className="connections-muted"><Loader2 size={14} className="spin" /> {t("Reikna…", "Computing…")}</p>}
      {s && statement.data && (
        <table className="wl-statement">
          <tbody>
            <tr><th>{t("Sala (m. VSK)", "Sales (incl. VAT)")}</th><td>{isk(s.grossIsk, lang)}</td></tr>
            <tr><th>{t("− VSK", "− VAT")}</th><td>{isk(s.vatIsk, lang)}</td></tr>
            <tr><th>{t("− Greiðslugjöld", "− Payment fees")}</th><td>{isk(s.paymentFeesIsk, lang)}</td></tr>
            <tr><th>{t(`− Heildsala (${statement.data.facts.creditsConsumed} inneignir × ${statement.data.plan.wholesaleIsk} kr.)`, `− Wholesale (${statement.data.facts.creditsConsumed} credits × ${statement.data.plan.wholesaleIsk} ISK)`)}</th><td>{isk(s.wholesaleIsk, lang)}</td></tr>
            <tr><th>{t("− Áskrift", "− Subscription")}</th><td>{isk(s.planFeeIsk, lang)}</td></tr>
            <tr className="total"><th>{t("Útborgun til þín", "Payout to you")}</th><td>{isk(s.payoutIsk, lang)}</td></tr>
          </tbody>
        </table>
      )}
    </section>
  );
}
