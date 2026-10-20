import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { CalendarClock, Check, ExternalLink, KeyRound, Link2, Loader2, Plus, RefreshCw, Send, Share2, Unplug, X } from "lucide-react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { trpc } from "@/lib/trpc";
import {
  CONNECTABLE_SOCIAL_CHANNELS,
  MAX_SHARE_CHANNELS,
  MAX_SHARE_TEXT,
  SHARE_CHANNEL_STATE_LABELS,
  SHARE_CHANNEL_STATE_LABELS_EN,
  SHARE_MODE_LABELS,
  SHARE_MODE_LABELS_EN,
  SHARE_MODES,
  SOCIAL_CHANNEL_LABELS_EN,
  SOCIAL_CHANNEL_SPECS,
  captionApplies,
  captionProblems,
  isSupportedSocialChannel,
  socialTextLength,
  type InstagramPostType,
  type ShareMode,
  type SupportedSocialChannel,
} from "@shared/social";
import { useLang, useT, type Lang } from "@/lib/i18n";

export type ShareSourceInput =
  | { kind: "visual"; assetId: string; label: string; previewSrc: string | null }
  | { kind: "campaign"; campaignId: number; label: string; previewSrc: string | null };

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectId: number;
  source: ShareSourceInput;
  defaultText?: string;
};

function messageOf(error: unknown, fallback: string) {
  const text = error && typeof error === "object" && "message" in error ? String((error as { message: unknown }).message) : "";
  return text && !text.startsWith("[") && text.length < 400 ? text : fallback;
}

