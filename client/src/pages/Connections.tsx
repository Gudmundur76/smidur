import { useState } from "react";
import { Link } from "wouter";
import { ArrowLeft, Check, Copy, KeyRound, Loader2, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { canonicalOrigin } from "@shared/canonicalHost";
import { formatIsDateTime } from "@shared/icelandicDate";
import { useAuth } from "@/_core/hooks/useAuth";
import { startLogin } from "@/const";
import { trpc } from "@/lib/trpc";

type Expiry = 30 | 90 | 365 | null;
const EXPIRY_OPTIONS: Array<{ value: Expiry; label: string }> = [
  { value: 30, label: "30 dagar" },
  { value: 90, label: "90 dagar" },
  { value: 365, label: "1 ár" },
  { value: null, label: "Rennur ekki út" },
];

const TOOLS: Array<[string, string]> = [
  ["amplify_list_projects", "Listar vefi, öpp og leiki (gerð, útgáfa, birting)."],
  ["amplify_get_project", "Upplýsingar um eitt verkefni, útgáfur og síðustu byggingar."],
  ["amplify_export_project", "Flytur út sem sjálfstæðan vef — ZIP-slóð sem gildir í 1 klst."],
  ["amplify_read_export_file", "Les eina skrá úr útflutningi (fyrir hýsingar sem taka skrá fyrir skrá)."],
  ["amplify_get_build_status", "Staða bygginga, svo hægt sé að bíða eftir nýrri útgáfu."],
];

function useCopy() {
  const [copied, setCopied] = useState<string | null>(null);
  return {
    copied,
    copy: async (key: string, value: string) => {
      try {
        await navigator.clipboard.writeText(value);
        setCopied(key);
        window.setTimeout(() => setCopied(current => (current === key ? null : current)), 1800);
      } catch {
        toast.error("Ekki tókst að afrita. Veldu textann og afritaðu handvirkt.");
      }
    },
  };
}

export default function Connections() {
  const { isAuthenticated, loading: authLoading } = useAuth();
  const utils = trpc.useUtils();
  const tokens = trpc.apiTokens.list.useQuery(undefined, { enabled: isAuthenticated, retry: false });
  const create = trpc.apiTokens.create.useMutation();
  const revoke = trpc.apiTokens.revoke.useMutation();
  const [name, setName] = useState("Manus");
  const [expiry, setExpiry] = useState<Expiry>(90);
  const [fresh, setFresh] = useState<string | null>(null);
  const { copied, copy } = useCopy();
  const endpoint = `${canonicalOrigin(window.location.href)}/api/mcp`;
  const config = JSON.stringify({ mcpServers: { amplify: { url: endpoint, headers: { Authorization: `Bearer ${fresh ?? "amp_…"}` } } } }, null, 2);

  const onCreate = async (event: React.FormEvent) => {
    event.preventDefault();
    try {
      const result = await create.mutateAsync({ name, expiresInDays: expiry });
      setFresh(result.token);
      await utils.apiTokens.list.invalidate();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Ekki tókst að búa til lykil.");
    }
  };

  const onRevoke = async (id: number) => {
    if (!window.confirm("Afturkalla lykilinn? Tengingar sem nota hann hætta strax að virka.")) return;
    try {
      await revoke.mutateAsync({ id });
      await utils.apiTokens.list.invalidate();
      toast.success("Lykill afturkallaður.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Ekki tókst að afturkalla.");
    }
  };

  return (
    <div className="credits-page connections-page">
      <header className="credits-top">
        <Link href="/stofa" className="credits-back">
          <ArrowLeft size={15} aria-hidden="true" />
          Til baka
        </Link>
        <span className="credits-brand">Amplify</span>
      </header>
      <main className="credits-main">
        <section className="credits-hero" aria-labelledby="connections-title">
          <div>
            <span className="eyebrow">Tengingar · MCP</span>
            <h1 id="connections-title">
              Sæktu verkefnin þín
              <br />
              <em>hvaðan sem er.</em>
            </h1>
            <p>
              Amplify MCP-þjónninn leyfir gervigreindarfulltrúum eins og Manus, Claude og Cursor að lista verkefnin þín og flytja þau út sem
              sjálfstæða vefi — til dæmis beint á hýsingu undir þínu eigin léni.
            </p>
          </div>
        </section>

        {!isAuthenticated && !authLoading && (
          <div className="credits-notice" role="status">
            Skráðu þig inn til að búa til lykla.
            <button type="button" className="credits-inline-login" onClick={() => startLogin("/tengingar")}>Skrá inn</button>
          </div>
        )}

        <section className="connections-grid">
          <article className="connections-card">
            <h2>Slóð þjónsins</h2>
            <div className="connections-code-row">
              <code>{endpoint}</code>
              <button type="button" className="connections-icon-btn" onClick={() => copy("endpoint", endpoint)} aria-label="Afrita slóð">
                {copied === "endpoint" ? <Check size={15} /> : <Copy size={15} />}
              </button>
            </div>
            <p className="connections-muted">Streamable HTTP · auðkenning með <code>Authorization: Bearer amp_…</code></p>
            <h3>Tól</h3>
            <ul className="connections-tools">
              {TOOLS.map(([tool, text]) => (
                <li key={tool}><code>{tool}</code><span>{text}</span></li>
              ))}
            </ul>
          </article>

          <article className="connections-card">
            <h2>Nýr lykill</h2>
            <form className="connections-form" onSubmit={onCreate}>
              <label>
                <span>Nafn</span>
                <input value={name} onChange={event => setName(event.target.value)} maxLength={80} placeholder="t.d. Manus eða Hostinger" disabled={!isAuthenticated} />
              </label>
              <label>
                <span>Gildistími</span>
                <select value={expiry === null ? "never" : String(expiry)} onChange={event => setExpiry(event.target.value === "never" ? null : (Number(event.target.value) as Expiry))} disabled={!isAuthenticated}>
                  {EXPIRY_OPTIONS.map(option => (
                    <option key={option.label} value={option.value === null ? "never" : String(option.value)}>{option.label}</option>
                  ))}
                </select>
              </label>
              <button type="submit" className="connections-primary" disabled={!isAuthenticated || create.isPending || !name.trim()}>
                {create.isPending ? <Loader2 size={15} className="spin" aria-hidden="true" /> : <KeyRound size={15} aria-hidden="true" />}
                Búa til lykil
              </button>
            </form>
            {fresh && (
              <div className="connections-fresh" role="status">
                <strong>Afritaðu lykilinn núna — hann birtist aðeins einu sinni.</strong>
                <div className="connections-code-row">
                  <code>{fresh}</code>
                  <button type="button" className="connections-icon-btn" onClick={() => copy("token", fresh)} aria-label="Afrita lykil">
                    {copied === "token" ? <Check size={15} /> : <Copy size={15} />}
                  </button>
                </div>
              </div>
            )}
            <h3>Stillingar fyrir MCP-forrit</h3>
            <div className="connections-code-block">
              <pre>{config}</pre>
              <button type="button" className="connections-icon-btn" onClick={() => copy("config", config)} aria-label="Afrita stillingar">
                {copied === "config" ? <Check size={15} /> : <Copy size={15} />}
              </button>
            </div>
          </article>
        </section>

        <section className="connections-card connections-list" aria-label="Virkir lyklar">
          <h2>Virkir lyklar</h2>
          {tokens.isLoading && isAuthenticated && <p className="connections-muted"><Loader2 size={14} className="spin" /> Hleð…</p>}
          {tokens.data && tokens.data.length === 0 && <p className="connections-muted">Engir lyklar enn.</p>}
          {tokens.data && tokens.data.length > 0 && (
            <ul>
              {tokens.data.map(token => (
                <li key={token.id}>
                  <div>
                    <strong>{token.name}</strong>
                    <code>{token.prefix}…</code>
                  </div>
                  <span className="connections-muted">
                    Búinn til {formatIsDateTime(token.createdAt)}
                    {" · "}
                    {token.lastUsedAt ? `síðast notaður ${formatIsDateTime(token.lastUsedAt)}` : "aldrei notaður"}
                    {" · "}
                    {token.expiresAt ? `rennur út ${formatIsDateTime(token.expiresAt)}` : "rennur ekki út"}
                  </span>
                  <button type="button" className="connections-icon-btn is-danger" onClick={() => onRevoke(token.id)} aria-label={`Afturkalla ${token.name}`} disabled={revoke.isPending}>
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
