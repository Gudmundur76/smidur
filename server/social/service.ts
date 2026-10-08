/**
 * Phase 35 — sharing Visual Kit images and marketing creatives through the user's own Postiz.
 *
 * Every Amplify user connects their own Postiz workspace (OAuth app consent when the owner has
 * registered Amplify with Postiz, or the user's own Postiz API key). Tokens are sealed at rest
 * and bound to the user; nothing about them ever reaches the browser. Posting costs no Amplify
 * credits — the user's Postiz plan covers delivery to the social networks.
 */
import { z } from "zod";
import {
  CONNECTABLE_SOCIAL_CHANNELS,
  MAX_SHARE_CHANNELS,
  MAX_SHARE_TEXT,
  SCHEDULE_MAX_LEAD_MS,
  SCHEDULE_MIN_LEAD_MS,
  SHARE_MODES,
  SOCIAL_CHANNEL_SPECS,
  captionApplies,
  captionProblems,
  isSupportedSocialChannel,
  postizSettingsFor,
  safeReturnPath,
  socialChannelLabel,
  socialFormatFor,
  type InstagramPostType,
  type ShareChannelState,
  type ShareMode,
  type SupportedSocialChannel,
} from "../../shared/social";
import { safeStorageSrc } from "../../shared/visualKit";
import { findVisualAsset, getDb, recordAuditEvent, requireProjectAccess } from "../db";
import { loadStoredImage, renderCampaignFormat } from "../marketing/service";
import { CampaignNotFoundError, getCampaign } from "../marketing/store";
import { TokenSealError, hashState, newOauthState, openToken, sameSecret, sealToken } from "./crypto";
import { prepareShareImage, type PreparedImage, type ShareImageTarget } from "./media";
import { PostizClient, PostizError, authorizeUrlFor, exchangeCode, normalizeApiKey, postizConfig, postizEndpoints, type FetchLike, type PostizConfig, type PostizEndpoints } from "./postiz";
import * as store from "./store";

export type SocialErrorKind = "not_configured" | "not_connected" | "bad_request" | "not_found" | "rate_limited" | "unavailable";

/** Errors carrying a buyer-facing Icelandic message; provider details are logged, never shown. */
export class SocialError extends Error {
  constructor(public kind: SocialErrorKind, message: string) {
    super(message);
    this.name = "SocialError";
  }
}

export type SocialDeps = {
  fetchImpl?: FetchLike;
  oauthConfig?: () => PostizConfig | null;
  endpoints?: () => PostizEndpoints | null;
  loadImage?: (key: string) => Promise<Buffer>;
  now?: () => number;
};

const MINUTE_MS = 60_000;
const OAUTH_STATE_TTL_MS = 10 * MINUTE_MS;
const INTEGRATIONS_TTL_MS = MINUTE_MS;
const MAX_LENGTH_TTL_MS = 10 * MINUTE_MS;

// ---- Rate limits (per user, in memory; the hosting runs a single instance per revision) ----

type Window = { start: number; count: number };
const windows = new Map<string, Window>();
const LIMITS = {
  share: { windowMs: 10 * MINUTE_MS, max: 6, message: "Þú hefur sent margar færslur á stuttum tíma. Prófaðu aftur eftir nokkrar mínútur." },
  channels: { windowMs: MINUTE_MS, max: 60, message: "Of margar fyrirspurnir. Prófaðu aftur eftir smástund." },
  oauth: { windowMs: 10 * MINUTE_MS, max: 10, message: "Of margar tengingartilraunir. Prófaðu aftur eftir nokkrar mínútur." },
  apiKey: { windowMs: 10 * MINUTE_MS, max: 5, message: "Of margar tilraunir með API-lykil. Prófaðu aftur eftir nokkrar mínútur." },
  addChannel: { windowMs: 10 * MINUTE_MS, max: 10, message: "Of margar tilraunir til að bæta við rás. Prófaðu aftur eftir smástund." },
  refresh: { windowMs: MINUTE_MS, max: 30, message: "Of margar stöðufyrirspurnir. Prófaðu aftur eftir smástund." },
} as const;

