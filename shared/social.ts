/**
 * Phase 35 — sharing Visual Kit and marketing creatives to social media through Postiz.
 *
 * Shared by server and client: which Postiz channel types Amplify can post an image to,
 * the text limits we enforce before calling Postiz, and which marketing format suits
 * each channel. Everything else (tokens, uploads, posting) stays on the server.
 */

/** Postiz `identifier` values Amplify can post a single image + text to without extra choices. */
export const SUPPORTED_SOCIAL_CHANNELS = [
  "instagram",
  "instagram-standalone",
  "facebook",
  "linkedin",
  "linkedin-page",
  "x",
  "threads",
  "bluesky",
  "mastodon",
  "telegram",
] as const;

export type SupportedSocialChannel = (typeof SUPPORTED_SOCIAL_CHANNELS)[number];

/** Marketing formats a campaign can be rendered in for social media (see shared/marketing.ts). */
export type SocialFormatId = "meta-feed" | "meta-square" | "meta-story" | "x-post";

type ChannelSpec = {
  label: string;
  /** Conservative caption limit in Unicode code points (Postiz may report a tighter one). */
  maxLength: number;
  format: SocialFormatId;
  /** Instagram supports story posts (image only, no caption). */
  stories?: boolean;
  maxHashtags?: number;
};

export const SOCIAL_CHANNEL_SPECS: Record<SupportedSocialChannel, ChannelSpec> = {
  instagram: { label: "Instagram", maxLength: 2200, format: "meta-feed", stories: true, maxHashtags: 30 },
  "instagram-standalone": { label: "Instagram", maxLength: 2200, format: "meta-feed", stories: true, maxHashtags: 30 },
  facebook: { label: "Facebook", maxLength: 5000, format: "meta-feed" },
  linkedin: { label: "LinkedIn", maxLength: 3000, format: "meta-square" },
  "linkedin-page": { label: "LinkedIn síða", maxLength: 3000, format: "meta-square" },
  x: { label: "X", maxLength: 280, format: "x-post" },
  threads: { label: "Threads", maxLength: 500, format: "meta-feed" },
  bluesky: { label: "Bluesky", maxLength: 300, format: "meta-square" },
  mastodon: { label: "Mastodon", maxLength: 500, format: "meta-square" },
  telegram: { label: "Telegram", maxLength: 1024, format: "meta-square" },
};

/** Friendly names for channel types Amplify lists but cannot post to directly (yet). */
const OTHER_CHANNEL_LABELS: Record<string, string> = {
  youtube: "YouTube",
  tiktok: "TikTok",
  pinterest: "Pinterest",
  reddit: "Reddit",
  discord: "Discord",
  slack: "Slack",
  gmb: "Google Business",
  wordpress: "WordPress",
  medium: "Medium",
  dribbble: "Dribbble",
  lemmy: "Lemmy",
  warpcast: "Warpcast",
  nostr: "Nostr",
  vk: "VK",
};

/** Channel types offered under "Bæta við rás" (each opens that network's own login via Postiz). */
export const CONNECTABLE_SOCIAL_CHANNELS: SupportedSocialChannel[] = ["instagram-standalone", "facebook", "linkedin", "linkedin-page", "x", "threads", "bluesky"];

export function isSupportedSocialChannel(identifier: string): identifier is SupportedSocialChannel {
  return (SUPPORTED_SOCIAL_CHANNELS as readonly string[]).includes(identifier);
}

export function socialChannelLabel(identifier: string) {
  if (isSupportedSocialChannel(identifier)) return SOCIAL_CHANNEL_SPECS[identifier].label;
  return OTHER_CHANNEL_LABELS[identifier] ?? identifier.replace(/[^a-z0-9-]/gi, "").slice(0, 24);
}

export type InstagramPostType = "post" | "story";

/** The marketing format rendered for a channel; Instagram stories use the 9:16 format. */
export function socialFormatFor(identifier: SupportedSocialChannel, instagramType: InstagramPostType = "post"): SocialFormatId {
  const spec = SOCIAL_CHANNEL_SPECS[identifier];
  if (spec.stories && instagramType === "story") return "meta-story";
  return spec.format;
}

/** Length the way people count it (code points, so Icelandic letters and emoji count once). */
export function socialTextLength(text: string) {
  return Array.from(text).length;
}

