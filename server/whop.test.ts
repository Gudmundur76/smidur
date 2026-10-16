import { describe, expect, it } from "vitest";
import { SignJWT, exportSPKI, generateKeyPair } from "jose";
import { detectPlatform, isWhopOpenId, parseWhopView, whopOpenId } from "@shared/whop";
import { verifyWhopUserToken, whopEnabled, whopTokenConfigFromEnv } from "./whopAuth";

describe("whop helpers", () => {
  it("maps whop ids to openIds and rejects junk", () => {
    expect(whopOpenId("user_abc123XYZ")).toBe("wh_user_abc123XYZ");
    expect(isWhopOpenId("wh_user_abc123XYZ")).toBe(true);
    expect(isWhopOpenId("tg_123")).toBe(false);
    expect(() => whopOpenId("../etc")).toThrow();
    expect(whopOpenId("user_abc123XYZ").length).toBeLessThanOrEqual(64);
  });
  it("parses views and detects platform", () => {
    expect(parseWhopView("/experiences/exp_abc123")).toEqual({ kind: "experience", experienceId: "exp_abc123" });
    expect(parseWhopView("/dashboard/biz_abc123/x")).toEqual({ kind: "dashboard", companyId: "biz_abc123" });
    expect(parseWhopView("/discover")).toEqual({ kind: "discover" });
    expect(parseWhopView("/experiences/evil")).toBeNull();
    expect(detectPlatform({ pathname: "/experiences/exp_abc123" })).toBe("whop");
    expect(detectPlatform({ pathname: "/experiences/exp_abc123", telegramInitData: "x=1" })).toBe("telegram");
    expect(detectPlatform({ pathname: "/stofa" })).toBe("web");
  });
});

describe("verifyWhopUserToken", () => {
  const appId = "app_test123";
  async function setup() {
    const { publicKey, privateKey } = await generateKeyPair("ES256");
    const env = { WHOP_APP_ID: appId, WHOP_JWT_PUBLIC_KEY: await exportSPKI(publicKey) } as NodeJS.ProcessEnv;
    const config = await whopTokenConfigFromEnv(env);
    const sign = (claims: { sub?: string; aud?: string; exp?: string | number; iss?: string }) => {
      let jwt = new SignJWT({}).setProtectedHeader({ alg: "ES256" }).setIssuedAt();
      if (claims.sub) jwt = jwt.setSubject(claims.sub);
      jwt = jwt.setIssuer(claims.iss ?? "urn:whopcom:exp-proxy").setAudience(claims.aud ?? appId).setExpirationTime(claims.exp ?? "5m");
      return jwt.sign(privateKey);
    };
    return { config, sign, privateKey };
  }
  it("accepts a valid token", async () => {
    const { config, sign } = await setup();
    expect(await verifyWhopUserToken(await sign({ sub: "user_abc123XYZ" }), config)).toEqual({ whopUserId: "user_abc123XYZ", openId: "wh_user_abc123XYZ" });
  });
  it("rejects missing, wrong audience, expired, tampered and bad subject", async () => {
    const { config, sign } = await setup();
    expect(await verifyWhopUserToken(undefined, config)).toBeNull();
    expect(await verifyWhopUserToken(await sign({ sub: "user_abc123XYZ", aud: "app_other" }), config)).toBeNull();
    expect(await verifyWhopUserToken(await sign({ sub: "user_abc123XYZ", exp: Math.floor(Date.now() / 1000) - 60 }), config)).toBeNull();
    const good = await sign({ sub: "user_abc123XYZ" });
    expect(await verifyWhopUserToken(good.slice(0, -4) + "AAAA", config)).toBeNull();
    expect(await verifyWhopUserToken(await sign({ sub: "../x" }), config)).toBeNull();
    expect(await verifyWhopUserToken(await sign({ sub: "user_abc123XYZ", iss: "evil" }), config)).toBeNull();
    expect(await verifyWhopUserToken(await sign({}), config)).toBeNull();
  });
  it("rejects everything when no key is available and respects the feature flag", async () => {
    const { sign } = await setup();
    expect(await verifyWhopUserToken(await sign({ sub: "user_abc123XYZ" }), { appId, key: null })).toBeNull();
    expect(whopEnabled({ WHOP_ENABLED: "true", WHOP_APP_ID: appId } as NodeJS.ProcessEnv)).toBe(true);
    expect(whopEnabled({ WHOP_APP_ID: appId } as NodeJS.ProcessEnv)).toBe(false);
  });
});
