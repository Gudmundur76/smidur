import { useState } from "react";
import { Check, Download, Globe, Loader2, Plug, RefreshCw, Rocket, Smartphone, Unplug } from "lucide-react";
import { trpc } from "@/lib/trpc";

/** Phase 36 — Útflutningur: standalone static ZIP, Netlify deploy and the user's own domain. */

type Props = { projectId: number; canEdit: boolean; hasCode: boolean };

export function ExportPanel({ projectId, canEdit, hasCode }: Props) {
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
        <h2>Engin útgáfa til að flytja út</h2>
        <p>Flyttu út fyrsta kóðaútgáfuna — svo má sækja vefinn sem ZIP og setja hann á eigið lén.</p>
      </div>
    );
  }

  return (
    <div className="export-panel">
      <section className="export-card">
        <div className="export-card-head"><Download size={16} aria-hidden="true" /><h3>Sækja vefinn (ZIP)</h3></div>
        <p>Sjálfstæð statísk mappa — index.html, runtime, myndir og letur. Settu hana á Netlify, Cloudflare Pages eða eigin netþjón undir eigin léni.</p>
        {canEdit ? (
          <a className="build-btn small" href={`/api/export/${projectId}`} onClick={() => setNotice("Útflutningur byrjaður — ZIP skráin nær sér niður.")}>
            <Download size={13} /> Sækja ZIP
          </a>
        ) : <p className="export-muted">Aðeins eigandi og ritstjóri flytja út.</p>}
      </section>

      <section className="export-card">
        <div className="export-card-head"><Smartphone size={16} aria-hidden="true" /><h3>App fyrir Android og iOS</h3></div>
        <p>Capacitor-verkefni utan um sama útflutning: táknmynd, upphafsskjár og GitHub Actions sem smíða APK fyrir Android (og iOS á Mac). Innskráning, gögn og greiðslur virka eins og á vefnum.</p>
        {canEdit ? (
          <div className="export-actions">
            <label className="export-muted" htmlFor="export-orientation">Snúningur</label>
            <select id="export-orientation" value={orientation} onChange={event => setOrientation(event.target.value as typeof orientation)}>
              <option value="auto">Sjálfvirkt (leikir lárétt)</option>
              <option value="portrait">Lóðrétt</option>
              <option value="landscape">Lárétt</option>
              <option value="any">Fylgir síma</option>
            </select>
            <a className="build-btn small" href={nativeHref} onClick={() => setNotice("App-verkefnið er að sækjast — sjá README.md í ZIP-skránni.")}>
              <Smartphone size={13} /> Sækja app-verkefni
            </a>
          </div>
        ) : <p className="export-muted">Aðeins eigandi og ritstjóri flytja út.</p>}
        <p className="export-muted">Í App Store þarf Apple Developer aðgang (99 USD/ár). Á Google Play þarf aðgang einu sinni (25 USD).</p>
      </section>

      <section className="export-card">
        <div className="export-card-head"><Rocket size={16} aria-hidden="true" /><h3>Flytja út á Netlify</h3></div>
        {connected ? (
          <>
            <p className="export-muted">Netlify reikningur tengdur.</p>
            {siteUrl && (
              <p className="export-line">
                <Globe size={13} aria-hidden="true" /> <a href={siteUrl} target="_blank" rel="noopener noreferrer">{siteUrl.replace(/^https?:\/\//, "")}</a>
                {deployResult?.state && deployResult.state !== "ready" && <span className="export-state"> ({deployResult.state === "building" ? "í byggingu" : deployResult.state})</span>}
              </p>
            )}
            <div className="export-actions">
              {canEdit && (
                <button type="button" className="build-btn small" onClick={() => { setNotice(""); deploy.mutate({ projectId }); }} disabled={busy}>
                  {deploy.isPending ? <Loader2 size={13} className="spin" /> : <Rocket size={13} />} {siteUrl ? "Setja aftur út" : "Setja út núna"}
                </button>
              )}
              <button type="button" className="text-button" onClick={() => status.refetch()} disabled={busy}>
                <RefreshCw size={13} className={status.isFetching ? "spin" : ""} /> endurnýja stöðu
              </button>
              {canEdit && (
                <button type="button" className="text-button muted" onClick={() => disconnect.mutate()} disabled={busy}>
                  <Unplug size={13} /> aftengja
                </button>
              )}
            </div>
            {canEdit && (
              <div className="export-domain">
                <label htmlFor="export-domain-input">Eigið lén</label>
                <div className="export-domain-row">
                  <input
                    id="export-domain-input"
                    value={inputDomain}
                    onChange={event => setInputDomain(event.target.value)}
                    placeholder="vefur.is eða app.vefur.is"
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
                    {domain.isPending ? <Loader2 size={13} className="spin" /> : <Globe size={13} />} tengja lén
                  </button>
                </div>
                {domainResult && (
                  <p className="export-dns" role="status">
                    <Check size={13} aria-hidden="true" /> Lénið <strong>{domainResult.domain}</strong> er skráð. Vísðu CNAME færslunni í <strong>{domainResult.dnsTarget}</strong> hjá lénsveitunni þinni (fyrir rótarlén notaðu A/ALIAS samkvæmt leiðbeiningum Netlify).
                  </p>
                )}
              </div>
            )}
            {siteName && <p className="export-muted">Lén í Netlify fer yfir CNAME á {siteName}.netlify.app.</p>}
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
              {connect.isPending ? <Loader2 size={13} className="spin" /> : <Plug size={13} />} Tengja Netlify
            </button>
            <p className="export-muted">Lykillinn er geymdur dulkóðaður á þjóninum og er aðeins notaður til að setja út verkefnið þitt.</p>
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
