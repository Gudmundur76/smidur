import { useState } from "react";
import { Check, Download, Globe, Loader2, Plug, RefreshCw, Rocket, Smartphone, Unplug } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { useT } from "@/lib/i18n";

/** Phase 36 — Export: standalone static ZIP, Netlify deploy and the user's own domain. */

type Props = { projectId: number; canEdit: boolean; hasCode: boolean };

export function ExportPanel({ projectId, canEdit, hasCode }: Props) {
  const t = useT();
  const status = trpc.deploy.status.useQuery({ projectId }, { retry: false, refetchOnWindowFocus: false });
  const connect = trpc.deploy.connect.useMutation();
  const disconnect = trpc.deploy.disconnect.useMutation();
  const deploy = trpc.deploy.netlify.useMutation();
  const domain = trpc.deploy.domain.useMutation();
  const [token, setToken] = useState("");
  const [inputDomain, setInputDomain] = useState("");
  const [notice, setNotice] = useState("");
  const [orientation, setOrientation] = useState<"auto" | "portrait" | "landscape" | "any">("auto");
  const nativeHref = `/api/export/${projectId}/native${orientation === "auto" ? "" : `?orientation=${orientation}`}`;

  const connected = status.data && "error" in status.data ? false : status.data?.ok ?? false;
  const deployResult = deploy.data?.ok ? deploy.data : null;
  const siteName = deployResult?.siteName ?? "";
  const siteUrl = deployResult?.url ?? "";
  const domainResult = domain.data?.ok ? domain.data : null;
  const busy = connect.isPending || deploy.isPending || domain.isPending || disconnect.isPending || status.isFetching;

  if (!hasCode) {
    return (
      <div className="export-panel builder-placeholder">
        <Download size={22} aria-hidden="true" />
        <h2>{t("Engin útgáfa til að flytja út", "No version to export yet")}</h2>
        <p>{t("Flyttu út fyrstu kóðaútgáfuna — svo má sækja vefinn sem ZIP og setja hann á eigið lén.", "Export the first code version — then you can download the site as a ZIP and host it on your own domain.")}</p>
      </div>
    );
  }

  return (
    <div className="export-panel">
      <section className="export-card">
        <div className="export-card-head"><Download size={16} aria-hidden="true" /><h3>{t("Sækja vefinn (ZIP)", "Download the site (ZIP)")}</h3></div>
        <p>{t("Sjálfstæð statísk mappa — index.html, runtime, myndir og letur. Settu hana á Netlify, Cloudflare Pages eða eigin netþjón undir eigin léni.", "A standalone static folder — index.html, runtime, images and fonts. Put it on Netlify, Cloudflare Pages or your own server under your own domain.")}</p>
        {canEdit ? (
          <a className="build-btn small" href={`/api/export/${projectId}`} onClick={() => setNotice(t("Útflutningur byrjaður — ZIP skráin nær sér niður.", "Export started — the ZIP file is downloading."))}>
            <Download size={13} /> {t("Sækja ZIP", "Download ZIP")}
          </a>
        ) : <p className="export-muted">{t("Aðeins eigandi og ritstjóri flytja út.", "Only the owner and editors can export.")}</p>}
      </section>

      <section className="export-card">
        <div className="export-card-head"><Download size={16} aria-hidden="true" /><h3>{t("Verkefni fyrir forritara", "Developer project")}</h3></div>
        <p>{t("Frumkóðinn (src/), build-skrifta, README og tilbúin útgáfa. Haltu áfram að vinna í leiknum í eigin ritli: npm install, npm run build.", "The source (src/), a build script, a README and the ready-to-deploy build. Keep working on the game in your own editor: npm install, npm run build.")}</p>
        {canEdit ? (
          <a className="build-btn small" href={`/api/export/${projectId}/source`} onClick={() => setNotice(t("Verkefnið er að sækjast sem ZIP.", "The project is downloading as a ZIP."))}>
            <Download size={13} /> {t("Sækja frumkóða (ZIP)", "Download source (ZIP)")}
          </a>
        ) : <p className="export-muted">{t("Aðeins eigandi og ritstjóri flytja út.", "Only the owner and editors can export.")}</p>}
      </section>
      <section className="export-card">
        <div className="export-card-head"><Smartphone size={16} aria-hidden="true" /><h3>{t("App fyrir Android og iOS", "App project for Android and iOS")}</h3></div>
        <p>{t("Capacitor-verkefni utan um sama útflutning: táknmynd, upphafsskjár og GitHub Actions sem smíða APK fyrir Android (og iOS á Mac). Innskráning, gögn og greiðslur virka eins og á vefnum.", "A Capacitor wrapper around the same export: app icon, splash screen and GitHub Actions that build an APK for Android (and iOS on a Mac). Sign-in, data and payments work the same as on the web. It is your web app wrapped for mobile — not a separate native app.")}</p>
        {canEdit ? (
          <div className="export-actions">
            <label className="export-muted" htmlFor="export-orientation">{t("Snúningur", "Orientation")}</label>
            <select id="export-orientation" value={orientation} onChange={event => setOrientation(event.target.value as typeof orientation)}>
              <option value="auto">{t("Sjálfvirkt (leikir lárétt)", "Auto (games landscape)")}</option>
              <option value="portrait">{t("Lóðrétt", "Portrait")}</option>
              <option value="landscape">{t("Lárétt", "Landscape")}</option>
              <option value="any">{t("Fylgir síma", "Follows the device")}</option>
            </select>
            <a className="build-btn small" href={nativeHref} onClick={() => setNotice(t("App-verkefnið er að sækjast — sjá README.md í ZIP-skránni.", "The app project is downloading — see README.md in the ZIP."))}>
              <Smartphone size={13} /> {t("Sækja app-verkefni", "Download app project")}
            </a>
          </div>
        ) : <p className="export-muted">{t("Aðeins eigandi og ritstjóri flytja út.", "Only the owner and editors can export.")}</p>}
        <p className="export-muted">{t("Í App Store þarf Apple Developer aðgang (99 USD/ár). Á Google Play þarf aðgang einu sinni (25 USD).", "Publishing on the App Store requires an Apple Developer account ($99/year). Google Play requires a one-time fee ($25).")}</p>
      </section>

      <section className="export-card">
        <div className="export-card-head"><Rocket size={16} aria-hidden="true" /><h3>{t("Flytja út á Netlify", "Deploy to Netlify")}</h3></div>
        {connected ? (
          <>
            <p className="export-muted">{t("Netlify reikningur tengdur.", "Netlify account connected.")}</p>
            {siteUrl && (
              <p className="export-line">
                <Globe size={13} aria-hidden="true" /> <a href={siteUrl} target="_blank" rel="noopener noreferrer">{siteUrl.replace(/^https?:\/\//, "")}</a>
                {deployResult?.state && deployResult.state !== "ready" && <span className="export-state"> ({deployResult.state === "building" ? t("í byggingu", "building") : deployResult.state})</span>}
              </p>
            )}
            <div className="export-actions">
              {canEdit && (
                <button type="button" className="build-btn small" onClick={() => { setNotice(""); deploy.mutate({ projectId }); }} disabled={busy}>
                  {deploy.isPending ? <Loader2 size={13} className="spin" /> : <Rocket size={13} />} {siteUrl ? t("Setja aftur út", "Deploy again") : t("Setja út núna", "Deploy now")}
                </button>
              )}
              <button type="button" className="text-button" onClick={() => status.refetch()} disabled={busy}>
                <RefreshCw size={13} className={status.isFetching ? "spin" : ""} /> {t("endurnýja stöðu", "refresh status")}
              </button>
              {canEdit && (
                <button type="button" className="text-button muted" onClick={() => disconnect.mutate()} disabled={busy}>
                  <Unplug size={13} /> {t("aftengja", "disconnect")}
                </button>
              )}
            </div>
            {canEdit && (
              <div className="export-domain">
                <label htmlFor="export-domain-input">{t("Eigið lén", "Custom domain")}</label>
                <div className="export-domain-row">
                  <input
                    id="export-domain-input"
                    value={inputDomain}
                    onChange={event => setInputDomain(event.target.value)}
                    placeholder={t("vefur.is eða app.vefur.is", "yoursite.com or app.yoursite.com")}
                    autoComplete="off"
                    spellCheck={false}
                    disabled={busy}
                  />
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => { setNotice(""); domain.mutate({ projectId, domain: inputDomain }); }}
                    disabled={busy || inputDomain.trim().length < 4}
                  >
                    {domain.isPending ? <Loader2 size={13} className="spin" /> : <Globe size={13} />} {t("tengja lén", "connect domain")}
                  </button>
                </div>
                {domainResult && (
                  <p className="export-dns" role="status">
                    <Check size={13} aria-hidden="true" /> {t("Lénið", "The domain")} <strong>{domainResult.domain}</strong> {t("er skráð. Vísðu CNAME færslunni í", "is registered. Point the CNAME record to")} <strong>{domainResult.dnsTarget}</strong> {t("hjá lénsveitunni þinni (fyrir rótarlén notaðu A/ALIAS samkvæmt leiðbeiningum Netlify).", "at your DNS provider (for root domains use A/ALIAS per Netlify's instructions).")}
                  </p>
                )}
              </div>
            )}
            {siteName && <p className="export-muted">{t(`Lén í Netlify fer yfir CNAME á ${siteName}.netlify.app.`, `Domains on Netlify route via CNAME to ${siteName}.netlify.app.`)}</p>}
          </>
        ) : (
          <form
            className="export-connect"
            onSubmit={event => {
              event.preventDefault();
              setNotice("");
              connect.mutate({ token });
            }}
          >
            <label htmlFor="export-token">Netlify token (app.netlify.com → User settings → OAuth applications)</label>
            <input
              id="export-token"
              value={token}
              onChange={event => setToken(event.target.value)}
              placeholder="nfp_…"
              autoComplete="off"
              spellCheck={false}
              type="password"
              required
            />
            <button type="submit" className="build-btn small" disabled={connect.isPending || token.trim().length < 16}>
              {connect.isPending ? <Loader2 size={13} className="spin" /> : <Plug size={13} />} {t("Tengja Netlify", "Connect Netlify")}
            </button>
            <p className="export-muted">{t("Lykillinn er geymdur dulkóðaður á þjóninum og er aðeins notaður til að setja út verkefnið þitt.", "The token is stored encrypted on the server and is only used to deploy your project.")}</p>
          </form>
        )}
        {(connect.error || deploy.error || domain.error || status.data?.error) && (
          <p className="export-error" role="alert">{connect.error?.message || deploy.error?.message || domain.error?.message || status.data?.error}</p>
        )}
      </section>
      {notice && <p className="export-notice" role="status">{notice}</p>}
    </div>
  );
}
