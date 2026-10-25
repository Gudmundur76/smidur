import { describe, expect, it } from "vitest";
import sharp from "sharp";
import { candidateFromPage, creditLine, getCommonsPhoto, importCommonsPhoto, isAllowedLicense, isCommonsFileHost, searchCommonsPhotos } from "./commonsPhotos";
import { describeAssets as describeAssetsForTest } from "./codegen/prompt";

const page = (over: Record<string, unknown> = {}, meta: Record<string, string> = {}) => ({
  title: "File:Goðafoss.jpg",
  imageinfo: [{
    thumburl: "https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Godafoss.jpg/1920px-Godafoss.jpg",
    width: 4000, height: 2600, mime: "image/jpeg", mediatype: "BITMAP",
    descriptionurl: "https://commons.wikimedia.org/wiki/File:Goðafoss.jpg",
    extmetadata: { LicenseShortName: { value: "CC BY-SA 4.0" }, LicenseUrl: { value: "https://creativecommons.org/licenses/by-sa/4.0" }, Artist: { value: '<a href="//x">Jón <b>Jónsson</b></a>' }, ImageDescription: { value: "Waterfall &amp; rainbow" }, ...Object.fromEntries(Object.entries(meta).map(([k, v]) => [k, { value: v }])) },
    ...over,
  }],
});

describe("licence filter", () => {
  it.each(["CC0", "Public domain", "CC BY 4.0", "CC BY-SA 3.0", "CC BY-SA 2.0 DE", "PDM"])("allows %s", name => expect(isAllowedLicense(name)).toBe(true));
  it.each(["CC BY-NC 4.0", "CC BY-ND 2.0", "CC BY-NC-SA 3.0", "GFDL", "Fair use", "", "Copyrighted free use", "All rights reserved"])("rejects %s", name => expect(isAllowedLicense(name)).toBe(false));
});

describe("candidateFromPage", () => {
  it("builds a credit with HTML stripped", () => {
    const c = candidateFromPage(page())!;
    expect(c.credit).toMatchObject({ author: "Jón Jónsson", license: "CC BY-SA 4.0" });
    expect(c.description).toBe("Waterfall & rainbow");
    expect(creditLine(c.credit)).toBe("Mynd: Jón Jónsson / Wikimedia Commons, CC BY-SA 4.0");
  });
  it("accepts thumb.wikimedia.org and rejects other hosts", () => {
    expect(isCommonsFileHost("https://thumb.wikimedia.org/a.jpg")).toBe(true);
    expect(isCommonsFileHost("https://evil.example/a.jpg")).toBe(false);
    expect(isCommonsFileHost("http://upload.wikimedia.org/a.jpg")).toBe(false);
    expect(candidateFromPage(page({ thumburl: "https://evil.example/x.jpg" }))).toBeNull();
  });
  it("rejects small, non-bitmap, wrong-mime, NC and non-free files", () => {
    expect(candidateFromPage(page({ width: 1200 }))).toBeNull();
    expect(candidateFromPage(page({ mediatype: "DRAWING" }))).toBeNull();
    expect(candidateFromPage(page({ mime: "image/svg+xml" }))).toBeNull();
    expect(candidateFromPage(page({}, { LicenseShortName: "CC BY-NC 4.0" }))).toBeNull();
    expect(candidateFromPage(page({}, { NonFree: "true" }))).toBeNull();
    expect(candidateFromPage({ title: "Category:X" })).toBeNull();
  });
});

describe("search and lookup", () => {
  it("search keeps landscape first and dedupes", async () => {
    const portrait = page({ width: 2000, height: 3000 }); portrait.title = "File:Portrait.jpg";
    const out = await searchCommonsPhotos("Goðafoss", { fetchJson: async url => { expect(String(url)).toContain("filetype%3Abitmap"); return { query: { pages: [portrait, page(), page()] } }; } });
    expect(out.map(p => p.title)).toEqual(["File:Goðafoss.jpg", "File:Portrait.jpg"]);
  });
  it("short queries do not hit the network", async () => {
    expect(await searchCommonsPhotos("a", { fetchJson: async () => { throw new Error("no"); } })).toEqual([]);
  });
  it("lookup refuses titles that are not plain File: names", async () => {
    const never = async () => { throw new Error("no"); };
    expect(await getCommonsPhoto("Category:Iceland", never)).toBeNull();
    expect(await getCommonsPhoto("File:a|b.jpg", never)).toBeNull();
  });
});

describe("importCommonsPhoto", () => {
  it("re-encodes to webp, stores it and keeps the credit", async () => {
    const jpeg = await sharp({ create: { width: 2400, height: 1400, channels: 3, background: "#789" } }).jpeg().toBuffer();
    const stored: Array<{ key: string; type: string; bytes: number }> = [];
    const photo = candidateFromPage(page())!;
    const asset = await importCommonsPhoto(photo, { projectId: 7, usage: "hero" }, {
      fetch: async url => { expect(url).toBe(photo.thumbUrl); return { url, status: 200, contentType: "image/jpeg", body: jpeg }; },
      store: async (key, data, type) => { stored.push({ key, type, bytes: data.length }); return { url: `/manus-storage/${key}` }; },
    });
    expect(stored[0]).toMatchObject({ type: "image/webp" });
    expect(asset).toMatchObject({ role: "hero", usage: "hero", aspect: "16:9", importedKind: "photo", status: "generated" });
    expect(asset.src).toMatch(/^\/manus-storage\/visual-kit\/commons-[a-f0-9]{12}\.webp$/);
    expect(asset.credit?.author).toBe("Jón Jónsson");
  });
  it("refuses a foreign host before fetching", async () => {
    const photo = { ...candidateFromPage(page())!, thumbUrl: "https://evil.example/a.jpg" };
    await expect(importCommonsPhoto(photo, { projectId: 1 }, { fetch: async () => { throw new Error("fetched"); }, store: async () => ({ url: "" }) })).rejects.toThrow("Ótraust");
  });
});

describe("credit reaches the code generator", () => {
  it("prompt demands the credit line for Commons photos only", () => {
    const withCredit = describeAssetsForTest([{ url: "/manus-storage/a.webp", label: "Ljósmynd", imported: "photo", credit: { author: "Jón", license: "CC BY 4.0", licenseUrl: "https://cc/by", sourceUrl: "https://commons.wikimedia.org/x" } }], "create");
    expect(withCredit).toContain("HEIMILD SEM VERÐUR AÐ BIRTA");
    expect(withCredit).toContain("Mynd: Jón / Wikimedia Commons, CC BY 4.0");
    const without = describeAssetsForTest([{ url: "/manus-storage/b.webp", label: "Mynd" }], "create");
    expect(without).not.toContain("HEIMILD");
  });
});
