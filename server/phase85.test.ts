import { describe, expect, it } from "vitest";
import express from "express";
import { assertSafeDevDatabase, devOpenId, isLocalDevMode, registerDevLogin, registerDevStorage, safeStorageKey, useLocalStorage } from "./_core/devMode";
import { publicPlatformConfig } from "./_core/publicConfig";

const routes = (app: express.Express) =>
  (((app as any)._router?.stack ?? []) as any[]).map((l: any) => l.route?.path).filter(Boolean);

describe("Phase 85 — local developer mode", () => {
  it("is never active in production", () => {
    expect(isLocalDevMode({ NODE_ENV: "production", AMPLIFY_DEV_MODE: "1" } as any)).toBe(false);
    expect(isLocalDevMode({ NODE_ENV: "development" } as any)).toBe(false);
    expect(isLocalDevMode({ NODE_ENV: "development", AMPLIFY_DEV_MODE: "1" } as any)).toBe(true);
    expect(publicPlatformConfig({ NODE_ENV: "production", AMPLIFY_DEV_MODE: "1" } as any).devLogin).toBe(false);
  });

  it("does not register dev routes outside dev mode", () => {
    const prev = { ...process.env };
    process.env.NODE_ENV = "production"; process.env.AMPLIFY_DEV_MODE = "1";
    const app = express();
    registerDevLogin(app); registerDevStorage(app);
    expect(routes(app)).not.toContain("/api/dev/login");
    expect(routes(app)).not.toContain("/manus-storage/*");
    process.env = prev;
  });

  it("uses local storage only when Manus storage is absent", () => {
    const env = { NODE_ENV: "development", AMPLIFY_DEV_MODE: "1" } as any;
    expect(useLocalStorage(env)).toBe(true);
    expect(useLocalStorage({ ...env, MANUS_API_URL: "https://x", MANUS_API_KEY: "k" })).toBe(false);
  });

  it("rejects traversal and odd storage keys", () => {
    expect(safeStorageKey("visual-kit/a_1.png")).toBe("visual-kit/a_1.png");
    for (const bad of ["../x", "a/../b", "a//b", "a/./b", "", "a b", "a\\b"]) expect(safeStorageKey(bad)).toBeNull();
  });

  it("refuses to boot dev mode against the production database", () => {
    const env = { NODE_ENV: "development", AMPLIFY_DEV_MODE: "1", AMPLIFY_PROD_DB_HOSTS: "ep-polished-thunder-b1q6awra" } as any;
    expect(() => assertSafeDevDatabase({ ...env, DATABASE_URL: "postgresql://u:p@ep-polished-thunder-b1q6awra-pooler.c-5.eu-central-1.aws.neon.tech/amplify" })).toThrow(/production database/);
    expect(() => assertSafeDevDatabase({ ...env, DATABASE_URL: "postgresql://u:p@ep-square-base-bakr5g8i-pooler.c-8.eu-central-1.aws.neon.tech/neondb" })).not.toThrow();
  });

  it("namespaces dev users", () => {
    expect(devOpenId("Anna Þóra")).toBe("dev:anna-o-ra");
    expect(devOpenId("!!!")).toBe("dev:developer");
  });
});
