import { describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { bearerToken, generateToken, hashToken, looksLikeToken } from "./mcp/tokens";
import { McpRateLimitError, createAmplifyMcpServer, downloadName, enforceMcpRateLimit, parseDownloadName } from "./mcp/server";
import { buildExportDocument, imageKeysFrom } from "./exportStatic";

describe("Phase 83 — MCP tokens", () => {
  it("generates amp_ tokens and hashes them (sha256 hex)", () => {
    const { token, hash, prefix } = generateToken();
    expect(looksLikeToken(token)).toBe(true);
    expect(token.startsWith("amp_")).toBe(true);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).toBe(hashToken(token));
    expect(prefix).toBe(token.slice(0, 12));
    expect(generateToken().token).not.toBe(token);
  });
  it("parses only well-formed bearer headers", () => {
    const { token } = generateToken();
    expect(bearerToken(`Bearer ${token}`)).toBe(token);
    expect(bearerToken(`bearer ${token}`)).toBe(token);
    expect(bearerToken(token)).toBeNull();
    expect(bearerToken("Bearer amp_short")).toBeNull();
    expect(bearerToken(undefined)).toBeNull();
  });
});

describe("Phase 83 — downloads and limits", () => {
  it("download names embed expiry and accept the storage hash suffix", () => {
    const now = 1_800_000_000_000;
    const name = downloadName(7, now);
    expect(parseDownloadName(name, now)).toEqual({ name, tokenId: 7 });
    const hashed = name.replace(/\.zip$/, "_1a2b3c4d.zip");
    expect(parseDownloadName(hashed, now)).toEqual({ name: hashed, tokenId: 7 });
    expect(parseDownloadName(name, now + 2 * 60 * 60 * 1000)).toBe("expired");
    expect(parseDownloadName("../../etc/passwd", now)).toBeNull();
    expect(parseDownloadName("123-abc.zip", now)).toBeNull();
  });
  it("rate limits per key per minute", () => {
    const key = `test-${Math.random()}`;
    for (let i = 0; i < 3; i++) enforceMcpRateLimit(key, 3, 1000 + i);
    expect(() => enforceMcpRateLimit(key, 3, 1010)).toThrow(McpRateLimitError);
    expect(() => enforceMcpRateLimit(key, 3, 70_000)).not.toThrow();
  });
});

describe("Phase 83 — static export for games", () => {
  const bundle = 'const BASE="/manus-storage/visual-kit/";load(BASE+"p79-hero-757364_d08277b0.png");fetch(BASE+"p81-seeker-atlas_2a6ca011.json");';
  it("finds hashed file names joined to the visual-kit base", () => {
    const keys = imageKeysFrom([bundle, ""]);
    expect(keys).toContain("visual-kit/p79-hero-757364_d08277b0.png");
    expect(keys).toContain("visual-kit/p81-seeker-atlas_2a6ca011.json");
  });
  it("ignores bare names when the bundle has no visual-kit base", () => {
    expect(imageKeysFrom(['load("p79-hero-757364_d08277b0.png")'])).toEqual([]);
  });
  it("rewrites the base to assets/, fixes font paths and sets lang", () => {
    const html = buildExportDocument({ title: "G", bundle, css: "", submitBase: null, images: new Map(), prefixLocal: true, lang: "en" });
    expect(html).toContain('BASE="assets/"');
    expect(html).not.toContain("/manus-storage/visual-kit/");
    expect(html).toContain('<html lang="en">');
    expect(html).toContain('url("fonts/');
    expect(html).not.toContain("fonts/runtime/fonts/");
  });
  it("keeps the remote proxy when some assets could not be copied", () => {
    const html = buildExportDocument({ title: "G", bundle, css: "", submitBase: "https://amplify.is", images: new Map(), prefixLocal: false });
    expect(html).toContain("https://amplify.is/api/media/visual-kit/");
    expect(html).toMatch(/img-src 'self' data: blob: https:\/\/amplify\.is/);
  });
});

describe("Phase 83 — MCP server", () => {
  it("lists the five read-only Amplify tools plus the build tools (step 2)", async () => {
    const server = createAmplifyMcpServer({ tokenId: 1, openId: "test", scopes: ["read", "export"] });
    const client = new Client({ name: "test", version: "1.0.0" });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(a), client.connect(b)]);
    const { tools } = await client.listTools();
    expect(tools.map(tool => tool.name).sort()).toEqual([
      "amplify_export_project",
      "amplify_get_build_status",
      "amplify_get_project",
      "amplify_list_projects",
      "amplify_read_export_file",
      "amplify_create_project", "amplify_get_project_status", "amplify_list_templates", "amplify_publish_project",
    ].sort());
    const writers = new Set(["amplify_create_project", "amplify_publish_project"]);
    for (const tool of tools.filter(t => !writers.has(t.name))) {
      expect(tool.annotations?.readOnlyHint).toBe(true);
      expect(tool.annotations?.destructiveHint).toBe(false);
      expect(tool.description?.length ?? 0).toBeGreaterThan(40);
    }
    await client.close();
  });
});
