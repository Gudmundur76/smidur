import { describe, expect, it } from "vitest";
import { enforceVisualAssetRateLimit } from "./visualKit";

describe("Visual Kit safety gates", () => {
  it("allows three image generations and blocks the fourth in one minute", () => {
    const identity = `visual-test-${Date.now()}`;
    const now = 1_000_000;
    expect(() => enforceVisualAssetRateLimit(identity, now)).not.toThrow();
    expect(() => enforceVisualAssetRateLimit(identity, now + 1)).not.toThrow();
    expect(() => enforceVisualAssetRateLimit(identity, now + 2)).not.toThrow();
    expect(() => enforceVisualAssetRateLimit(identity, now + 3)).toThrow("hámarki");
    expect(() => enforceVisualAssetRateLimit(identity, now + 60_000)).not.toThrow();
  });
});
