import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { clientIp } from "./sharedRateLimit";
import { downloadName, parseDownloadName } from "./mcp/server";

const src = readFileSync(new URL("./mcp/server.ts", import.meta.url), "utf8");

describe("Phase 93 — MCP security hardening", () => {
  it("clientIp prefers Cloudflare and ignores a client-supplied left-most X-Forwarded-For", () => {
    expect(clientIp({ headers: { "cf-connecting-ip": "203.0.113.9", "x-forwarded-for": "1.1.1.1, 203.0.113.9" } })).toBe("203.0.113.9");
    expect(clientIp({ headers: { "x-forwarded-for": "6.6.6.6, 198.51.100.4" } })).toBe("198.51.100.4");
    expect(clientIp({ headers: { "cf-connecting-ip": "not an ip; drop table" }, socket: { remoteAddress: "10.0.0.1" } })).toBe("10.0.0.1");
  });

  it("download links are bound to the issuing token and expire", () => {
    const now = 1_800_000_000_000;
    const name = downloadName(42, now);
    expect(parseDownloadName(name, now)).toEqual({ name, tokenId: 42 });
    expect(parseDownloadName(name, now + 61 * 60 * 1000)).toBe("expired");
    for (const bad of ["..%2f..%2fetc%2fpasswd", "1900000000000-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA.zip", `${now + 1000}-x-${"A".repeat(32)}.zip`]) {
      expect(parseDownloadName(bad, now)).toBeNull();
    }
    expect(src).toContain("isApiTokenActive(parsed.tokenId)");
  });

  it("read_export_file only accepts manifest paths and own properties", () => {
    expect(src).toContain("Object.hasOwn(built.result.files, key)");
    expect(src).toContain('part === ".."');
  });

  it("rate limits are shared across instances and failed auth is throttled per address", () => {
    expect(src).toContain("enforceSharedMcpLimit(`calls:${identity.tokenId}`");
    expect(src).toContain("enforceSharedMcpLimit(`export:${identity.tokenId}`");
    expect(src).toContain("sharedRateBlocked(`mcp:authfail:${ip}`");
    expect(src.indexOf("requireProjectAccess(db, identity.openId, projectId, \"editor\")")).toBeLessThan(src.indexOf("const cached = exportCache.get(key)"));
  });
});