export function enforceSocialRateLimit(kind: keyof typeof LIMITS, identity: string, now = Date.now()) {
  const limit = LIMITS[kind];
  const key = `${kind}:${identity}`;
  const current = windows.get(key);
  if (!current || now - current.start >= limit.windowMs) {
    windows.set(key, { start: now, count: 1 });
    return;
  }
  if (current.count >= limit.max) throw new SocialError("rate_limited", limit.message);
  current.count += 1;
}

const sharesInFlight = new Set<string>();
const integrationsCache = new Map<number, { at: number; list: Awaited<ReturnType<PostizClient["integrations"]>> }>();
const maxLengthCache = new Map<string, { at: number; value: number | null }>();

/** Test hook: clears limits and caches. */
export function resetSocialState() {
  windows.clear();
  sharesInFlight.clear();
  integrationsCache.clear();
  maxLengthCache.clear();
}

function forgetConnectionCaches(connectionId: number) {
  integrationsCache.delete(connectionId);
  for (const key of Array.from(maxLengthCache.keys())) if (key.startsWith(`${connectionId}:`)) maxLengthCache.delete(key);
}

function postizMessage(error: unknown, fallback = "Ekki náðist samband við Postiz. Reyndu aftur eftir smástund.") {
  if (error instanceof PostizError) {
    // Provider bodies can echo keys, codes or captions, so only the mapped code and status are logged.
    console.warn("[Social] Postiz call failed", error.code, error.status);
    return error.message;
  }
  if (error instanceof SocialError) return error.message;
  console.error("[Social] Unexpected failure", error instanceof Error ? error.message : error);
  return fallback;
}

// ---- Connection --------------------------------------------------------------------------

function publicConnection(row: Awaited<ReturnType<typeof store.getConnection>>) {
  if (!row) return null;
  return {
    organizationName: row.organizationName,
    accountName: row.accountName,
    authMethod: row.authMethod === "api_key" ? ("api_key" as const) : ("oauth" as const),
    status: row.status === "active" ? ("active" as const) : ("invalid" as const),
    connectedAt: row.updatedAt.toISOString(),
  };
}

export const PUBLIC_SITE_ORIGIN = (() => {
  const value = (process.env.PUBLIC_SITE_ORIGIN ?? "").trim();
  return /^https:\/\/[a-z0-9.-]+$/i.test(value) ? value : "https://smidur-ontgpr4b.manus.space";
})();

export async function socialStatus(ownerOpenId: string, projectId: number | undefined, deps: SocialDeps = {}) {
  const oauth = (deps.oauthConfig ?? postizConfig)();
  const endpoints = (deps.endpoints ?? postizEndpoints)();
  const connection = publicConnection(await store.getConnection(ownerOpenId));
  let publicUrl: string | null = null;
  if (projectId) {
    const db = await getDb();
    if (!db) throw new SocialError("unavailable", "Gagnagrunnurinn svarar ekki. Reyndu aftur.");
    const { project } = await requireProjectAccess(db, ownerOpenId, projectId, "viewer").catch(() => {
      throw new SocialError("not_found", "Verkefnið fannst ekki eða þú hefur ekki aðgang að því.");
    });
    if (project.publicSlug && project.publishedVersion) publicUrl = `${PUBLIC_SITE_ORIGIN}/share/${project.publicSlug}`;
  }
  return {
    oauthAvailable: Boolean(oauth),
    apiKeyAvailable: Boolean(endpoints),
    postizUrl: endpoints?.appUrl ?? "https://platform.postiz.com",
    connection,
    publicUrl,
  };
}

/** Starts the OAuth consent; the raw state goes to an HttpOnly cookie, only its hash is stored. */
export async function beginOauth(ownerOpenId: string, returnPath: unknown, deps: SocialDeps = {}, redirectUri?: string) {
  const config = (deps.oauthConfig ?? postizConfig)();
  if (!config) throw new SocialError("not_configured", "Innskráning með Postiz er ekki virk enn. Notaðu API-lykil úr Postiz í staðinn.");
  enforceSocialRateLimit("oauth", ownerOpenId, deps.now?.());
  const state = newOauthState();
  await store.createOauthState({ stateHash: hashState(state), ownerOpenId, returnPath: safeReturnPath(returnPath), ttlMs: OAUTH_STATE_TTL_MS });
  return { url: authorizeUrlFor(config, state, redirectUri ?? config.redirectUri), state };
}

