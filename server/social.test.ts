import sharp from "sharp";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  SOCIAL_CHANNEL_SPECS,
  captionApplies,
  captionProblems,
  countHashtags,
  postizSettingsFor,
  safeReturnPath,
  socialChannelLabel,
  socialFormatFor,
  socialTextLength,
} from "../shared/social";
import { MARKETING_FORMATS } from "../shared/marketing";

/* ---- In-memory doubles for the database-backed modules ------------------------------- */

const mem = vi.hoisted(() => ({
  connection: null as null | { id: number; ownerOpenId: string; organizationId: string; organizationName: string; accountName: string | null; tokenCiphertext: string; authMethod: string; status: string; updatedAt: Date },
  shares: [] as any[],
  media: new Map<string, { mediaId: string; path: string }>(),
  invalidated: [] as number[],
  audits: [] as any[],
  asset: { id: "asset-hero", label: "Hetjumynd", src: "/manus-storage/visual-kit/hero.png", archived: false } as any,
}));

vi.mock("./db", () => ({
  getDb: async () => ({}),
  requireProjectAccess: async (_db: unknown, owner: string, projectId: number) => {
    if (owner !== "owner-1" || projectId !== 7) throw new Error("no access");
    return { project: { id: 7, publicSlug: null, publishedVersion: null }, role: "owner" };
  },
  findVisualAsset: async ({ assetId }: { assetId: string }) => (assetId === mem.asset.id ? mem.asset : null),
  recordAuditEvent: async (event: unknown) => {
    mem.audits.push(event);
  },
}));
vi.mock("./marketing/service", () => ({
  loadStoredImage: async () => Buffer.alloc(0),
  renderCampaignFormat: async () => ({ buffer: Buffer.alloc(0) }),
}));
vi.mock("./marketing/store", () => ({
  CampaignNotFoundError: class extends Error {},
  getCampaign: async () => {
    throw new Error("not used");
  },
}));
vi.mock("./social/store", () => {
  const record = (row: any) => ({ ...row, channels: [...row.channels] });
  return {
    getConnection: async () => mem.connection,
    saveConnection: async (input: any) => {
      mem.connection = { id: 1, status: "active", updatedAt: new Date(), ...input };
      return 1;
    },
    markConnectionInvalid: async (id: number) => {
      mem.invalidated.push(id);
      if (mem.connection) mem.connection.status = "invalid";
    },
    deleteConnection: async () => {
      mem.connection = null;
    },
    createOauthState: async () => undefined,
    consumeOauthState: async () => null,
    findOauthStateReturn: async () => null,
    findUploadedMedia: async (_id: number, hash: string) => mem.media.get(hash) ?? null,
    rememberUploadedMedia: async (input: any) => {
      mem.media.set(input.contentHash, { mediaId: input.mediaId, path: input.path });
    },
    claimShare: async (input: any) => {
      const existing = mem.shares.find(share => share.ownerOpenId === input.ownerOpenId && share.idempotencyKey === input.idempotencyKey);
      if (existing) return { created: false, share: record(existing) };
      const row = {
        id: mem.shares.length + 1,
        publicId: `00000000-0000-4000-8000-${String(mem.shares.length + 1).padStart(12, "0")}`,
        ownerOpenId: input.ownerOpenId,
        idempotencyKey: input.idempotencyKey,
        projectId: input.projectId,
        source: input.source,
        mode: input.mode,
        instagramType: input.instagramType,
        scheduledAt: input.scheduledAt ? input.scheduledAt.toISOString() : null,
        content: input.content,
        channels: [],
        status: "sending",
        error: null,
        createdAt: new Date(0).toISOString(),
        updatedAt: new Date(0).toISOString(),
      };
      mem.shares.push(row);
      return { created: true, share: record(row) };
    },
    updateShare: async (id: number, patch: any) => {
      const row = mem.shares.find(share => share.id === id);
      if (!row) return null;
      Object.assign(row, patch);
      return record(row);
    },
    getShare: async (_owner: string, id: number) => {
      const row = mem.shares.find(share => share.id === id);
      return row ? record(row) : null;
    },
    listShares: async () => mem.shares.map(record),
    expireStuckShares: async () => undefined,
  };
});

