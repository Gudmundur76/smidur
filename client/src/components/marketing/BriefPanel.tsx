import { useEffect, useState } from "react";
import { Loader2, Save, Sparkles } from "lucide-react";
import { MARKETING_COPY_COST_CREDITS, MARKETING_GOALS, MARKETING_TONES, type MarketingBrief } from "@shared/marketing";
import type { CampaignData } from "./types";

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
          <span className="eyebrow">Skref 1</span>
          <h2 id="mk-brief-title">Hvað á auglýsingin að segja?</h2>
          <p>Gervigreindin skrifar íslenskan texta innan stafamarka hvers miðils. Þú getur alltaf breytt honum sjálf/ur.</p>
        </div>
      </header>
      <div className="mk-form-grid">
        <label className="mk-field">
          <span>Markmið</span>
          <select value={brief.goal} disabled={!canEdit} onChange={event => set("goal", event.target.value as MarketingBrief["goal"])}>
            {MARKETING_GOALS.map(goal => <option key={goal.id} value={goal.id}>{goal.label}</option>)}
          </select>
        </label>
        <fieldset className="mk-field mk-tones">
          <legend>Tónn</legend>
          <div className="mk-segment">
            {MARKETING_TONES.map(tone => (
              <button key={tone.id} type="button" disabled={!canEdit} aria-pressed={brief.tone === tone.id} className={brief.tone === tone.id ? "is-active" : ""} onClick={() => set("tone", tone.id)}>{tone.label}</button>
            ))}
          </div>
        </fieldset>
        <label className="mk-field mk-span-2">
          <span>Tilboð eða skilaboð <Counter value={brief.offer} max={240} /></span>
          <textarea rows={3} maxLength={240} disabled={!canEdit} value={brief.offer} placeholder="Dæmi: Nýr haustmatseðill — 20% afsláttur af hádegisverði út október." onChange={event => set("offer", event.target.value)} />
        </label>
        <label className="mk-field">
          <span>Markhópur <Counter value={brief.audience} max={160} /></span>
          <input maxLength={160} disabled={!canEdit} value={brief.audience} placeholder="Dæmi: Fólk á vinnustöðum í miðbænum" onChange={event => set("audience", event.target.value)} />
        </label>
        <label className="mk-field">
          <span>Verður að koma fram <Counter value={brief.mustInclude} max={160} /></span>
          <input maxLength={160} disabled={!canEdit} value={brief.mustInclude} placeholder="Dæmi: Opið til 22 alla daga" onChange={event => set("mustInclude", event.target.value)} />
        </label>
        <label className="mk-field">
          <span>Vefslóð <Counter value={brief.website} max={80} /></span>
          <input maxLength={80} disabled={!canEdit} value={brief.website} placeholder="dæmi.is" inputMode="url" onChange={event => set("website", event.target.value)} />
        </label>
        <label className="mk-field mk-span-2">
          <span>Hvað á myndin að sýna? <Counter value={brief.imageDirection} max={400} /></span>
          <textarea rows={2} maxLength={400} disabled={!canEdit} value={brief.imageDirection} placeholder="Fyllist sjálfkrafa þegar textinn er skrifaður. Dæmi: Rjúkandi súpuskál á eikarborði við glugga í haustbirtu." onChange={event => set("imageDirection", event.target.value)} />
        </label>
      </div>
      {canEdit && (
        <footer className="mk-panel-actions">
          <button type="button" className="mk-btn ghost" disabled={!dirty || saving || generating} onClick={() => void save()}>
            {saving ? <Loader2 size={15} className="spin" aria-hidden="true" /> : <Save size={15} aria-hidden="true" />} Vista
          </button>
          <button type="button" className="mk-btn primary" disabled={!ready || generating} onClick={() => void generate()} title={ready ? undefined : "Skrifaðu tilboð eða skilaboð fyrst"}>
            {generating ? <Loader2 size={15} className="spin" aria-hidden="true" /> : <Sparkles size={15} aria-hidden="true" />}
            {generating ? "Skrifa texta…" : campaign.copy ? `Skrifa nýjan texta · ${MARKETING_COPY_COST_CREDITS} inneignir` : `Skrifa texta · ${MARKETING_COPY_COST_CREDITS} inneignir`}
          </button>
        </footer>
      )}
    </section>
  );
}
