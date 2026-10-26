import { describe, expect, it } from "vitest";
import { clientIp, countryForRequest, countryFromHeaders, decideLang, isBot, landingRedirect, langFromAcceptLanguage, parseCookie } from "./geoLang";

function fakeReq(headers: Record<string, string>, query: Record<string, string> = {}) {
  return { headers, query, protocol: "https" } as never;
}
function fakeRes() {
  const set: Record<string, unknown> = {};
  return { set, setHeader: (k: string, v: unknown) => { set[k] = v; }, append: (k: string, v: unknown) => { set[k] = v; } } as never as { set: Record<string, unknown> };
}

describe("language routing", () => {
  it("reads country from common proxy headers", () => {
    expect(countryFromHeaders({ "cf-ipcountry": "is" })).toBe("IS");
    expect(countryFromHeaders({ "x-vercel-ip-country": "US" })).toBe("US");
    expect(countryFromHeaders({ "cf-ipcountry": "XX" })).toBeNull();
    expect(countryFromHeaders({})).toBeNull();
  });
  it("looks the country up from the visitor IP when no country header exists", () => {
    expect(countryForRequest({ "cf-connecting-ip": "85.220.100.1" })).toBe("IS");
    expect(countryForRequest({ "x-forwarded-for": "8.8.8.8, 10.0.0.1" })).toBe("US");
    expect(countryForRequest({ "cf-connecting-ip": "not-an-ip" })).toBeNull();
    expect(countryForRequest({})).toBeNull();
    expect(clientIp({ "x-forwarded-for": "::ffff:1.2.3.4, 5.6.7.8" })).toBe("1.2.3.4");
    expect(decideLang({ headers: { "cf-connecting-ip": "157.157.1.1", "accept-language": "en-US" } }).lang).toBe("is");
    expect(decideLang({ headers: { "cf-connecting-ip": "8.8.8.8", "accept-language": "is" } }).lang).toBe("is");
  });
  it("Iceland gets Icelandic, other countries English unless the browser prefers Icelandic", () => {
    expect(decideLang({ headers: { "cf-ipcountry": "IS", "accept-language": "en-US" } }).lang).toBe("is");
    expect(decideLang({ headers: { "cf-ipcountry": "DE", "accept-language": "is" } })).toMatchObject({ lang: "is", source: "accept-language" });
    expect(decideLang({ headers: { "cf-ipcountry": "DE", "accept-language": "de-DE,is;q=0.5" } }).lang).toBe("en");
  });
  it("falls back to Accept-Language, then English", () => {
    expect(langFromAcceptLanguage("is-IS,is;q=0.9")).toBe("is");
    expect(langFromAcceptLanguage("de-DE,en;q=0.8")).toBe("en");
    expect(decideLang({ headers: {} }).lang).toBe("en");
  });
  it("explicit ?lang and saved cookie beat geography", () => {
    expect(decideLang({ query: "en", headers: { "cf-ipcountry": "IS" } })).toMatchObject({ lang: "en", source: "query" });
    expect(decideLang({ cookie: "is", headers: { "cf-ipcountry": "US" } })).toMatchObject({ lang: "is", source: "cookie" });
    expect(parseCookie("a=1; amplify_lang=en", "amplify_lang")).toBe("en");
  });
  it("detects crawlers", () => {
    expect(isBot("Mozilla/5.0 (compatible; Googlebot/2.1)")).toBe(true);
    expect(isBot(undefined)).toBe(true);
    expect(isBot("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) AppleWebKit/605.1.15 Safari/604.1")).toBe(false);
  });
  const human = "Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/120 Safari/537.36";
  it("redirects humans from IS to EN only, never from /en but never crawlers", () => {
    expect(landingRedirect(fakeReq({ "cf-ipcountry": "US", "user-agent": human }), fakeRes() as never, "is")).toBe("/en");
    expect(landingRedirect(fakeReq({ "cf-ipcountry": "IS", "user-agent": human }), fakeRes() as never, "en")).toBeNull();
    expect(landingRedirect(fakeReq({ "cf-ipcountry": "IS", "user-agent": human }), fakeRes() as never, "is")).toBeNull();
    expect(landingRedirect(fakeReq({ "cf-ipcountry": "US", "user-agent": "Googlebot/2.1" }), fakeRes() as never, "is")).toBeNull();
  });
  it("an explicit choice is saved in a cookie and respected", () => {
    const res = fakeRes();
    const to = landingRedirect(fakeReq({ "cf-ipcountry": "IS", "user-agent": human }, { lang: "en" }), res as never, "is");
    expect(to).toBe("/en");
    expect(String(res.set["Set-Cookie"])).toContain("amplify_lang=en");
    expect(landingRedirect(fakeReq({ "cf-ipcountry": "IS", "user-agent": human, cookie: "amplify_lang=en" }), fakeRes() as never, "en")).toBeNull();
  });
});
