import { describe, expect, it } from "vitest";
import { findChrome, probeChromium } from "./chrome";

describe("chromium launcher", () => {
  it("reports a missing binary instead of throwing", async () => {
    const saved = process.env.GAME_QA_CHROME;
    process.env.GAME_QA_CHROME = "/nonexistent/chromium";
    try {
      expect(findChrome()).toBeNull();
      const r = await probeChromium();
      expect(r.ok).toBe(false);
      expect(r.error).toBe("no browser binary");
    } finally {
      if (saved === undefined) delete process.env.GAME_QA_CHROME;
      else process.env.GAME_QA_CHROME = saved;
    }
  });
  it.skipIf(!findChrome())("starts and opens a tab", async () => {
    const r = await probeChromium();
    expect(r.error).toBeUndefined();
    expect(r.ok).toBe(true);
  }, 60_000);
});

import { REMOTE_BROWSER } from "./chrome";
describe("remote browser", () => {
  it("is selected when GAME_QA_BROWSER_WS is set, and never leaks the token", async () => {
    expect(findChrome({ GAME_QA_BROWSER_WS: "wss://example.invalid/chromium?token=SECRET" } as NodeJS.ProcessEnv)).toBe(REMOTE_BROWSER);
    const prev = process.env.GAME_QA_BROWSER_WS;
    process.env.GAME_QA_BROWSER_WS = "wss://127.0.0.1:1/?token=SECRET";
    try {
      const r = await probeChromium();
      expect(r.ok).toBe(false);
      expect(JSON.stringify(r)).not.toContain("SECRET");
    } finally {
      if (prev === undefined) delete process.env.GAME_QA_BROWSER_WS; else process.env.GAME_QA_BROWSER_WS = prev;
    }
  });
});
