import { useEffect, useRef, useState } from "react";
import { AlertTriangle, ImagePlus, Loader2, Save, Sparkles, Trash2, Upload } from "lucide-react";
import {
  FONT_PAIRINGS,
  IMAGE_QUALITY_LABELS,
  MARKETING_IMAGE_COST_CREDITS,
  MARKETING_LAYOUTS,
  MASTER_FAMILIES,
  MASTER_FAMILY_LABELS,
  MIN_TEXT_CONTRAST,
  contrastBetween,
  mastersNeeded,
  type ImageQuality,
  type MarketingBrand,
  type MarketingLayoutId,
  type MasterFamily,
} from "@shared/marketing";
import { UPLOAD_ACCEPT } from "@/lib/marketingApi";
import { formatRatio, storageSrc, type CampaignPatch, type CampaignView } from "./types";

type Props = {
  view: CampaignView;
  canEdit: boolean;
  generatingFamily: MasterFamily | null;
  uploadingSlot: string | null;
  saving: boolean;
  onGenerate: (family: MasterFamily, quality: ImageQuality) => Promise<unknown>;
  onUpload: (slot: MasterFamily | "logo", file: File) => Promise<unknown>;
  onPatch: (patch: CampaignPatch) => Promise<unknown>;
};

type BrandDraft = Omit<MarketingBrand, "logo">;
const SOURCE_LABEL = { ai: "Gervigreind", upload: "Þín mynd", kit: "Visual Kit" } as const;

function FocusSlider({ value, disabled, onCommit }: { value: number; disabled: boolean; onCommit: (value: number) => void }) {
  const [local, setLocal] = useState(value);
  useEffect(() => setLocal(value), [value]);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  return (
    <label className="mk-focus">
      <span>Fókus</span>
      <input
        type="range"
        min={0}
        max={1}
        step={0.05}
        value={local}
        disabled={disabled}
        aria-label="Lóðréttur fókus myndar"
        onChange={event => {
          const next = Number(event.target.value);
          setLocal(next);
          if (timer.current) clearTimeout(timer.current);
          timer.current = setTimeout(() => onCommit(next), 450);
        }}
      />
      <small>{local < 0.34 ? "Efst" : local > 0.66 ? "Neðst" : "Miðja"}</small>
    </label>
  );
}

