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
  SHARE_MODE_LABELS,
  SHARE_MODES,
  SOCIAL_CHANNEL_SPECS,
  captionApplies,
  captionProblems,
  isSupportedSocialChannel,
  socialChannelLabel,
  socialTextLength,
  type InstagramPostType,
  type ShareMode,
  type SupportedSocialChannel,
} from "@shared/social";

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

const STATUS_LABELS = { sending: "Í sendingu", sent: "Sent til Postiz", partial: "Sent að hluta", failed: "Mistókst", cancelled: "Hætt við" } as const;

/** Shows a toast when the user returns from the Postiz consent (`?postiz=tengt|hafnad|villa`). */
export function usePostizReturnNotice() {
  const utils = trpc.useUtils();
  useEffect(() => {
    const url = new URL(window.location.href);
    const outcome = url.searchParams.get("postiz");
    if (!outcome) return;
    url.searchParams.delete("postiz");
    window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
    if (outcome === "tengt") toast.success("Postiz er tengt.", { description: "Nú getur þú deilt myndum úr Visual Kit á rásirnar þínar." });
    else if (outcome === "hafnad") toast("Hætt var við tengingu við Postiz.");
    else toast.error("Ekki tókst að tengja Postiz.", { description: "Reyndu aftur eða notaðu API-lykil úr Postiz." });
    void utils.social.status.invalidate();
    void utils.social.channels.invalidate();
  }, [utils]);
}

function ConnectStep({ oauthAvailable, apiKeyAvailable, postizUrl, invalid }: { oauthAvailable: boolean; apiKeyAvailable: boolean; postizUrl: string; invalid: boolean }) {
  const utils = trpc.useUtils();
  const [apiKey, setApiKey] = useState("");
  const [error, setError] = useState<string | null>(null);
  const connectKey = trpc.social.connectKey.useMutation();
  const startOauth = () => {
    const back = `${window.location.pathname}${window.location.search}`;
    window.open(`/api/social/postiz/start?return=${encodeURIComponent(back)}`, "_blank", "noopener");
    toast("Kláraðu tenginguna í nýja flipanum.", { description: "Þegar þú kemur til baka uppfærist staðan sjálfkrafa." });
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    try {
      await connectKey.mutateAsync({ apiKey });
      setApiKey("");
      toast.success("Postiz er tengt.");
      await Promise.all([utils.social.status.invalidate(), utils.social.channels.invalidate()]);
    } catch (err) {
      setError(messageOf(err, "Ekki tókst að tengja Postiz."));
    }
  };
  return (
    <div className="share-connect">
      {invalid && <p className="share-alert" role="alert">Tengingin við Postiz er ekki lengur gild. Tengdu aftur til að halda áfram.</p>}
      <ol className="share-steps">
        <li><strong>Stofnaðu Postiz-aðgang</strong> (eða notaðu þinn eigin) og tengdu þar Instagram, Facebook, LinkedIn eða aðrar rásir.</li>
        <li><strong>Tengdu Postiz við Amplify</strong> — Amplify sendir myndina í réttri stærð og textann á rásirnar sem þú velur.</li>
      </ol>
      {oauthAvailable && (
        <button type="button" className="build-btn share-primary" onClick={startOauth}>
          <Share2 size={15} aria-hidden="true" /> Tengja Postiz
        </button>
      )}
      {apiKeyAvailable && (
        <form className="share-key" onSubmit={event => void submit(event)}>
          <label htmlFor="postiz-api-key">{oauthAvailable ? "Eða notaðu API-lykil úr Postiz" : "API-lykill úr Postiz"}</label>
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
              placeholder="Límdu lykilinn úr Postiz (Stillingar → Public API)"
              aria-describedby="postiz-key-help"
            />
            <button type="submit" className="text-button" disabled={!apiKey.trim() || connectKey.isPending}>
              {connectKey.isPending ? <Loader2 size={14} className="spin" aria-hidden="true" /> : <Check size={14} aria-hidden="true" />} Tengja
            </button>
          </div>
          <p id="postiz-key-help" className="share-help">
            Lykillinn er dulkóðaður á þjóninum og aldrei sýndur aftur. <a href={postizUrl} target="_blank" rel="noopener noreferrer">Opna Postiz <ExternalLink size={11} aria-hidden="true" /></a>
          </p>
          {error && <p className="share-alert" role="alert">{error}</p>}
        </form>
      )}
      <p className="share-help">Deiling kostar engar Amplify-inneignir. Postiz er opinn hugbúnaður (AGPL-3.0) og áskrift hjá Postiz greiðist þar.</p>
    </div>
  );
}