import { hashState, newOauthState, openToken, sameSecret, sealToken, TokenSealError } from "./social/crypto";
import { MAX_SHARE_IMAGE_BYTES, cropAspectFor, prepareShareImage } from "./social/media";
import { PostizClient, PostizError, authorizeUrlFor, exchangeCode, normalizeApiKey, postizConfig, postizEndpoints } from "./social/postiz";
import { POSTIZ_CALLBACK_PATH, callbackUriFor, isSameOriginStart, requestOrigin } from "./social/http";
import {
  SocialError,
  buildPostBody,
  cancelShare,
  completeOauth,
  connectWithApiKey,
  enforceSocialRateLimit,
  imageTargetFor,
  resetSocialState,
  resolveShareDate,
  shareToSocial,
} from "./social/service";

const SECRET = "test-secret-for-social-sealing-0123456789";
process.env.MANUS_JWT_SECRET = SECRET;

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

async function testImage(width: number, height: number) {
  return sharp({ create: { width, height, channels: 3, background: { r: 120, g: 160, b: 90 } } }).png().toBuffer();
}

/* ---- Shared rules -------------------------------------------------------------------- */

describe("social channel rules", () => {
  it("counts Icelandic letters and emoji as single characters", () => {
    expect(socialTextLength("Þórsmörk 🌋")).toBe(10);
    expect(captionProblems("æ".repeat(280), ["x"], "post")).toEqual([]);
    const over = captionProblems("æ".repeat(281), ["x"], "post");
    expect(over).toHaveLength(1);
    expect(over[0].message).toContain("280");
  });

  it("applies the tighter of Amplify's and Postiz's limit and checks Instagram hashtags", () => {
    expect(captionProblems("a".repeat(250), ["bluesky"], "post", { bluesky: 200 })[0].message).toContain("200");
    expect(captionProblems("a".repeat(250), ["bluesky"], "post", { bluesky: 9999 })).toEqual([]);
    const tags = Array.from({ length: 31 }, (_, index) => `#merki${index}`).join(" ");
    expect(countHashtags(tags)).toBe(31);
    expect(countHashtags("Verð#1 og #Ísland")).toBe(1);
    expect(captionProblems(tags, ["instagram"], "post").some(problem => problem.message.includes("myllumerki"))).toBe(true);
  });

  it("skips caption checks for Instagram stories and uses the 9:16 format", () => {
    expect(captionApplies("instagram", "story")).toBe(false);
    expect(captionApplies("facebook", "story")).toBe(true);
    expect(captionProblems("a".repeat(5000), ["instagram"], "story")).toEqual([]);
    expect(socialFormatFor("instagram-standalone", "story")).toBe("meta-story");
    expect(socialFormatFor("x")).toBe("x-post");
  });

  it("maps every supported channel to a real marketing format", () => {
    const formatIds = new Set(MARKETING_FORMATS.map(format => format.id));
    for (const identifier of Object.keys(SOCIAL_CHANNEL_SPECS) as (keyof typeof SOCIAL_CHANNEL_SPECS)[]) {
      expect(formatIds.has(socialFormatFor(identifier, "post"))).toBe(true);
      expect(postizSettingsFor(identifier, { instagramType: "post" }).__type).toBe(identifier);
    }
    expect(formatIds.has("meta-story")).toBe(true);
  });

  it("only accepts same-site return paths", () => {
    expect(safeReturnPath("/projects/7/smidja?tab=hönnun")).toBe("/");
    expect(safeReturnPath("/projects/7/smidja?tab=design")).toBe("/projects/7/smidja?tab=design");
    for (const bad of ["//evil.example", "/\\evil.example", "https://evil.example", "javascript:alert(1)", "/a b", 42, `/${"a".repeat(400)}`]) {
      expect(safeReturnPath(bad)).toBe("/");
    }
    expect(socialChannelLabel("<script>")).toBe("script");
  });
});

