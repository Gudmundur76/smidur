import { useEffect, useState } from "react";
import { Copy, Loader2, Save } from "lucide-react";
import { toast } from "sonner";
import { COPY_FIELD_LABELS, COPY_LIMITS, copySheet, type CopyField, type MarketingCopy } from "@shared/marketing";
import type { CampaignData } from "./types";

type Props = {
  campaign: CampaignData;
  canEdit: boolean;
  saving: boolean;
  onSave: (copy: MarketingCopy) => Promise<unknown>;
};

const EMPTY: MarketingCopy = { headline: "", headlineOptions: [], subline: "", cta: "", primaryText: "", shortHeadline: "", description: "", emailSubject: "", preheader: "" };
const FIELDS = Object.keys(COPY_LIMITS) as CopyField[];
const MULTILINE: CopyField[] = ["primaryText", "description", "subline", "preheader"];

export function CopyPanel({ campaign, canEdit, saving, onSave }: Props) {
  const [copy, setCopy] = useState<MarketingCopy>(campaign.copy ?? EMPTY);
  const [dirty, setDirty] = useState(false);
  useEffect(() => {
    if (!dirty) setCopy(campaign.copy ?? EMPTY);
  }, [campaign.copy, campaign.revision, dirty]);

  const set = (field: CopyField, value: string) => {
    setCopy(current => ({ ...current, [field]: value }));
    setDirty(true);
  };
  const pickOption = (option: string) => {
    setCopy(current => ({ ...current, headline: option, headlineOptions: [current.headline, ...current.headlineOptions.filter(item => item !== option)].filter(Boolean).slice(0, 3) }));
    setDirty(true);
  };
  const over = FIELDS.some(field => copy[field].length > COPY_LIMITS[field]);
  const missing = !copy.headline.trim() || !copy.cta.trim();
  const save = async () => {
    await onSave({ ...copy, headlineOptions: copy.headlineOptions.filter(option => option.trim()) });
    setDirty(false);
  };
  const copyAll = async () => {
    try {
      await navigator.clipboard.writeText(copySheet(copy, campaign.name));
      toast.success("Allur texti herferðarinnar var afritaður.");
    } catch {
      toast.error("Vafrinn leyfði ekki afritun. Textinn fylgir líka með í niðurhalinu.");
    }
  };

  return (
    <section className="mk-panel" aria-labelledby="mk-copy-title">
      <header className="mk-panel-head">
        <div>
          <span className="eyebrow">Skref 2</span>
          <h2 id="mk-copy-title">Textinn, miðil fyrir miðil.</h2>
          <p>Talningin sýnir hvað hver miðill birtir án þess að klippa. Fyrirsögn, undirtexti og hnappur fara á myndirnar.</p>
        </div>
        <button type="button" className="mk-btn ghost" onClick={() => void copyAll()} disabled={missing}>
          <Copy size={15} aria-hidden="true" /> Afrita allan texta
        </button>
      </header>
      {!campaign.copy && !dirty && <p className="mk-hint">Enginn texti enn. Láttu gervigreindina skrifa hann í skrefi 1 eða skrifaðu hann hér.</p>}
      {copy.headlineOptions.length > 0 && (
        <div className="mk-options" aria-label="Aðrar fyrirsagnir">
          <span>Aðrar fyrirsagnir — smelltu til að nota:</span>
          {copy.headlineOptions.map(option => (
            <button key={option} type="button" disabled={!canEdit} onClick={() => pickOption(option)}>{option}</button>
          ))}
        </div>
      )}
      <div className="mk-form-grid">
        {FIELDS.map(field => {
          const meta = COPY_FIELD_LABELS[field];
          const value = copy[field];
          const limit = COPY_LIMITS[field];
          const props = {
            value,
            disabled: !canEdit,
            onChange: (event: { target: { value: string } }) => set(field, event.target.value),
            "aria-invalid": value.length > limit || undefined,
          };
          return (
            <label key={field} className={`mk-field${MULTILINE.includes(field) ? " mk-span-2" : ""}`}>
              <span>
                {meta.label}
                <small>{meta.where}</small>
                <b className={`mk-count${value.length > limit ? " is-over" : ""}`}>{value.length}/{limit}</b>
              </span>
              {MULTILINE.includes(field) ? <textarea rows={field === "primaryText" ? 3 : 2} {...props} /> : <input {...props} />}
            </label>
          );
        })}
      </div>
      {canEdit && (
        <footer className="mk-panel-actions">
          {(over || missing) && <span className="mk-warn">{missing ? "Fyrirsögn og hnappur eru nauðsynleg." : "Styttu reiti sem fara yfir mörk."}</span>}
          <button type="button" className="mk-btn primary" disabled={!dirty || saving || over || missing} onClick={() => void save()}>
            {saving ? <Loader2 size={15} className="spin" aria-hidden="true" /> : <Save size={15} aria-hidden="true" />} Vista texta
          </button>
        </footer>
      )}
    </section>
  );
}
