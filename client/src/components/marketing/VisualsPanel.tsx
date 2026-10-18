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
import { useLang, useT } from "@/lib/i18n";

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
const SOURCE_LABEL: Record<string, { is: string; en: string }> = {
  ai: { is: "Gervigreind", en: "AI" },
  upload: { is: "Þín mynd", en: "Your image" },
  kit: { is: "Visual Kit", en: "Visual Kit" },
};

function FocusSlider({ value, disabled, onCommit }: { value: number; disabled: boolean; onCommit: (value: number) => void }) {
  const t = useT();
  const [local, setLocal] = useState(value);
  useEffect(() => setLocal(value), [value]);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  return (
    <label className="mk-focus">
      <span>{t("Fókus", "Focus")}</span>
      <input
        type="range"
        min={0}
        max={1}
        step={0.05}
        value={local}
        disabled={disabled}
        aria-label={t("Lóðréttur fókus myndar", "Vertical focus of the image")}
        onChange={event => {
          const next = Number(event.target.value);
          setLocal(next);
          if (timer.current) clearTimeout(timer.current);
          timer.current = setTimeout(() => onCommit(next), 450);
        }}
      />
      <small>{local < 0.34 ? t("Efst", "Top") : local > 0.66 ? t("Neðst", "Bottom") : t("Miðja", "Middle")}</small>
    </label>
  );
}

