/**
 * Phase 69 — "Notendur appsins": accounts created in the project's generated app. The owner/editor
 * can promote a user to staff/admin (sees all records, manages content) or disable the account.
 */
import { Loader2, ShieldCheck, UserRound, Users } from "lucide-react";
import { trpc } from "@/lib/trpc";

const ROLE_LABELS = { member: "Notandi", staff: "Starfsmaður", admin: "Stjórnandi" } as const;
type Role = keyof typeof ROLE_LABELS;

function formatDate(value: Date | string | null) {
  if (!value) return "Aldrei";
  return new Intl.DateTimeFormat("is-IS", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(value));
}

export function AppUsersPanel({ projectId }: { projectId: number }) {
  const utils = trpc.useUtils();
  const query = trpc.appUsers.list.useQuery({ projectId }, { retry: false });
  const update = trpc.appUsers.update.useMutation({ onSuccess: () => utils.appUsers.list.invalidate({ projectId }) });

  return (
    <section className="credits-history econ-section" aria-labelledby="app-users-title">
      <div className="insights-section-head">
        <h2 id="app-users-title">Notendur appsins</h2>
        {query.data && <span>{query.data.total} {query.data.total === 1 ? "aðgangur" : "aðgangar"}</span>}
      </div>
      <p className="econ-card-note">
        Aðgangar sem gestir stofna í appinu sjálfu. Starfsmenn og stjórnendur sjá allar færslur og geta skrifað efni; óvirkur aðgangur getur ekki skráð sig inn.
      </p>
      {query.isLoading ? (
        <div className="insights-empty"><Loader2 size={18} className="spin" aria-hidden="true" /><p>Sæki notendur…</p></div>
      ) : query.error ? (
        <div className="insights-empty"><p>{query.error.message}</p></div>
      ) : !query.data || query.data.users.length === 0 ? (
        <div className="insights-empty">
          <Users size={18} aria-hidden="true" />
          <p>Enginn hefur stofnað aðgang enn. Þegar appið notar innskráningu birtast notendur hér.</p>
        </div>
      ) : (
        <ul className="insights-records">
          {query.data.users.map(user => (
            <li key={user.id} className="insights-record">
              <div className="insights-record-head">
                <strong>{user.role === "member" ? <UserRound size={14} aria-hidden="true" /> : <ShieldCheck size={14} aria-hidden="true" />} {user.name || user.email}</strong>
                <span className={`insights-badge ${user.disabled ? "" : "is-public"}`}>{user.disabled ? "Óvirkur" : ROLE_LABELS[(user.role as Role) ?? "member"]}</span>
                <time dateTime={new Date(user.createdAt).toISOString()}>{formatDate(user.createdAt)}</time>
              </div>
              <dl>
                <div><dt>Netfang</dt><dd>{user.email}</dd></div>
                <div><dt>Síðast innskráður</dt><dd>{formatDate(user.lastSignedInAt)}</dd></div>
              </dl>
              <div className="app-user-actions">
                <label>
                  <span>Hlutverk</span>
                  <select
                    value={user.role}
                    disabled={update.isPending}
                    onChange={event => update.mutate({ projectId, userId: user.id, role: event.target.value as Role })}
                  >
                    {(Object.keys(ROLE_LABELS) as Role[]).map(role => <option key={role} value={role}>{ROLE_LABELS[role]}</option>)}
                  </select>
                </label>
                <button type="button" className="insights-card-link" disabled={update.isPending} onClick={() => update.mutate({ projectId, userId: user.id, disabled: !user.disabled })}>
                  {user.disabled ? "Virkja aðgang" : "Gera óvirkan"}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {update.error && <p className="econ-card-note" role="alert">{update.error.message}</p>}
    </section>
  );
}
