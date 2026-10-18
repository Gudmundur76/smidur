import { useEffect, useRef, useState, type FormEvent } from "react";
import { Loader2, Plus } from "lucide-react";
import { toast } from "sonner";
import { formatCount } from "@shared/creditPacks";
import { trpc } from "@/lib/trpc";
import { useLang, useT } from "@/lib/i18n";

const PRESETS = [100, 500, 1000] as const;
const MAX_GRANT = 10_000;

const ROLE_LABELS: Record<string, { is: string; en: string }> = {
  admin: { is: "Stjórnandi", en: "Admin" },
  user: { is: "Notandi", en: "User" },
};

function newRequestId() {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : "10000000-1000-4000-8000-100000000000".replace(/[018]/g, c => (Number(c) ^ (Math.random() * 16) >> (Number(c) / 4)).toString(16));
}

/** Admin-only: shows every account's Amplify credit balance and lets an admin top one up. */
export function AdminCredits({ currentOpenId, layoutReady }: { currentOpenId: string; layoutReady: boolean }) {
  const utils = trpc.useUtils();
  const t = useT();
  const { lang } = useLang();
  const accounts = trpc.admin.creditAccounts.useQuery(undefined, { retry: false, refetchOnWindowFocus: false });
  const [target, setTarget] = useState(currentOpenId);
  const [amount, setAmount] = useState(500);
  // One id per intended grant: a double click or a network retry can never grant twice.
  const requestId = useRef(newRequestId());
  const sectionRef = useRef<HTMLElement>(null);

  const grant = trpc.admin.grantCredits.useMutation({
    onSuccess: result => {
      requestId.current = newRequestId();
      toast.success(result.granted
        ? t(`Inneign bætt við. Ný staða: ${formatCount(result.balance)} inneignir.`, `Build credits added. New balance: ${formatCount(result.balance, lang)} credits.`)
        : t(`Þegar skráð. Staða: ${formatCount(result.balance)} inneignir.`, `Already recorded. Balance: ${formatCount(result.balance, lang)} credits.`));
      void utils.invalidate();
    },
    onError: error => toast.error(error.message),
  });

  useEffect(() => {
    // Wait for the report above to render so the section does not move after scrolling.
    if (accounts.data && layoutReady && window.location.hash === "#inneignir") sectionRef.current?.scrollIntoView({ block: "start" });
  }, [accounts.data, layoutReady]);

  const valid = Number.isInteger(amount) && amount >= 1 && amount <= MAX_GRANT && target.length > 0;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!valid || grant.isPending) return;
    grant.mutate({ targetOpenId: target, amount, requestId: requestId.current });
  };
  const changeIntent = (update: () => void) => {
    requestId.current = newRequestId();
    update();
  };

  const rows = accounts.data ?? [];
  const selected = rows.find(row => row.openId === target);

  return (
    <section id="inneignir" ref={sectionRef} className="credits-history econ-section admin-credits" aria-labelledby="admin-credits-title">
      <h2 id="admin-credits-title">{t("Inneignir notenda", "User build credits")}</h2>
      <p className="admin-credits-lead">
        {t("Amplify-inneign er staða á aðgangi notanda og er óháð inneign hjá gervigreindarþjónustunni (OpenRouter). Áfylling hér er skráð í bókhaldið en er ekki greiðsla og birtist ekki í kaupum.", "Amplify build credits are a balance stored on the user's account, independent of any credit at the AI provider (OpenRouter). A top-up here is recorded in the ledger but is not a payment and never shows up in purchases.")}
      </p>
      {accounts.isLoading ? (
        <p className="credits-empty" role="status">
          <Loader2 size={16} className="spin" aria-hidden="true" /> {t("Sæki aðganga…", "Loading accounts…")}
        </p>
      ) : accounts.error ? (
        <p className="credits-empty" role="alert">{accounts.error.message}</p>
      ) : (
        <>
          <form className="admin-grant" onSubmit={submit}>
            <label className="admin-grant-field">
              <span>{t("Notandi", "User")}</span>
              <select value={target} onChange={event => changeIntent(() => setTarget(event.target.value))}>
                {rows.map(row => (
                  <option key={row.openId} value={row.openId}>
                    {(row.name || row.email || row.openId) + (row.openId === currentOpenId ? t(" (þú)", " (you)") : "")} — {formatCount(row.balance, lang)}
                  </option>
                ))}
              </select>
            </label>
            <label className="admin-grant-field admin-grant-amount">
              <span>{t("Inneignir", "Credits")}</span>
              <input
                type="number"
                inputMode="numeric"
                min={1}
                max={MAX_GRANT}
                step={1}
                value={Number.isFinite(amount) ? amount : ""}
                onChange={event => changeIntent(() => setAmount(Math.trunc(Number(event.target.value))))}
                aria-describedby="admin-grant-hint"
              />
            </label>
            <div className="econ-period admin-grant-presets" role="group" aria-label={t("Fljótval", "Quick pick")}>
              {PRESETS.map(preset => (
                <button key={preset} type="button" className={amount === preset ? "is-active" : ""} aria-pressed={amount === preset} onClick={() => changeIntent(() => setAmount(preset))}>
                  {formatCount(preset, lang)}
                </button>
              ))}
            </div>
            <button type="submit" className="credits-buy admin-grant-submit" disabled={!valid || grant.isPending}>
              {grant.isPending ? <Loader2 size={16} className="spin" aria-hidden="true" /> : <Plus size={16} aria-hidden="true" />}
              {valid
                ? t(`Bæta við ${formatCount(amount)} ${amount % 10 === 1 && amount % 100 !== 11 ? "inneign" : "inneignum"}`, `Add ${formatCount(amount, lang)} ${amount % 10 === 1 && amount % 100 !== 11 ? "credit" : "credits"}`)
                : t("Bæta við inneign", "Add credits")}
            </button>
          </form>
          <p id="admin-grant-hint" className="econ-footnote">
            {t(
              `1–${formatCount(MAX_GRANT)} inneignir í hvert skipti.${selected ? ` Núverandi staða: ${formatCount(selected.balance)}.` : ""}`,
              `1–${formatCount(MAX_GRANT, lang)} credits per grant.${selected ? ` Current balance: ${formatCount(selected.balance, lang)}.` : ""}`,
            )}
          </p>
          <div className="credits-table-wrap">
            <table className="credits-table econ-table">
              <thead>
                <tr>
                  <th scope="col">{t("Notandi", "User")}</th>
                  <th scope="col">{t("Netfang", "Email")}</th>
                  <th scope="col">{t("Hlutverk", "Role")}</th>
                  <th scope="col">{t("Staða", "Balance")}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(row => (
                  <tr key={row.openId}>
                    <td>{row.name || "—"}</td>
                    <td>{row.email || "—"}</td>
                    <td>{ROLE_LABELS[row.role === "admin" ? "admin" : "user"][lang]}</td>
                    <td>{formatCount(row.balance, lang)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
