import { trpc } from "@/lib/trpc";
import { useT } from "@/lib/i18n";
import { Check, Loader2, X } from "lucide-react";
import { useEffect, useState } from "react";

type Style = { artStyle: string; palette: string[]; fonts: string[]; tone: string; banned: string[] };
const EMPTY: Style = { artStyle: "", palette: [], fonts: [], tone: "", banned: [] };
const list = (value: string, max: number) => value.split(",").map(part => part.trim()).filter(Boolean).slice(0, max);

/** Style memory (sent with every generation) and the provenance log of AI-generated assets. */
export function AssetPipelinePanel({ projectId, canEdit }: { projectId: number; canEdit: boolean }) {
  const t = useT();
  const utils = trpc.useUtils();
  const styleQuery = trpc.assets.getStyle.useQuery({ projectId });
  const provenance = trpc.assets.provenance.useQuery({ projectId, limit: 50 });
  const [style, setStyle] = useState<Style>(EMPTY);
  const [palette, setPalette] = useState("");
  const [banned, setBanned] = useState("");
  const [fonts, setFonts] = useState("");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!styleQuery.data) return;
    setStyle(styleQuery.data);
    setPalette(styleQuery.data.palette.join(", "));
    setBanned(styleQuery.data.banned.join(", "));
    setFonts(styleQuery.data.fonts.join(", "));
  }, [styleQuery.data]);
  const save = trpc.assets.setStyle.useMutation({
    onSuccess: () => { setError(null); void utils.assets.getStyle.invalidate({ projectId }); },
    onError: err => setError(err.message),
  });
  const review = trpc.assets.review.useMutation({ onSuccess: () => void utils.assets.provenance.invalidate({ projectId }) });
  const rows = provenance.data ?? [];
  const total = rows.reduce((sum, row) => sum + (row.costUsd ?? 0), 0);
  const submit = () => save.mutate({ projectId, style: { ...style, palette: list(palette, 12), banned: list(banned, 20), fonts: list(fonts, 4) } });
  const badPalette = list(palette, 12).some(color => !/^#[0-9a-fA-F]{6}$/.test(color));
  return (
    <section className="design-section ap-panel" aria-labelledby="ap-title">
      <header>
        <h3 id="ap-title">{t("Stílminni og uppruni eigna", "Style memory & asset history")}</h3>
        <p>{t("Stíllinn fylgir hverri myndgerð í verkefninu (aðeins það sem hvert verk þarf). Uppruni sýnir hvaða líkan bjó til hverja eign og hvað hún kostaði.", "The style is sent with every generation in this project (only the parts each job needs). History shows which model made each asset and what it cost.")}</p>
      </header>
      <div className="ap-form">
        <label>{t("Listastíll", "Art style")}
          <input value={style.artStyle} maxLength={300} disabled={!canEdit} onChange={e => setStyle({ ...style, artStyle: e.target.value })} placeholder="dark Nordic painted, moss and ember" />
        </label>
        <label>{t("Litir (hex, aðskildir með kommu)", "Palette (hex, comma separated)")}
          <input value={palette} disabled={!canEdit} onChange={e => setPalette(e.target.value)} placeholder="#1E2B1F, #E8E1D1, #E0622A" aria-invalid={badPalette} />
        </label>
        <label>{t("Tónn", "Tone")}
          <input value={style.tone} maxLength={200} disabled={!canEdit} onChange={e => setStyle({ ...style, tone: e.target.value })} placeholder="grim, mythic" />
        </label>
        <label>{t("Letur", "Fonts")}
          <input value={fonts} disabled={!canEdit} onChange={e => setFonts(e.target.value)} placeholder="Cinzel" />
        </label>
        <label>{t("Bannað (aðskilið með kommu)", "Banned elements (comma separated)")}
          <input value={banned} disabled={!canEdit} onChange={e => setBanned(e.target.value)} placeholder="neon, text, logos" />
        </label>
        {canEdit && (
          <div className="ap-actions">
            <button type="button" className="mk-btn" onClick={submit} disabled={save.isPending || badPalette}>
              {save.isPending ? <Loader2 size={13} className="spin" /> : <Check size={13} />} {t("Vista stíl", "Save style")}
            </button>
            {badPalette && <span className="ap-err">{t("Litir verða að vera á formi #RRGGBB.", "Colors must look like #RRGGBB.")}</span>}
            {error && <span className="ap-err">{error}</span>}
            {save.isSuccess && !error && <span className="ap-ok">{t("Vistað", "Saved")}</span>}
          </div>
        )}
      </div>
      <div className="ap-history">
        <h4>{t("Eignir búnar til með gervigreind", "AI-generated assets")} <span>{rows.length > 0 ? `${rows.length} · $${total.toFixed(3)}` : ""}</span></h4>
        {provenance.isLoading ? <Loader2 size={14} className="spin" /> : rows.length === 0 ? (
          <p className="design-empty">{t("Engar skráðar eignir ennþá. Næsta smíð skráir þær hér.", "No recorded assets yet. The next build records them here.")}</p>
        ) : (
          <ul>
            {rows.map(row => (
              <li key={row.id}>
                <div className="ap-row-main">
                  <b>{row.kind}</b> · <code>{row.model}</code> · {row.costUsd != null ? `$${row.costUsd.toFixed(3)}` : "—"} · {new Date(row.createdAt).toLocaleString()}
                  <details><summary>{t("Prompt", "Prompt")}</summary><pre>{row.prompt}</pre></details>
                </div>
                <div className="ap-row-actions">
                  <span className={`ap-badge ap-${row.reviewStatus}`}>{row.reviewStatus === "approved" ? t("Samþykkt", "Approved") : row.reviewStatus === "rejected" ? t("Hafnað", "Rejected") : t("Óyfirfarið", "Unreviewed")}</span>
                  {canEdit && (
                    <>
                      <button type="button" className="text-button" aria-label={t("Samþykkja", "Approve")} disabled={review.isPending} onClick={() => review.mutate({ projectId, id: row.id, status: "approved" })}><Check size={13} /></button>
                      <button type="button" className="text-button" aria-label={t("Hafna", "Reject")} disabled={review.isPending} onClick={() => review.mutate({ projectId, id: row.id, status: "rejected" })}><X size={13} /></button>
                    </>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
