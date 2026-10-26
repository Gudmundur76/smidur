import { useEffect, useState } from "react";
import { Check, Copy, Loader2, Plug } from "lucide-react";
import { canonicalOrigin } from "@shared/canonicalHost";
import { trpc } from "@/lib/trpc";
import { useLang, useT } from "@/lib/i18n";

/** "Connect to AI": the project's public MCP endpoint, owner on/off + tool picker, usage and copy-paste setup. */
type Props = { projectId: number };

export function ConnectAiPanel({ projectId }: Props) {
  const t = useT();
  const { lang } = useLang();
  const utils = trpc.useUtils();
  const info = trpc.projects.mcp.useQuery({ projectId }, { retry: false, refetchOnWindowFocus: false });
  const save = trpc.projects.setMcp.useMutation({ onSuccess: () => void utils.projects.mcp.invalidate({ projectId }) });
  const [enabled, setEnabled] = useState(true);
  const [tools, setTools] = useState<string[]>([]);
  const [entities, setEntities] = useState<string[]>([]);
  const [writeEntities, setWriteEntities] = useState<string[]>([]);
  const [copied, setCopied] = useState<string | null>(null);
  useEffect(() => { if (info.data) { setEnabled(info.data.settings.enabled); setTools(info.data.settings.tools); setEntities(info.data.settings.entities ?? []); setWriteEntities(info.data.settings.writeEntities ?? []); } }, [info.data]);

  const copy = async (id: string, text: string) => {
    try { await navigator.clipboard.writeText(text); setCopied(id); window.setTimeout(() => setCopied(null), 1600); } catch { /* clipboard blocked */ }
  };

  if (info.isLoading) return <div className="export-panel"><Loader2 size={16} className="spin" aria-hidden="true" /></div>;
  const d = info.data;
  if (!d) return <div className="export-panel"><p>{t("Ekki tókst að sækja stillingar.", "Could not load the settings.")}</p></div>;
  if (!d.published || !d.slug) {
    return (
      <div className="export-panel">
        <h3><Plug size={16} aria-hidden="true" /> {t("Tengja við gervigreind", "Connect to AI")}</h3>
        <p>{t("Birtu verkefnið fyrst. Þá fær það sinn eigin MCP-þjón sem ChatGPT, Claude og Cursor geta notað.", "Publish the project first. It then gets its own MCP server that ChatGPT, Claude and Cursor can use.")}</p>
      </div>
    );
  }
  const url = `${canonicalOrigin(window.location.href)}/share/${d.slug}/mcp`;
  const name = `amplify-${d.slug}`;
  const snippets: Array<{ id: string; title: string; hint: string; text: string }> = [
    { id: "chatgpt", title: "ChatGPT", hint: t("Stillingar → Connectors → Advanced → Developer mode → Add. Límdu slóðina, veldu „No authentication“.", "Settings → Connectors → Advanced → Developer mode → Add. Paste the URL and choose “No authentication”."), text: url },
    { id: "claude", title: "Claude", hint: t("Stillingar → Connectors → Add custom connector. Límdu slóðina. Í Claude Code:", "Settings → Connectors → Add custom connector. Paste the URL. In Claude Code:"), text: `claude mcp add --transport http ${name} ${url}` },
    { id: "cursor", title: "Cursor", hint: t("Settings → MCP → Add new, eða settu í ~/.cursor/mcp.json:", "Settings → MCP → Add new, or put this in ~/.cursor/mcp.json:"), text: JSON.stringify({ mcpServers: { [name]: { url } } }, null, 2) },
  ];
  const dirty = enabled !== d.settings.enabled || tools.slice().sort().join() !== d.settings.tools.slice().sort().join() || entities.slice().sort().join() !== (d.settings.entities ?? []).slice().sort().join() || writeEntities.slice().sort().join() !== (d.settings.writeEntities ?? []).slice().sort().join();
  const toggleTool = (id: string) => setTools(cur => (cur.includes(id) ? cur.filter(x => x !== id) : [...cur, id]));
  return (
    <div className="export-panel connect-ai">
      <h3><Plug size={16} aria-hidden="true" /> {t("Tengja við gervigreind", "Connect to AI")}</h3>
      <p>{d.kind === "game" ? t("Leikurinn þinn er með opinberan MCP-þjón. Gervigreindaraðstoðarmenn geta spurt um leikinn og gefið notendum tengil til að spila. Aðeins lestrarverkfæri, engin innskráning, engin gögn notenda.", "Your game has a public MCP server. AI assistants can ask about the game and hand users a link to play. Read-only tools, no login, no user data.") : t("Vefurinn þinn er með opinberan MCP-þjón. Gervigreindaraðstoðarmenn geta lesið opinberu síðurnar og leitað í textanum. Aðeins lestur, engin innskráning, engin gögn notenda, engin form.", "Your website has a public MCP server. AI assistants can read the public pages and search the text. Read-only, no login, no user data, no forms.")}</p>
      <div className="connections-code-row">
        <code>{url}</code>
        <button type="button" className="connections-icon-btn" onClick={() => void copy("url", url)} aria-label={t("Afrita slóð", "Copy URL")}>{copied === "url" ? <Check size={15} /> : <Copy size={15} />}</button>
      </div>
      {snippets.map(s => (
        <div key={s.id} className="connect-ai-snippet">
          <strong>{s.title}</strong>
          <small>{s.hint}</small>
          {s.id !== "chatgpt" && (
            <div className="connections-code-row">
              <pre style={{ margin: 0, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{s.text}</pre>
              <button type="button" className="connections-icon-btn" onClick={() => void copy(s.id, s.text)} aria-label={t("Afrita", "Copy")}>{copied === s.id ? <Check size={15} /> : <Copy size={15} />}</button>
            </div>
          )}
        </div>
      ))}
      <h4>{t("Stillingar", "Settings")}</h4>
      <label className="connections-check">
        <input type="checkbox" checked={enabled} disabled={!d.canEdit} onChange={e => setEnabled(e.target.checked)} />
        <span>{t("MCP-þjónn virkur", "MCP server enabled")}</span>
      </label>
      {d.tools.map(tool => (
        <label key={tool.id} className="connections-check">
          <input type="checkbox" checked={tools.includes(tool.id)} disabled={!d.canEdit || !enabled} onChange={() => toggleTool(tool.id)} />
          <span><code>{tool.id}</code> · {lang === "en" ? tool.en : tool.is}</span>
        </label>
      ))}
      {d.kind === "site" && (
        <>
          <h4>{t("Gögn sem gervigreind má lesa", "Data AI assistants may read")}</h4>
          {d.entities.length === 0 ? (
            <small>{t("Engin opin gagnasöfn. Aðeins gagnasöfn með opinberum lesaðgangi koma til greina; samskiptaform, félagagögn og skilaboð eru aldrei afhjúpuð, og netföng og símanúmer eru falin.", "No shareable collections. Only collections with public read access qualify; contact forms, member data and messages are never exposed, and e-mail and phone fields are hidden.")}</small>
          ) : d.entities.map(en => (
            <label key={en.id} className="connections-check">
              <input type="checkbox" checked={entities.includes(en.id)} disabled={!d.canEdit || !enabled} onChange={() => setEntities(cur => (cur.includes(en.id) ? cur.filter(x => x !== en.id) : [...cur, en.id]))} />
              <span><code>{en.id}</code> · {en.pluralLabel}</span>
            </label>
          ))}
          {d.writeCandidates.length > 0 && (
            <>
              <h4>{t("Gögn sem gervigreind má skrifa í", "Data AI assistants may write to")}</h4>
              <small>{t("Aðeins með innskráningu notanda í appinu og staðfestingu í hverri aðgerð. Aðgangsreglur gagnasafnsins gilda áfram. Ekkert eyðingarverkfæri er til. Kveikja þarf líka á create_item / update_item hér að ofan.", "Requires the app member to sign in, plus a confirmation for every change. The collection's access rule still applies. There is no delete tool. Also turn on create_item / update_item above.")}</small>
              {d.writeCandidates.map(en => (
                <label key={en.id} className="connections-check">
                  <input type="checkbox" checked={writeEntities.includes(en.id)} disabled={!d.canEdit || !enabled} onChange={() => setWriteEntities(cur => (cur.includes(en.id) ? cur.filter(x => x !== en.id) : [...cur, en.id]))} />
                  <span><code>{en.id}</code> · {en.pluralLabel}</span>
                </label>
              ))}
            </>
          )}
        </>
      )}
      {d.canEdit ? (
        <button type="button" className="build-btn small" disabled={!dirty || save.isPending} onClick={() => save.mutate({ projectId, enabled, tools, entities, writeEntities })}>
          {save.isPending ? <Loader2 size={13} className="spin" /> : <Check size={13} />} {t("Vista", "Save")}
        </button>
      ) : <small>{t("Aðeins eigandi getur breytt þessu.", "Only the owner can change this.")}</small>}
      {save.error && <small role="alert">{save.error.message}</small>}
      <h4>{t("Notkun síðustu 30 daga", "Usage, last 30 days")}</h4>
      {d.usage.total === 0 ? <small>{t("Engin köll enn.", "No calls yet.")}</small> : (
        <ul>
          <li>{t("Köll samtals", "Total calls")}: {d.usage.total}</li>
          {d.usage.byTool.map(u => <li key={u.tool}><code>{u.tool}</code>: {u.calls}</li>)}
        </ul>
      )}
      <small>{t("Við geymum aðeins fjölda kalla á dag og verkfæri, ekki IP-tölur eða fyrirspurnir.", "We only store call counts per day and tool, no IP addresses or queries.")}</small>
    </div>
  );
}
