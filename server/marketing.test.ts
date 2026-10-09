import sharp from "sharp";
import { unzipSync, strFromU8 } from "fflate";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  COPY_LIMITS,
  MARKETING_FORMATS,
  MARKETING_LAYOUTS,
  MIN_TEXT_CONTRAST,
  contrastBetween,
  defaultBrandFromPalette,
  marketingCopySchema,
  mastersNeeded,
  type MarketingBrand,
  type MarketingCopy,
  type MarketingLayoutId,
} from "../shared/marketing";
import { measureText } from "./marketing/fonts";
import { balanceLines, fitText, layoutCreative, type TextBlock } from "./marketing/layout";
import { MIN_GRAPHIC_CONTRAST, logoTone, renderCreative, resolveLogoScrim } from "./marketing/render";
import { clipToLimit, parseCopyReply } from "./marketing/copy";
import { contentDisposition } from "./marketing/http";
import { isTrustedBrowserOrigin } from "./_core/origin";
import { ImageGenerationError, generateTextFreeImage, imageFailureMessage, openRouterAspect, resolveImageChain } from "./imageProvider";
import {
  ExportNotReadyError,
  MarketingRateLimitError,
  UploadRejectedError,
  buildCampaignZip,
  enforceMarketingRateLimit,
  prepareUpload,
  resetMarketingRateLimitsForTests,
  runImageJob,
} from "./marketing/service";
import type { Campaign, StartedImageJob } from "./marketing/store";

const LONG_COPY = {
  headline: "Haustmatseðillinn er kominn á Kaffi Þórsmörk",
  subline: "Nýbakað súrdeigsbrauð, rjúkandi kjötsúpa og ævintýralegar kökur — opið alla daga til 22.",
  cta: "Panta borð núna",
};
const SHORT_COPY = { headline: "Ný haustlína", subline: "Íslensk ull, hönnuð í Reykjavík.", cta: "Skoða" };
const brand = (overrides: Partial<MarketingBrand> = {}): MarketingBrand => ({ ...defaultBrandFromPalette([], "Þórsmörk"), ...overrides });
const layouts = MARKETING_LAYOUTS.map(layout => layout.id as MarketingLayoutId);

async function photo(width: number, height: number, background: { r: number; g: number; b: number }, sigma = 70) {
  return sharp({ create: { width, height, channels: 3, background, noise: { type: "gaussian", mean: 128, sigma } } })
    .jpeg({ quality: 92 })
    .toBuffer();
}
async function flat(width: number, height: number, background: { r: number; g: number; b: number }) {
  return sharp({ create: { width, height, channels: 3, background } }).jpeg({ quality: 92 }).toBuffer();
}

function blocks(layout: ReturnType<typeof layoutCreative>): TextBlock[] {
  return [layout.headline, layout.subline, layout.cta?.label, layout.wordmark].filter((block): block is TextBlock => Boolean(block));
}

describe("format catalogue", () => {
  it("has unique ids, sane safe zones and the Google 150 KB limit on display formats", () => {
    const ids = MARKETING_FORMATS.map(format => format.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const format of MARKETING_FORMATS) {
      const usableW = 1 - format.safe.left - format.safe.right;
      const usableH = 1 - format.safe.top - format.safe.bottom;
      expect(usableW * usableH).toBeGreaterThan(0.4);
      if (format.group === "display") expect(format.maxBytes).toBe(150 * 1024);
    }
    const story = MARKETING_FORMATS.find(format => format.width === 1080 && format.height === 1920);
    expect(story?.safe.top).toBeGreaterThanOrEqual(0.14);
    expect(story?.safe.bottom).toBeGreaterThanOrEqual(0.2);
  });

  it("computes WCAG contrast and the masters a selection needs", () => {
    expect(contrastBetween("#000000", "#ffffff")).toBeCloseTo(21, 1);
    expect(contrastBetween("#777777", "#777777")).toBeCloseTo(1, 5);
    const needed = mastersNeeded(MARKETING_FORMATS.map(format => format.id));
    expect(new Set(needed)).toEqual(new Set(["portrait", "tall", "wide"]));
  });

  it("rejects copy that exceeds channel limits", () => {
    const base: MarketingCopy = { headline: "Ný haustlína", headlineOptions: [], subline: "", cta: "Skoða", primaryText: "", shortHeadline: "", description: "", emailSubject: "", preheader: "" };
    expect(marketingCopySchema.safeParse(base).success).toBe(true);
    expect(marketingCopySchema.safeParse({ ...base, headline: "x".repeat(COPY_LIMITS.headline + 1) }).success).toBe(false);
    expect(marketingCopySchema.safeParse({ ...base, shortHeadline: "x".repeat(COPY_LIMITS.shortHeadline + 1) }).success).toBe(false);
  });
});

