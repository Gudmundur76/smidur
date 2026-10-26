import { describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { SITE_MCP_TOOLS, WRITE_MCP_TOOLS, resolveMcpSettings } from "../../shared/projectMcp";
import { createSiteMcpServer, type PublicSite } from "./siteMcp";

const ids = SITE_MCP_TOOLS.map(t => t.id);
const site = (over: Partial<PublicSite> = {}): PublicSite => ({
  id: 1, name: "Demo", slug: "demo", description: "d", pages: [],
  mcp: { enabled: true, tools: ids, entities: [], writeEntities: ["booking"] },
  writable: [{ id: "booking", label: "Tími", pluralLabel: "Tímar", fields: [{ id: "title", label: "Heiti", type: "text", required: true }] }],
  ...over,
});
async function connect(s: PublicSite, auth?: Parameters<typeof createSiteMcpServer>[2]) {
  const server = createSiteMcpServer(s, "https://amplify.is", auth);
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "t", version: "1" });
  await Promise.all([server.connect(b), client.connect(a)]);
  return client;
}
const text = (r: unknown) => (r as { content: { text: string }[] }).content[0].text;

describe("write tools", () => {
  it("are never in the defaults and need an explicit opt-in", () => {
    const d = resolveMcpSettings(null, ids);
    expect(d.tools.some(t => WRITE_MCP_TOOLS.includes(t))).toBe(false);
    expect(d.writeEntities).toEqual([]);
    expect(resolveMcpSettings({ tools: ["create_item"], writeEntities: ["booking", "Bad Id", 5] }, ids)).toMatchObject({ tools: ["create_item"], writeEntities: ["booking"] });
  });
  it("do not exist without a write-scoped sign-in", async () => {
    expect((await (await connect(site())).listTools()).tools.map(t => t.name)).not.toContain("create_item");
    const readOnly = await connect(site(), { scope: "data:read", call: vi.fn() });
    expect((await readOnly.listTools()).tools.map(t => t.name)).not.toContain("create_item");
  });
  it("preview first, save only with confirm=true, and never offer delete", async () => {
    const call = vi.fn(async () => ({ status: 201, body: { ok: true, item: { id: 7, data: { title: "x" } } } }));
    const c = await connect(site(), { scope: "data:read data:write", call });
    const names = (await c.listTools()).tools.map(t => t.name);
    expect(names).toContain("create_item");
    expect(names.some(n => /delete|remove|pay|send/.test(n))).toBe(false);
    const preview = await c.callTool({ name: "create_item", arguments: { entity: "booking", data: { title: "x" } } });
    expect(JSON.parse(text(preview)).preview).toBe(true);
    expect(call).not.toHaveBeenCalled();
    const saved = await c.callTool({ name: "create_item", arguments: { entity: "booking", data: { title: "x" }, confirm: true } });
    expect(call).toHaveBeenCalledWith("POST", "/data/booking", { data: { title: "x" } });
    expect(JSON.parse(text(saved)).id).toBe(7);
    await c.callTool({ name: "update_item", arguments: { entity: "booking", id: 7, data: { title: "y" }, confirm: true } });
    expect(call).toHaveBeenLastCalledWith("PATCH", "/data/booking/7", { data: { title: "y" } });
  });
  it("refuses collections the owner did not allow and surfaces access-rule rejections", async () => {
    const call = vi.fn(async () => ({ status: 403, body: { ok: false, error: "Not allowed" } }));
    const c = await connect(site(), { scope: "data:write", call });
    const other = await c.callTool({ name: "create_item", arguments: { entity: "customer", data: {}, confirm: true } });
    expect((other as { isError?: boolean }).isError).toBe(true);
    expect(call).not.toHaveBeenCalled();
    const denied = await c.callTool({ name: "create_item", arguments: { entity: "booking", data: { title: "x" }, confirm: true } });
    expect(text(denied)).toContain("Not saved (403)");
  });
});