/* ---- Token sealing -------------------------------------------------------------------- */

describe("token sealing", () => {
  it("round-trips, is bound to the owner and rejects tampering", () => {
    const sealed = sealToken("pos_live_token_value", "owner-1", SECRET);
    expect(sealed.startsWith("v1.")).toBe(true);
    expect(sealed).not.toContain("pos_live_token_value");
    expect(openToken(sealed, "owner-1", SECRET)).toBe("pos_live_token_value");
    expect(() => openToken(sealed, "owner-2", SECRET)).toThrow(TokenSealError);
    expect(() => openToken(sealed, "owner-1", `${SECRET}-other`)).toThrow(TokenSealError);
    const tampered = `${sealed.slice(0, -2)}${sealed.endsWith("A") ? "B" : "A"}A`;
    expect(() => openToken(tampered, "owner-1", SECRET)).toThrow(TokenSealError);
    expect(() => sealToken("x", "owner-1", "short")).toThrow(TokenSealError);
  });

  it("uses random states compared in constant time, storing only hashes", () => {
    const state = newOauthState();
    expect(state).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(newOauthState()).not.toBe(state);
    expect(hashState(state)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashState(state)).not.toContain(state);
    expect(sameSecret(state, state)).toBe(true);
    expect(sameSecret(state, `${state}x`)).toBe(false);
  });
});

/* ---- Postiz client --------------------------------------------------------------------- */

describe("Postiz configuration and client", () => {
  it("defaults to Postiz Cloud, refuses insecure endpoints, and needs an OAuth app for consent", () => {
    expect(postizEndpoints({} as NodeJS.ProcessEnv)).toEqual({ apiBase: "https://api.postiz.com/public/v1", appUrl: "https://platform.postiz.com" });
    expect(postizEndpoints({ POSTIZ_API_URL: "http://10.0.0.5/api", NODE_ENV: "production" } as NodeJS.ProcessEnv)).toBeNull();
    expect(postizEndpoints({ POSTIZ_API_URL: "https://user:pw@postiz.example/api" } as NodeJS.ProcessEnv)).toBeNull();
    expect(postizConfig({} as NodeJS.ProcessEnv)).toBeNull();
    const config = postizConfig({ POSTIZ_CLIENT_ID: "client", POSTIZ_CLIENT_SECRET: "secret" } as NodeJS.ProcessEnv);
    expect(config?.redirectUri).toBe("https://smidur-ontgpr4b.manus.space/api/social/postiz/callback");
    const url = new URL(authorizeUrlFor(config!, "state-123"));
    expect(url.searchParams.get("client_id")).toBe("client");
    expect(url.searchParams.get("state")).toBe("state-123");
    expect(url.toString()).not.toContain("secret");
  });

  it("validates pasted API keys", () => {
    expect(normalizeApiKey("  abcdefghijklmnop1234  ")).toBe("abcdefghijklmnop1234");
    expect(normalizeApiKey("short")).toBeNull();
    expect(normalizeApiKey("has space inside the key 123")).toBeNull();
  });

  it("sends the raw key, refuses redirects and maps errors to safe messages", async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const fetchImpl = async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      if (url.endsWith("/me")) return json(200, { organization: { id: "org-1", name: "Haf Afl" }, user: { name: "Anna" } });
      return json(401, { message: "Invalid API key sk-should-not-leak" });
    };
    const client = new PostizClient({ apiBase: "https://api.postiz.test/public/v1", appUrl: "https://postiz.test" }, "key-123", fetchImpl);
    await expect(client.me()).resolves.toEqual({ organizationId: "org-1", organizationName: "Haf Afl", userName: "Anna" });
    expect((calls[0].init?.headers as Record<string, string>).Authorization).toBe("key-123");
    expect(calls[0].init?.redirect).toBe("error");
    const failure = await client.integrations().catch(error => error);
    expect(failure).toBeInstanceOf(PostizError);
    expect(failure.code).toBe("unauthorized");
    expect(failure.message).not.toContain("sk-should-not-leak");
  });

  it("rejects malformed responses and unsafe channel connect URLs", async () => {
    const client = new PostizClient({ apiBase: "https://api.postiz.test/public/v1", appUrl: "https://postiz.test" }, "key", async url =>
      url.includes("/social/") ? json(200, { url: "http://insecure.example/oauth" }) : json(200, [{ unexpected: true }]));
    await expect(client.integrations()).rejects.toMatchObject({ code: "unavailable" });
    await expect(client.connectUrl("x")).rejects.toMatchObject({ code: "unavailable" });
  });
});