describe("layout engine", () => {
  const cases = MARKETING_FORMATS.flatMap(format => layouts.flatMap(layout => [true, false].map(hasImage => ({ format, layout, hasImage }))));

  it.each(cases.map(item => [item.format.id, item.layout, item.hasImage ? "mynd" : "án myndar", item] as const))("%s · %s · %s keeps all text inside the safe zone", (_id, _layout, _image, { format, layout, hasImage }) => {
    const result = layoutCreative({ format, layout, copy: LONG_COPY, brand: brand(), hasImage, logo: null }, measureText);
    expect(result.width).toBe(format.width);
    expect(result.height).toBe(format.height);
    const left = format.width * format.safe.left - 1;
    const right = format.width * (1 - format.safe.right) + 1;
    const top = format.height * format.safe.top - 1;
    const bottom = format.height * (1 - format.safe.bottom) + 1;
    for (const block of blocks(result)) {
      for (const line of block.lines) {
        const x0 = block.anchor === "middle" ? line.x - line.width / 2 : line.x;
        expect(x0, `${line.text} left`).toBeGreaterThanOrEqual(left);
        expect(x0 + line.width, `${line.text} right`).toBeLessThanOrEqual(right);
        expect(line.y - block.size * 0.75, `${line.text} top`).toBeGreaterThanOrEqual(top);
        expect(line.y, `${line.text} baseline`).toBeLessThanOrEqual(bottom);
      }
    }
    if (result.cta) {
      expect(result.cta.rect.x).toBeGreaterThanOrEqual(left);
      expect(result.cta.rect.x + result.cta.rect.w).toBeLessThanOrEqual(right);
      expect(result.cta.rect.y + result.cta.rect.h).toBeLessThanOrEqual(bottom);
    }
    expect(result.headline.lines.length).toBeGreaterThan(0);
  });

  it("never drops or mangles Icelandic letters in the headline", () => {
    for (const format of MARKETING_FORMATS) {
      const result = layoutCreative({ format, layout: "overlay", copy: SHORT_COPY, brand: brand(), hasImage: true, logo: null }, measureText);
      const text = result.headline.lines.map(line => line.text).join(" ").replace(/- /g, "");
      expect(text, format.id).toBe(SHORT_COPY.headline);
      expect(result.cta?.label.lines.map(line => line.text).join(" "), format.id).toBe(SHORT_COPY.cta);
    }
  });

  it("uses large, legible headline sizes on social formats", () => {
    const feed = MARKETING_FORMATS.find(format => format.id === "meta-feed")!;
    const result = layoutCreative({ format: feed, layout: "overlay", copy: SHORT_COPY, brand: brand(), hasImage: true, logo: null }, measureText);
    expect(result.headline.size).toBeGreaterThanOrEqual(64);
  });
});

describe("renderer", () => {
  it("renders exact pixel sizes and keeps every Google display file under 150 KB, even with a noisy photo", async () => {
    const master = await photo(2000, 1125, { r: 90, g: 120, b: 150 }, 90);
    const display = MARKETING_FORMATS.filter(format => format.maxBytes);
    expect(display.length).toBeGreaterThan(0);
    for (const format of display) {
      const result = await renderCreative({ format, layout: "overlay", copy: LONG_COPY, brand: brand(), image: { buffer: master, focusY: 0.5 }, logo: null });
      const meta = await sharp(result.buffer).metadata();
      expect([meta.width, meta.height, meta.format], format.id).toEqual([format.width, format.height, "jpeg"]);
      expect(result.bytes, format.id).toBeLessThanOrEqual(format.maxBytes!);
    }
  }, 60_000);

  it.each([
    ["bright", { r: 245, g: 245, b: 240 }],
    ["dark", { r: 12, g: 14, b: 12 }],
    ["mid-grey", { r: 128, g: 128, b: 128 }],
  ] as const)("keeps on-image text readable over a %s photo", async (_name, colour) => {
    const format = MARKETING_FORMATS.find(item => item.id === "meta-feed")!;
    const master = await flat(1600, 2000, colour);
    const result = await renderCreative({ format, layout: "overlay", copy: LONG_COPY, brand: brand(), image: { buffer: master, focusY: 0.5 }, logo: null });
    expect(result.contrast).not.toBeNull();
    expect(result.contrast!).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
  }, 30_000);

  it("renders statement layouts without a photo and paints a logo", async () => {
    const format = MARKETING_FORMATS.find(item => item.id === "meta-square")!;
    const logo = await sharp({ create: { width: 400, height: 120, channels: 4, background: { r: 200, g: 30, b: 30, alpha: 1 } } }).png().toBuffer();
    const result = await renderCreative({ format, layout: "statement", copy: SHORT_COPY, brand: brand(), image: null, logo });
    const meta = await sharp(result.buffer).metadata();
    expect([meta.width, meta.height]).toEqual([1080, 1080]);
    const { data, info } = await sharp(result.buffer).raw().toBuffer({ resolveWithObject: true });
    let red = 0;
    for (let index = 0; index < data.length; index += info.channels) if (data[index] > 170 && data[index + 1] < 70 && data[index + 2] < 70) red += 1;
    expect(red).toBeGreaterThan(500);
  }, 30_000);
});

