import { useEffect, useState } from "react";
import { Loader2, Save, Sparkles } from "lucide-react";
import { MARKETING_COPY_COST_CREDITS, MARKETING_GOALS, MARKETING_TONES, type MarketingBrief } from "@shared/marketing";
import type { CampaignData } from "./types";
import { useT } from "@/lib/i18n";

type Props = {
  campaign: CampaignData;
  canEdit: boolean;
  saving: boolean;
  generating: boolean;
  onSave: (brief: MarketingBrief) => Promise<unknown>;
  onGenerateCopy: (brief: MarketingBrief) => Promise<unknown>;
};

function Counter({ value, max }: { value: string; max: number }) {
  return <span className={`mk-count${value.length > max ? " is-over" : ""}`}>{value.length}/{max}</span>;
}

export function BriefPanel({ campaign, canEdit, saving, generating, onSave, onGenerateCopy }: Props) {
  const t = useT();
  const [brief, setBrief] = useState<MarketingBrief>(campaign.brief);
  const [dirty, setDirty] = useState(false);
  useEffect(() => {
    if (!dirty) setBrief(campaign.brief);
  }, [campaign.brief, campaign.revision, dirty]);

  const set = <K extends keyof MarketingBrief>(key: K, value: MarketingBrief[K]) => {
    setBrief(current => ({ ...current, [key]: value }));
    setDirty(true);
  };
  const save = async () => {
    await onSave(brief);
    setDirty(false);
  };
  const generate = async () => {
    await onGenerateCopy(brief);
    setDirty(false);
  };
  const ready = brief.offer.trim().length >= 3;

  return (
    <section className="mk-panel" aria-labelledby="mk-brief-title">
      <header className="mk-panel-head">
        <div>
          <span className="eyebrow">{t("Skref 1", "Step 1")}</span>
          <h2 id="mk-brief-title">{t("Hvað á auglýsingin að segja?", "What should the ad say?")}</h2>
          <p>{t("Gervigreindin skrifar íslenskan texta innan stafamarka hvers miðils. Þú getur alltaf breytt honum sjálf/ur.", "The AI writes the copy within each channel's character limits. You can always edit it yourself.")}</p>
        </div>
      </header>
      <div className="mk-form-grid">
        <label className="mk-field">
          <span>{t("Markmið", "Goal")}</span>
          <select value={brief.goal} disabled={!canEdit} onChange={event => set("goal", event.target.value as MarketingBrief["goal"])}>
            {MARKETING_GOALS.map(goal => <option key={goal.id} value={goal.id}>{goal.label}</option>)}
          </select>
        </label>
        <fieldset className="mk-field mk-tones">
          <legend>{t("Tónn", "Tone")}</legend>
          <div className="mk-segment">
            {MARKETING_TONES.map(tone => (
              <button key={tone.id} type="button" disabled={!canEdit} aria-pressed={brief.tone === tone.id} className={brief.tone === tone.id ? "is-active" : ""} onClick={() => set("tone", tone.id)}>{tone.label}</button>
            ))}
          </div>
        </fieldset>
        <label className="mk-field mk-span-2">
          <span>{t("Tilboð eða skilaboð", "Offer or message")} <Counter value={brief.offer} max={240} /></span>
          <textarea rows={3} maxLength={240} disabled={!canEdit} value={brief.offer} placeholder={t("Dæmi: Nýr haustmatseðill — 20% afsláttur af hádegisverði út október.", "Example: New autumn menu — 20% off lunch through October.")} onChange={event => set("offer", event.target.value)} />
        </label>
        <label className="mk-field">
          <span>{t("Markhópur", "Target audience")} <Counter value={brief.audience} max={160} /></span>
          <input maxLength={160} disabled={!canEdit} value={brief.audience} placeholder={t("Dæmi: Fólk á vinnustöðum í miðbænum", "Example: People working downtown")} onChange={event => set("audience", event.target.value)} />
        </label>
        <label className="mk-field">
          <span>{t("Verður að koma fram", "Must include")} <Counter value={brief.mustInclude} max={160} /></span>
          <input maxLength={160} disabled={!canEdit} value={brief.mustInclude} placeholder={t("Dæmi: Opið til 22 alla daga", "Example: Open until 10pm every day")} onChange={event => set("mustInclude", event.target.value)} />
        </label>
        <label className="mk-field">
          <span>{t("Vefslóð", "Website URL")} <Counter value={brief.website} max={80} /></span>
          <input maxLength={80} disabled={!canEdit} value={brief.website} placeholder={t("dæmi.is", "example.com")} inputMode="url" onChange={event => set("website", event.target.value)} />
        </label>
        <label className="mk-field mk-span-2">
          <span>{t("Hvað á myndin að sýna?", "What should the image show?")} <Counter value={brief.imageDirection} max={400} /></span>
          <textarea rows={2} maxLength={400} disabled={!canEdit} value={brief.imageDirection} placeholder={t("Fyllist sjálfkrafa þegar textinn er skrifaður. Dæmi: Rjúkandi súpuskál á eikarborði við glugga í haustbirtu.", "Filled in automatically when the copy is written. Example: A steaming bowl of soup on an oak table by a window in autumn light.")} onChange={event => set("imageDirection", event.target.value)} />
        </label>
      </div>
      {canEdit && (
        <footer className="mk-panel-actions">
          <button type="button" className="mk-btn ghost" disabled={!dirty || saving || generating} onClick={() => void save()}>
            {saving ? <Loader2 size={15} className="spin" aria-hidden="true" /> : <Save size={15} aria-hidden="true" />} {t("Vista", "Save")}
          </button>
          <button type="button" className="mk-btn primary" disabled={!ready || generating} onClick={() => void generate()} title={ready ? undefined : t("Skrifaðu tilboð eða skilaboð fyrst", "Write an offer or message first")}>
            {generating ? <Loader2 size={15} className="spin" aria-hidden="true" /> : <Sparkles size={15} aria-hidden="true" />}
            {generating ? t("Skrifa texta…", "Writing copy…") : campaign.copy ? t(`Skrifa nýjan texta · ${MARKETING_COPY_COST_CREDITS} inneignir`, `Write new copy · ${MARKETING_COPY_COST_CREDITS} build credits`) : t(`Skrifa texta · ${MARKETING_COPY_COST_CREDITS} inneignir`, `Write copy · ${MARKETING_COPY_COST_CREDITS} build credits`)}
          </button>
        </footer>
      )}
    </section>
  );
}