/* ---- Images ---------------------------------------------------------------------------- */

describe("share images", () => {
  it("crops to what Instagram accepts", () => {
    expect(cropAspectFor(1000, 2000, "instagram-post")).toBe(0.8);
    expect(cropAspectFor(3000, 1000, "instagram-post")).toBe(1.91);
    expect(cropAspectFor(1080, 1350, "instagram-post")).toBeNull();
    expect(cropAspectFor(1080, 1920, "story")).toBeNull();
    expect(cropAspectFor(1600, 900, "story")).toBeCloseTo(9 / 16);
    expect(cropAspectFor(1600, 900, "default")).toBeNull();
  });

  it("produces bounded JPEGs with a stable content hash", async () => {
    const source = await testImage(1600, 900);
    const story = await prepareShareImage(source, "story");
    expect(story.width / story.height).toBeCloseTo(9 / 16, 2);
    expect(story.buffer.length).toBeLessThanOrEqual(MAX_SHARE_IMAGE_BYTES);
    expect((await sharp(story.buffer).metadata()).format).toBe("jpeg");
    const again = await prepareShareImage(source, "story");
    expect(again.hash).toBe(story.hash);
    const feed = await prepareShareImage(await testImage(3000, 3000), "default");
    expect(Math.max(feed.width, feed.height)).toBeLessThanOrEqual(2048);
  });
});

/* ---- Service ----------------------------------------------------------------------------- */

describe("share planning", () => {
  it("validates the schedule window", () => {
    const now = Date.parse("2026-10-08T12:00:00Z");
    expect(resolveShareDate("now", undefined, now).scheduledAt).toBeNull();
    expect(() => resolveShareDate("schedule", undefined, now)).toThrow(SocialError);
    expect(() => resolveShareDate("schedule", "2026-10-08T12:02:00Z", now)).toThrow(/5 mínútum/);
    expect(() => resolveShareDate("schedule", "2027-12-01T12:00:00Z", now)).toThrow(/ár/);
    expect(resolveShareDate("schedule", "2026-10-09T09:30:00+00:00", now).date.toISOString()).toBe("2026-10-09T09:30:00.000Z");
  });

  it("chooses one image variant per channel need and builds a grouped Postiz body", () => {
    const visual = { kind: "visual" as const, assetId: "asset-hero" };
    expect(imageTargetFor(visual, "instagram", "story").key).toBe("crop:story");
    expect(imageTargetFor(visual, "facebook", "post").key).toBe(imageTargetFor(visual, "linkedin", "post").key);
    expect(imageTargetFor({ kind: "campaign", campaignId: 3 }, "x", "post")).toMatchObject({ formatId: "x-post" });
    const body = buildPostBody({
      mode: "schedule",
      date: new Date("2026-10-09T09:30:00Z"),
      group: "group-1",
      content: "Halló heimur",
      instagramType: "story",
      channels: [
        { id: "ig", identifier: "instagram", image: { id: "m1", path: "https://uploads.postiz.test/1.jpg" } },
        { id: "fb", identifier: "facebook", image: { id: "m2", path: "https://uploads.postiz.test/2.jpg" } },
      ],
    });
    expect(body.type).toBe("schedule");
    expect(body.posts.every(post => post.group === "group-1")).toBe(true);
    expect(body.posts[0].value[0].content).toBe("");
    expect(body.posts[0].settings).toMatchObject({ __type: "instagram", post_type: "story" });
    expect(body.posts[1].value[0].content).toBe("Halló heimur");
  });

  it("rate-limits per user and window", () => {
    resetSocialState();
    const now = 1_000_000;
    for (let index = 0; index < 5; index += 1) enforceSocialRateLimit("apiKey", "u1", now);
    expect(() => enforceSocialRateLimit("apiKey", "u1", now)).toThrow(SocialError);
    expect(() => enforceSocialRateLimit("apiKey", "u2", now)).not.toThrow();
    expect(() => enforceSocialRateLimit("apiKey", "u1", now + 10 * 60_000)).not.toThrow();
  });
});