describe("line balancing and logo contrast", () => {
  const family = "Amplify Fraunces 600";
  it("balances a wrapped headline so no lone word or digit ends it", () => {
    const text = "Nýbakað frá klukkan 7";
    const size = 96;
    const greedyWidth = measureText("Nýbakað frá klukkan", family, size, 0) + 4;
    const fit = fitText(text, { family, start: size, min: 40, maxWidth: greedyWidth, maxLines: 3 }, measureText);
    expect(fit.lines).toHaveLength(2);
    expect(fit.lines.join(" ")).toBe(text);
    const last = fit.lines[fit.lines.length - 1];
    expect(last.split(" ").length).toBeGreaterThan(1);
    expect(last).not.toBe("7");
  });

  it("keeps the greedy line count and every word when balancing", () => {
    const text = "Gæðabakstur alla daga frá kl. 7 og veisluþjónusta fyrir öll tilefni.";
    const maxWidth = 900;
    const lines = ["Gæðabakstur alla daga frá kl. 7 og veisluþjónusta fyrir öll", "tilefni."];
    const balanced = balanceLines(text, "Amplify Manrope 500", 32, maxWidth, 0, measureText, lines);
    expect(balanced).toHaveLength(2);
    expect(balanced.join(" ")).toBe(text);
    for (const line of balanced) expect(measureText(line, "Amplify Manrope 500", 32, 0)).toBeLessThanOrEqual(maxWidth);
    expect(balanced[1].split(" ").length).toBeGreaterThan(1);
    expect(balanceLines("Ein lína", family, 40, 800, 0, measureText, ["Ein lína"])).toEqual(["Ein lína"]);
  });

  it("adds a dark scrim behind a light logo on a bright photo and none when contrast already passes", () => {
    const bright = { dark: [200, 196, 188] as [number, number, number], light: [250, 248, 240] as [number, number, number] };
    const lightLogo = { light: 0.9, dark: 0.4 };
    const scrim = resolveLogoScrim(bright, lightLogo, "#14130f");
    expect(scrim.alpha).toBeGreaterThan(0);
    expect(scrim.contrast).toBeGreaterThanOrEqual(MIN_GRAPHIC_CONTRAST);
    const dark = { dark: [10, 10, 12] as [number, number, number], light: [40, 38, 36] as [number, number, number] };
    expect(resolveLogoScrim(dark, lightLogo, "#14130f").alpha).toBe(0);
    const darkLogo = { light: 0.05, dark: 0.01 };
    const lightScrim = resolveLogoScrim(dark, darkLogo, "#14130f");
    expect(lightScrim.scrim).toBe("#ffffff");
    expect(lightScrim.contrast).toBeGreaterThanOrEqual(MIN_GRAPHIC_CONTRAST);
  });

  it("reads a logo's tone from opaque pixels only", async () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="200" height="80"><rect x="0" y="0" width="200" height="80" fill="#ffffff" fill-opacity="0"/><rect x="20" y="20" width="160" height="40" fill="#f5f0e6"/></svg>');
    const png = await sharp(svg).png().toBuffer();
    const tone = await logoTone(png);
    expect(tone).not.toBeNull();
    expect(tone!.light).toBeGreaterThan(0.8);
    expect(tone!.dark).toBeGreaterThan(0.8);
  });
});

