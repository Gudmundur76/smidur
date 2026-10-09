import { useEffect, useMemo, useState } from "react";
import { Check, ChevronDown, GitBranch, Github, History, Loader2, LogOut, RefreshCw, Send, Unplug } from "lucide-react";
import { trpc } from "@/lib/trpc";

type Props = { projectId: number; canEdit: boolean; hasCode: boolean };
function makeIdempotencyKey() {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}
function shortSha(sha: string | null | undefined) { return sha ? `${sha.slice(0, 7)}…` : "—"; }
function dateLabel(value: string | Date) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "nýlega" : date.toLocaleString("is-IS", { dateStyle: "short", timeStyle: "short" });
}
export function GitHubPanel({ projectId, canEdit, hasCode }: Props) {
  const utils = trpc.useUtils();
  const status = trpc.github.status.useQuery({ projectId }, { retry: false, refetchOnWindowFocus: false });
  const repositories = trpc.github.repositories.useQuery(undefined, { enabled: Boolean(status.data?.connected), retry: false, refetchOnWindowFocus: false });
  const [repoId, setRepoId] = useState("");
  const [repoFullName, setRepoFullName] = useState("");
  const [branch, setBranch] = useState("");
  const branches = trpc.github.branches.useQuery({ repoFullName }, { enabled: Boolean(repoFullName && status.data?.connected), retry: false, refetchOnWindowFocus: false });
  const diff = trpc.github.diff.useQuery({ projectId }, { enabled: Boolean(status.data?.link && status.data?.connected && hasCode), retry: false, refetchOnWindowFocus: false });
  const link = trpc.github.link.useMutation({ onSuccess: () => void status.refetch() });
  const push = trpc.github.push.useMutation({ onSuccess: () => { void status.refetch(); void diff.refetch(); } });
  const pull = trpc.github.pull.useMutation({ onSuccess: () => { void status.refetch(); void diff.refetch(); void utils.projects.versions.invalidate({ projectId }); void utils.projects.codeBundle.invalidate({ projectId }); void utils.projects.codeSource.invalidate({ projectId }); void utils.projects.buildHistory.invalidate({ projectId }); } });
  const disconnect = trpc.github.disconnect.useMutation({ onSuccess: () => { setRepoId(""); setRepoFullName(""); setBranch(""); void utils.github.status.invalidate({ projectId }); } });
  const [message, setMessage] = useState("Uppfæra kóða úr Amplify");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const outcome = params.get("github");
    if (!outcome) return;
    const messages: Record<string, string> = {
      connected: "GitHub er tengt. Veldu repository og branch.",
      cancelled: "GitHub-tenging var hætt við.",
      error: "Ekki tókst að tengja GitHub. Reyndu aftur.",
      "not-configured": "GitHub-tenging hefur ekki verið stillt fyrir Amplify enn.",
    };
    setNotice(messages[outcome] ?? "GitHub-staða uppfærð.");
    window.history.replaceState({}, "", `${window.location.pathname}${window.location.hash}`);
  }, []);
  useEffect(() => {
    const current = status.data?.link;
    if (!current) return;
    const found = repositories.data?.find(repo => repo.fullName === current.repoFullName);
    setRepoId(found?.id ?? "");
    setRepoFullName(current.repoFullName);
    setBranch(current.branch);
  }, [status.data?.link, repositories.data]);
  useEffect(() => {
    if (!repoFullName || !repositories.data) return;
    const selected = repositories.data.find(repo => repo.fullName === repoFullName);
    if (selected && !branch) setBranch(selected.defaultBranch);
  }, [repoFullName, repositories.data, branch]);

  const selectedRepo = useMemo(() => repositories.data?.find(repo => repo.fullName === repoFullName), [repositories.data, repoFullName]);
  const busy = link.isPending || push.isPending || pull.isPending || disconnect.isPending || status.isFetching || diff.isFetching;
  const connectHref = `/api/github/start?return=${encodeURIComponent(window.location.pathname)}`;
  const apiError = status.error?.message || repositories.error?.message || branches.error?.message || diff.error?.message || link.error?.message || push.error?.message || pull.error?.message || disconnect.error?.message;
  const linked = status.data?.link;
  const onPush = () => {
    setNotice("");
    push.mutate({ projectId, message, idempotencyKey: makeIdempotencyKey() });
  };
  return (
    <div className="github-panel">
      <section className="export-card github-hero-card">
        <div className="export-card-head"><Github size={17} aria-hidden="true" /><h3>GitHub — kóðinn þinn, undir þinni stjórn</h3></div>
        <p>Tengdu repository við verkefnið, skoðaðu greinina og push-aðu útgáfu úr Amplify. Við geymum aldrei GitHub-token í vafranum.</p>
        {!status.data?.configured ? (
          <p className="github-setup-note">GitHub-tenging er ekki stillt fyrir Amplify enn. Þegar GitHub App/OAuth hefur verið virkjað birtist tengihnappurinn hér.</p>
        ) : !status.data?.connected ? (
          <a className="build-btn small github-connect" href={connectHref}>
            <Github size={13} /> Tengja GitHub
          </a>
        ) : (
          <div className="github-account-row">
            <span className="github-account"><span className="github-status-dot" /> @{status.data.login}</span>
            <button type="button" className="text-button muted" onClick={() => disconnect.mutate()} disabled={busy}><Unplug size={13} /> aftengja</button>
          </div>
        )}
      </section>

      {status.data?.connected && (
        <>
          <section className="export-card github-card">
            <div className="export-card-head"><GitBranch size={16} aria-hidden="true" /><h3>Repository og branch</h3></div>
            <p>Skoðaðu breytingarnar áður en þú sendir þær í repo. Aðeins repository þar sem GitHub gefur þér push-aðgang birtast.</p>
            <div className="github-form-grid">
              <label>Repository
                <span className="github-select-wrap"><select value={repoFullName} onChange={event => { const value = event.target.value; const repo = repositories.data?.find(item => item.fullName === value); setRepoFullName(value); setRepoId(repo?.id ?? ""); setBranch(repo?.defaultBranch ?? ""); }} disabled={busy || repositories.isLoading}>
                  <option value="">{repositories.isLoading ? "Hleð repository…" : "Veldu repository"}</option>
                  {(repositories.data ?? []).map(repo => <option key={repo.id} value={repo.fullName}>{repo.fullName}{repo.private ? " · private" : ""}</option>)}
                </select><ChevronDown size={14} aria-hidden="true" /></span>
              </label>
              <label>Branch
                <span className="github-select-wrap"><select value={branch} onChange={event => setBranch(event.target.value)} disabled={busy || !repoFullName || branches.isLoading}>
                  <option value="">{branches.isLoading ? "Hleð branch…" : "Veldu branch"}</option>
                  {(branches.data ?? []).map(item => <option key={item.name} value={item.name}>{item.name} · {shortSha(item.sha)}</option>)}
                </select><ChevronDown size={14} aria-hidden="true" /></span>
              </label>
            </div>
            <div className="github-actions">
              <button type="button" className="build-btn small" onClick={() => link.mutate({ projectId, repoId, repoFullName, branch })} disabled={!canEdit || busy || !repoId || !repoFullName || !branch}>
                {link.isPending ? <Loader2 size={13} className="spin" /> : <Check size={13} />} {linked ? "Uppfæra tengingu" : "Tengja repository"}
              </button>
              <button type="button" className="text-button" onClick={() => { void repositories.refetch(); if (repoFullName) void branches.refetch(); }} disabled={busy}><RefreshCw size={13} className={repositories.isFetching || branches.isFetching ? "spin" : ""} /> endurnýja</button>
            </div>
            {linked && <p className="github-linked"><Check size={13} aria-hidden="true" /> Tengdur við <strong>{linked.repoFullName}</strong> / <strong>{linked.branch}</strong> · síðasta sync <code>{shortSha(linked.lastRemoteSha)}</code></p>}
          </section>

          <section className="export-card github-card">
            <div className="export-card-head"><Send size={16} aria-hidden="true" /><h3>Push-a útgáfu</h3></div>
            <p>Amplify býr til eitt atomic commit úr núverandi kóðaskrám. Ef branch hefur breyst síðan síðasta sync stöðvum við aðgerðina í stað þess að yfirskrifa breytingar.</p>
            <label className="github-message-label" htmlFor="github-commit-message">Commit-message</label>
            <input id="github-commit-message" className="github-message" value={message} onChange={event => setMessage(event.target.value)} maxLength={160} disabled={busy || !canEdit || !linked} />
            <div className="github-actions">
              <button type="button" className="build-btn small" onClick={onPush} disabled={!canEdit || !hasCode || busy || !linked || message.trim().length < 3}>
                {push.isPending ? <Loader2 size={13} className="spin" /> : <Send size={13} />} Push-a í GitHub
              </button>
              <span className="github-readonly-note">{!hasCode ? "Byggðu kóðaútgáfu fyrst." : !linked ? "Tengdu repository fyrst." : "Pull með diff kemur í næsta undirfasa."}</span>
            </div>
            {push.data?.ok && <p className="github-success" role="status"><Check size={13} aria-hidden="true" /> Push tókst í <strong>{push.data.repository}</strong> / <strong>{push.data.branch}</strong> · <code>{shortSha(push.data.sha)}</code>{push.data.url && <> · <a href={push.data.url} target="_blank" rel="noopener noreferrer">skoða commit</a></>}</p>}
            {push.data && !push.data.ok && <p className="export-error" role="alert">{push.data.error}</p>}
          </section>

          <section className="export-card github-card github-diff-card">
            <div className="export-card-head"><GitBranch size={16} aria-hidden="true" /><h3>Sækja breytingar úr GitHub</h3></div>
            <p>Amplify sækir fyrst diff gegn núverandi útgáfu. Ekkert er skrifað í verkefnið fyrr en þú samþykkir pull-ið.</p>
            {!hasCode ? <p className="export-muted">Byggðu kóðaútgáfu fyrst til að skoða diff.</p> : diff.isLoading || diff.isFetching ? <p className="export-muted"><Loader2 size={13} className="spin" /> Les GitHub diff…</p> : diff.data?.unchanged ? <p className="github-success"><Check size={13} aria-hidden="true" /> GitHub og Amplify eru samstillt.</p> : diff.data ? <>
              <div className="github-diff-summary"><strong>{diff.data.files.length} {diff.data.files.length === 1 ? "breyting" : "breytingar"}</strong><span>· branch {linked?.branch} · {shortSha(diff.data.baseSha)}</span></div>
              <ul className="github-diff-list">{diff.data.files.map(file => <li key={file.path}><span className={`github-diff-status ${file.status}`}>{file.status === "added" ? "+" : file.status === "deleted" ? "−" : "~"}</span><code>{file.path}</code><span>{file.status === "added" ? "ný" : file.status === "deleted" ? "eydd" : "uppfærð"}</span></li>)}</ul>
              <button type="button" className="build-btn small" onClick={() => { if (!window.confirm("Sækja breytingarnar úr GitHub og vista þær sem nýja Amplify-útgáfu?")) return; pull.mutate({ projectId, baseSha: diff.data.baseSha, idempotencyKey: makeIdempotencyKey() }); }} disabled={!canEdit || busy}>
                {pull.isPending ? <Loader2 size={13} className="spin" /> : <RefreshCw size={13} />} Sækja og vista breytingar
              </button>
            </> : <p className="export-muted">Smelltu á endurnýja til að sækja diff.</p>}
            {pull.data?.ok && <p className="github-success" role="status"><Check size={13} aria-hidden="true" /> Pull vistað sem útgáfa {pull.data.version}.</p>}
            {pull.data && !pull.data.ok && <p className="export-error" role="alert">{pull.data.error}</p>}
          </section>

          <section className="export-card github-card github-history">
            <div className="export-card-head"><History size={16} aria-hidden="true" /><h3>Sync-saga</h3></div>
            {status.data.events.length === 0 ? <p className="export-muted">Engin GitHub-aðgerð hefur verið skráð enn.</p> : <ul>{status.data.events.map(event => <li key={event.id}><span className={`github-event-dot ${event.status}`} /><div><strong>{event.direction === "push" ? "Push" : "Pull"} · {event.status === "succeeded" ? "tókst" : event.status === "conflict" ? "conflict" : event.status}</strong><small>{event.message} · {dateLabel(event.createdAt)}</small>{event.error && <small className="share-recent-error">{event.error}</small>}</div><code>{shortSha(event.commitSha)}</code></li>)}</ul>}
          </section>
        </>
      )}
      {notice && <p className="export-notice" role="status">{notice}</p>}
      {apiError && <p className="export-error" role="alert">{apiError}</p>}
      {!canEdit && <p className="export-muted"><LogOut size={12} /> Þú getur skoðað tenginguna en aðeins eigandi eða ritstjóri getur push-að.</p>}
    </div>
  );
}