export type OauthOutcome = "tengt" | "hafnad" | "villa";

/**
 * Finishes the OAuth consent. The state must match the browser's cookie, be unused and unexpired,
 * and belong to the signed-in user, so a forged callback cannot attach someone else's workspace.
 */
export async function completeOauth(input: { state: unknown; cookieState: unknown; code: unknown; error: unknown; sessionOpenId: string | null; redirectUri?: string }, deps: SocialDeps = {}): Promise<{ returnPath: string; outcome: OauthOutcome }> {
  const state = typeof input.state === "string" && input.state.length <= 200 ? input.state : "";
  const cookieState = typeof input.cookieState === "string" ? input.cookieState : "";
  if (!state || !cookieState || !sameSecret(state, cookieState)) return { returnPath: "/", outcome: "villa" };
  const claimed = await store.consumeOauthState(hashState(state));
  if (!claimed) return { returnPath: "/", outcome: "villa" };
  const returnPath = safeReturnPath(claimed.returnPath);
  if (!input.sessionOpenId || input.sessionOpenId !== claimed.ownerOpenId) return { returnPath, outcome: "villa" };
  if (input.error || typeof input.code !== "string" || !input.code || input.code.length > 500) return { returnPath, outcome: "hafnad" };
  const config = (deps.oauthConfig ?? postizConfig)();
  if (!config) return { returnPath, outcome: "villa" };
  try {
    const token = await exchangeCode(config, input.code, deps.fetchImpl, input.redirectUri ?? config.redirectUri);
    const me = await new PostizClient(config, token.accessToken, deps.fetchImpl).me();
    const row = await store.saveConnection({
      ownerOpenId: claimed.ownerOpenId,
      organizationId: me.organizationId,
      organizationName: me.organizationName || "Postiz",
      accountName: me.userName,
      tokenCiphertext: sealToken(token.accessToken, claimed.ownerOpenId),
      authMethod: "oauth",
    });
    if (row) forgetConnectionCaches(row);
    return { returnPath, outcome: "tengt" };
  } catch (error) {
    postizMessage(error);
    return { returnPath, outcome: "villa" };
  }
}

export async function connectWithApiKey(ownerOpenId: string, rawKey: string, deps: SocialDeps = {}) {
  const endpoints = (deps.endpoints ?? postizEndpoints)();
  if (!endpoints) throw new SocialError("not_configured", "Postiz-tenging er ekki virk á þessum þjóni.");
  enforceSocialRateLimit("apiKey", ownerOpenId, deps.now?.());
  const key = normalizeApiKey(rawKey);
  if (!key) throw new SocialError("bad_request", "Þetta lítur ekki út eins og Postiz API-lykill. Afritaðu hann úr Settings → Public API í Postiz.");
  let me: Awaited<ReturnType<PostizClient["me"]>>;
  try {
    me = await new PostizClient(endpoints, key, deps.fetchImpl).me();
  } catch (error) {
    if (error instanceof PostizError && error.code === "unauthorized") throw new SocialError("bad_request", "Postiz samþykkti ekki lykilinn. Athugaðu að hann sé réttur og virkur.");
    throw new SocialError("unavailable", postizMessage(error));
  }
  const row = await store.saveConnection({
    ownerOpenId,
    organizationId: me.organizationId,
    organizationName: me.organizationName || "Postiz",
    accountName: null,
    tokenCiphertext: sealToken(key, ownerOpenId),
    authMethod: "api_key",
  });
  if (row) forgetConnectionCaches(row);
  return socialStatus(ownerOpenId, undefined, deps);
}

export async function disconnect(ownerOpenId: string) {
  const row = await store.getConnection(ownerOpenId);
  if (row) forgetConnectionCaches(row.id);
  await store.deleteConnection(ownerOpenId);
  return { ok: true as const };
}

