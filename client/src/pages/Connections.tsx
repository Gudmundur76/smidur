import { useState } from "react";
import { Link } from "wouter";
import { ArrowLeft, Check, Copy, KeyRound, Loader2, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { canonicalOrigin } from "@shared/canonicalHost";
import { formatIsDateTime } from "@shared/icelandicDate";
import { useAuth } from "@/_core/hooks/useAuth";
import { startLogin } from "@/const";
import { trpc } from "@/lib/trpc";
import { useLang, useT } from "@/lib/i18n";

type Expiry = 30 | 90 | 365 | null;
const EXPIRY_OPTIONS: Array<{ value: Expiry; label: { is: string; en: string } }> = [
  { value: 30, label: { is: "30 dagar", en: "30 days" } },
  { value: 90, label: { is: "90 dagar", en: "90 days" } },
  { value: 365, label: { is: "1 ár", en: "1 year" } },
  { value: null, label: { is: "Rennur ekki út", en: "Never expires" } },
];

const TOOLS: Array<[string, { is: string; en: string }]> = [
  ["amplify_list_projects", { is: "Listar vefi, öpp og leiki (gerð, útgáfa, birting).", en: "Lists websites, apps and games (type, version, publish state)." }],
  ["amplify_get_project", { is: "Upplýsingar um eitt verkefni, útgáfur og síðustu byggingar.", en: "Details for one project, its versions and latest builds." }],
  ["amplify_export_project", { is: "Flytur út sem sjálfstæðan vef — ZIP-slóð sem gildir í 1 klst.", en: "Exports as a standalone website — a ZIP URL valid for 1 hour." }],
  ["amplify_read_export_file", { is: "Les eina skrá úr útflutningi (fyrir hýsingar sem taka skrá fyrir skrá).", en: "Reads a single file from the export (for hosts that take one file at a time)." }],
  ["amplify_get_build_status", { is: "Staða bygginga, svo hægt sé að bíða eftir nýrri útgáfu.", en: "Build status, so you can wait for a new version." }],
];

function useCopy() {
  const t = useT();
  const [copied, setCopied] = useState<string | null>(null);
  return {
    copied,
    copy: async (key: string, value: string) => {
      try {
        await navigator.clipboard.writeText(value);
        setCopied(key);
        window.setTimeout(() => setCopied(current => (current === key ? null : current)), 1800);
      } catch {
        toast.error(t("Ekki tókst að afrita. Veldu textann og afritaðu handvirkt.", "Could not copy. Select the text and copy it manually."));
      }
    },
  };
}

export default function Connections() {
  const { isAuthenticated, loading: authLoading } = useAuth();
  const t = useT();
  const { lang } = useLang();
  const utils = trpc.useUtils();
  const tokens = trpc.apiTokens.list.useQuery(undefined, { enabled: isAuthenticated, retry: false });
  const create = trpc.apiTokens.create.useMutation();
  const revoke = trpc.apiTokens.revoke.useMutation();
  const apps = trpc.apiTokens.oauthList.useQuery(undefined, { enabled: isAuthenticated, retry: false });
  const revokeApp = trpc.apiTokens.oauthRevoke.useMutation();
  const onRevokeApp = async (id: number, name: string) => {
    if (!window.confirm(t(`Aftengja ${name}? Forritið missir aðgang strax.`, `Disconnect ${name}? It loses access immediately.`))) return;
    try {
      await revokeApp.mutateAsync({ id });
      await utils.apiTokens.oauthList.invalidate();
      toast.success(t("Tengingu slitið.", "Disconnected."));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("Ekki tókst að aftengja.", "Could not disconnect."));
    }
  };
  const [name, setName] = useState("Manus");
  const [expiry, setExpiry] = useState<Expiry>(90);
  const [allowBuild, setAllowBuild] = useState(false);
  const [fresh, setFresh] = useState<string | null>(null);
  const { copied, copy } = useCopy();
  const endpoint = `${canonicalOrigin(window.location.href)}/api/mcp`;
  const config = JSON.stringify({ mcpServers: { amplify: { url: endpoint, headers: { Authorization: `Bearer ${fresh ?? "amp_…"}` } } } }, null, 2);

  const onCreate = async (event: React.FormEvent) => {
    event.preventDefault();
    try {
      const result = await create.mutateAsync({ name, expiresInDays: expiry, allowBuild });
      setFresh(result.token);
      await utils.apiTokens.list.invalidate();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("Ekki tókst að búa til lykil.", "Could not create the key."));
    }
  };

  const onRevoke = async (id: number) => {
    if (!window.confirm(t("Afturkalla lykilinn? Tengingar sem nota hann hætta strax að virka.", "Revoke this key? Connections using it stop working immediately."))) return;
    try {
      await revoke.mutateAsync({ id });
      await utils.apiTokens.list.invalidate();
      toast.success(t("Lykill afturkallaður.", "Key revoked."));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("Ekki tókst að afturkalla.", "Could not revoke it."));
    }
  };

  return (
    <div className="credits-page connections-page">
      <header className="credits-top">
        <Link href="/stofa" className="credits-back">
          <ArrowLeft size={15} aria-hidden="true" />
          {t("Til baka", "Back")}
        </Link>
        <span className="credits-brand">Amplify</span>
      </header>
      <main className="credits-main">
        <section className="credits-hero" aria-labelledby="connections-title">
          <div>
            <span className="eyebrow">{t("Tengingar · MCP", "Connections · MCP")}</span>
            <h1 id="connections-title">
              {t("Sæktu verkefnin þín", "Access your projects")}
              <br />
              <em>{t("hvaðan sem er.", "from anywhere.")}</em>
            </h1>
            <p>
              {t("Amplify MCP-þjónninn leyfir gervigreindarfulltrúum eins og Manus, Claude og Cursor að lista verkefnin þín og flytja þau út sem sjálfstæða vefi — til dæmis beint á hýsingu undir þínu eigin léni.", "The Amplify MCP server lets AI agents like Manus, Claude and Cursor list your projects and export them as standalone websites — for example straight to hosting under your own domain.")}
            </p>
          </div>
        </section>

        {!isAuthenticated && !authLoading && (
          <div className="credits-notice" role="status">
            {t("Skráðu þig inn til að búa til lykla.", "Sign in to create keys.")}
            <button type="button" className="credits-inline-login" onClick={() => startLogin("/tengingar")}>{t("Skrá inn", "Sign in")}</button>
          </div>
        )}

        <section className="connections-grid">
          <article className="connections-card">
            <h2>{t("Slóð þjónsins", "Server URL")}</h2>
            <div className="connections-code-row">
              <code>{endpoint}</code>
              <button type="button" className="connections-icon-btn" onClick={() => copy("endpoint", endpoint)} aria-label={t("Afrita slóð", "Copy URL")}>
                {copied === "endpoint" ? <Check size={15} /> : <Copy size={15} />}
              </button>
            </div>
            <p className="connections-muted">{t("Streamable HTTP · auðkenning með", "Streamable HTTP · authenticate with")} <code>Authorization: Bearer amp_…</code></p>
            <h3>{t("Tól", "Tools")}</h3>
            <ul className="connections-tools">
              {TOOLS.map(([tool, text]) => (
                <li key={tool}><code>{tool}</code><span>{text[lang]}</span></li>
              ))}
            </ul>
          </article>

          <article className="connections-card">
            <h2>{t("Nýr lykill", "New key")}</h2>
            <form className="connections-form" onSubmit={onCreate}>
              <label>
                <span>{t("Nafn", "Name")}</span>
                <input value={name} onChange={event => setName(event.target.value)} maxLength={80} placeholder={t("t.d. Manus eða Hostinger", "e.g. Manus or Hostinger")} disabled={!isAuthenticated} />
              </label>
              <label>
                <span>{t("Gildistími", "Expiry")}</span>
                <select value={expiry === null ? "never" : String(expiry)} onChange={event => setExpiry(event.target.value === "never" ? null : (Number(event.target.value) as Expiry))} disabled={!isAuthenticated}>
                  {EXPIRY_OPTIONS.map(option => (
                    <option key={option.label.is} value={option.value === null ? "never" : String(option.value)}>{option.label[lang]}</option>
                  ))}
                </select>
              </label>
              <label className="connections-check">
                <input type="checkbox" checked={allowBuild} onChange={event => setAllowBuild(event.target.checked)} disabled={!isAuthenticated} />
                <span>{t("Leyfa smíði og birtingu (notar inneignir)", "Allow building and publishing (spends credits)")}</span>
              </label>
              <button type="submit" className="connections-primary" disabled={!isAuthenticated || create.isPending || !name.trim()}>
                {create.isPending ? <Loader2 size={15} className="spin" aria-hidden="true" /> : <KeyRound size={15} aria-hidden="true" />}
                {t("Búa til lykil", "Create key")}
              </button>
            </form>
            {fresh && (
              <div className="connections-fresh" role="status">
                <strong>{t("Afritaðu lykilinn núna — hann birtist aðeins einu sinni.", "Copy the key now — it is shown only once.")}</strong>
                <div className="connections-code-row">
                  <code>{fresh}</code>
                  <button type="button" className="connections-icon-btn" onClick={() => copy("token", fresh)} aria-label={t("Afrita lykil", "Copy key")}>
                    {copied === "token" ? <Check size={15} /> : <Copy size={15} />}
                  </button>
                </div>
              </div>
            )}
            <h3>{t("Stillingar fyrir MCP-forrit", "Setup for MCP clients")}</h3>
            <div className="connections-code-block">
              <pre>{config}</pre>
              <button type="button" className="connections-icon-btn" onClick={() => copy("config", config)} aria-label={t("Afrita stillingar", "Copy configuration")}>
                {copied === "config" ? <Check size={15} /> : <Copy size={15} />}
              </button>
            </div>
          </article>
        </section>

        <section className="connections-card connections-list" aria-label={t("Virkir lyklar", "Active keys")}>
          <h2>{t("Virkir lyklar", "Active keys")}</h2>
          {tokens.isLoading && isAuthenticated && <p className="connections-muted"><Loader2 size={14} className="spin" /> {t("Hleð…", "Loading…")}</p>}
          {tokens.data && tokens.data.length === 0 && <p className="connections-muted">{t("Engir lyklar enn.", "No keys yet.")}</p>}
          {tokens.data && tokens.data.length > 0 && (
            <ul>
              {tokens.data.map(token => (
                <li key={token.id}>
                  <div>
                    <strong>{token.name}</strong>
                    <code>{token.prefix}…</code>
                  </div>
                  <span className="connections-muted">
                    {t(`Búinn til ${formatIsDateTime(token.createdAt)}`, `Created ${formatIsDateTime(token.createdAt, lang)}`)}
                    {" · "}
                    {token.lastUsedAt
                      ? t(`síðast notaður ${formatIsDateTime(token.lastUsedAt)}`, `last used ${formatIsDateTime(token.lastUsedAt, lang)}`)
                      : t("aldrei notaður", "never used")}
                    {" · "}
                    {token.expiresAt
                      ? t(`rennur út ${formatIsDateTime(token.expiresAt)}`, `expires ${formatIsDateTime(token.expiresAt, lang)}`)
                      : t("rennur ekki út", "never expires")}
                  </span>
                  <button type="button" className="connections-icon-btn is-danger" onClick={() => onRevoke(token.id)} aria-label={t(`Afturkalla ${token.name}`, `Revoke ${token.name}`)} disabled={revoke.isPending}>
                    <Trash2 size={15} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="connections-card connections-list" aria-label={t("Tengd forrit", "Connected apps")}>
          <h2>{t("Tengd forrit (OAuth)", "Connected apps (OAuth)")}</h2>
          <p className="connections-muted">{t(`Bættu ${window.location.origin}/api/mcp við ChatGPT, Claude eða Cursor og skráðu þig inn hér, enginn lykill þarf.`, `Add ${window.location.origin}/api/mcp to ChatGPT, Claude or Cursor and sign in here, no key needed.`)}</p>
          {apps.data && apps.data.length === 0 && <p className="connections-muted">{t("Engin forrit tengd.", "No apps connected.")}</p>}
          {apps.data && apps.data.length > 0 && (
            <ul>
              {apps.data.map(app => (
                <li key={app.id}>
                  <div><strong>{app.name}</strong></div>
                  <span className="connections-muted">
                    {app.scope.includes("amplify:build") ? t("Lesa og smíða", "Read and build") : t("Aðeins lesa", "Read only")}
                    {" · "}{t(`tengt ${formatIsDateTime(app.createdAt)}`, `connected ${formatIsDateTime(app.createdAt, lang)}`)}
                  </span>
                  <button type="button" className="connections-icon-btn is-danger" onClick={() => onRevokeApp(app.id, app.name)} aria-label={t(`Aftengja ${app.name}`, `Disconnect ${app.name}`)} disabled={revokeApp.isPending}>
                    <Trash2 size={15} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </main>
    </div>
  );
}
