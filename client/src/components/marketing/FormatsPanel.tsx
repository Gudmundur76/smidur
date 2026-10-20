import { useState } from "react";
import { AlertTriangle, Check, Download, Loader2, PackageOpen, Share2 } from "lucide-react";
import { toast } from "sonner";
import { CHANNEL_GROUP_LABELS, MARKETING_FORMATS, MIN_TEXT_CONTRAST, type ChannelGroup, type MarketingFormat } from "@shared/marketing";
import { trpc } from "@/lib/trpc";
import { campaignFormatUrl, campaignZipUrl, downloadAuthorized } from "@/lib/marketingApi";
import { SocialShareDialog, useSocialAccess } from "@/components/social/SocialShareDialog";
import { errorText, formatKb, formatRatio, type CampaignData, type CampaignPatch } from "./types";
import { useT } from "@/lib/i18n";

type Props = {
  campaign: CampaignData;
  canEdit: boolean;
  saving: boolean;
  onPatch: (patch: CampaignPatch) => Promise<unknown>;
};

const GROUPS = Object.keys(CHANNEL_GROUP_LABELS) as ChannelGroup[];

function FormatPreview({ campaign, format }: { campaign: CampaignData; format: MarketingFormat }) {
  const t = useT();
  const preview = trpc.marketing.preview.useQuery({ campaignId: campaign.id, formatId: format.id }, { staleTime: 5 * 60_000, retry: 1, placeholderData: previous => previous });
  const [downloading, setDownloading] = useState(false);
  const data = preview.data;
  const tooBig = Boolean(format.maxBytes && data && data.bytes > format.maxBytes);
  const download = async () => {
    setDownloading(true);
    try {
      await downloadAuthorized(campaignFormatUrl(campaign.id, format.id), `${format.id}.jpg`);
    } catch (error) {
      toast.error(errorText(error, t("Ekki tókst að sækja myndina.", "Could not download the image.")));
    } finally {
      setDownloading(false);
    }
  };
  return (
    <article className={`mk-preview${format.width / format.height > 2.4 ? " is-strip" : ""}`}>
      <div className="mk-preview-frame" style={{ aspectRatio: `${format.width} / ${format.height}` }}>
        {data ? <img src={data.dataUrl} alt={`${format.label} — ${t("forskoðun", "preview")}`} /> : <span className="mk-preview-wait"><Loader2 size={16} className="spin" aria-hidden="true" /></span>}
        {preview.isFetching && data && <span className="mk-preview-refresh"><Loader2 size={13} className="spin" aria-hidden="true" /></span>}
      </div>
      <div className="mk-preview-meta">
        <div>
          <strong>{format.label}</strong>
          <span>{format.channel} · {format.width}×{format.height}</span>
        </div>
        <button type="button" className="mk-icon-btn" aria-label={`${t("Sækja", "Download")} ${format.label}`} disabled={!campaign.copy || downloading} title={campaign.copy ? t("Sækja JPG", "Download JPG") : t("Textann vantar", "Copy is missing")} onClick={() => void download()}>
          {downloading ? <Loader2 size={14} className="spin" aria-hidden="true" /> : <Download size={14} aria-hidden="true" />}
        </button>
      </div>
      {preview.error && <p className="mk-error" role="alert">{errorText(preview.error, t("Forskoðun mistókst.", "The preview failed."))}</p>}
      {data && (
        <ul className="mk-checks">
          <li className={tooBig ? "is-bad" : "is-ok"}>
            {tooBig ? <AlertTriangle size={12} aria-hidden="true" /> : <Check size={12} aria-hidden="true" />}
            {formatKb(data.bytes)}{format.maxBytes ? t(` af ${formatKb(format.maxBytes)} hámarki`, ` of ${formatKb(format.maxBytes)} max`) : ""}
          </li>
          {data.contrast !== null && (
            <li className={data.contrast >= MIN_TEXT_CONTRAST ? "is-ok" : "is-bad"}>
              {data.contrast >= MIN_TEXT_CONTRAST ? <Check size={12} aria-hidden="true" /> : <AlertTriangle size={12} aria-hidden="true" />}
              {t("Birtuhlutfall", "Contrast ratio")} {formatRatio(data.contrast)}
            </li>
          )}
          {data.warnings.map(warning => <li key={warning} className="is-note">{warning}</li>)}
        </ul>
      )}
    </article>
  );
}