export function VisualsPanel({ view, canEdit, generatingFamily, uploadingSlot, saving, onGenerate, onUpload, onPatch }: Props) {
  const { campaign, jobs } = view;
  const [quality, setQuality] = useState<ImageQuality>("standard");
  const [brand, setBrand] = useState<BrandDraft>(campaign.brand);
  const [dirty, setDirty] = useState(false);
  useEffect(() => {
    if (!dirty) setBrand(campaign.brand);
  }, [campaign.brand, campaign.revision, dirty]);
  const fileInputs = useRef<Partial<Record<MasterFamily | "logo", HTMLInputElement | null>>>({});
  const needed = new Set(mastersNeeded(campaign.formats));
  const inkContrast = contrastBetween(brand.ink, brand.background);
  const accentContrast = contrastBetween(brand.accent, brand.background);

  const setBrandField = <K extends keyof BrandDraft>(key: K, value: BrandDraft[K]) => {
    setBrand(current => ({ ...current, [key]: value }));
    setDirty(true);
  };
  const saveBrand = async () => {
    await onPatch({ brand: { background: brand.background, ink: brand.ink, accent: brand.accent, wordmark: brand.wordmark, fontPairing: brand.fontPairing } });
    setDirty(false);
  };
  const pick = (slot: MasterFamily | "logo") => fileInputs.current[slot]?.click();
  const fileInput = (slot: MasterFamily | "logo") => (
    <input
      ref={element => {
        fileInputs.current[slot] = element;
      }}
      type="file"
      accept={UPLOAD_ACCEPT}
      hidden
      onChange={event => {
        const file = event.target.files?.[0];
        event.target.value = "";
        if (file) void onUpload(slot, file);
      }}
    />
  );

  return (
    <section className="mk-panel" aria-labelledby="mk-visuals-title">
      <header className="mk-panel-head">
        <div>
          <span className="eyebrow">Skref 3</span>
          <h2 id="mk-visuals-title">Myndir og vörumerki.</h2>
          <p>Ein grunnmynd á hvert hlutfall. Gervigreindin teiknar aldrei texta — hann er settur ofan á með réttu letri og nægu birtuhlutfalli.</p>
        </div>
        {canEdit && (
          <div className="mk-segment" role="radiogroup" aria-label="Gæði myndagerðar">
            {(Object.keys(IMAGE_QUALITY_LABELS) as ImageQuality[]).map(option => (
              <button key={option} type="button" role="radio" aria-checked={quality === option} className={quality === option ? "is-active" : ""} title={IMAGE_QUALITY_LABELS[option].hint} onClick={() => setQuality(option)}>
                {IMAGE_QUALITY_LABELS[option].label}
              </button>
            ))}
          </div>
        )}
      </header>

      <div className="mk-masters">
        {MASTER_FAMILIES.map(family => {
          const meta = MASTER_FAMILY_LABELS[family];
          const image = campaign.visuals[family];
          const job = jobs[family];
          const running = job?.status === "running" || generatingFamily === family;
          const uploading = uploadingSlot === family;
          // The latest attempt's error stays visible until the campaign changes again (new upload, retry, edit).
          const failed = job?.status === "failed" && Boolean(job.error) && (!job.finishedAt || new Date(job.finishedAt).getTime() >= new Date(campaign.updatedAt).getTime());
          return (
            <article key={family} className={`mk-master is-${family}`}>
              <div className="mk-master-frame">
                {image ? (
                  <img src={storageSrc(image.key)} alt={`Grunnmynd ${meta.ratio}`} style={{ objectPosition: `50% ${Math.round(image.focusY * 100)}%` }} loading="lazy" />
                ) : (
                  <div className="mk-master-empty"><ImagePlus size={22} aria-hidden="true" /><span>{needed.has(family) ? "Valin snið nota þetta hlutfall" : "Valfrjálst"}</span></div>
                )}
                {(running || uploading) && (
                  <div className="mk-master-busy" role="status">
                    <Loader2 size={18} className="spin" aria-hidden="true" />
                    {uploading ? "Hleð upp…" : `Býr til mynd · ${(IMAGE_QUALITY_LABELS[(job?.quality as ImageQuality) ?? quality] ?? IMAGE_QUALITY_LABELS[quality]).hint.split("·").pop()?.trim()}`}
                  </div>
                )}
              </div>
              <div className="mk-master-body">
                <div className="mk-master-title">
                  <strong>{meta.label} <span>{meta.ratio}</span></strong>
                  {image && <em>{SOURCE_LABEL[image.source]}</em>}
                </div>
                <p>{meta.hint}</p>
                {failed && <p className="mk-error" role="alert"><AlertTriangle size={13} aria-hidden="true" /> {job?.error}</p>}
                {image && canEdit && <FocusSlider value={image.focusY} disabled={saving || running} onCommit={focusY => void onPatch({ focus: { family, focusY } })} />}
                {canEdit && (
                  <div className="mk-master-actions">
                    <button type="button" className="mk-btn primary small" disabled={running || uploading} onClick={() => void onGenerate(family, quality)}>
                      <Sparkles size={14} aria-hidden="true" /> {image ? "Ný mynd" : "Búa til"} · {MARKETING_IMAGE_COST_CREDITS}
                    </button>
                    <button type="button" className="mk-btn ghost small" disabled={running || uploading} onClick={() => pick(family)}>
                      <Upload size={14} aria-hidden="true" /> Hlaða upp
                    </button>
                    {image && (
                      <button type="button" className="mk-icon-btn" aria-label={`Fjarlægja ${meta.label.toLowerCase()} mynd`} disabled={running || saving} onClick={() => void onPatch({ removeVisual: family })}>
                        <Trash2 size={14} aria-hidden="true" />
                      </button>
                    )}
                    {fileInput(family)}
                  </div>
                )}
              </div>
            </article>
          );
        })}
      </div>

      <div className="mk-brand">
        <div className="mk-brand-col">
          <h3>Uppsetning</h3>
          <div className="mk-layouts" role="radiogroup" aria-label="Uppsetning auglýsinga">
            {MARKETING_LAYOUTS.map(layout => (
              <button
                key={layout.id}
                type="button"
                role="radio"
                aria-checked={campaign.layout === layout.id}
                disabled={!canEdit || saving}
                className={`mk-layout is-${layout.id}${campaign.layout === layout.id ? " is-active" : ""}`}
                onClick={() => campaign.layout !== layout.id && void onPatch({ layout: layout.id as MarketingLayoutId })}
              >
                <i aria-hidden="true" />
                <strong>{layout.label}</strong>
                <small>{layout.description}</small>
              </button>
            ))}
          </div>
        </div>
        <div className="mk-brand-col">
          <h3>Vörumerki</h3>
          <div className="mk-form-grid">
            <label className="mk-field">
              <span>Letur</span>
              <select value={brand.fontPairing} disabled={!canEdit} onChange={event => setBrandField("fontPairing", event.target.value as BrandDraft["fontPairing"])}>
                {FONT_PAIRINGS.map(pairing => <option key={pairing.id} value={pairing.id}>{pairing.label}</option>)}
              </select>
            </label>
            <label className="mk-field">
              <span>Nafn á mynd (ef ekkert merki)</span>
              <input maxLength={40} disabled={!canEdit} value={brand.wordmark} onChange={event => setBrandField("wordmark", event.target.value)} />
            </label>
            <div className="mk-colors mk-span-2">
              {([
                ["background", "Grunnlitur"],
                ["ink", "Texti"],
                ["accent", "Hnappur"],
              ] as const).map(([key, label]) => (
                <label key={key} className="mk-color">
                  <input type="color" value={brand[key]} disabled={!canEdit} onChange={event => setBrandField(key, event.target.value)} aria-label={label} />
                  <span>{label}<code>{brand[key]}</code></span>
                </label>
              ))}
              <p className={`mk-contrast${inkContrast < MIN_TEXT_CONTRAST ? " is-low" : ""}`}>
                Birtuhlutfall texta {formatRatio(inkContrast)}
                {inkContrast < MIN_TEXT_CONTRAST ? " — of lágt; textinn verður lagaður sjálfkrafa á litaflötum." : " — stenst WCAG AA."}
                {accentContrast < 3 && " Hnappaliturinn sker sig lítið frá grunninum."}
              </p>
            </div>
          </div>
          <div className="mk-logo">
            {campaign.brand.logo ? <img src={storageSrc(campaign.brand.logo.key)} alt="Merki herferðar" /> : <span className="mk-logo-empty">Ekkert merki</span>}
            {canEdit && (
              <>
                <button type="button" className="mk-btn ghost small" disabled={uploadingSlot === "logo"} onClick={() => pick("logo")}>
                  {uploadingSlot === "logo" ? <Loader2 size={14} className="spin" aria-hidden="true" /> : <Upload size={14} aria-hidden="true" />} {campaign.brand.logo ? "Skipta um merki" : "Hlaða upp merki"}
                </button>
                {campaign.brand.logo && (
                  <button type="button" className="mk-icon-btn" aria-label="Fjarlægja merki" disabled={saving} onClick={() => void onPatch({ removeLogo: true })}>
                    <Trash2 size={14} aria-hidden="true" />
                  </button>
                )}
                {fileInput("logo")}
              </>
            )}
            <small>PNG með gegnsæjum bakgrunni kemur best út.</small>
          </div>
          {canEdit && (
            <footer className="mk-panel-actions">
              <button type="button" className="mk-btn primary" disabled={!dirty || saving} onClick={() => void saveBrand()}>
                {saving ? <Loader2 size={15} className="spin" aria-hidden="true" /> : <Save size={15} aria-hidden="true" />} Vista vörumerki
              </button>
            </footer>
          )}
        </div>
      </div>
    </section>
  );
}