async function connectedClient(ownerOpenId: string, deps: SocialDeps) {
  const endpoints = (deps.endpoints ?? postizEndpoints)();
  if (!endpoints) throw new SocialError("not_configured", "Postiz-tenging er ekki virk á þessum þjóni.");
  const connection = await store.getConnection(ownerOpenId);
  if (!connection) throw new SocialError("not_connected", "Tengdu Postiz fyrst til að deila á samfélagsmiðla.");
  if (connection.status !== "active") throw new SocialError("not_connected", "Tengingin við Postiz er ekki lengur gild. Tengdu Postiz aftur.");
  let token: string;
  try {
    token = openToken(connection.tokenCiphertext, ownerOpenId);
  } catch (error) {
    if (error instanceof TokenSealError || error instanceof Error) await store.markConnectionInvalid(connection.id);
    throw new SocialError("not_connected", "Tengingin við Postiz er ekki lengur gild. Tengdu Postiz aftur.");
  }
  return { connection, client: new PostizClient(endpoints, token, deps.fetchImpl) };
}

/** Runs a Postiz call; a rejected token marks the connection invalid so the UI asks to reconnect. */
async function guarded<T>(connectionId: number, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof PostizError && error.code === "unauthorized") {
      await store.markConnectionInvalid(connectionId);
      forgetConnectionCaches(connectionId);
      throw new SocialError("not_connected", error.message);
    }
    if (error instanceof SocialError) throw error;
    throw new SocialError(error instanceof PostizError && error.code === "rate_limited" ? "rate_limited" : "unavailable", postizMessage(error));
  }
}

async function integrationsFor(connectionId: number, client: PostizClient, refresh: boolean, now: number) {
  const cached = integrationsCache.get(connectionId);
  if (!refresh && cached && now - cached.at < INTEGRATIONS_TTL_MS) return cached.list;
  const list = await guarded(connectionId, () => client.integrations());
  integrationsCache.set(connectionId, { at: now, list });
  return list;
}

async function reportedMaxLength(connectionId: number, client: PostizClient, integrationId: string, now: number) {
  const key = `${connectionId}:${integrationId}`;
  const cached = maxLengthCache.get(key);
  if (cached && now - cached.at < MAX_LENGTH_TTL_MS) return cached.value;
  const value = await client.maxLength(integrationId);
  maxLengthCache.set(key, { at: now, value });
  return value;
}

export type SocialChannelView = {
  id: string;
  name: string;
  identifier: string;
  label: string;
  profile: string;
  supported: boolean;
  disabled: boolean;
  maxLength: number | null;
  stories: boolean;
};

export async function listChannels(ownerOpenId: string, options: { refresh?: boolean } = {}, deps: SocialDeps = {}) {
  const now = deps.now?.() ?? Date.now();
  enforceSocialRateLimit("channels", ownerOpenId, now);
  const { connection, client } = await connectedClient(ownerOpenId, deps);
  const list = await integrationsFor(connection.id, client, Boolean(options.refresh), now);
  const channels: SocialChannelView[] = await Promise.all(list.slice(0, 60).map(async entry => {
    const supported = isSupportedSocialChannel(entry.identifier) && !entry.disabled;
    let maxLength: number | null = null;
    if (supported && isSupportedSocialChannel(entry.identifier)) {
      const reported = await reportedMaxLength(connection.id, client, entry.id, now);
      const spec = SOCIAL_CHANNEL_SPECS[entry.identifier].maxLength;
      maxLength = reported ? Math.min(spec, reported) : spec;
    }
    return {
      id: entry.id,
      name: entry.name || socialChannelLabel(entry.identifier),
      identifier: entry.identifier,
      label: socialChannelLabel(entry.identifier),
      profile: entry.profile,
      supported,
      disabled: entry.disabled,
      maxLength,
      stories: isSupportedSocialChannel(entry.identifier) && Boolean(SOCIAL_CHANNEL_SPECS[entry.identifier].stories),
    };
  }));
  return { channels };
}