function RecentShares({ projectId }: { projectId: number }) {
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
      toast.error(messageOf(err, "Aðgerðin mistókst."));
    }
  };
  const busy = refresh.isPending || cancel.isPending;
  return (
    <section className="share-recent" aria-labelledby="share-recent-title">
      <h3 id="share-recent-title">Nýlegar færslur</h3>
      <ul>
        {shares.slice(0, 6).map(share => (
          <li key={share.id}>
            <div>
              <strong>{share.source.label}</strong>
              <span>
                {SHARE_MODE_LABELS[share.mode]}
                {share.scheduledAt ? ` · ${new Date(share.scheduledAt).toLocaleString("is-IS", { dateStyle: "medium", timeStyle: "short" })}` : ""}
                {" · "}{STATUS_LABELS[share.status]}
              </span>
              <span className="share-recent-channels">
                {share.channels.map(channel => (
                  <span key={channel.integrationId} className={`share-chip state-${channel.state}`}>
                    {channel.name} — {SHARE_CHANNEL_STATE_LABELS[channel.state]}
                    {channel.releaseUrl && <a href={channel.releaseUrl} target="_blank" rel="noopener noreferrer" aria-label={`Opna færslu á ${channel.name}`}><ExternalLink size={11} /></a>}
                  </span>
                ))}
              </span>
              {share.error && <span className="share-recent-error">{share.error}</span>}
            </div>
            <div className="share-recent-actions">
              {share.status !== "cancelled" && share.channels.some(channel => channel.postId) && (
                <button type="button" className="icon-button" onClick={() => void act("refresh", share.id)} disabled={busy} aria-label="Uppfæra stöðu">
                  <RefreshCw size={13} aria-hidden="true" />
                </button>
              )}
              {share.mode !== "now" && share.status !== "cancelled" && share.status !== "sending" && !share.channels.some(channel => channel.state === "published") && (
                <button type="button" className="icon-button" onClick={() => void act("cancel", share.id)} disabled={busy} aria-label="Hætta við færslu">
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
  const problems = captionProblems(text.trim(), identifiers, instagramType, limits);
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
      toast("Kláraðu tengingu rásarinnar í nýja flipanum.", { description: "Uppfærðu svo rásalistann hér." });
    } catch (err) {
      toast.error(messageOf(err, "Ekki tókst að bæta rásinni við."));
    }
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    if (chosen.length === 0) return setError("Veldu að minnsta kosti eina rás.");
    if (problems.length) return setError(problems.map(problem => problem.message).join(" "));
    if (needsCaption && !text.trim() && mode !== "draft") return setError("Skrifaðu texta færslunnar.");
    let scheduledAt: string | undefined;
    if (mode === "schedule") {
      const at = new Date(scheduleAt);
      if (Number.isNaN(at.getTime())) return setError("Veldu dagsetningu og tíma.");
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
      if (record.status === "sent") toast.success(mode === "now" ? "Færslan fór til Postiz og birtist á rásunum." : mode === "schedule" ? "Færslan er tímasett." : "Drögin eru vistuð í Postiz.");
      else if (record.status === "failed") setError(record.error ?? "Ekki tókst að senda færsluna.");
    } catch (err) {
      const message = messageOf(err, "Ekki tókst að senda færsluna.");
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
            <span className="eyebrow">Deila á samfélagsmiðla</span>
            <DialogTitle className="share-title">{source.label}</DialogTitle>
            <DialogDescription className="share-lede">Í gegnum þinn eigin Postiz-aðgang. Myndin er löguð að hverjum miðli áður en hún fer.</DialogDescription>
          </div>
        </div>

        {statusQuery.isLoading ? (
          <p className="share-loading"><Loader2 size={15} className="spin" aria-hidden="true" /> Athuga tengingu…</p>
        ) : statusQuery.error ? (
          <p className="share-alert" role="alert">{messageOf(statusQuery.error, "Ekki tókst að sækja stöðu tengingar.")}</p>
        ) : !status || !connected ? (
          <ConnectStep oauthAvailable={Boolean(status?.oauthAvailable)} apiKeyAvailable={Boolean(status?.apiKeyAvailable)} postizUrl={status?.postizUrl ?? "https://platform.postiz.com"} invalid={status?.connection?.status === "invalid"} />
        ) : result && result.status !== "failed" ? (
          <div className="share-result" role="status">
            <p className="share-result-title"><Check size={16} aria-hidden="true" /> {STATUS_LABELS[result.status]}</p>
            <ul>
              {result.channels.map(channel => (
                <li key={channel.integrationId} className={`share-chip state-${channel.state}`}>{channel.name} — {SHARE_CHANNEL_STATE_LABELS[channel.state]}</li>
              ))}
            </ul>
            <p className="share-help">Staðan uppfærist í „Nýlegar færslur“ þegar miðlarnir hafa birt færsluna.</p>
            <div className="share-actions">
              <button type="button" className="text-button" onClick={() => setResult(null)}>Deila aftur</button>
              <button type="button" className="build-btn" onClick={() => onOpenChange(false)}>Loka</button>
            </div>
            <RecentShares projectId={projectId} />
          </div>
        ) : (
          <form className="share-form" onSubmit={event => void submit(event)}>
            <div className="share-workspace">
              <span>Postiz: <strong>{status.connection?.organizationName}</strong>{status.connection?.authMethod === "api_key" ? " (API-lykill)" : ""}</span>
              <button type="button" className="text-button" onClick={() => void channelsQuery.refetch()} disabled={channelsQuery.isFetching}>
                <RefreshCw size={12} className={channelsQuery.isFetching ? "spin" : undefined} aria-hidden="true" /> Uppfæra rásir
              </button>
              <button
                type="button"
                className="text-button"
                onClick={async () => {
                  try {
                    await disconnect.mutateAsync();
                    await utils.social.status.invalidate();
                  } catch (err) {
                    toast.error(messageOf(err, "Ekki tókst að aftengja."));
                  }
                }}
                disabled={disconnect.isPending}
              >
                <Unplug size={12} aria-hidden="true" /> Aftengja
              </button>
            </div>

            <fieldset className="share-channels">
              <legend>Rásir</legend>
              {channelsQuery.isLoading && <p className="share-loading"><Loader2 size={14} className="spin" aria-hidden="true" /> Sæki rásir úr Postiz…</p>}
              {channelsQuery.error && <p className="share-alert" role="alert">{messageOf(channelsQuery.error, "Ekki tókst að sækja rásir.")}</p>}
              {!channelsQuery.isLoading && !channelsQuery.error && channels.length === 0 && <p className="share-help">Engar rásir eru tengdar í Postiz enn. Bættu við rás hér fyrir neðan.</p>}
              <div className="share-channel-grid">
                {channels.map(channel => (
                  <label key={channel.id} className={`share-channel${channel.supported ? "" : " is-disabled"}${selected.includes(channel.id) ? " is-on" : ""}`}>
                    <input type="checkbox" checked={selected.includes(channel.id)} onChange={() => toggle(channel.id)} disabled={!channel.supported || share.isPending} />
                    <span>
                      <strong>{channel.name}</strong>
                      <small>{channel.label}{channel.supported ? "" : channel.disabled ? " · óvirk í Postiz" : " · ekki studd"}</small>
                    </span>
                  </label>
                ))}
              </div>
              <div className="share-add">
                <Plus size={13} aria-hidden="true" />
                <label htmlFor="share-add-channel" className="sr-only">Bæta við rás í Postiz</label>
                <select id="share-add-channel" value="" onChange={event => event.target.value && void requestAddChannel(event.target.value)} disabled={addChannel.isPending}>
                  <option value="">Bæta við rás…</option>
                  {CONNECTABLE_SOCIAL_CHANNELS.map(identifier => <option key={identifier} value={identifier}>{SOCIAL_CHANNEL_SPECS[identifier].label}</option>)}
                </select>
              </div>
            </fieldset>

            {hasInstagram && (
              <div className="share-segment" role="radiogroup" aria-label="Instagram-snið">
                {(["post", "story"] as const).map(value => (
                  <button key={value} type="button" role="radio" aria-checked={instagramType === value} className={instagramType === value ? "is-on" : ""} onClick={() => { setInstagramType(value); invalidateAttempt(); }}>
                    {value === "post" ? "Instagram-færsla (4:5)" : "Instagram-saga (9:16)"}
                  </button>
                ))}
              </div>
            )}

            <div className="share-text">
              <div className="share-text-head">
                <label htmlFor="share-caption">Texti færslunnar</label>
                <span className={length > captionMax ? "is-over" : undefined} aria-live="polite">{length} / {captionMax}</span>
              </div>
              <textarea id="share-caption" value={text} onChange={event => { setText(event.target.value); invalidateAttempt(); }} rows={5} maxLength={MAX_SHARE_TEXT} placeholder="Hvað viltu segja með myndinni?" />
              {publicUrl && !text.includes(publicUrl) && (
                <button type="button" className="text-button" onClick={() => { setText(current => `${current.trimEnd()}${current.trim() ? "\n\n" : ""}${publicUrl}`); invalidateAttempt(); }}>
                  <Link2 size={12} aria-hidden="true" /> Bæta við slóð vefsins
                </button>
              )}
              {hasInstagram && instagramType === "story" && <p className="share-help">Instagram-sögur birta ekki texta — hann fer aðeins á hinar rásirnar.</p>}
              {problems.length > 0 && <ul className="share-problems">{problems.map(problem => <li key={problem.message}>{problem.message}</li>)}</ul>}
            </div>

            <div className="share-segment" role="radiogroup" aria-label="Hvenær">
              {SHARE_MODES.map(value => (
                <button key={value} type="button" role="radio" aria-checked={mode === value} className={mode === value ? "is-on" : ""} onClick={() => { setMode(value); invalidateAttempt(); }}>
                  {value === "schedule" && <CalendarClock size={13} aria-hidden="true" />} {SHARE_MODE_LABELS[value]}
                </button>
              ))}
            </div>
            {mode === "schedule" && (
              <label className="share-schedule">
                <span>Birtist</span>
                <input type="datetime-local" value={scheduleAt} onChange={event => { setScheduleAt(event.target.value); invalidateAttempt(); }} required />
              </label>
            )}

            {error && <p className="share-alert" role="alert">{error}</p>}
            <div className="share-actions">
              <button type="button" className="text-button" onClick={() => onOpenChange(false)}>Hætta við</button>
              <button type="submit" className="build-btn" disabled={share.isPending || chosen.length === 0 || problems.length > 0}>
                {share.isPending ? <Loader2 size={15} className="spin" aria-hidden="true" /> : <Send size={15} aria-hidden="true" />}
                {share.isPending ? "Sendi til Postiz…" : mode === "now" ? `Birta á ${chosen.length || ""} ${chosen.length === 1 ? "rás" : "rásum"}`.replace("  ", " ") : mode === "schedule" ? "Tímasetja færslu" : "Vista drög"}
              </button>
            </div>
            <RecentShares projectId={projectId} />
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