describe("OAuth callback", () => {
  it("rejects callbacks whose state does not match the browser cookie", async () => {
    await expect(completeOauth({ state: "abc", cookieState: "abd", code: "code", error: null, sessionOpenId: "owner-1" })).resolves.toEqual({ returnPath: "/", outcome: "villa" });
    await expect(completeOauth({ state: "abc", cookieState: undefined, code: "code", error: null, sessionOpenId: "owner-1" })).resolves.toMatchObject({ outcome: "villa" });
    // Matching cookie but unknown (or reused) state.
    await expect(completeOauth({ state: "abc", cookieState: "abc", code: "code", error: null, sessionOpenId: "owner-1" })).resolves.toMatchObject({ outcome: "villa" });
  });
});

type PostizCall = { method: string; url: string; body?: unknown };

function fakePostiz(options: { failPost?: number } = {}) {
  const calls: PostizCall[] = [];
  let uploads = 0;
  const fetchImpl = async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    calls.push({ method, url, body });
    const path = new URL(url).pathname.replace("/public/v1", "");
    if (path === "/me") return json(200, { organization: { id: "org-1", name: "Haf Afl" } });
    if (path === "/integrations") {
      return json(200, [
        { id: "ig-1", name: "hafafl", identifier: "instagram-standalone", disabled: false },
        { id: "fb-1", name: "Haf Afl", identifier: "facebook", disabled: false },
        { id: "li-1", name: "Haf Afl ehf.", identifier: "linkedin-page", disabled: false },
        { id: "yt-1", name: "Haf Afl TV", identifier: "youtube", disabled: false },
      ]);
    }
    if (path.startsWith("/integration-settings/")) return json(200, { output: { maxLength: path.endsWith("fb-1") ? 4000 : null } });
    if (path === "/upload") {
      uploads += 1;
      return json(200, { id: `media-${uploads}`, path: `https://uploads.postiz.test/${uploads}.jpg` });
    }
    if (path === "/posts" && method === "POST") {
      if (options.failPost) return json(options.failPost, { message: "internal detail" });
      return json(200, body.posts.map((post: any, index: number) => ({ postId: `post-${index + 1}`, integration: post.integration.id })));
    }
    if (path.startsWith("/posts/") && method === "DELETE") return json(200, {});
    return json(404, {});
  };
  return { calls, fetchImpl, uploadCount: () => uploads };
}

const endpoints = () => ({ apiBase: "https://api.postiz.test/public/v1", appUrl: "https://postiz.test" });