describe("copywriting", () => {
  it("clips to a word boundary without trailing punctuation", () => {
    expect(clipToLimit("„Nýr matseðill alla daga vikunnar“", 20)).toBe("Nýr matseðill alla");
    expect(clipToLimit("Stutt", 20)).toBe("Stutt");
    expect(clipToLimit("Kjötsúpa, brauð og kaffi", 15).endsWith(",")).toBe(false);
  });

  it("parses fenced JSON replies and enforces every channel limit", () => {
    const reply = "```json\n" + JSON.stringify({
      headline: "Haustið er komið á Kaffi Þórsmörk með nýjum og spennandi rétti",
      headlineOptions: ["Haustið er komið á Kaffi Þórsmörk með nýjum og spennandi rétti", "Súpa dagsins", "Hlýtt inni"],
      subline: "s".repeat(200),
      cta: "Panta borð í kvöld strax núna",
      primaryText: "p ".repeat(200),
      description: "d".repeat(200),
      emailSubject: "Nýr matseðill",
      preheader: "Kíktu við",
      imageIdea: "A steaming bowl of lamb soup on an oak table by a window, autumn light",
    }) + "\n```";
    const { copy, imageIdea } = parseCopyReply(reply);
    for (const [field, limit] of Object.entries(COPY_LIMITS)) expect(String((copy as unknown as Record<string, string>)[field]).length, field).toBeLessThanOrEqual(limit);
    expect(copy.headline.length).toBeLessThanOrEqual(COPY_LIMITS.headline);
    expect(copy.headlineOptions).not.toContain(copy.headline);
    expect(copy.shortHeadline.length).toBeGreaterThan(0);
    expect(imageIdea).toContain("lamb soup");
  });

  it("rejects replies without a headline or call to action", () => {
    expect(() => parseCopyReply("Ég get ekki hjálpað")).toThrow();
    expect(() => parseCopyReply(JSON.stringify({ headline: "Halló" }))).toThrow();
  });
});

describe("image provider", () => {
  const env = { OPENROUTER_API_KEY: "or-test" } as NodeJS.ProcessEnv;
  const pngB64 = async () => (await sharp({ create: { width: 1200, height: 1500, channels: 3, background: { r: 40, g: 80, b: 60 } } }).png().toBuffer()).toString("base64");

  it("orders models by quality and maps unsupported aspect ratios", () => {
    expect(resolveImageChain("standard", env)[0]).toBe("openrouter:openai/gpt-image-2");
    expect(resolveImageChain("fast", env)[0]).toBe("openrouter:bytedance-seed/seedream-4.5");
    expect(resolveImageChain("standard", {} as NodeJS.ProcessEnv).every(model => !model.startsWith("openrouter:"))).toBe(true);
    expect(openRouterAspect("openai/gpt-image-2", "4:5")).toBe("3:4");
    expect(openRouterAspect("bytedance-seed/seedream-4.5", "4:5")).toBe("4:5");
  });

  it("falls back to the next model, denies data collection and normalises the result to JPEG", async () => {
    const b64 = await pngB64();
    const fetchImpl = vi.fn(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      expect(body.provider).toEqual({ data_collection: "deny" });
      if (body.model === "openai/gpt-image-2") return new Response("busy", { status: 503 });
      return new Response(JSON.stringify({ data: [{ b64_json: b64 }], usage: { cost: 0.04 } }), { status: 200 });
    });
    const result = await generateTextFreeImage({ prompt: "lamb soup", aspect: "4:5", quality: "standard" }, { fetchImpl: fetchImpl as unknown as typeof fetch, env, manus: async () => Buffer.alloc(0) });
    expect(result.model).toBe("openrouter:bytedance-seed/seedream-4.5");
    expect(result.costUsd).toBe(0.04);
    expect((await sharp(result.buffer).metadata()).format).toBe("jpeg");
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("reports quota exhaustion in Icelandic without provider details", async () => {
    const fetchImpl = vi.fn(async () => new Response("payment required", { status: 402 }));
    const error = await generateTextFreeImage({ prompt: "x", aspect: "16:9", quality: "fast" }, { fetchImpl: fetchImpl as unknown as typeof fetch, env, manus: async () => { throw new Error("usage exhausted (412)"); } }).catch(caught => caught);
    expect(error).toBeInstanceOf(ImageGenerationError);
    expect(error.kind).toBe("quota");
    expect(imageFailureMessage(error)).toMatch(/endurgreidd/);
    expect(imageFailureMessage(error)).not.toMatch(/402|openrouter|usage/i);
  });

  it("distinguishes an OpenRouter key monthly limit from account quota", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ error: { message: "Key limit exceeded (monthly limit)" } }), { status: 403 }));
    const error = await generateTextFreeImage({ prompt: "x", aspect: "16:9", quality: "fast" }, { fetchImpl: fetchImpl as unknown as typeof fetch, env, manus: async () => { throw new Error("usage exhausted (412)"); } }).catch(caught => caught);
    expect(error).toMatchObject({ kind: "openrouter_key_limit" });
    expect(imageFailureMessage(error)).toMatch(/OpenRouter-lykillinn/);
    expect(imageFailureMessage(error)).not.toMatch(/monthly limit|Key limit exceeded/);
  });
});