/** The social network's own login page for adding a channel to the user's Postiz workspace. */
export async function channelConnectUrl(ownerOpenId: string, identifier: string, deps: SocialDeps = {}) {
  if (!(CONNECTABLE_SOCIAL_CHANNELS as string[]).includes(identifier)) throw new SocialError("bad_request", "Ekki er hægt að bæta þessari rás við héðan.");
  enforceSocialRateLimit("addChannel", ownerOpenId, deps.now?.());
  const { connection, client } = await connectedClient(ownerOpenId, deps);
  const url = await guarded(connection.id, () => client.connectUrl(identifier));
  integrationsCache.delete(connection.id);
  return { url };
}

// ---- Sharing -----------------------------------------------------------------------------

const assetIdSchema = z.string().min(1).max(80).regex(/^[A-Za-z0-9_-]+$/);

export const shareInputSchema = z.object({
  projectId: z.number().int().positive(),
  idempotencyKey: z.string().uuid(),
  source: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("visual"), assetId: assetIdSchema }),
    z.object({ kind: z.literal("campaign"), campaignId: z.number().int().positive() }),
  ]),
  channelIds: z.array(z.string().min(1).max(200)).min(1, "Veldu að minnsta kosti eina rás.").max(MAX_SHARE_CHANNELS, `Veldu í mesta lagi ${MAX_SHARE_CHANNELS} rásir.`),
  content: z.string().max(MAX_SHARE_TEXT, `Textinn má vera í mesta lagi ${MAX_SHARE_TEXT} stafir.`),
  instagramType: z.enum(["post", "story"]).default("post"),
  mode: z.enum(SHARE_MODES),
  scheduledAt: z.string().datetime({ offset: true }).optional(),
});
export type ShareInput = z.infer<typeof shareInputSchema>;

/** Validates the schedule window; returns the publish date Postiz receives. */
export function resolveShareDate(mode: ShareMode, scheduledAt: string | undefined, now: number) {
  if (mode !== "schedule") return { date: new Date(now), scheduledAt: null };
  if (!scheduledAt) throw new SocialError("bad_request", "Veldu dagsetningu og tíma fyrir færsluna.");
  const at = new Date(scheduledAt);
  if (Number.isNaN(at.getTime())) throw new SocialError("bad_request", "Tímasetningin er ógild.");
  if (at.getTime() - now < SCHEDULE_MIN_LEAD_MS) throw new SocialError("bad_request", "Tímasettu færsluna að minnsta kosti 5 mínútum fram í tímann.");
  if (at.getTime() - now > SCHEDULE_MAX_LEAD_MS) throw new SocialError("bad_request", "Ekki er hægt að tímasetja meira en ár fram í tímann.");
  return { date: at, scheduledAt: at };
}

/** Image variant each channel needs: campaigns render their own format, Visual Kit images are cropped. */
export function imageTargetFor(source: ShareInput["source"], identifier: SupportedSocialChannel, instagramType: InstagramPostType): { key: string; formatId: string | null; target: ShareImageTarget } {
  if (source.kind === "campaign") {
    const formatId = socialFormatFor(identifier, instagramType);
    return { key: `format:${formatId}`, formatId, target: "default" };
  }
  const instagram = identifier === "instagram" || identifier === "instagram-standalone";
  const target: ShareImageTarget = instagram ? (instagramType === "story" ? "story" : "instagram-post") : "default";
  return { key: `crop:${target}`, formatId: null, target };
}

/** Postiz request body for one share (one post per channel, grouped by the share id). */
export function buildPostBody(input: {
  mode: ShareMode;
  date: Date;
  group: string;
  content: string;
  instagramType: InstagramPostType;
  channels: { id: string; identifier: SupportedSocialChannel; image: { id: string; path: string } }[];
}) {
  return {
    type: input.mode === "draft" ? "draft" : input.mode === "now" ? "now" : "schedule",
    date: input.date.toISOString(),
    shortLink: false,
    tags: [],
    posts: input.channels.map(channel => ({
      integration: { id: channel.id },
      value: [{ content: captionApplies(channel.identifier, input.instagramType) ? input.content : "", image: [{ id: channel.image.id, path: channel.image.path }] }],
      group: input.group,
      settings: postizSettingsFor(channel.identifier, { instagramType: input.instagramType }),
    })),
  };
}