describe("sharing flow", () => {
  beforeEach(() => {
    resetSocialState();
    mem.connection = null;
    mem.shares = [];
    mem.media.clear();
    mem.invalidated = [];
    mem.audits = [];
  });

  async function connect(fake: ReturnType<typeof fakePostiz>) {
    await connectWithApiKey("owner-1", "  pk_live_abcdefghijklmnopqrstuvwxyz  ", { endpoints, fetchImpl: fake.fetchImpl });
    expect(mem.connection?.tokenCiphertext).not.toContain("pk_live");
    expect(mem.connection?.authMethod).toBe("api_key");
  }

  const input = (overrides: Record<string, unknown> = {}) => ({
    projectId: 7,
    idempotencyKey: "4a1f6d1e-0d55-4a3b-9b65-6b1f1b6f0c01",
    source: { kind: "visual" as const, assetId: "asset-hero" },
    channelIds: ["ig-1", "fb-1", "li-1"],
    content: "Ný heimasíða Haf Afl er komin í loftið.",
    instagramType: "post" as const,
    mode: "now" as const,
    ...overrides,
  });

  it("uploads each image variant once, posts one group and replays idempotently", async () => {
    const fake = fakePostiz();
    await connect(fake);
    const loadImage = vi.fn(async () => testImage(1000, 2000));
    const deps = { endpoints, fetchImpl: fake.fetchImpl, loadImage };
    const share = await shareToSocial("owner-1", input(), deps);
    expect(share.status).toBe("sent");
    expect(share.channels.map(channel => channel.state)).toEqual(["queued", "queued", "queued"]);
    // Instagram gets its own crop variant; Facebook and LinkedIn share the default one.
    expect(fake.uploadCount()).toBe(2);
    expect(loadImage).toHaveBeenCalledTimes(1);
    const post = fake.calls.find(call => call.method === "POST" && call.url.endsWith("/posts"));
    expect(post?.body).toMatchObject({ type: "now" });
    expect(new Set((post?.body as any).posts.map((entry: any) => entry.group)).size).toBe(1);
    expect(mem.audits).toHaveLength(1);

    const replay = await shareToSocial("owner-1", input(), deps);
    expect(replay.id).toBe(share.id);
    expect(fake.calls.filter(call => call.method === "POST" && call.url.endsWith("/posts"))).toHaveLength(1);
  });

  it("reuses uploaded media for identical images across shares", async () => {
    const fake = fakePostiz();
    await connect(fake);
    const deps = { endpoints, fetchImpl: fake.fetchImpl, loadImage: async () => testImage(1200, 1200) };
    await shareToSocial("owner-1", input({ channelIds: ["fb-1"] }), deps);
    await shareToSocial("owner-1", input({ channelIds: ["fb-1"], idempotencyKey: "4a1f6d1e-0d55-4a3b-9b65-6b1f1b6f0c02" }), deps);
    expect(fake.uploadCount()).toBe(1);
  });

  it("refuses unsupported channels, over-long captions and other users' projects before posting", async () => {
    const fake = fakePostiz();
    await connect(fake);
    const deps = { endpoints, fetchImpl: fake.fetchImpl, loadImage: async () => testImage(800, 800) };
    await expect(shareToSocial("owner-1", input({ channelIds: ["yt-1"] }), deps)).rejects.toThrow(/YouTube/);
    await expect(shareToSocial("owner-1", input({ channelIds: ["fb-1"], content: "a".repeat(4001) }), deps)).rejects.toThrow(/4000/);
    await expect(shareToSocial("owner-1", input({ channelIds: ["gone"] }), deps)).rejects.toThrow(/fannst ekki/);
    await expect(shareToSocial("owner-1", input({ projectId: 8 }), deps)).rejects.toMatchObject({ kind: "not_found" });
    await expect(shareToSocial("owner-1", input({ source: { kind: "visual", assetId: "missing" } }), deps)).rejects.toMatchObject({ kind: "not_found" });
    expect(mem.shares).toHaveLength(0);
    expect(fake.calls.some(call => call.method === "POST" && call.url.endsWith("/posts"))).toBe(false);
  });

  it("records a failed share with a safe message when Postiz rejects the post", async () => {
    const fake = fakePostiz({ failPost: 500 });
    await connect(fake);
    const share = await shareToSocial("owner-1", input({ channelIds: ["fb-1"] }), { endpoints, fetchImpl: fake.fetchImpl, loadImage: async () => testImage(800, 800) });
    expect(share.status).toBe("failed");
    expect(share.error).not.toContain("internal detail");
    expect(share.channels[0].state).toBe("failed");
  });

  it("marks the connection invalid when Postiz rejects the token", async () => {
    const fake = fakePostiz({ failPost: 401 });
    await connect(fake);
    await expect(shareToSocial("owner-1", input({ channelIds: ["fb-1"] }), { endpoints, fetchImpl: fake.fetchImpl, loadImage: async () => testImage(800, 800) })).rejects.toMatchObject({ kind: "not_connected" });
    expect(mem.invalidated).toEqual([1]);
    expect(mem.shares[0].status).toBe("failed");
  });

  it("cancels scheduled posts but never immediate ones", async () => {
    const fake = fakePostiz();
    await connect(fake);
    const deps = { endpoints, fetchImpl: fake.fetchImpl, loadImage: async () => testImage(800, 800), now: () => Date.parse("2026-10-08T12:00:00Z") };
    const scheduled = await shareToSocial("owner-1", input({ channelIds: ["fb-1"], mode: "schedule", scheduledAt: "2026-10-09T09:30:00Z" }), deps);
    expect(scheduled.scheduledAt).toBe("2026-10-09T09:30:00.000Z");
    const cancelled = await cancelShare("owner-1", scheduled.id, deps);
    expect(cancelled.status).toBe("cancelled");
    expect(fake.calls.some(call => call.method === "DELETE" && call.url.endsWith("/posts/post-1"))).toBe(true);
    const immediate = await shareToSocial("owner-1", input({ channelIds: ["fb-1"], idempotencyKey: "4a1f6d1e-0d55-4a3b-9b65-6b1f1b6f0c03" }), deps);
    await expect(cancelShare("owner-1", immediate.id, deps)).rejects.toThrow(SocialError);
  });
});

