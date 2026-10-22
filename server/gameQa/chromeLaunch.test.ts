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