type ResolvedSource = { record: store.ShareSource; render: (target: ReturnType<typeof imageTargetFor>) => Promise<PreparedImage> };

async function resolveSource(ownerOpenId: string, input: ShareInput, deps: SocialDeps): Promise<ResolvedSource> {
  const load = deps.loadImage ?? ((key: string) => loadStoredImage(key));
  if (input.source.kind === "visual") {
    const asset = await findVisualAsset({ ownerOpenId, projectId: input.projectId, assetId: input.source.assetId });
    const src = asset && !asset.archived ? safeStorageSrc(asset.src) : undefined;
    if (!asset || !src) throw new SocialError("not_found", "Myndin fannst ekki í Visual Kit verkefnisins.");
    const key = src.slice("/manus-storage/".length);
    let original: Promise<Buffer> | null = null;
    return {
      record: { kind: "visual", assetId: asset.id, label: asset.label },
      render: async target => prepareShareImage(await (original ??= load(key)), target.target),
    };
  }
  const campaignId = input.source.campaignId;
  let loaded: Awaited<ReturnType<typeof getCampaign>>;
  try {
    loaded = await getCampaign(ownerOpenId, campaignId);
  } catch (error) {
    if (error instanceof CampaignNotFoundError) throw new SocialError("not_found", error.message);
    throw error;
  }
  if (loaded.campaign.projectId !== input.projectId) throw new SocialError("not_found", "Herferðin fannst ekki.");
  if (!loaded.campaign.copy) throw new SocialError("bad_request", "Búðu til eða skrifaðu texta herferðarinnar áður en þú deilir henni.");
  const campaign = loaded.campaign;
  return {
    record: { kind: "campaign", campaignId, label: campaign.name.slice(0, 120) },
    render: async target => {
      const rendered = await renderCampaignFormat(campaign, target.formatId ?? "meta-feed");
      return prepareShareImage(rendered.buffer, "default");
    },
  };
}

function overallStatus(channels: store.ShareChannel[]): store.ShareStatus {
  if (channels.length === 0) return "failed";
  if (channels.every(channel => channel.state === "cancelled")) return "cancelled";
  const failed = channels.filter(channel => channel.state === "error" || channel.state === "failed").length;
  if (failed === channels.length) return "failed";
  return failed > 0 ? "partial" : "sent";
}

