import { describe, expect, it, vi } from "vitest";
import { amplifySubmitBase, assetNameFor, buildExportDocument, buildStaticExport, fetchExportAssets, imageKeysFrom, runtimeAssetDirs } from "./exportStatic";
import { NetlifyClient, NetlifyError, normalizeCustomDomain, normalizeNetlifyToken, normalizeSiteName } from "./deploy/netlify";
import { deploySiteNameFor } from "./deploy/service";

const AMPLIFY = "https://amplify.is";

function jsonOk(value: unknown, contentType = "application/json") {
  return new Response(JSON.stringify(value), { status: 200, headers: { "Content-Type": contentType } });
}

describe("image extraction", () => {
  it("finds unique visual-kit keys and skips traversal", () => {
    const bundle = `a/manus-storage/visual-kit/asset-1.jpg b/manus-storage/visual-kit/asset-1.jpg x/manus-storage/visual-kit/..%2Fevil.png`;
    expect(imageKeysFrom([bundle, ""])).toEqual(["visual-kit/asset-1.jpg"]);
  });

  it("caps the number of images", () => {
    const many = Array.from({ length: 30 }, (_, i) => `/manus-storage/visual-kit/asset-${i}.jpg`).join(" ");
    expect(imageKeysFrom([many]).length).toBeLessThanOrEqual(48);
  });

  it("maps content types to safe extensions", () => {
    expect(assetNameFor("photo", "image/png")).toBe("photo.png");
    expect(assetNameFor("photo", "image/webp")).toBe("photo.webp");
    expect(assetNameFor("photo", "image/jpeg")).toBe("photo.jpg");
    expect(assetNameFor("komlega-ótrúlegt", "image/jpeg")).toBe("komlega-trlegt.jpg");
  });
});

describe("asset fetching", () => {
  it("copies fetched images into assets/ and rewrites references", async () => {
    const sign = vi.fn(async (key: string) => `https://signed/${key}`);
    const fetchImpl = vi.fn(async () => new Response(new Uint8Array([1, 2, 3]).buffer as ArrayBuffer, { status: 200, headers: { "Content-Type": "image/jpeg" } }));
    const bundle = `<img src="/manus-storage/visual-kit/hero.jpg">`;
    const result = await fetchExportAssets(bundle, "", { sign, fetchImpl });
    expect(result.files["assets/hero.jpg"]).toBeTruthy();
    expect(result.rewrites.get("/manus-storage/visual-kit/hero.jpg")).toBe("assets/hero.jpg");
    expect(result.notes).toEqual([]);
  });

  it("drops failed images with a note instead of failing", async () => {
    const fetchImpl = vi.fn(async () => new Response("nope", { status: 404 }));
    const result = await fetchExportAssets("/manus-storage/visual-kit/g1.jpg", "", { sign: async () => "https://signed/g1", fetchImpl });
    expect(Object.keys(result.files)).toEqual([]);
    expect(result.notes[0]).toContain("g1.jpg");
  });
});

describe("buildExportDocument", () => {
  const base = { title: "Verkefni <Próf>", bundle: '<img src="/manus-storage/visual-kit/h.jpg">x</script>y', css: ".a{color:red}", images: new Map([["/manus-storage/visual-kit/h.jpg", "assets/h.jpg"]]) };

  it("rewrites image references and escapes closing script tags", () => {
    const html = buildExportDocument({ ...base, submitBase: AMPLIFY });
    expect(html).toContain("assets/h.jpg");
    expect(html).not.toContain("x</script>y");
    expect(html).toContain(`<\\/script>`);
    expect(html).toContain('connect-src \'self\' blob: data: https://amplify.is');
    expect(html).toContain('globalThis.__AMPLIFY_EXPORT_SUBMIT_URL__ = "https://amplify.is/api/public/submit";');
    expect(html).toContain('url("fonts/');
    expect(html).not.toContain("/api/media/visual-kit/");
  });

  it("keeps proxy-relative media paths when there is no submit base", () => {
    const html = buildExportDocument({ ...base, images: new Map(), submitBase: null });
    expect(html).toContain("__AMPLIFY_EXPORT_SUBMIT_URL__ = null;");
    expect(html).not.toContain("https://amplify.is");
  });
});

describe("buildStaticExport", () => {
  it("uses dist/public/runtime in the production bundle and client/public/runtime in dev", () => {
    const prod = runtimeAssetDirs("/app/dist", dir => dir === "/app/dist/public/runtime" || dir === "/app/dist/public/runtime/fonts");
    expect(prod.runtimeDir).toBe("/app/dist/public/runtime");
    expect(prod.fontsDir).toBe("/app/dist/public/runtime/fonts");

    const dev = runtimeAssetDirs("/repo/server", () => false);
    expect(dev.runtimeDir).toBe("/repo/client/public/runtime");
    expect(dev.fontsDir).toBe("/repo/client/runtime-fonts");
  });

  it("produces a zip with index.html, runtime files and a README", async () => {
    const result = await buildStaticExport({
      title: "Verkefnið Mitt",
      bundle: "globalThis.__x = 1;",
      css: "",
      submitBase: AMPLIFY,
      fetchImpl: vi.fn(async () => new Response(new Uint8Array([1]).buffer as ArrayBuffer, { status: 200, headers: { "Content-Type": "image/png" } })),
      sign: vi.fn(async () => "https://signed/x"),
    });
    expect(result.zip[0] === 0x50 && result.zip[1] === 0x4b).toBe(true);
    expect(result.files["index.html"]).toBeTruthy();
    expect(result.files["runtime/vendor.js"]).toBeTruthy();
    expect(result.files["runtime/tailwind.js"]).toBeTruthy();
    expect(result.files["README.txt"]).toBeTruthy();
    expect(result.fileName).toBe("Verkefni-Mitt-amplify.zip");
  });
});