/** Default caption for a campaign post: the long primary text, else headline and subline. */
export function campaignShareText(copy: CampaignData["copy"]) {
  if (!copy) return "";
  if (copy.primaryText.trim()) return copy.primaryText.trim();
  return [copy.headline, copy.subline].map(part => part.trim()).filter(Boolean).join("\n\n");
}
export function FormatsPanel({ campaign, canEdit, saving, onPatch }: Props) {
  const t = useT();
  const [zipping, setZipping] = useState(false);
  const [sharing, setSharing] = useState(false);
  const socialAccess = useSocialAccess();
  const selected = new Set(campaign.formats);
  const toggle = (id: string) => {
    const next = selected.has(id) ? campaign.formats.filter(item => item !== id) : MARKETING_FORMATS.map(format => format.id).filter(item => selected.has(item) || item === id);
    if (next.length === 0) {
      toast(t("Veldu að minnsta kosti eitt snið.", "Select at least one format."));
      return;
    }
    void onPatch({ formats: next });
  };
  const toggleGroup = (group: ChannelGroup, on: boolean) => {
    const ids = MARKETING_FORMATS.filter(format => format.group === group).map(format => format.id);
    const next = MARKETING_FORMATS.map(format => format.id).filter(id => (ids.includes(id) ? on : selected.has(id)));
    if (next.length === 0) {
      toast(t("Veldu að minnsta kosti eitt snið.", "Select at least one format."));
      return;
    }
    void onPatch({ formats: next });
  };
  const downloadZip = async () => {
    setZipping(true);
    try {
      await downloadAuthorized(campaignZipUrl(campaign.id), "markadsefni.zip");
      toast.success(t("Herferðin var sótt.", "The campaign was downloaded."), { description: t("Myndir eru flokkaðar eftir miðlum og allur texti fylgir í texti.txt.", "Images are grouped by channel and all copy is included in texti.txt.") });
    } catch (error) {
      toast.error(errorText(error, t("Ekki tókst að sækja herferðina.", "Could not download the campaign.")));
    } finally {
      setZipping(false);
    }
  };
  const visibleFormats = MARKETING_FORMATS.filter(format => selected.has(format.id));

  return (
    <section className="mk-panel" aria-labelledby="mk-formats-title">
      <header className="mk-panel-head">
        <div>
          <span className="eyebrow">{t("Skref 4", "Step 4")}</span>
          <h2 id="mk-formats-title">{t("Snið, forskoðun og niðurhal.", "Formats, preview and download.")}</h2>
          <p>{t("Hver forskoðun er raunveruleg útflutningsskrá: nákvæm stærð, örugg svæði miðilsins og skráarstærð innan marka.", "Each preview is a real export file: exact dimensions, the channel's safe areas and a file size within limits.")}</p>
        </div>
        <div className="mk-head-actions">
        <button type="button" className="mk-btn primary" disabled={!campaign.copy || zipping} onClick={() => void downloadZip()} title={campaign.copy ? undefined : t("Skrifaðu eða búðu til texta fyrst", "Write or generate the copy first")}>
          {zipping ? <Loader2 size={15} className="spin" aria-hidden="true" /> : <PackageOpen size={15} aria-hidden="true" />}
          {zipping ? t("Pakka herferð…", "Packaging the campaign…") : t(`Sækja allt (${visibleFormats.length} snið, .zip)`, `Download all (${visibleFormats.length} formats, .zip)`)}
        </button>
        {canEdit && socialAccess && (
          <button type="button" className="mk-btn" disabled={!campaign.copy} onClick={() => setSharing(true)} title={campaign.copy ? undefined : t("Skrifaðu eða búðu til texta fyrst", "Write or generate the copy first")}>
            <Share2 size={15} aria-hidden="true" /> {t("Deila á miðla", "Share to social")}
          </button>
        )}
        </div>
      </header>
      {sharing && socialAccess && (
        <SocialShareDialog
          open={sharing}
          onOpenChange={setSharing}
          projectId={campaign.projectId}
          source={{ kind: "campaign", campaignId: campaign.id, label: campaign.name, previewSrc: null }}
          defaultText={campaignShareText(campaign.copy)}
        />
      )}
      {!campaign.copy && <p className="mk-hint">{t("Forskoðanir sýna bráðabirgðatexta þar til textinn er tilbúinn. Niðurhal opnast þegar textinn er kominn.", "Previews show placeholder copy until the copy is ready. Download unlocks once the copy is in place.")}</p>}

      <div className="mk-format-groups">
        {GROUPS.map(group => {
          const formats = MARKETING_FORMATS.filter(format => format.group === group);
          const allOn = formats.every(format => selected.has(format.id));
          return (
            <fieldset key={group} className="mk-format-group" disabled={!canEdit || saving}>
              <legend>
                {CHANNEL_GROUP_LABELS[group]}
                <button type="button" className="mk-link" onClick={() => toggleGroup(group, !allOn)}>{allOn ? t("Afvelja öll", "Deselect all") : t("Velja öll", "Select all")}</button>
              </legend>
              {formats.map(format => (
                <label key={format.id} className={`mk-format-chip${selected.has(format.id) ? " is-on" : ""}`}>
                  <input type="checkbox" checked={selected.has(format.id)} onChange={() => toggle(format.id)} />
                  <span>{format.label}</span>
                  <small>{format.channel}</small>
                </label>
              ))}
            </fieldset>
          );
        })}
      </div>

      {GROUPS.map(group => {
        const formats = visibleFormats.filter(format => format.group === group);
        if (formats.length === 0) return null;
        return (
          <div key={group} className="mk-preview-group">
            <h3>{CHANNEL_GROUP_LABELS[group]}</h3>
            <div className={`mk-preview-grid is-${group}`}>
              {formats.map(format => <FormatPreview key={format.id} campaign={campaign} format={format} />)}
            </div>
          </div>
        );
      })}
    </section>
  );
}
