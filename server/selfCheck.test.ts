import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { AUTO_FIX_NOTICE, AUTO_FIX_WINDOW_MS, decideAutoFix, MAX_AUTO_FIX_ATTEMPTS } from "../shared/selfCheck";
import { RUNTIME_VERSION } from "../shared/codeFrame";

describe("Phase 49 — sjálfskoðun og sjálfvirk lagfæring", () => {
  it("boot-villa innan gluggans fer í sjálfvirka lagfæringu", () => {
    const mountedAt = 1_000_000;
    const decision = decideAutoFix({ errorAt: mountedAt + 5_000, mountedAt, attempts: 0, canFix: true });
    expect(decision).toEqual({ action: "auto-fix", attempt: 1 });
  });

  it("hámark á tilraunum per útgáfu — síðan handvirkur hnappur", () => {
    const mountedAt = 1_000_000;
    const decision = decideAutoFix({ errorAt: mountedAt + 5_000, mountedAt, attempts: MAX_AUTO_FIX_ATTEMPTS, canFix: true });
    expect(decision).toEqual({ action: "manual", reason: "attempts-exhausted" });
  });

  it("villa sem kemur seint (leikur í gangi) fer ALDREI í sjálfvirka lagfæringu", () => {
    const mountedAt = 1_000_000;
    const decision = decideAutoFix({ errorAt: mountedAt + AUTO_FIX_WINDOW_MS + 1, mountedAt, attempts: 0, canFix: true });
    expect(decision).toEqual({ action: "manual", reason: "late-error" });
  });

  it("án réttinda / meðan smíði stendur: handvirkt", () => {
    const decision = decideAutoFix({ errorAt: 5_000, mountedAt: 1_000, attempts: 0, canFix: false });
    expect(decision).toEqual({ action: "manual", reason: "forbidden" });
  });

  it("óþekktur mount-tími = handvirkt (öruggt sjálfgefið)", () => {
    const decision = decideAutoFix({ errorAt: 100_000, mountedAt: 0, attempts: 0, canFix: true });
    expect(decision.action).toBe("manual");
  });

  it("vendor-runtiminn hefur tóms-skjá varðhund og Builder/ProjectPreview eru tengd", () => {
    const vendor = readFileSync(join(process.cwd(), "client/src/runtime/vendor.tsx"), "utf8");
    expect(vendor).toContain("childElementCount === 0");
    expect(vendor).toContain("tómur #root");
    const builder = readFileSync(join(process.cwd(), "client/src/pages/Builder.tsx"), "utf8");
    expect(builder).toContain("decideAutoFix");
    expect(builder).toContain("handleRuntimeError");
    const preview = readFileSync(join(process.cwd(), "client/src/pages/ProjectPreview.tsx"), "utf8");
    expect(preview).toContain("decideAutoFix");
    expect(preview).toContain("AUTO_FIX_NOTICE");
  });

  it("RUNTIME_VERSION hækkaði fyrir varðhundinn", () => {
    expect(Number(RUNTIME_VERSION)).toBeGreaterThanOrEqual(40);
  });
});