export function VisualsPanel({ view, canEdit, generatingFamily, uploadingSlot, saving, onGenerate, onUpload, onPatch }: Props) {
  const t = useT();
  const { lang } = useLang();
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
          <span className="eyebrow">{t("Skref 3", "Step 3")}</span>
          <h2 id="mk-visuals-title">{t("Myndir og vörumerki.", "Images and brand.")}</h2>
          <p>{t("Ein grunnmynd á hvert hlutfall. Gervigreindin teiknar aldrei texta — hann er settur ofan á með réttu letri og nægu birtuhlutfalli.", "One master image per aspect ratio. The AI never draws text — it is layered on top with the right typeface and sufficient contrast.")}</p>
        </div>
        {canEdit && (
          <div className="mk-segment" role="radiogroup" aria-label={t("Gæði myndagerðar", "Image generation quality")}>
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
                  <img src={storageSrc(image.key)} alt={`${t("Grunnmynd", "Master image")} ${meta.ratio}`} style={{ objectPosition: `50% ${Math.round(image.focusY * 100)}%` }} loading="lazy" />
                ) : (
                  <div className="mk-master-empty"><ImagePlus size={22} aria-hidden="true" /><span>{needed.has(family) ? t("Valin snið nota þetta hlutfall", "Selected formats use this ratio") : t("Valfrjálst", "Optional")}</span></div>
                )}
                {(running || uploading) && (
                  <div className="mk-master-busy" role="status">
                    <Loader2 size={18} className="spin" aria-hidden="true" />
                    {uploading ? t("Hleð upp…", "Uploading…") : t(`Býr til mynd · ${(IMAGE_QUALITY_LABELS[(job?.quality as ImageQuality) ?? quality] ?? IMAGE_QUALITY_LABELS[quality]).hint.split("·").pop()?.trim()}`, `Generating image · ${(IMAGE_QUALITY_LABELS[(job?.quality as ImageQuality) ?? quality] ?? IMAGE_QUALITY_LABELS[quality]).hint.split("·").pop()?.trim()}`)}
                  </div>
                )}
              </div>
              <div className="mk-master-body">
                <div className="mk-master-title">
                  <strong>{meta.label} <span>{meta.ratio}</span></strong>
                  {image && <em>{SOURCE_LABEL[image.source]?.[lang] ?? image.source}</em>}
                </div>
                <p>{meta.hint}</p>
                {failed && <p className="mk-error" role="alert"><AlertTriangle size={13} aria-hidden="true" /> {job?.error}</p>}
                {image && canEdit && <FocusSlider value={image.focusY} disabled={saving || running} onCommit={focusY => void onPatch({ focus: { family, focusY } })} />}
                {canEdit && (
                  <div className="mk-master-actions">
                    <button type="button" className="mk-btn primary small" disabled={running || uploading} onClick={() => void onGenerate(family, quality)}>
                      <Sparkles size={14} aria-hidden="true" /> {image ? t("Ný mynd", "New image") : t("Búa til", "Generate")} · {MARKETING_IMAGE_COST_CREDITS}
                    </button>
                    <button type="button" className="mk-btn ghost small" disabled={running || uploading} onClick={() => pick(family)}>
                      <Upload size={14} aria-hidden="true" /> {t("Hlaða upp", "Upload")}
                    </button>
                    {image && (
                      <button type="button" className="mk-icon-btn" aria-label={t(`Fjarlægja ${meta.label.toLowerCase()} mynd`, `Remove ${meta.label.toLowerCase()} image`)} disabled={running || saving} onClick={() => void onPatch({ removeVisual: family })}>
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
          <h3>{t("Uppsetning", "Layout")}</h3>
          <div className="mk-layouts" role="radiogroup" aria-label={t("Uppsetning auglýsinga", "Ad layouts")}>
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
          <h3>{t("Vörumerki", "Brand")}</h3>
          <div className="mk-form-grid">
            <label className="mk-field">
              <span>{t("Letur", "Fonts")}</span>
              <select value={brand.fontPairing} disabled={!canEdit} onChange={event => setBrandField("fontPairing", event.target.value as BrandDraft["fontPairing"])}>
                {FONT_PAIRINGS.map(pairing => <option key={pairing.id} value={pairing.id}>{pairing.label}</option>)}
              </select>
            </label>
            <label className="mk-field">
              <span>{t("Nafn á mynd (ef ekkert merki)", "Name on image (if no logo)")}</span>
              <input maxLength={40} disabled={!canEdit} value={brand.wordmark} onChange={event => setBrandField("wordmark", event.target.value)} />
            </label>
            <div className="mk-colors mk-span-2">
              {([
                ["background", t("Grunnlitur", "Background")],
                ["ink", t("Texti", "Text")],
                ["accent", t("Hnappur", "Button")],
              ] as const).map(([key, label]) => (
                <label key={key} className="mk-color">
                  <input type="color" value={brand[key]} disabled={!canEdit} onChange={event => setBrandField(key, event.target.value)} aria-label={label} />
                  <span>{label}<code>{brand[key]}</code></span>
                </label>
              ))}
              <p className={`mk-contrast${inkContrast < MIN_TEXT_CONTRAST ? " is-low" : ""}`}>
                {t("Birtuhlutfall texta", "Text contrast ratio")} {formatRatio(inkContrast)}
                {inkContrast < MIN_TEXT_CONTRAST ? t(" — of lágt; textinn verður lagaður sjálfkrafa á litaflötum.", " — too low; the text is adjusted automatically on color fields.") : t(" — stenst WCAG AA.", " — meets WCAG AA.")}
                {accentContrast < 3 && t(" Hnappaliturinn sker sig lítið frá grunninum.", " The button color barely stands out from the background.")}
              </p>
            </div>
          </div>
          <div className="mk-logo">
            {campaign.brand.logo ? <img src={storageSrc(campaign.brand.logo.key)} alt={t("Merki herferðar", "Campaign logo")} /> : <span className="mk-logo-empty">{t("Ekkert merki", "No logo")}</span>}
            {canEdit && (
              <>
                <button type="button" className="mk-btn ghost small" disabled={uploadingSlot === "logo"} onClick={() => pick("logo")}>
                  {uploadingSlot === "logo" ? <Loader2 size={14} className="spin" aria-hidden="true" /> : <Upload size={14} aria-hidden="true" />} {campaign.brand.logo ? t("Skipta um merki", "Replace logo") : t("Hlaða upp merki", "Upload logo")}
                </button>
                {campaign.brand.logo && (
                  <button type="button" className="mk-icon-btn" aria-label={t("Fjarlægja merki", "Remove logo")} disabled={saving} onClick={() => void onPatch({ removeLogo: true })}>
                    <Trash2 size={14} aria-hidden="true" />
                  </button>
                )}
                {fileInput("logo")}
              </>
            )}
            <small>{t("PNG með gegnsæjum bakgrunni kemur best út.", "A PNG with a transparent background works best.")}</small>
          </div>
          {canEdit && (
            <footer className="mk-panel-actions">
              <button type="button" className="mk-btn primary" disabled={!dirty || saving} onClick={() => void saveBrand()}>
                {saving ? <Loader2 size={15} className="spin" aria-hidden="true" /> : <Save size={15} aria-hidden="true" />} {t("Vista vörumerki", "Save brand")}
              </button>
            </footer>
          )}
        </div>
      </div>
    </section>
  );
}
