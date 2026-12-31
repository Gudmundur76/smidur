import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { detectTenantMode } from "../client/src/whiteLabel/tenantEnv";
import { isTrustedBrowserOrigin, publicOrigin, secureOrigin } from "./_core/origin";
import { publicPlatformConfig } from "./_core/publicConfig";
import { isKnownSpaRoute } from "./_core/static";
import { pingIndexNow, sharePageUrl } from "./indexNow";
import { isMainHost } from "./whiteLabel/store";

const HOST = "smidur-prufa.example.workers.dev";
const env = (values: Record<string, string>) => values as NodeJS.ProcessEnv;

/** The builder at another address than amplify.is (AMPLIFY_PUBLIC_ORIGIN). */
describe("public address", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("is amplify.is unless a proper https address is set", () => {
    expect(publicOrigin(env({}))).toBe("https://amplify.is");
    expect(publicOrigin(env({ AMPLIFY_PUBLIC_ORIGIN: `https://${HOST}/` }))).toBe(`https://${HOST}`);
    for (const wrong of ["", "example.is", "http://example.is", "javascript:alert(1)"]) expect(publicOrigin(env({ AMPLIFY_PUBLIC_ORIGIN: wrong })), wrong).toBe("https://amplify.is");
    expect(secureOrigin("http://localhost:3000")).toBe("http://localhost:3000");
  });

  it("is trusted for requests that change something, and its neighbours are not", () => {
    const at = { production: true, env: env({ AMPLIFY_PUBLIC_ORIGIN: `https://${HOST}` }) };
    expect(isTrustedBrowserOrigin(`https://${HOST}`, at)).toBe(true);
    expect(isTrustedBrowserOrigin("https://other.example.workers.dev", at)).toBe(false);
  });

  it("is the app itself and not a partner's own domain", () => {
    expect([isMainHost(HOST), isKnownSpaRoute("/no-such-page", HOST)]).toEqual([false, true]);
    vi.stubEnv("AMPLIFY_PUBLIC_ORIGIN", `https://${HOST}`);
    expect([isMainHost(HOST), isKnownSpaRoute("/no-such-page", HOST)]).toEqual([true, false]);
    expect(isMainHost("partner.example")).toBe(false);
    const page = { hostname: HOST, pathname: "/stofa" };
    expect(detectTenantMode(page)?.kind).toBe("domain");
    vi.stubGlobal("window", { __MANUS_CONFIG__: publicPlatformConfig() });
    expect(detectTenantMode(page)).toBeNull();
    expect(detectTenantMode({ ...page, hostname: "partner.example" })?.kind).toBe("domain");
  });

  it("offers the login on app.amplify.is only when it is set up", () => {
    expect(publicPlatformConfig(env({}))).toMatchObject({ amplifyLogin: false, publicHost: "amplify.is" });
    expect(publicPlatformConfig(env({ AMPLIFY_LOGIN_ISSUER: "https://app.amplify.is" })).amplifyLogin).toBe(true);
  });

  it("does not tell search engines about amplify.is from another address", async () => {
    vi.stubEnv("AMPLIFY_PUBLIC_ORIGIN", `https://${HOST}`);
    const staticDir = fs.mkdtempSync(path.join(os.tmpdir(), "inow-"));
    const key = "0123456789abcdef0123456789abcdef";
    fs.writeFileSync(path.join(staticDir, `${key}.txt`), key);
    const fetchImpl = vi.fn(async () => new Response(null, { status: 202 }));
    expect(await pingIndexNow([sharePageUrl("quiet-test")], { staticDir, fetchImpl, force: true })).toBe("skipped");
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