export async function shareToSocial(ownerOpenId: string, input: ShareInput, deps: SocialDeps = {}) {
  const now = deps.now?.() ?? Date.now();
  // Validation that needs no network or database happens before the rate limit is charged.
  const { date, scheduledAt } = resolveShareDate(input.mode, input.scheduledAt, now);
  const content = input.content.trim();
  const channelIds = Array.from(new Set(input.channelIds));
  const db = await getDb();
  if (!db) throw new SocialError("unavailable", "Gagnagrunnurinn svarar ekki. Reyndu aftur.");
  await requireProjectAccess(db, ownerOpenId, input.projectId, "editor").catch(() => {
    throw new SocialError("not_found", "Verkefnið fannst ekki eða þú hefur ekki heimild til að deila efni þess.");
  });
  if (sharesInFlight.has(ownerOpenId)) throw new SocialError("rate_limited", "Fyrri færsla er enn í sendingu. Bíddu andartak.");
  sharesInFlight.add(ownerOpenId);
  try {
    const { connection, client } = await connectedClient(ownerOpenId, deps);
    const source = await resolveSource(ownerOpenId, input, deps);
    const list = await integrationsFor(connection.id, client, false, now);
    const chosen = channelIds.map(id => list.find(entry => entry.id === id));
    if (chosen.some(entry => !entry)) throw new SocialError("bad_request", "Rás fannst ekki lengur í Postiz. Uppfærðu rásalistann.");
    const selected = chosen as NonNullable<(typeof chosen)[number]>[];
    const unsupported = selected.find(entry => entry.disabled || !isSupportedSocialChannel(entry.identifier));
    if (unsupported) throw new SocialError("bad_request", `${socialChannelLabel(unsupported.identifier)} er ekki studd fyrir myndfærslur úr Amplify.`);
    const identifiers = selected.map(entry => entry.identifier as SupportedSocialChannel);
    const needsCaption = identifiers.some(identifier => captionApplies(identifier, input.instagramType));
    if (needsCaption && !content && input.mode !== "draft") throw new SocialError("bad_request", "Skrifaðu texta færslunnar.");
    const limits: Record<string, number> = {};
    await Promise.all(selected.map(async entry => {
      const reported = await reportedMaxLength(connection.id, client, entry.id, now);
      if (reported) limits[entry.identifier] = Math.min(limits[entry.identifier] ?? Infinity, reported);
    }));
    const problems = captionProblems(content, identifiers, input.instagramType, limits);
    if (problems.length) throw new SocialError("bad_request", problems.map(problem => problem.message).join(" "));

    // Rate limit only real attempts; the idempotency key makes retries of the same attempt free.
    const claim = await store.claimShare({ ownerOpenId, idempotencyKey: input.idempotencyKey, projectId: input.projectId, connectionId: connection.id, source: source.record, instagramType: input.instagramType, mode: input.mode, scheduledAt, content });
    if (!claim.created) return claim.share;
    try {
      enforceSocialRateLimit("share", ownerOpenId, now);
    } catch (error) {
      await store.updateShare(claim.share.id, { status: "failed", error: error instanceof Error ? error.message : "Of margar færslur." });
      throw error;
    }

    const share = claim.share;
    const channels: store.ShareChannel[] = selected.map(entry => {
      const target = imageTargetFor(input.source, entry.identifier as SupportedSocialChannel, input.instagramType);
      return { integrationId: entry.id, identifier: entry.identifier, name: entry.name || socialChannelLabel(entry.identifier), formatId: target.formatId, postId: null, state: "failed" as ShareChannelState, releaseUrl: null, error: null };
    });
    try {
      const uploads = new Map<string, Promise<{ id: string; path: string }>>();
      const uploadFor = (identifier: SupportedSocialChannel) => {
        const target = imageTargetFor(input.source, identifier, input.instagramType);
        let pending = uploads.get(target.key);
        if (!pending) {
          pending = (async () => {
            const prepared = await source.render(target);
            const cached = await store.findUploadedMedia(connection.id, prepared.hash);
            if (cached) return { id: cached.mediaId, path: cached.path };
            const uploaded = await guarded(connection.id, () => client.uploadImage(prepared.buffer, `amplify-${share.publicId.slice(0, 8)}-${target.key.replace(/[^a-z0-9-]/gi, "-")}.jpg`));
            await store.rememberUploadedMedia({ connectionId: connection.id, contentHash: prepared.hash, mediaId: uploaded.id, path: uploaded.path });
            return uploaded;
          })();
          uploads.set(target.key, pending);
        }
        return pending;
      };
      const images = await Promise.all(identifiers.map(identifier => uploadFor(identifier)));
      const body = buildPostBody({
        mode: input.mode,
        date,
        group: share.publicId,
        content,
        instagramType: input.instagramType,
        channels: selected.map((entry, index) => ({ id: entry.id, identifier: identifiers[index], image: images[index] })),
      });
      const created = await guarded(connection.id, () => client.createPost(body));
      for (const channel of channels) {
        const match = created.find(result => result.integration === channel.integrationId);
        channel.postId = match?.postId ?? null;
        channel.state = match ? (input.mode === "draft" ? "draft" : "queued") : "failed";
        channel.error = match ? null : "Postiz staðfesti ekki færsluna fyrir þessa rás.";
      }
      const updated = await store.updateShare(share.id, { status: overallStatus(channels), channels, error: null });
      await recordAuditEvent({
        projectId: input.projectId,
        actorOpenId: ownerOpenId,
        eventType: "project.social_shared",
        entityType: "social_share",
        entityId: share.publicId,
        metadata: { mode: input.mode, source: source.record.kind, channels: identifiers, instagramType: input.instagramType },
      }).catch(error => console.warn("[Social] Audit failed", error instanceof Error ? error.message : error));
      return updated ?? share;
    } catch (error) {
      const message = postizMessage(error, "Ekki tókst að senda færsluna. Reyndu aftur.");
      for (const channel of channels) {
        channel.state = "failed";
        channel.error = null;
      }
      const updated = await store.updateShare(share.id, { status: "failed", channels, error: message });
      if (error instanceof SocialError && error.kind === "not_connected") throw error;
      return updated ?? { ...share, status: "failed" as const, error: message };
    }
  } finally {
    sharesInFlight.delete(ownerOpenId);
  }
}

