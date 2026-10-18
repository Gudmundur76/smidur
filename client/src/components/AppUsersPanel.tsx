/**
 * Phase 69 — "Notendur appsins": accounts created in the project's generated app. The owner/editor
 * can promote a user to staff/admin (sees all records, manages content) or disable the account.
 */
import { Loader2, ShieldCheck, UserRound, Users } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { useLang, useT, type Lang } from "@/lib/i18n";

const ROLE_LABELS: Record<string, { is: string; en: string }> = {
  member: { is: "Notandi", en: "User" },
  staff: { is: "Starfsmaður", en: "Staff" },
  admin: { is: "Stjórnandi", en: "Admin" },
};
type Role = "member" | "staff" | "admin";

function formatDate(value: Date | string | null, lang: Lang) {
  if (!value) return lang === "en" ? "Never" : "Aldrei";
  return new Intl.DateTimeFormat(lang === "en" ? "en-US" : "is-IS", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(value));
}

export function AppUsersPanel({ projectId }: { projectId: number }) {
  const utils = trpc.useUtils();
  const t = useT();
  const { lang } = useLang();
  const query = trpc.appUsers.list.useQuery({ projectId }, { retry: false });
  const update = trpc.appUsers.update.useMutation({ onSuccess: () => utils.appUsers.list.invalidate({ projectId }) });

  return (
    <section className="credits-history econ-section" aria-labelledby="app-users-title">
      <div className="insights-section-head">
        <h2 id="app-users-title">{t("Notendur appsins", "App users")}</h2>
        {query.data && <span>{query.data.total} {query.data.total === 1 ? t("aðgangur", "account") : t("aðgangar", "accounts")}</span>}
      </div>
      <p className="econ-card-note">
        {t("Aðgangar sem gestir stofna í appinu sjálfu. Starfsmenn og stjórnendur sjá allar færslur og geta skrifað efni; óvirkur aðgangur getur ekki skráð sig inn.", "Accounts that visitors create in the app itself. Staff and admins can see every record and write content; a disabled account cannot sign in.")}
      </p>
      {query.isLoading ? (
        <div className="insights-empty"><Loader2 size={18} className="spin" aria-hidden="true" /><p>{t("Sæki notendur…", "Loading users…")}</p></div>
      ) : query.error ? (
        <div className="insights-empty"><p>{query.error.message}</p></div>
      ) : !query.data || query.data.users.length === 0 ? (
        <div className="insights-empty">
          <Users size={18} aria-hidden="true" />
          <p>{t("Enginn hefur stofnað aðgang enn. Þegar appið notar innskráningu birtast notendur hér.", "No one has created an account yet. Once the app uses sign-in, users appear here.")}</p>
        </div>
      ) : (
        <ul className="insights-records">
          {query.data.users.map(user => (
            <li key={user.id} className="insights-record">
              <div className="insights-record-head">
                <strong>{user.role === "member" ? <UserRound size={14} aria-hidden="true" /> : <ShieldCheck size={14} aria-hidden="true" />} {user.name || user.email}</strong>
                <span className={`insights-badge ${user.disabled ? "" : "is-public"}`}>{user.disabled ? t("Óvirkur", "Disabled") : ROLE_LABELS[((user.role as Role) ?? "member")][lang]}</span>
                <time dateTime={new Date(user.createdAt).toISOString()}>{formatDate(user.createdAt, lang)}</time>
              </div>
              <dl>
                <div><dt>{t("Netfang", "Email")}</dt><dd>{user.email}</dd></div>
                <div><dt>{t("Síðast innskráður", "Last signed in")}</dt><dd>{formatDate(user.lastSignedInAt, lang)}</dd></div>
              </dl>
              <div className="app-user-actions">
                <label>
                  <span>{t("Hlutverk", "Role")}</span>
                  <select
                    value={user.role}
                    disabled={update.isPending}
                    onChange={event => update.mutate({ projectId, userId: user.id, role: event.target.value as Role })}
                  >
                    {(Object.keys(ROLE_LABELS) as Role[]).map(role => <option key={role} value={role}>{ROLE_LABELS[role][lang]}</option>)}
                  </select>
                </label>
                <button type="button" className="insights-card-link" disabled={update.isPending} onClick={() => update.mutate({ projectId, userId: user.id, disabled: !user.disabled })}>
                  {user.disabled ? t("Virkja aðgang", "Enable account") : t("Gera óvirkan", "Disable account")}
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