/* ---- Review fixes: OAuth redirect, callback host, CSRF and log hygiene ------------------ */

function fakeRequest(headers: Record<string, string>, protocol = "https") {
  const lower = Object.fromEntries(Object.entries(headers).map(([key, value]) => [key.toLowerCase(), value]));
  return { protocol, get: (name: string) => lower[name.toLowerCase()] };
}

describe("Postiz OAuth hardening", () => {
  const oauthEnv = { POSTIZ_CLIENT_ID: "client", POSTIZ_CLIENT_SECRET: "secret" } as NodeJS.ProcessEnv;

  it("sends the same redirect_uri in the authorization request and the token exchange", async () => {
    const config = postizConfig(oauthEnv)!;
    const redirect = "https://amplify.is/api/social/postiz/callback";
    expect(new URL(authorizeUrlFor(config, "s-1", redirect)).searchParams.get("redirect_uri")).toBe(redirect);
    expect(new URL(authorizeUrlFor(config, "s-1")).searchParams.get("redirect_uri")).toBe(config.redirectUri);
    let sent: Record<string, unknown> = {};
    const fetchImpl = async (_url: string, init?: RequestInit) => {
      sent = JSON.parse(String(init?.body));
      return json(200, { access_token: "tok-12345678", id: "org-1" });
    };
    await expect(exchangeCode(config, "code-1", fetchImpl, redirect)).resolves.toEqual({ accessToken: "tok-12345678", organizationId: "org-1" });
    expect(sent).toMatchObject({ grant_type: "authorization_code", code: "code-1", redirect_uri: redirect });
  });

  it("only lets trusted hosts receive the callback, so host-only cookies come back", () => {
    const config = postizConfig(oauthEnv)!;
    const prod = { NODE_ENV: "production" } as NodeJS.ProcessEnv;
    expect(callbackUriFor(config, "https://amplify.is", prod)).toBe(`https://amplify.is${POSTIZ_CALLBACK_PATH}`);
    expect(callbackUriFor(config, "https://smidur-ontgpr4b.manus.space", prod)).toBe(`https://smidur-ontgpr4b.manus.space${POSTIZ_CALLBACK_PATH}`);
    expect(callbackUriFor(config, "https://evil.example", prod)).toBeNull();
    expect(callbackUriFor(config, null, prod)).toBeNull();
    const preview = "https://8328-abc123-def456.us4.manus.computer";
    expect(callbackUriFor(config, preview, prod)).toBeNull();
    expect(callbackUriFor(config, preview, { NODE_ENV: "development" } as NodeJS.ProcessEnv)).toBe(`${preview}${POSTIZ_CALLBACK_PATH}`);
    // A pinned callback is used only for flows that started on that same host.
    const pinnedEnv = { ...oauthEnv, POSTIZ_REDIRECT_URI: "https://amplify.is/api/social/postiz/callback", NODE_ENV: "production" } as NodeJS.ProcessEnv;
    const pinned = postizConfig(pinnedEnv)!;
    expect(callbackUriFor(pinned, "https://amplify.is", pinnedEnv)).toBe("https://amplify.is/api/social/postiz/callback");
    expect(callbackUriFor(pinned, "https://www.amplify.is", pinnedEnv)).toBeNull();
  });

  it("derives the public origin from the proxy host", () => {
    expect(requestOrigin(fakeRequest({ host: "internal:3000", "x-forwarded-host": "amplify.is" }))).toBe("https://amplify.is");
    expect(requestOrigin(fakeRequest({ host: "localhost:3000" }, "http"))).toBe("http://localhost:3000");
    expect(requestOrigin(fakeRequest({}))).toBeNull();
  });

  it("refuses consent starts that are not provably same-origin", () => {
    const origin = "https://amplify.is";
    expect(isSameOriginStart(fakeRequest({ "sec-fetch-site": "same-origin" }), origin)).toBe(true);
    expect(isSameOriginStart(fakeRequest({ "sec-fetch-site": "none" }), origin)).toBe(true);
    expect(isSameOriginStart(fakeRequest({ "sec-fetch-site": "cross-site" }), origin)).toBe(false);
    expect(isSameOriginStart(fakeRequest({ "sec-fetch-site": "same-site" }), origin)).toBe(false);
    // Without Fetch Metadata the Referer must be this exact origin.
    expect(isSameOriginStart(fakeRequest({ referer: "https://amplify.is/projects/1/smidja" }), origin)).toBe(true);
    expect(isSameOriginStart(fakeRequest({ referer: "https://evil.example/x" }), origin)).toBe(false);
    expect(isSameOriginStart(fakeRequest({}), origin)).toBe(false);
  });

  it("never logs Postiz response bodies", async () => {
    resetSocialState();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      const fetchImpl = async () => json(502, { message: "upstream echoed pk_live_secretvalue1234567890" });
      await expect(connectWithApiKey("owner-log", "pk_live_abcdefghijklmnopqrstuvwxyz", { endpoints, fetchImpl })).rejects.toBeInstanceOf(SocialError);
      const logged = JSON.stringify(warn.mock.calls);
      expect(logged).not.toContain("pk_live_secretvalue");
      expect(logged).not.toContain("upstream echoed");
    } finally {
      warn.mockRestore();
    }
  });
});

describe("social sharing is owner-only", () => {
  it("allows admins and the configured owner, nobody else", async () => {
    const { isSocialOwner } = await import("./social/router");
    expect(isSocialOwner({ openId: "x", role: "admin" })).toBe(true);
    expect(isSocialOwner({ openId: "x", role: "user" })).toBe(false);
    expect(isSocialOwner({ openId: "", role: "user" })).toBe(false);
  });
});