describe("HTTP helpers", () => {
  it("accepts only exact Amplify origins in production (no *.manus.space suffix matching)", () => {
    const prod = { production: true, host: "internal:8080", env: {} as NodeJS.ProcessEnv };
    expect(isTrustedBrowserOrigin("https://smidur-ontgpr4b.manus.space", prod)).toBe(true);
    expect(isTrustedBrowserOrigin("https://amplify.is", prod)).toBe(true);
    expect(isTrustedBrowserOrigin("https://other-site.manus.space", prod)).toBe(false);
    expect(isTrustedBrowserOrigin("https://8328-abc-def.us4.manus.computer", prod)).toBe(false);
    expect(isTrustedBrowserOrigin("http://localhost:3000", prod)).toBe(false);
    expect(isTrustedBrowserOrigin("https://evil.example", prod)).toBe(false);
    expect(isTrustedBrowserOrigin("javascript:alert(1)", prod)).toBe(false);
    expect(isTrustedBrowserOrigin("https://shop.example", { ...prod, host: "shop.example" })).toBe(true);
    expect(isTrustedBrowserOrigin("https://shop.example", { ...prod, forwardedHost: "shop.example" })).toBe(true);
    expect(isTrustedBrowserOrigin("https://extra.is", { ...prod, env: { APP_PUBLIC_ORIGINS: "https://extra.is" } as NodeJS.ProcessEnv })).toBe(true);
    // Browsers always send Origin on cross-site POSTs; a missing header is a same-origin or non-browser request.
    expect(isTrustedBrowserOrigin(undefined, prod)).toBe(true);
  });

  it("also trusts localhost and Cloud Preview hosts during development", () => {
    const dev = { production: false, host: "127.0.0.1:3000", env: {} as NodeJS.ProcessEnv };
    expect(isTrustedBrowserOrigin("http://localhost:3000", dev)).toBe(true);
    expect(isTrustedBrowserOrigin("https://8328-ivd9jtw0e3j2pbhtetvdf-38c25422.us4.manus.computer", dev)).toBe(true);
    expect(isTrustedBrowserOrigin("https://evil.manus.computer", dev)).toBe(false);
    expect(isTrustedBrowserOrigin("https://other-site.manus.space", dev)).toBe(false);
  });

  it("encodes Icelandic download names safely", () => {
    const header = contentDisposition("Haustherferð Þórsmörk.zip");
    expect(header).toContain("filename*=UTF-8''");
    expect(header).toContain(encodeURIComponent("Haustherferð Þórsmörk.zip"));
    expect(header).not.toMatch(/[^\x20-\x7e]/);
  });
});