describe("amplifySubmitBase", () => {
  it("prefers AMPLIFY_PUBLIC_ORIGIN and rejects insecure or credentialed URLs", () => {
    expect(amplifySubmitBase({ AMPLIFY_PUBLIC_ORIGIN: "http://innri.l hosting:3000", NODE_ENV: "test" } as unknown as NodeJS.ProcessEnv)).toBeNull();
    expect(amplifySubmitBase({ AMPLIFY_PUBLIC_ORIGIN: "https://amplify.is", NODE_ENV: "test" } as unknown as NodeJS.ProcessEnv)).toBe("https://amplify.is");
    expect(amplifySubmitBase({ NODE_ENV: "production" } as unknown as NodeJS.ProcessEnv)).toBe(AMPLIFY);
  });
});

describe("netlify client", () => {
  it("validates tokens and domains", () => {
    expect(normalizeNetlifyToken("nfp_abcdefghijklmnop")).toBe("nfp_abcdefghijklmnop");
    expect(normalizeNetlifyToken("stutt")).toBeNull();
    expect(normalizeNetlifyToken("með bilum í miðju")).toBeNull();
    expect(normalizeCustomDomain("https://Vefur.IS/leið/")).toBe("vefur.is");
    expect(normalizeCustomDomain("vefur..is")).toBeNull();
    expect(normalizeCustomDomain("vefur")).toBeNull();
    expect(normalizeSiteName("Verkefnið mitt!")).toBe("verkefni-mitt");
    expect(normalizeSiteName("a")).toBeNull();
    expect(normalizeSiteName("verkefni-mitt")).toBe("verkefni-mitt");
  });

  it("maps errors to Icelandic messages", async () => {
    const client = new NetlifyClient("nfp_token123456", vi.fn(async () => new Response("denied", { status: 401 })));
    await expect(client.me()).rejects.toMatchObject({ code: "unauthorized" });
    expect(new NetlifyError("unauthorized").message).toContain("Tengdu Netlify aftur");
  });

  it("parses me() and site creation", async () => {
    const fetchImpl = vi.fn(async (input: string, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/user")) return jsonOk({ name: "Jón", email: "jon@example.com" });
      if (url.endsWith("/sites")) {
        expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer nfp_token123456");
        return jsonOk({ id: "site-1", url: "http://x.netlify.app", ssl_url: "https://x.netlify.app" });
      }
      throw new Error(`unexpected ${url}`);
    });
    const client = new NetlifyClient("nfp_token123456", fetchImpl);
    expect(await client.me()).toEqual({ name: "Jón", email: "jon@example.com" });
    const site = await client.createSite("vefur");
    expect(site).toEqual({ id: "site-1", url: "https://x.netlify.app" });
  });

  it("deploys a zip and tolerates an already-attached domain", async () => {
    const calls: string[] = [];
    const fetchImpl = vi.fn(async (input: string) => {
      calls.push(String(input));
      if (String(input).endsWith("/deploys")) return jsonOk({ id: "d1", state: "building" });
      if (String(input).endsWith("/domains")) return new Response("already", { status: 422 });
      throw new Error(`unexpected ${input}`);
    });
    const client = new NetlifyClient("nfp_token123456", fetchImpl);
    expect(await client.deployZip("s1", new Uint8Array([80, 75]))).toEqual({ deployId: "d1", state: "building" });
    expect(await client.addDomain("s1", "vefur.is")).toBeUndefined();
    expect(calls.length).toBe(2);
  });
});

describe("site naming", () => {
  it("is deterministic per project and always valid", () => {
    const a = deploySiteNameFor(7, "Verkefnið Mitt");
    const b = deploySiteNameFor(7, "Verkefnið Mitt");
    expect(a).toBe(b);
    expect(a).toMatch(/^[a-z0-9-]{3,63}$/);
    expect(deploySiteNameFor(8, "Verkefnið Mitt")).not.toBe(a);
  });
});

describe("localizeForExport absolute origins", () => {
  it("turns hard-coded https://host/manus-storage/visual-kit/ urls into local assets/", async () => {
    const { localizeForExport } = await import("./exportStatic");
    const out = localizeForExport('a="https://amplify.is/manus-storage/visual-kit/x_1a2b3c4d.webp";b="/manus-storage/visual-kit/y.png"', {
      images: new Map([["/manus-storage/visual-kit/y.png", "assets/y.png"]]), prefixLocal: true, submitBase: "https://amplify.is",
    });
    expect(out).toBe('a="assets/x_1a2b3c4d.webp";b="assets/y.png"');
  });
});
