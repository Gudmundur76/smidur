import { useEffect, useState } from "react";
import { Link } from "wouter";
import { ArrowLeft, ExternalLink, Globe, Languages, Loader2, Plus, Save, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/_core/hooks/useAuth";
import { startLogin } from "@/const";
import { trpc } from "@/lib/trpc";
import { WL_CURRENCIES, WL_ENGINES, WL_PLANS, type WlEngine, type WlPlanId, type WlSettings } from "@shared/whiteLabel";

const ENGINE_LABEL: Record<WlEngine, string> = { web: "Vefsíður", app: "Öpp", game: "Leikir" };
const isk = (value: number) => `${Math.round(value) < 0 ? "−" : ""}${String(Math.abs(Math.round(value))).replace(/\B(?=(\d{3})+(?!\d))/g, ".")} kr.`;
const PLAN_SUMMARY: Record<string, string> = {
  game: "Vörumerktur leikjabyggjari: 2D/3D vafraleikir, enskt leikjaviðmót, eitt lén.",
  studio: "Vefsíður, öpp og leikir undir þínu merki, hvaða viðmótstungumál sem er, þrjú lén.",
  agency: "Mikið magn: lægsta heildsöluverð, tíu lén og forgangur í smíðaröð.",
};

function currentMonth() {
  const now = new Date();
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
}

export default function WhiteLabelAdmin() {
  const { isAuthenticated, loading } = useAuth();
  const mine = trpc.whiteLabel.mine.useQuery(undefined, { enabled: isAuthenticated, retry: false });
  const utils = trpc.useUtils();
  const [slug, setSlug] = useState("");
  const [name, setName] = useState("");
  const [plan, setPlan] = useState<WlPlanId>("studio");
  const create = trpc.whiteLabel.create.useMutation({
    onSuccess: () => {
      setSlug("");
      setName("");
      toast.success("White-label síðan var stofnuð í prufuham.");
      void utils.whiteLabel.mine.invalidate();
    },
    onError: error => toast.error(error.message),
  });

  return (
    <div className="credits-page connections-page wl-admin">
      <header className="credits-top">
        <Link href="/stofa" className="credits-back"><ArrowLeft size={15} aria-hidden="true" /> Til baka</Link>
        <span className="credits-brand">Amplify</span>
      </header>
      <main className="credits-main">
        <section className="credits-hero" aria-labelledby="wl-title">
          <div>
            <span className="eyebrow">White-label · samstarf</span>
            <h1 id="wl-title">Þinn eigin byggjari<br /><em>undir þínu nafni.</em></h1>
            <p>
              Settu upp vörumerkta útgáfu af Amplify á þínu léni: veldu hvort hún smíðar vefsíður, öpp, leiki eða allt þrennt, á hvaða tungumáli
              sem er (enska sjálfgefið). Þú selur eigin inneign á eigin verði; Amplify sér um greiðslur, smíði og hýsingu og gerir upp mánaðarlega.
            </p>
          </div>
        </section>

        <section className="connections-grid" aria-label="Áskriftarleiðir">
          {WL_PLANS.map(item => (
            <article key={item.id} className="connections-card">
              <h3>{item.name}</h3>
              <h2>{isk(item.monthlyIsk)} <small className="connections-muted">/ mán.</small></h2>
              <p className="connections-muted">{PLAN_SUMMARY[item.id] ?? item.summary}</p>
              <ul className="connections-tools">
                <li>Heildsöluverð: <strong>{item.wholesaleIsk} kr. á inneign</strong> sem viðskiptavinir þínir nota</li>
                <li>Vélar: {item.engines.map(engine => ENGINE_LABEL[engine]).join(", ")}</li>
                <li>Lén: allt að {item.maxDomains}</li>
                <li>{item.removableBadge ? "Hægt að fela „Powered by Amplify“" : "„Powered by Amplify“ í fæti"}</li>
              </ul>
            </article>
          ))}
        </section>

        {!isAuthenticated && !loading && (
          <section className="connections-card">
            <p className="connections-muted">Skráðu þig inn til að stofna white-label síðu.</p>
            <button type="button" className="connections-primary" onClick={() => startLogin("/white-label")}>Skrá inn</button>
          </section>
        )}

        {isAuthenticated && (
          <section className="connections-card" aria-labelledby="wl-new">
            <h2 id="wl-new">Ný white-label síða</h2>
            <form
              className="connections-form"
              onSubmit={event => {
                event.preventDefault();
                create.mutate({ slug: slug.trim().toLowerCase(), name: name.trim(), plan });
              }}
            >
              <label><span>Vörumerki</span><input value={name} onChange={event => setName(event.target.value)} placeholder="Pixel Forge" maxLength={60} required /></label>
              <label><span>Auðkenni (slóð)</span><input value={slug} onChange={event => setSlug(event.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ""))} placeholder="pixel-forge" maxLength={40} required /></label>
              <label><span>Leið</span>
                <select value={plan} onChange={event => setPlan(event.target.value as WlPlanId)}>
                  {WL_PLANS.map(item => <option key={item.id} value={item.id}>{item.name} — {isk(item.monthlyIsk)}/mán.</option>)}
                </select>
              </label>
              <p className="connections-muted">Opnast strax á amplify.is/w/{slug || "auðkenni"} í prufuham. Sala inneigna opnast þegar Amplify virkjar áskriftina.</p>
              <button type="submit" className="connections-primary" disabled={create.isPending || slug.length < 3 || name.trim().length < 2}>
                {create.isPending ? <Loader2 size={15} className="spin" /> : <Plus size={15} />} Stofna síðu
              </button>
            </form>
          </section>
        )}

        {mine.isLoading && isAuthenticated && <p className="connections-muted"><Loader2 size={14} className="spin" /> Hleð…</p>}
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
  const [draft, setDraft] = useState<WlSettings>(tenant.settings);
  const [host, setHost] = useState("");
  const [month, setMonth] = useState(currentMonth());
  useEffect(() => setDraft(tenant.settings), [tenant.settings]);
  const planInfo = WL_PLANS.find(item => item.id === tenant.plan) ?? WL_PLANS[1];
  const refresh = () => void utils.whiteLabel.mine.invalidate();
  const update = trpc.whiteLabel.update.useMutation({
    onSuccess: result => {
      toast.success(result?.stale ? "Vistað. Tungumálinu var breytt — smelltu á „Þýða viðmót“." : "Stillingar vistaðar.");
      refresh();
    },
    onError: error => toast.error(error.message),
  });
  const translate = trpc.whiteLabel.translate.useMutation({
    onSuccess: result => { toast.success(`Þýtt: ${result?.translated ?? 0} af ${result?.total ?? 0} textum (${result?.locale}).`); refresh(); },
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
          <p className="connections-muted">{planInfo.name} · staða: <strong>{tenant.status === "active" ? "virk" : tenant.status === "trial" ? "prufa" : "lokuð"}</strong></p>
        </div>
        <a className="connections-icon-btn wl-open" href={`/w/${tenant.slug}`} target="_blank" rel="noopener"><ExternalLink size={15} /> Opna</a>
      </div>

      <h3>Vörumerki</h3>
      <div className="connections-form">
        <label><span>Nafn</span><input value={branding.name} maxLength={60} onChange={event => setBranding({ name: event.target.value })} /></label>
        <label><span>Slagorð (fyrirsögn)</span><input value={branding.tagline} maxLength={140} onChange={event => setBranding({ tagline: event.target.value })} /></label>
        <label><span>Lógó (https:// slóð)</span><input value={branding.logoUrl ?? ""} onChange={event => setBranding({ logoUrl: event.target.value.trim() || null })} placeholder="https://…/logo.svg" /></label>
        <label><span>Netfang þjónustu</span><input type="email" value={branding.supportEmail ?? ""} onChange={event => setBranding({ supportEmail: event.target.value.trim() || null })} /></label>
        <label><span>Leturgerð fyrirsagna</span><input value={branding.displayFont} maxLength={60} onChange={event => setBranding({ displayFont: event.target.value })} /></label>
        <div className="wl-colors">
          {(["primary", "background", "surface", "text"] as const).map(key => (
            <label key={key} title={key}>
              <span>{{ primary: "Aðallitur", background: "Bakgrunnur", surface: "Flötur", text: "Texti" }[key]}</span>
              <input type="color" value={branding[key]} onChange={event => setBranding({ [key]: event.target.value } as Partial<WlSettings["branding"]>)} />
            </label>
          ))}
        </div>
        {planInfo.removableBadge && (
          <label className="wl-check"><input type="checkbox" checked={branding.hideBadge} onChange={event => setBranding({ hideBadge: event.target.checked })} /> <span>Fela „Powered by Amplify“</span></label>
        )}
      </div>

      <h3>Vélar</h3>
      <div className="wl-chips">
        {WL_ENGINES.map(engine => {
          const allowed = planInfo.engines.includes(engine);
          return (
            <label key={engine} className={`wl-check${allowed ? "" : " is-off"}`}>
              <input type="checkbox" disabled={!allowed} checked={allowed && draft.engines.includes(engine)} onChange={() => toggleEngine(engine)} />
              <span>{ENGINE_LABEL[engine]}{allowed ? "" : " (ekki í leið)"}</span>
            </label>
          );
        })}
      </div>
      <p className="connections-muted">Leikjaviðmót er alltaf á ensku. Vefir og öpp sem viðskiptavinir smíða fylgja tungumáli viðmótsins þar sem það er stutt.</p>

      <h3>Tungumál og gjaldmiðill</h3>
      <div className="connections-form">
        <label><span>Tungumálskóði (BCP-47)</span><input value={draft.locale} onChange={event => setDraft(prev => ({ ...prev, locale: event.target.value.trim() }))} placeholder="en, de, pl, pt-BR" /></label>
        <label><span>Heiti tungumáls</span><input value={draft.languageName} onChange={event => setDraft(prev => ({ ...prev, languageName: event.target.value }))} placeholder="English" /></label>
        <label><span>Gjaldmiðill</span>
          <select value={draft.currency} onChange={event => setDraft(prev => ({ ...prev, currency: event.target.value as WlSettings["currency"] }))}>
            {WL_CURRENCIES.map(code => <option key={code} value={code}>{code.toUpperCase()}</option>)}
          </select>
        </label>
        <label><span>VSK innifalinn í verði</span><input type="number" min={0} max={30} step={0.5} value={Math.round(draft.vatRate * 1000) / 10} onChange={event => setDraft(prev => ({ ...prev, vatRate: Math.min(0.3, Math.max(0, Number(event.target.value) / 100)) }))} /></label>
        <label><span>Gjafainneign nýrra notenda</span><input type="number" min={0} max={200} value={draft.signupCredits} onChange={event => setDraft(prev => ({ ...prev, signupCredits: Math.min(200, Math.max(0, Math.round(Number(event.target.value)))) }))} /></label>
        <div className="wl-translate">
          <button type="button" className="connections-icon-btn wl-open" onClick={() => translate.mutate({ id: tenant.id })} disabled={translate.isPending || draft.locale === "en" || draft.locale !== tenant.settings.locale}>
            {translate.isPending ? <Loader2 size={15} className="spin" /> : <Languages size={15} />} Þýða viðmót
          </button>
          <span className="connections-muted">{draft.locale === "en" ? "Enska — engin þýðing þörf." : draft.locale !== tenant.settings.locale ? "Vistaðu fyrst, svo þýða." : `${translatedFor} textar þýddir.`}</span>
        </div>
      </div>

      <h3>Inneignarpakkar (þitt verð, {draft.currency.toUpperCase()})</h3>
      <div className="wl-packs">
        {draft.packs.map((pack, index) => {
          const cost = pack.credits * planInfo.wholesaleIsk;
          return (
            <div key={pack.id} className="wl-pack-row">
              <input value={pack.name} maxLength={40} onChange={event => setPack(index, { name: event.target.value })} aria-label="Heiti pakka" />
              <input type="number" min={10} max={100000} value={pack.credits} onChange={event => setPack(index, { credits: Math.max(10, Math.round(Number(event.target.value))) })} aria-label="Inneignir" />
              <input type="number" min={0.5} step={0.01} value={pack.price} onChange={event => setPack(index, { price: Math.max(0.5, Number(event.target.value)) })} aria-label="Verð" />
              <span className="connections-muted">Heildsala ef allt er notað: {isk(cost)}</span>
            </div>
          );
        })}
      </div>

      <button type="button" className="connections-primary" onClick={() => update.mutate({ id: tenant.id, settings: draft })} disabled={update.isPending}>
        {update.isPending ? <Loader2 size={15} className="spin" /> : <Save size={15} />} Vista stillingar
      </button>

      <h3>Eigin lén</h3>
      <ul className="connections-tools">
        {tenant.domains.length === 0 && <li>Engin lén tengd. Síðan er á amplify.is/w/{tenant.slug}.</li>}
        {tenant.domains.map(domain => (
          <li key={domain} className="wl-domain">
            <span><Globe size={13} /> <code>{domain}</code></span>
            <button type="button" className="connections-icon-btn is-danger" aria-label={`Fjarlægja ${domain}`} onClick={() => removeDomain.mutate({ id: tenant.id, host: domain })}><Trash2 size={14} /></button>
          </li>
        ))}
      </ul>
      <form className="connections-form" onSubmit={event => { event.preventDefault(); addDomain.mutate({ id: tenant.id, host }); }}>
        <label><span>Lén (t.d. builder.dæmi.is)</span><input value={host} onChange={event => setHost(event.target.value.trim().toLowerCase())} placeholder="futhark.online" /></label>
        <button type="submit" className="connections-primary" disabled={addDomain.isPending || host.length < 4 || tenant.domains.length >= planInfo.maxDomains}>Bæta við léni</button>
      </form>
      <p className="connections-muted">
        Eftir skráningu: Amplify tengir lénið við hýsinguna og þú færð DNS-færslur (CNAME/A) til að setja hjá lénaskráningaraðila. Innskráning fer í gegnum amplify.is og
        flyst sjálfkrafa yfir á lénið þitt.
      </p>

      <h3>Uppgjör</h3>
      <div className="connections-form">
        <label><span>Mánuður</span><input type="month" value={month} onChange={event => setMonth(event.target.value || currentMonth())} /></label>
      </div>
      {statement.isLoading && <p className="connections-muted"><Loader2 size={14} className="spin" /> Reikna…</p>}
      {s && statement.data && (
        <table className="wl-statement">
          <tbody>
            <tr><th>Sala (m. VSK)</th><td>{isk(s.grossIsk)}</td></tr>
            <tr><th>− VSK</th><td>{isk(s.vatIsk)}</td></tr>
            <tr><th>− Greiðslugjöld</th><td>{isk(s.paymentFeesIsk)}</td></tr>
            <tr><th>− Heildsala ({statement.data.facts.creditsConsumed} inneignir × {statement.data.plan.wholesaleIsk} kr.)</th><td>{isk(s.wholesaleIsk)}</td></tr>
            <tr><th>− Áskrift</th><td>{isk(s.planFeeIsk)}</td></tr>
            <tr className="total"><th>Útborgun til þín</th><td>{isk(s.payoutIsk)}</td></tr>
          </tbody>
        </table>
      )}
    </section>
  );
}