/** Local date/time for `<input type="datetime-local">`, rounded to the next quarter hour plus one hour. */
function defaultScheduleValue(now = new Date()) {
  const at = new Date(now.getTime() + 60 * 60 * 1000);
  at.setMinutes(Math.ceil(at.getMinutes() / 15) * 15, 0, 0);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}T${pad(at.getHours())}:${pad(at.getMinutes())}`;
}

const STATUS_LABELS: Record<string, { is: string; en: string }> = {
  sending: { is: "Í sendingu", en: "Sending" },
  sent: { is: "Sent til Postiz", en: "Sent to Postiz" },
  partial: { is: "Sent að hluta", en: "Partially sent" },
  failed: { is: "Mistókst", en: "Failed" },
  cancelled: { is: "Hætt við", en: "Cancelled" },
};

const shareModeLabel = (mode: ShareMode, lang: Lang) => (lang === "en" ? SHARE_MODE_LABELS_EN[mode] : SHARE_MODE_LABELS[mode]);
const channelStateLabel = (state: string, lang: Lang) => {
  const key = state as keyof typeof SHARE_CHANNEL_STATE_LABELS;
  return lang === "en" ? SHARE_CHANNEL_STATE_LABELS_EN[key] ?? state : SHARE_CHANNEL_STATE_LABELS[key] ?? state;
};

/** Shows a toast when the user returns from the Postiz consent (`?postiz=tengt|hafnad|villa`). */
export function usePostizReturnNotice() {
  const utils = trpc.useUtils();
  const t = useT();
  useEffect(() => {
    const url = new URL(window.location.href);
    const outcome = url.searchParams.get("postiz");
    if (!outcome) return;
    url.searchParams.delete("postiz");
    window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
    if (outcome === "tengt") toast.success(t("Postiz er tengt.", "Postiz is connected."), { description: t("Nú getur þú deilt myndum úr Visual Kit á rásirnar þínar.", "You can now share Visual Kit images to your channels.") });
    else if (outcome === "hafnad") toast(t("Hætt var við tengingu við Postiz.", "Connecting to Postiz was cancelled."));
    else toast.error(t("Ekki tókst að tengja Postiz.", "Could not connect Postiz."), { description: t("Reyndu aftur eða notaðu API-lykil úr Postiz.", "Try again or use an API key from Postiz.") });
    void utils.social.status.invalidate();
    void utils.social.channels.invalidate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [utils]);
}

function ConnectStep({ oauthAvailable, apiKeyAvailable, postizUrl, invalid }: { oauthAvailable: boolean; apiKeyAvailable: boolean; postizUrl: string; invalid: boolean }) {
  const utils = trpc.useUtils();
  const t = useT();
  const [apiKey, setApiKey] = useState("");
  const [error, setError] = useState<string | null>(null);
  const connectKey = trpc.social.connectKey.useMutation();
  const startOauth = () => {
    const back = `${window.location.pathname}${window.location.search}`;
    window.open(`/api/social/postiz/start?return=${encodeURIComponent(back)}`, "_blank", "noopener");
    toast(t("Kláraðu tenginguna í nýja flipanum.", "Finish the connection in the new tab."), { description: t("Þegar þú kemur til baka uppfærist staðan sjálfkrafa.", "The status refreshes automatically when you come back.") });
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    try {
      await connectKey.mutateAsync({ apiKey });
      setApiKey("");
      toast.success(t("Postiz er tengt.", "Postiz is connected."));
      await Promise.all([utils.social.status.invalidate(), utils.social.channels.invalidate()]);
    } catch (err) {
      setError(messageOf(err, t("Ekki tókst að tengja Postiz.", "Could not connect Postiz.")));
    }
  };
  return (
    <div className="share-connect">
      {invalid && <p className="share-alert" role="alert">{t("Tengingin við Postiz er ekki lengur gild. Tengdu aftur til að halda áfram.", "The Postiz connection is no longer valid. Connect again to continue.")}</p>}
      <ol className="share-steps">
        <li>{t("**Stofnaðu Postiz-aðgang** (eða notaðu þinn eigin) og tengdu þar Instagram, Facebook, LinkedIn eða aðrar rásir.", "**Create a Postiz account** (or use your own) and connect Instagram, Facebook, LinkedIn or other channels there.")}</li>
        <li>{t("**Tengdu Postiz við Amplify** — Amplify sendir myndina í réttri stærð og textann á rásirnar sem þú velur.", "**Connect Postiz to Amplify** — Amplify sends the image at the right size and the text to the channels you pick.")}</li>
      </ol>
      {oauthAvailable && (
        <button type="button" className="build-btn share-primary" onClick={startOauth}>
          <Share2 size={15} aria-hidden="true" /> {t("Tengja Postiz", "Connect Postiz")}
        </button>
      )}
      {apiKeyAvailable && (
        <form className="share-key" onSubmit={event => void submit(event)}>
          <label htmlFor="postiz-api-key">{oauthAvailable ? t("Eða notaðu API-lykil úr Postiz", "Or use an API key from Postiz") : t("API-lykill úr Postiz", "API key from Postiz")}</label>
          <div className="share-key-row">
            <KeyRound size={15} aria-hidden="true" />
            <input
              id="postiz-api-key"
              type="password"
              autoComplete="off"
              spellCheck={false}
              value={apiKey}
              maxLength={400}
              onChange={event => setApiKey(event.target.value)}
              placeholder={t("Límdu lykilinn úr Postiz (Stillingar → Public API)", "Paste the key from Postiz (Settings → Public API)")}
              aria-describedby="postiz-key-help"
            />
            <button type="submit" className="text-button" disabled={!apiKey.trim() || connectKey.isPending}>
              {connectKey.isPending ? <Loader2 size={14} className="spin" aria-hidden="true" /> : <Check size={14} aria-hidden="true" />} {t("Tengja", "Connect")}
            </button>
          </div>
          <p id="postiz-key-help" className="share-help">
            {t("Lykillinn er dulkóðaður á þjóninum og aldrei sýndur aftur.", "The key is encrypted on the server and never shown again.")} <a href={postizUrl} target="_blank" rel="noopener noreferrer">{t("Opna Postiz", "Open Postiz")} <ExternalLink size={11} aria-hidden="true" /></a>
          </p>
          {error && <p className="share-alert" role="alert">{error}</p>}
        </form>
      )}
      <p className="share-help">{t("Deiling kostar engar Amplify-inneignir. Postiz er opinn hugbúnaður (AGPL-3.0) og áskrift hjá Postiz greiðist þar.", "Sharing costs no Amplify build credits. Postiz is open source (AGPL-3.0) and any Postiz subscription is paid there.")}</p>
    </div>
  );
}

function RecentShares({ projectId }: { projectId: number }) {
  const t = useT();
  const { lang } = useLang();
  const sharesQuery = trpc.social.shares.useQuery({ projectId }, { retry: false });
  const refresh = trpc.social.refreshShare.useMutation();
  const cancel = trpc.social.cancelShare.useMutation();
  const utils = trpc.useUtils();
  const shares = sharesQuery.data ?? [];
  if (shares.length === 0) return null;
  const act = async (kind: "refresh" | "cancel", shareId: number) => {
    try {
      if (kind === "refresh") await refresh.mutateAsync({ shareId });
      else await cancel.mutateAsync({ shareId });
      await utils.social.shares.invalidate({ projectId });
    } catch (err) {
      toast.error(messageOf(err, t("Aðgerðin mistókst.", "The action failed.")));
    }
  };
  const busy = refresh.isPending || cancel.isPending;
  return (
    <section className="share-recent" aria-labelledby="share-recent-title">
      <h3 id="share-recent-title">{t("Nýlegar færslur", "Recent posts")}</h3>
      <ul>
        {shares.slice(0, 6).map(share => (
          <li key={share.id}>
            <div>
              <strong>{share.source.label}</strong>
              <span>
                {shareModeLabel(share.mode, lang)}
                {share.scheduledAt ? ` · ${new Date(share.scheduledAt).toLocaleString(lang === "en" ? "en-US" : "is-IS", { dateStyle: "medium", timeStyle: "short" })}` : ""}
                {" · "}{STATUS_LABELS[share.status] ? STATUS_LABELS[share.status][lang] : share.status}
              </span>
              <span className="share-recent-channels">
                {share.channels.map(channel => (
                  <span key={channel.integrationId} className={`share-chip state-${channel.state}`}>
                    {channel.name} — {channelStateLabel(channel.state, lang)}
                    {channel.releaseUrl && <a href={channel.releaseUrl} target="_blank" rel="noopener noreferrer" aria-label={t(`Opna færslu á ${channel.name}`, `Open the post on ${channel.name}`)}><ExternalLink size={11} /></a>}
                  </span>
                ))}
              </span>
              {share.error && <span className="share-recent-error">{share.error}</span>}
            </div>
            <div className="share-recent-actions">
              {share.status !== "cancelled" && share.channels.some(channel => channel.postId) && (
                <button type="button" className="icon-button" onClick={() => void act("refresh", share.id)} disabled={busy} aria-label={t("Uppfæra stöðu", "Refresh status")}>
                  <RefreshCw size={13} aria-hidden="true" />
                </button>
              )}
              {share.mode !== "now" && share.status !== "cancelled" && share.status !== "sending" && !share.channels.some(channel => channel.state === "published") && (
                <button type="button" className="icon-button" onClick={() => void act("cancel", share.id)} disabled={busy} aria-label={t("Hætta við færslu", "Cancel post")}>
                  <X size={13} aria-hidden="true" />
                </button>
              )}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function SocialShareDialog({ open, onOpenChange, projectId, source, defaultText = "" }: Props) {
  const utils = trpc.useUtils();
  const t = useT();
  const { lang } = useLang();
  const statusQuery = trpc.social.status.useQuery({ projectId }, { enabled: open, retry: false, refetchOnWindowFocus: true });
  const connected = statusQuery.data?.connection?.status === "active";
  const channelsQuery = trpc.social.channels.useQuery(undefined, { enabled: open && connected, retry: false, refetchOnWindowFocus: true });
  const share = trpc.social.share.useMutation();
  const addChannel = trpc.social.addChannel.useMutation();
  const disconnect = trpc.social.disconnect.useMutation();

  const [selected, setSelected] = useState<string[]>([]);
  const [text, setText] = useState(defaultText);
  const [instagramType, setInstagramType] = useState<InstagramPostType>("post");
  const [mode, setMode] = useState<ShareMode>("now");
  const [scheduleAt, setScheduleAt] = useState(defaultScheduleValue);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Awaited<ReturnType<typeof share.mutateAsync>> | null>(null);
  const attemptKey = useRef<string | null>(null);
  /** Any change to what would be posted must not reuse the retry key of an earlier attempt. */
  const invalidateAttempt = () => { attemptKey.current = null; };

  const sourceKey = source.kind === "visual" ? `visual:${source.assetId}` : `campaign:${source.campaignId}`;
  useEffect(() => {
    if (!open) return;
    setText(defaultText);
    setResult(null);
    setError(null);
    attemptKey.current = null;
  }, [open, defaultText, sourceKey]);

  const channels = channelsQuery.data?.channels ?? [];
  const chosen = channels.filter(channel => selected.includes(channel.id) && channel.supported);
  const identifiers = chosen.map(channel => channel.identifier).filter(isSupportedSocialChannel) as SupportedSocialChannel[];
  const hasInstagram = chosen.some(channel => channel.stories);
  const limits = useMemo(() => Object.fromEntries(chosen.filter(channel => channel.maxLength).map(channel => [channel.identifier, channel.maxLength as number])), [chosen]);
  const problems = captionProblems(text.trim(), identifiers, instagramType, limits, lang);
  const captionMax = chosen.filter(channel => isSupportedSocialChannel(channel.identifier) && captionApplies(channel.identifier, instagramType))
    .reduce((max, channel) => Math.min(max, channel.maxLength ?? MAX_SHARE_TEXT), MAX_SHARE_TEXT);
  const length = socialTextLength(text.trim());
  const needsCaption = identifiers.some(identifier => captionApplies(identifier, instagramType));

  const toggle = (id: string) => {
    setSelected(current => current.includes(id) ? current.filter(item => item !== id) : current.length >= MAX_SHARE_CHANNELS ? current : [...current, id]);
    invalidateAttempt();
  };

  const requestAddChannel = async (identifier: string) => {
    try {
      const { url } = await addChannel.mutateAsync({ identifier });
      window.open(url, "_blank", "noopener");
      toast(t("Kláraðu tengingu rásarinnar í nýja flipanum.", "Finish connecting the channel in the new tab."), { description: t("Uppfærðu svo rásalistann hér.", "Then refresh the channel list here.") });
    } catch (err) {
      toast.error(messageOf(err, t("Ekki tókst að bæta rásinni við.", "Could not add the channel.")));
    }
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    if (chosen.length === 0) return setError(t("Veldu að minnsta kosti eina rás.", "Pick at least one channel."));
    if (problems.length) return setError(problems.map(problem => problem.message).join(" "));
    if (needsCaption && !text.trim() && mode !== "draft") return setError(t("Skrifaðu texta færslunnar.", "Write the post text."));
    let scheduledAt: string | undefined;
    if (mode === "schedule") {
      const at = new Date(scheduleAt);
      if (Number.isNaN(at.getTime())) return setError(t("Veldu dagsetningu og tíma.", "Pick a date and time."));
      scheduledAt = at.toISOString();
    }
    // One key per attempt: a network retry of the same attempt never posts twice.
    attemptKey.current ??= crypto.randomUUID();
    try {
      const record = await share.mutateAsync({
        projectId,
        idempotencyKey: attemptKey.current,
        source: source.kind === "visual" ? { kind: "visual", assetId: source.assetId } : { kind: "campaign", campaignId: source.campaignId },
        channelIds: chosen.map(channel => channel.id),
        content: text.trim(),
        instagramType: hasInstagram ? instagramType : "post",
        mode,
        scheduledAt,
      });
      attemptKey.current = null;
      setResult(record);
      void utils.social.shares.invalidate({ projectId });
      if (record.status === "sent") toast.success(mode === "now" ? t("Færslan fór til Postiz og birtist á rásunum.", "The post went to Postiz and is published on your channels.") : mode === "schedule" ? t("Færslan er tímasett.", "The post is scheduled.") : t("Drögin eru vistuð í Postiz.", "The draft is saved in Postiz."));
      else if (record.status === "failed") setError(record.error ?? t("Ekki tókst að senda færsluna.", "Could not send the post."));
    } catch (err) {
      const message = messageOf(err, t("Ekki tókst að senda færsluna.", "Could not send the post."));
      // The server answered with a validation error: the next attempt is a new one.
      if (err && typeof err === "object" && (err as { data?: unknown }).data) attemptKey.current = null;
      setError(message);
    }
  };

  const status = statusQuery.data;
  const publicUrl = status?.publicUrl ?? null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="share-dialog">
        <div className="share-head">
          {source.previewSrc ? <img src={source.previewSrc} alt="" className="share-thumb" /> : <span className="share-thumb is-empty" aria-hidden="true"><Share2 size={18} /></span>}
          <div>
            <span className="eyebrow">{t("Deila á samfélagsmiðla", "Share to social media")}</span>
            <DialogTitle className="share-title">{source.label}</DialogTitle>
            <DialogDescription className="share-lede">{t("Í gegnum þinn eigin Postiz-aðgang. Myndin er löguð að hverjum miðli áður en hún fer.", "Through your own Postiz account. The image is adapted to each channel before it goes out.")}</DialogDescription>
          </div>
        </div>

        {statusQuery.isLoading ? (
          <p className="share-loading"><Loader2 size={15} className="spin" aria-hidden="true" /> {t("Athuga tengingu…", "Checking the connection…")}</p>
        ) : statusQuery.error ? (
          <p className="share-alert" role="alert">{messageOf(statusQuery.error, t("Ekki tókst að sækja stöðu tengingar.", "Could not load the connection status."))}</p>
        ) : !status || !connected ? (
          <ConnectStep oauthAvailable={Boolean(status?.oauthAvailable)} apiKeyAvailable={Boolean(status?.apiKeyAvailable)} postizUrl={status?.postizUrl ?? "https://platform.postiz.com"} invalid={status?.connection?.status === "invalid"} />
        ) : result && result.status !== "failed" ? (
          <div className="share-result" role="status">
            <p className="share-result-title"><Check size={16} aria-hidden="true" /> {STATUS_LABELS[result.status] ? STATUS_LABELS[result.status][lang] : result.status}</p>
            <ul>
              {result.channels.map(channel => (
                <li key={channel.integrationId} className={`share-chip state-${channel.state}`}>{channel.name} — {channelStateLabel(channel.state, lang)}</li>
              ))}
            </ul>
            <p className="share-help">{t("Staðan uppfærist í „Nýlegar færslur“ þegar miðlarnir hafa birt færsluna.", "The status updates under 'Recent posts' once the channels have published the post.")}</p>
            <div className="share-actions">
              <button type="button" className="text-button" onClick={() => setResult(null)}>{t("Deila aftur", "Share again")}</button>
              <button type="button" className="build-btn" onClick={() => onOpenChange(false)}>{t("Loka", "Close")}</button>
            </div>
            <RecentShares projectId={projectId} />
          </div>
        ) : (
          <form className="share-form" onSubmit={event => void submit(event)}>
            <div className="share-workspace">
              <span>Postiz: <strong>{status.connection?.organizationName}</strong>{status.connection?.authMethod === "api_key" ? t(" (API-lykill)", " (API key)") : ""}</span>
              <button type="button" className="text-button" onClick={() => void channelsQuery.refetch()} disabled={channelsQuery.isFetching}>
                <RefreshCw size={12} className={channelsQuery.isFetching ? "spin" : undefined} aria-hidden="true" /> {t("Uppfæra rásir", "Refresh channels")}
              </button>
              <button
                type="button"
                className="text-button"
                onClick={async () => {
                  try {
                    await disconnect.mutateAsync();
                    await utils.social.status.invalidate();
                  } catch (err) {
                    toast.error(messageOf(err, t("Ekki tókst að aftengja.", "Could not disconnect.")));
                  }
                }}
                disabled={disconnect.isPending}
              >
                <Unplug size={12} aria-hidden="true" /> {t("Aftengja", "Disconnect")}
              </button>
            </div>

            <fieldset className="share-channels">
              <legend>{t("Rásir", "Channels")}</legend>
              {channelsQuery.isLoading && <p className="share-loading"><Loader2 size={14} className="spin" aria-hidden="true" /> {t("Sæki rásir úr Postiz…", "Loading channels from Postiz…")}</p>}
              {channelsQuery.error && <p className="share-alert" role="alert">{messageOf(channelsQuery.error, t("Ekki tókst að sækja rásir.", "Could not load channels."))}</p>}
              {!channelsQuery.isLoading && !channelsQuery.error && channels.length === 0 && <p className="share-help">{t("Engar rásir eru tengdar í Postiz enn. Bættu við rás hér fyrir neðan.", "No channels are connected in Postiz yet. Add a channel below.")}</p>}
              <div className="share-channel-grid">
                {channels.map(channel => (
                  <label key={channel.id} className={`share-channel${channel.supported ? "" : " is-disabled"}${selected.includes(channel.id) ? " is-on" : ""}`}>
                    <input type="checkbox" checked={selected.includes(channel.id)} onChange={() => toggle(channel.id)} disabled={!channel.supported || share.isPending} />
                    <span>
                      <strong>{channel.name}</strong>
                      <small>{channel.label}{channel.supported ? "" : channel.disabled ? t(" · óvirk í Postiz", " · disabled in Postiz") : t(" · ekki studd", " · not supported")}</small>
                    </span>
                  </label>
                ))}
              </div>
              <div className="share-add">
                <Plus size={13} aria-hidden="true" />
                <label htmlFor="share-add-channel" className="sr-only">{t("Bæta við rás í Postiz", "Add a channel in Postiz")}</label>
                <select id="share-add-channel" value="" onChange={event => event.target.value && void requestAddChannel(event.target.value)} disabled={addChannel.isPending}>
                  <option value="">{t("Bæta við rás…", "Add a channel…")}</option>
                  {CONNECTABLE_SOCIAL_CHANNELS.map(identifier => <option key={identifier} value={identifier}>{lang === "en" ? SOCIAL_CHANNEL_LABELS_EN[identifier] : SOCIAL_CHANNEL_SPECS[identifier].label}</option>)}
                </select>
              </div>
            </fieldset>

            {hasInstagram && (
              <div className="share-segment" role="radiogroup" aria-label={t("Instagram-snið", "Instagram format")}>
                {(["post", "story"] as const).map(value => (
                  <button key={value} type="button" role="radio" aria-checked={instagramType === value} className={instagramType === value ? "is-on" : ""} onClick={() => { setInstagramType(value); invalidateAttempt(); }}>
                    {value === "post" ? t("Instagram-færsla (4:5)", "Instagram post (4:5)") : t("Instagram-saga (9:16)", "Instagram story (9:16)")}
                  </button>
                ))}
              </div>
            )}

            <div className="share-text">
              <div className="share-text-head">
                <label htmlFor="share-caption">{t("Texti færslunnar", "Post text")}</label>
                <span className={length > captionMax ? "is-over" : undefined} aria-live="polite">{length} / {captionMax}</span>
              </div>
              <textarea id="share-caption" value={text} onChange={event => { setText(event.target.value); invalidateAttempt(); }} rows={5} maxLength={MAX_SHARE_TEXT} placeholder={t("Hvað viltu segja með myndinni?", "What do you want to say with the image?")} />
              {publicUrl && !text.includes(publicUrl) && (
                <button type="button" className="text-button" onClick={() => { setText(current => `${current.trimEnd()}${current.trim() ? "\n\n" : ""}${publicUrl}`); invalidateAttempt(); }}>
                  <Link2 size={12} aria-hidden="true" /> {t("Bæta við slóð vefsins", "Add the website URL")}
                </button>
              )}
              {hasInstagram && instagramType === "story" && <p className="share-help">{t("Instagram-sögur birta ekki texta — hann fer aðeins á hinar rásirnar.", "Instagram stories don't show text — it only goes to the other channels.")}</p>}
              {problems.length > 0 && <ul className="share-problems">{problems.map(problem => <li key={problem.message}>{problem.message}</li>)}</ul>}
            </div>

            <div className="share-segment" role="radiogroup" aria-label={t("Hvenær", "When")}>
              {SHARE_MODES.map(value => (
                <button key={value} type="button" role="radio" aria-checked={mode === value} className={mode === value ? "is-on" : ""} onClick={() => { setMode(value); invalidateAttempt(); }}>
                  {value === "schedule" && <CalendarClock size={13} aria-hidden="true" />} {shareModeLabel(value, lang)}
                </button>
              ))}
            </div>
            {mode === "schedule" && (
              <label className="share-schedule">
                <span>{t("Birtist", "Publishes")}</span>
                <input type="datetime-local" value={scheduleAt} onChange={event => { setScheduleAt(event.target.value); invalidateAttempt(); }} required />
              </label>
            )}

            {error && <p className="share-alert" role="alert">{error}</p>}
            <div className="share-actions">
              <button type="button" className="text-button" onClick={() => onOpenChange(false)}>{t("Hætta við", "Cancel")}</button>
              <button type="submit" className="build-btn" disabled={share.isPending || chosen.length === 0 || problems.length > 0}>
                {share.isPending ? <Loader2 size={15} className="spin" aria-hidden="true" /> : <Send size={15} aria-hidden="true" />}
                {share.isPending
                  ? t("Sendi til Postiz…", "Sending to Postiz…")
                  : mode === "now"
                    ? t(`Birta á ${chosen.length || ""} ${chosen.length === 1 ? "rás" : "rásum"}`.replace("  ", " "), `Post to ${chosen.length || ""} ${chosen.length === 1 ? "channel" : "channels"}`.replace("  ", " "))
                    : mode === "schedule"
                      ? t("Tímasetja færslu", "Schedule post")
                      : t("Vista drög", "Save draft")}
              </button>
            </div>
            <RecentShares projectId={projectId} />
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** True only for the studio owner/admin; other users never see sharing controls. */
export function useSocialAccess() {
  const query = trpc.social.access.useQuery(undefined, { staleTime: 300_000, retry: false });
  return query.data?.allowed === true;
}