export function countHashtags(text: string) {
  return (text.match(/(^|\s)#[\p{L}\p{N}_]+/gu) ?? []).length;
}

/** Instagram stories carry no caption, so the text limit does not apply to them. */
export function captionApplies(identifier: SupportedSocialChannel, instagramType: InstagramPostType) {
  return !(SOCIAL_CHANNEL_SPECS[identifier].stories && instagramType === "story");
}

export type CaptionProblem = { identifier: SupportedSocialChannel; message: string };

/**
 * Problems with the caption for the chosen channels. `limits` may carry tighter maxima
 * reported by Postiz for a specific connected channel (keyed by identifier).
 */
export function captionProblems(text: string, identifiers: SupportedSocialChannel[], instagramType: InstagramPostType, limits: Partial<Record<string, number>> = {}, lang: "is" | "en" = "is"): CaptionProblem[] {
  const problems: CaptionProblem[] = [];
  const length = socialTextLength(text);
  const seen = new Set<string>();
  for (const identifier of identifiers) {
    if (seen.has(identifier)) continue;
    seen.add(identifier);
    if (!captionApplies(identifier, instagramType)) continue;
    const spec = SOCIAL_CHANNEL_SPECS[identifier];
    const label = lang === "en" ? SOCIAL_CHANNEL_LABELS_EN[identifier] : spec.label;
    const reported = limits[identifier];
    const max = reported && reported > 0 ? Math.min(spec.maxLength, reported) : spec.maxLength;
    if (length > max) problems.push({ identifier, message: lang === "en" ? `${label} allows ${max} characters — the text is ${length}.` : `${spec.label} leyfir ${max} stafi — textinn er ${length}.` });
    if (spec.maxHashtags && countHashtags(text) > spec.maxHashtags) problems.push({ identifier, message: lang === "en" ? `${label} allows at most ${spec.maxHashtags} hashtags.` : `${spec.label} leyfir í mesta lagi ${spec.maxHashtags} myllumerki.` });
  }
  return problems;
}

/** Settings object Postiz requires for each channel type (`__type` plus required fields). */
export function postizSettingsFor(identifier: SupportedSocialChannel, options: { instagramType: InstagramPostType; link?: string }) {
  switch (identifier) {
    case "x":
      return { __type: "x", who_can_reply_post: "everyone" };
    case "instagram":
    case "instagram-standalone":
      return { __type: identifier, post_type: options.instagramType, is_trial_reel: false, collaborators: [] };
    case "facebook":
      return options.link ? { __type: "facebook", url: options.link } : { __type: "facebook" };
    case "linkedin":
    case "linkedin-page":
      return { __type: identifier, post_as_images_carousel: false };
    default:
      return { __type: identifier };
  }
}

export const SHARE_MODES = ["now", "schedule", "draft"] as const;
export type ShareMode = (typeof SHARE_MODES)[number];

export const SHARE_MODE_LABELS: Record<ShareMode, string> = {
  now: "Birta núna",
  schedule: "Tímasetja",
  draft: "Vista sem drög í Postiz",
};

export const SHARE_MODE_LABELS_EN: Record<ShareMode, string> = {
  now: "Post now",
  schedule: "Schedule",
  draft: "Save as draft in Postiz",
};

/** English channel labels ("LinkedIn Page" for "LinkedIn síða"); the Icelandic labels stay in SOCIAL_CHANNEL_SPECS. */
export const SOCIAL_CHANNEL_LABELS_EN: Record<SupportedSocialChannel, string> = {
  instagram: "Instagram",
  "instagram-standalone": "Instagram",
  facebook: "Facebook",
  linkedin: "LinkedIn",
  "linkedin-page": "LinkedIn Page",
  x: "X",
  threads: "Threads",
  bluesky: "Bluesky",
  mastodon: "Mastodon",
  telegram: "Telegram",
};

/** Scheduling window: at least five minutes ahead, at most a year. */
export const SCHEDULE_MIN_LEAD_MS = 5 * 60 * 1000;
export const SCHEDULE_MAX_LEAD_MS = 365 * 24 * 60 * 60 * 1000;

export const MAX_SHARE_CHANNELS = 10;
export const MAX_SHARE_TEXT = 3000;

/** Per-channel delivery states (Postiz QUEUE/PUBLISHED/ERROR/DRAFT plus our own). */
export type ShareChannelState = "queued" | "published" | "error" | "draft" | "cancelled" | "failed";

export const SHARE_CHANNEL_STATE_LABELS: Record<ShareChannelState, string> = {
  queued: "Í biðröð",
  published: "Birt",
  error: "Villa hjá miðli",
  draft: "Drög",
  cancelled: "Hætt við",
  failed: "Ekki sent",
};

export const SHARE_CHANNEL_STATE_LABELS_EN: Record<ShareChannelState, string> = {
  queued: "Queued",
  published: "Published",
  error: "Channel error",
  draft: "Draft",
  cancelled: "Cancelled",
  failed: "Not sent",
};

/** Return paths after connecting Postiz: same-site, absolute path, no protocol-relative tricks. */
export function safeReturnPath(value: unknown, fallback = "/") {
  if (typeof value !== "string") return fallback;
  const trimmed = value.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.startsWith("/\\")) return fallback;
  if (trimmed.length > 300 || !/^\/[A-Za-z0-9\-._~/?=&%]*$/.test(trimmed)) return fallback;
  return trimmed;
}