export async function listProjectShares(ownerOpenId: string, projectId: number) {
  const db = await getDb();
  if (!db) throw new SocialError("unavailable", "Gagnagrunnurinn svarar ekki. Reyndu aftur.");
  await requireProjectAccess(db, ownerOpenId, projectId, "viewer").catch(() => {
    throw new SocialError("not_found", "Verkefnið fannst ekki eða þú hefur ekki aðgang að því.");
  });
  await store.expireStuckShares(ownerOpenId);
  return store.listShares(ownerOpenId, projectId);
}

const POSTIZ_STATES: Record<string, ShareChannelState> = { QUEUE: "queued", PUBLISHED: "published", ERROR: "error", DRAFT: "draft" };

function safeReleaseUrl(value: string | null | undefined) {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password ? url.toString().slice(0, 2000) : null;
  } catch {
    return null;
  }
}

/** Pulls delivery state from Postiz for one share (queued → published / error). */
export async function refreshShare(ownerOpenId: string, shareId: number, deps: SocialDeps = {}) {
  const now = deps.now?.() ?? Date.now();
  enforceSocialRateLimit("refresh", ownerOpenId, now);
  const share = await store.getShare(ownerOpenId, shareId);
  if (!share) throw new SocialError("not_found", "Færslan fannst ekki.");
  if (share.status === "sending" || share.status === "cancelled" || !share.channels.some(channel => channel.postId)) return share;
  const { connection, client } = await connectedClient(ownerOpenId, deps);
  const base = new Date(share.scheduledAt ?? share.createdAt).getTime();
  const posts = await guarded(connection.id, () => client.listPosts(new Date(base - 2 * 86_400_000).toISOString(), new Date(base + 2 * 86_400_000).toISOString()));
  const byId = new Map(posts.map(post => [post.id, post]));
  const channels = share.channels.map(channel => {
    const post = channel.postId ? byId.get(channel.postId) : undefined;
    if (!post || channel.state === "cancelled") return channel;
    const state = POSTIZ_STATES[(post.state ?? "").toUpperCase()] ?? channel.state;
    if (post.error) console.warn("[Social] Channel delivery error", channel.identifier);
    return {
      ...channel,
      state,
      releaseUrl: safeReleaseUrl(post.releaseURL) ?? channel.releaseUrl,
      error: state === "error" ? `${socialChannelLabel(channel.identifier)} hafnaði færslunni. Sjá nánar í Postiz.` : null,
    };
  });
  return (await store.updateShare(share.id, { channels, status: overallStatus(channels) })) ?? share;
}

/** Withdraws a scheduled post or draft before it goes out (deletes the Postiz post group). */
export async function cancelShare(ownerOpenId: string, shareId: number, deps: SocialDeps = {}) {
  enforceSocialRateLimit("refresh", ownerOpenId, deps.now?.());
  const share = await store.getShare(ownerOpenId, shareId);
  if (!share) throw new SocialError("not_found", "Færslan fannst ekki.");
  if (share.mode === "now" || share.status === "cancelled" || share.status === "sending") throw new SocialError("bad_request", "Aðeins er hægt að hætta við tímasettar færslur og drög.");
  if (share.channels.some(channel => channel.state === "published")) throw new SocialError("bad_request", "Færslan er þegar birt á einhverri rás. Eyddu henni beint á miðlinum.");
  const { connection, client } = await connectedClient(ownerOpenId, deps);
  const postIds = Array.from(new Set(share.channels.map(channel => channel.postId).filter((id): id is string => Boolean(id))));
  for (const postId of postIds) await guarded(connection.id, () => client.deletePost(postId));
  const channels = share.channels.map(channel => ({ ...channel, state: "cancelled" as const, error: null }));
  return (await store.updateShare(share.id, { channels, status: "cancelled" })) ?? share;
}
