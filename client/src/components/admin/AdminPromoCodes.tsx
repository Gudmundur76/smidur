import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";
import { useT } from "@/lib/i18n";

/** Admin-only: create and switch off Stripe discount codes (percent off) for credit packs. */
export function AdminPromoCodes() {
  const t = useT();
  const utils = trpc.useUtils();
  const list = trpc.admin.promoList.useQuery(undefined, { retry: false, refetchOnWindowFocus: false });
  const [code, setCode] = useState("");
  const [percent, setPercent] = useState(20);
  const [max, setMax] = useState("");
  const [expires, setExpires] = useState("");
  const [firstOnly, setFirstOnly] = useState(false);
  const create = trpc.admin.promoCreate.useMutation({
    onSuccess: p => { toast.success(t(`Kóði ${p.code} búinn til.`, `Code ${p.code} created.`)); setCode(""); setMax(""); setExpires(""); void utils.admin.promoList.invalidate(); },
    onError: e => toast.error(e.message),
  });
  const toggle = trpc.admin.promoSetActive.useMutation({
    onSuccess: () => void utils.admin.promoList.invalidate(),
    onError: e => toast.error(e.message),
  });
  function submit(e: FormEvent) {
    e.preventDefault();
    const expiresAt = expires ? Math.floor(new Date(`${expires}T23:59:59`).getTime() / 1000) : null;
    create.mutate({ code, percentOff: percent, maxRedemptions: max ? Number(max) : null, expiresAt, firstTimeOnly: firstOnly });
  }
  return (
    <section className="card" style={{ marginTop: 24, padding: 20 }} aria-label="Promo codes">
      <h2 style={{ fontSize: 18, marginBottom: 4 }}>{t("Afsláttarkóðar", "Discount codes")}</h2>
      <p style={{ opacity: 0.7, fontSize: 13, marginBottom: 12 }}>
        {t("Gilda í Stripe-greiðslu (kort). Whop og Telegram Stars eru sér.", "Apply at Stripe checkout (card). Whop and Telegram Stars are separate.")}
      </p>
      <form onSubmit={submit} style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "end" }}>
        <label style={{ display: "grid", gap: 2, fontSize: 12 }}>{t("Kóði", "Code")}
          <input value={code} onChange={e => setCode(e.target.value.toUpperCase())} placeholder="LAUNCH20" maxLength={30} required style={{ padding: 8, minWidth: 140 }} />
        </label>
        <label style={{ display: "grid", gap: 2, fontSize: 12 }}>% {t("afsláttur", "off")}
          <input type="number" min={1} max={100} value={percent} onChange={e => setPercent(Number(e.target.value))} required style={{ padding: 8, width: 80 }} />
        </label>
        <label style={{ display: "grid", gap: 2, fontSize: 12 }}>{t("Hámark nota", "Max uses")}
          <input type="number" min={1} value={max} onChange={e => setMax(e.target.value)} placeholder="∞" style={{ padding: 8, width: 90 }} />
        </label>
        <label style={{ display: "grid", gap: 2, fontSize: 12 }}>{t("Rennur út", "Expires")}
          <input type="date" value={expires} onChange={e => setExpires(e.target.value)} style={{ padding: 8 }} />
        </label>
        <label style={{ display: "flex", gap: 6, fontSize: 12, alignItems: "center", paddingBottom: 10 }}>
          <input type="checkbox" checked={firstOnly} onChange={e => setFirstOnly(e.target.checked)} />{t("Aðeins fyrsta kaup", "First purchase only")}
        </label>
        <button type="submit" disabled={create.isPending || !code} style={{ padding: "8px 14px" }}>{create.isPending ? "…" : t("Búa til", "Create")}</button>
      </form>
      <div style={{ marginTop: 14, display: "grid", gap: 6 }}>
        {list.isLoading && <span style={{ opacity: 0.6 }}>…</span>}
        {list.error && <span style={{ color: "#e0622a", fontSize: 13 }}>{list.error.message}</span>}
        {list.data?.length === 0 && <span style={{ opacity: 0.6, fontSize: 13 }}>{t("Engir kóðar enn.", "No codes yet.")}</span>}
        {list.data?.map(p => (
          <div key={p.id} style={{ display: "flex", gap: 12, alignItems: "center", fontSize: 14, opacity: p.active ? 1 : 0.5 }}>
            <strong style={{ minWidth: 120 }}>{p.code}</strong>
            <span>{p.percentOff}%</span>
            <span style={{ opacity: 0.7 }}>{p.timesRedeemed}{p.maxRedemptions ? ` / ${p.maxRedemptions}` : ""} {t("notkun", "used")}</span>
            {p.expiresAt && <span style={{ opacity: 0.7 }}>→ {new Date(p.expiresAt * 1000).toISOString().slice(0, 10)}</span>}
            {p.firstTimeOnly && <span style={{ opacity: 0.7 }}>{t("fyrsta kaup", "first purchase")}</span>}
            <button onClick={() => toggle.mutate({ id: p.id, active: !p.active })} style={{ marginLeft: "auto", padding: "4px 10px" }}>
              {p.active ? t("Slökkva", "Deactivate") : t("Kveikja", "Activate")}
            </button>
          </div>
        ))}
      </div>
    </section>
  );
}