describe("uploads, jobs and export", () => {
  afterEach(() => resetMarketingRateLimitsForTests());

  it("rejects non-images and tiny photos, and normalises real photos", async () => {
    await expect(prepareUpload(Buffer.from("<svg onload=alert(1)>"), "photo")).rejects.toBeInstanceOf(UploadRejectedError);
    await expect(prepareUpload(await flat(300, 300, { r: 1, g: 2, b: 3 }), "photo")).rejects.toThrow(/of lítil/);
    const ok = await prepareUpload(await sharp({ create: { width: 1600, height: 1200, channels: 3, background: { r: 10, g: 90, b: 40 } } }).png().toBuffer(), "photo");
    expect(ok.contentType).toBe("image/jpeg");
    const logo = await prepareUpload(await sharp({ create: { width: 600, height: 200, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 1 } } }).png().toBuffer(), "logo");
    expect(logo.contentType).toBe("image/png");
  });

  it("rate-limits expensive marketing actions per user", () => {
    let thrown: unknown = null;
    for (let index = 0; index < 200 && !thrown; index += 1) {
      try {
        enforceMarketingRateLimit("image", "user-1", 1_000);
      } catch (error) {
        thrown = error;
      }
    }
    expect(thrown).toBeInstanceOf(MarketingRateLimitError);
    expect(() => enforceMarketingRateLimit("image", "user-2", 1_000)).not.toThrow();
  });

  const job = (family = "portrait") => ({ job: { id: 7, family, quality: "standard", prompt: "lamb soup", projectId: 3, campaignId: 5 } }) as unknown as StartedImageJob;

  it("completes an image job and stores the generated master", async () => {
    const complete = vi.fn(async () => true);
    const fail = vi.fn(async () => undefined);
    const put = vi.fn(async (key: string) => ({ key: `${key}-abc`, url: `/manus-storage/${key}-abc` }));
    const generate = vi.fn(async () => ({ buffer: Buffer.from("jpeg"), width: 1600, height: 2000, model: "openrouter:openai/gpt-image-2", costUsd: 0.05, ms: 10 }));
    expect(await runImageJob(job(), { generate, put, complete, fail } as never)).toBe(true);
    expect(put).toHaveBeenCalledWith("marketing/3/5/portrait.jpg", expect.any(Buffer), "image/jpeg");
    expect(complete).toHaveBeenCalledWith(7, expect.objectContaining({ source: "ai", key: "marketing/3/5/portrait.jpg-abc" }), expect.objectContaining({ costMicroUsd: 50_000 }));
    expect(fail).not.toHaveBeenCalled();
  });

  it("fails (and thereby refunds) a job when generation breaks", async () => {
    const complete = vi.fn(async () => true);
    const fail = vi.fn(async () => undefined);
    const generate = vi.fn(async () => {
      throw new ImageGenerationError("timeout", []);
    });
    expect(await runImageJob(job("wide"), { generate, complete, fail } as never)).toBe(false);
    expect(complete).not.toHaveBeenCalled();
    expect(fail).toHaveBeenCalledWith(7, expect.stringMatching(/\S/));
  });

  it("builds a zip grouped by channel with the copy sheet and a readme", async () => {
    const master = await photo(1600, 2000, { r: 120, g: 90, b: 60 }, 40);
    const campaign: Campaign = {
      id: 5,
      projectId: 3,
      name: "Haustherferð",
      layout: "overlay",
      formats: ["meta-feed", "meta-story", "gdn-300x250"],
      brief: { goal: "traffic", offer: "Haustmatseðill", audience: "", tone: "warm", mustInclude: "", website: "thorsmork.is", imageDirection: "" },
      brand: brand(),
      copy: { headline: "Haustið er komið", headlineOptions: [], subline: "Kjötsúpa og nýbakað brauð.", cta: "Panta borð", primaryText: "Komdu í hlýjuna.", shortHeadline: "Haustmatseðill", description: "Opið alla daga.", emailSubject: "Haustið er komið", preheader: "Nýr matseðill" },
      visuals: { portrait: { key: "k/portrait.jpg", width: 1600, height: 2000, source: "upload", focusY: 0.5 }, tall: null, wide: null },
      revision: 4,
      createdAt: new Date(),
      updatedAt: new Date(),
    } as Campaign;
    const fetchImpl = vi.fn(async () => new Response(new Uint8Array(master), { status: 200 }));
    const deps = { fetchImpl: fetchImpl as unknown as typeof fetch, signedUrl: async (key: string) => `https://storage.test/${key}` };
    await expect(buildCampaignZip({ ...campaign, copy: null }, deps)).rejects.toBeInstanceOf(ExportNotReadyError);
    const zip = await buildCampaignZip(campaign, deps);
    expect(zip.count).toBe(3);
    const files = unzipSync(new Uint8Array(zip.buffer));
    const names = Object.keys(files);
    expect(names.some(name => name.includes("/samfelagsmidlar/") && name.endsWith(".jpg"))).toBe(true);
    expect(names.some(name => name.includes("/google-display/") && name.endsWith(".jpg"))).toBe(true);
    const sheet = names.find(name => name.endsWith("/texti.txt"));
    expect(sheet && strFromU8(files[sheet])).toContain("Haustið er komið");
    expect(names.some(name => name.endsWith("/LESTU-MIG.txt"))).toBe(true);
    const gdn = names.find(name => name.includes("300x250"));
    expect(gdn && files[gdn].length).toBeLessThanOrEqual(150 * 1024);
  }, 60_000);
});
