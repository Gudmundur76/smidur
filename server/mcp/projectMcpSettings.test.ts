import { describe, expect, it } from "vitest";
import { PROJECT_MCP_TOOLS, resolveMcpSettings } from "../../shared/projectMcp";
import { publishedHeadMarkup } from "../publishedPages";
import { createGameMcpServer } from "./projectMcp";

const base = { name: "Rune Test", prompt: "A puzzle game", suggestion: null, publishedAt: new Date("2026-01-01") };

describe("project MCP owner settings", () => {
  it("defaults to enabled with every read-only tool", () => {
    expect(resolveMcpSettings(null)).toEqual({ enabled: true, tools: PROJECT_MCP_TOOLS.map(t => t.id), entities: [], writeEntities: [] });
    expect(PROJECT_MCP_TOOLS.every(t => t.write === false)).toBe(true);
  });
  it("drops unknown or write-like tool ids and honours enabled=false", () => {
    const s = resolveMcpSettings({ enabled: false, tools: ["get_faq", "delete_everything", "submit_contact_form"] });
    expect(s).toEqual({ enabled: false, tools: ["get_faq"], entities: [], writeEntities: [] });
  });
  it("registers only the tools the owner left on", async () => {
    const server = createGameMcpServer(
      { name: "Rune Test", slug: "rune-test", publishedAt: null, listing: {} as never, mcp: { enabled: true, tools: ["get_faq"], entities: [], writeEntities: [] } },
      "https://amplify.is",
    );
    const registered = Object.keys((server as unknown as { _registeredTools: Record<string, unknown> })._registeredTools);
    expect(registered).toEqual(["get_faq"]);
  });
  it("advertises the endpoint in head markup only for games with MCP on", () => {
    const on = publishedHeadMarkup({ ...base, listing: { a: 1 }, mcp: null }, "https://amplify.is", "rune-test");
    expect(on).toContain("https://amplify.is/share/rune-test/mcp");
    expect(on).toContain('"@type":"WebAPI"');
    expect(publishedHeadMarkup({ ...base, listing: { a: 1 }, mcp: { enabled: false, tools: [] } }, "https://amplify.is", "rune-test")).not.toContain("WebAPI");
    expect(publishedHeadMarkup({ ...base, listing: null }, "https://amplify.is", "x")).not.toContain("WebAPI");
  });
});
