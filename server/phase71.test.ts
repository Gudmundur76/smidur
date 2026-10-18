import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseCodeOutput, parseNextSuggestions } from "./codegen/files";
import { publishedHeadMarkup } from "./publishedPages";
import { projectIconSvg, projectManifest, projectServiceWorker, pwaHeadMarkup, shortAppName, slugHue } from "./publishedPwa";

const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8");

describe("Phase 71 — tillögur að næstu skrefum", () => {
  it("þáttar <next> línur, fjarlægir punkta/númer og tvítekningar, mest 3", () => {
    const raw = `<plan>p</plan><file path="src/App.tsx">x</file>\n<next>\n- Bættu við verkefnasíðu með síum\n2. Settu bókunarform á forsíðu\n• Settu bókunarform á forsíðu\nBættu við umsögnum viðskiptavina\nFjórða tillaga sem sleppur\n</next>`;
    expect(parseNextSuggestions(raw)).toEqual([
      "Bættu við verkefnasíðu með síum",
      "Settu bókunarform á forsíðu",
      "Bættu við umsögnum viðskiptavina",
    ]);
    expect(parseCodeOutput(raw).next).toHaveLength(3);
    expect(parseNextSuggestions("<plan>p</plan>")).toEqual([]);
  });

  it("promptið biður um <next> og BuilderChat sýnir tillögurnar", () => {
    expect(read("server/codegen/prompt.ts")).toContain("<next>");
    const chat = read("client/src/components/builder/BuilderChat.tsx");
    expect(chat).toContain("progress?.next");
    expect(chat).toContain("Næstu skref");
    expect(read("server/codegen/worker.ts")).toContain("next: result.next");
  });
});

describe("Phase 71 — gæðayfirferð vefs", () => {
  it("runtime tekur DOM-skjámynd þegar enginn ríkjandi canvas er til", () => {
    const vendor = read("client/src/runtime/vendor.tsx");
    expect(vendor).toContain("captureDom()");
    expect(vendor).toContain("/runtime/capture.js?v=");
    expect(read("client/src/runtime/capture.ts")).toContain("modern-screenshot");
    expect(read("scripts/build-runtime.mjs")).toContain("capture.js");
    expect(read("client/src/runtime/capture.ts")).toContain("context.sandbox = shadowSandbox()");
  });

  it("router greinir á milli leikja- og vefyfirferðar og Builder notar ráðgefandi borða", () => {
    const routers = read("server/routers.ts");
    expect(routers).toContain('kind: z.enum(["game", "site"])');
    expect(routers).toContain("reviewSiteVisual(");
    const builder = read("client/src/pages/Builder.tsx");
    expect(builder).toContain('kind: "site"');
    expect(builder).toContain("sessionStorage.setItem(reviewKey");
    expect(read("client/src/components/builder/BuilderPreview.tsx")).toContain("Laga atriðin · ókeypis");
  });
});

describe("Phase 71 — birt verkefni sem PWA", () => {
  const slug = "arkitektastofan-vor-ur-fade8aaf3c";

  it("manifest er afmarkað við slug og hefur PNG + maskable tákn", () => {
    const manifest = projectManifest({ name: "Arkitektastofan Vörður", slug, locale: "is-IS" });
    expect(manifest.start_url).toBe(`/share/${slug}`);
    expect(manifest.scope).toBe(`/share/${slug}`);
    expect(manifest.display).toBe("standalone");
    expect(manifest.icons.map(icon => icon.sizes)).toEqual(["any", "192x192", "512x512", "512x512"]);
    expect(manifest.icons.some(icon => icon.purpose === "maskable")).toBe(true);
    expect(shortAppName("Arkitektastofan Vörður")).toBe("Arkitektastofan");
    expect(shortAppName("Kaffi")).toBe("Kaffi");
  });

  it("tákn er ákveðið per slug og án texta (sharp þarf engin letur)", () => {
    expect(slugHue(slug)).toBe(slugHue(slug));
    expect(slugHue(slug)).not.toBe(slugHue("annad-verkefni-123"));
    const svg = projectIconSvg(slug);
    expect(svg).not.toContain("<text");
    expect(projectIconSvg(slug, true)).toContain('rx="0"');
  });

  it("service worker snertir aldrei mutations eða aðra uppruna og hreinsar eldri cache", () => {
    const sw = projectServiceWorker(slug, "49");
    expect(sw).toContain('if (request.method !== "GET") return;');
    expect(sw).toContain("url.origin !== self.location.origin");
    expect(sw).toContain(`amplify-share-${slug}-v49`);
    expect(sw).toContain("caches.delete");
    expect(() => new Function(sw)).not.toThrow();
  });

  it("haus birtrar síðu vísar á manifest, theme-color og apple-touch-icon", () => {
    const head = publishedHeadMarkup({ name: "Arkitektastofan Vörður", prompt: "Vefur", suggestion: null, publishedAt: new Date("2026-10-01") }, "https://amplify.is", slug);
    expect(head).toContain(`<link rel="manifest" href="/share/${slug}/manifest.webmanifest" />`);
    expect(head).toContain('<meta name="theme-color"');
    expect(head).toContain("apple-touch-icon");
    expect(pwaHeadMarkup(slug, `Nafn "með" <tag>`)).not.toContain("<tag>");
    const preview = read("client/src/pages/PublishedPreview.tsx");
    expect(preview).toContain("serviceWorker.register(`/share/${slug}/sw.js`");
    expect(preview).toContain("import.meta.env.PROD");
  });
});

describe("games are always English", () => {
  it("manifest lang is en for games and follows the project locale otherwise", () => {
    expect(projectManifest({ name: "G", slug: "g", locale: "is-IS", isGame: true }).lang).toBe("en");
    expect(projectManifest({ name: "S", slug: "s", locale: "is-IS" }).lang).toBe("is-IS");
  });
});
