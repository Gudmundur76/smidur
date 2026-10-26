import { describe, expect, it, vi, afterAll } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { cleanNick, parseScoreInput, submitWebScore, utcDay, webTop } from "../gameScores";
import { resolveMcpSettings, SITE_MCP_TOOLS, PROJECT_MCP_TOOLS } from "../../shared/projectMcp";

const created: unknown[] = [];
vi.mock("../db", async orig => ({ ...(await orig<typeof import("../db")>()), createPublicEntityRecord: vi.fn(async (input: unknown) => { created.push(input); return { id: 77, projectName: "X", ownerOpenId: "o" }; }) }));
const alerts: string[][] = [];
vi.mock("../ownerAlerts", () => ({ alertOwner: (title: string, lines: string[]) => { alerts.push([title, ...lines]); return true; } }));
import { createSiteMcpServer } from "./siteMcp";

describe("web score input", () => {
  const ok = { slug: "rune-cascade", visitorId: "a".repeat(24), score: 1234.9 };
  it("accepts a sane score and floors it", () => expect(parseScoreInput(ok)?.score).toBe(1234));
  it("rejects negative, huge, NaN and malformed ids", () => {
    for (const bad of [{ ...ok, score: -1 }, { ...ok, score: 1e12 }, { ...ok, score: NaN }, { ...ok, score: "99" }, { ...ok, slug: "../x" }, { ...ok, visitorId: "zz" }]) expect(parseScoreInput(bad as never)).toBeNull();
  });
  it("cleans nicknames: no markup or links, short, fallback", () => {
    expect(cleanNick("<b>Ása</b>")).toBe("bÁsab");
    expect(cleanNick("x")).toBe("Player");
    expect(cleanNick("a".repeat(50)).length).toBe(16);
    expect(cleanNick(undefined)).toBe("Player");
  });
  it("utcDay is a UTC calendar day", () => expect(utcDay(new Date("2026-10-26T23:59:59Z"))).toBe("2026-10-26"));
});

describe("web leaderboard round trip (real database)", () => {
  const slug = `zz-score-test-${Date.now().toString(36)}`;
  afterAll(async () => {
    const { getDb } = await import("../db"); const { gameScores } = await import("../../drizzle/schema"); const { eq } = await import("drizzle-orm");
    await (await getDb())!.delete(gameScores).where(eq(gameScores.slug, slug));
  });
  it("keeps each visitor's best, ranks, and splits today from all-time", async () => {
    const a = "a".repeat(24), b = "b".repeat(24);
    await submitWebScore({ slug, visitorId: a, score: 100, nick: "Ann" });
    await submitWebScore({ slug, visitorId: a, score: 50, nick: "Ann" });
    const r = await submitWebScore({ slug, visitorId: b, score: 300, nick: "Bo" });
    expect(r.rankAllTime).toBe(1);
    const all = await webTop(slug, 10);
    expect(all.rows.map(x => [x.nick, x.score])).toEqual([["Bo", 300], ["Ann", 100]]);
    expect(all.plays).toBe(3);
    const yesterday = await webTop(slug, 10, "2000-01-01");
    expect(yesterday.rows).toEqual([]);
    expect((await webTop(slug, 10, utcDay())).rows.length).toBe(2);
  });
});

describe("defaults and contact-form tool", () => {
  it("contact form and write tools are never on by default", () => {
    const s = resolveMcpSettings(null, SITE_MCP_TOOLS.map(t => t.id));
    expect(s.tools).not.toContain("submit_contact_form");
    expect(s.tools).not.toContain("create_item");
    expect(s.tools).toContain("get_pages");
  });
  it("games get the daily challenge by default", () => expect(resolveMcpSettings(null).tools).toContain("get_daily_challenge"));
  it("the game tool list has no write tools", () => expect(PROJECT_MCP_TOOLS.some(t => t.write)).toBe(false));

  const forms = [{ id: "contact", label: "Contact", pluralLabel: "Contacts", fields: [{ id: "email", label: "Email", type: "email" }, { id: "msg", label: "Message", type: "longtext" }] }];
  const site = (tools: string[], withForms = true) => ({ id: 1, name: "Studio", slug: "studio-x", description: "", pages: [], mcp: { enabled: true, tools: tools as never, entities: [], writeEntities: [] }, forms: withForms ? forms : [] });
  async function connect(s: ReturnType<typeof createSiteMcpServer>) { const [a, b] = InMemoryTransport.createLinkedPair(); const c = new Client({ name: "t", version: "1" }); await Promise.all([s.connect(a), c.connect(b)]); return c; }
  const names = (x: ReturnType<typeof createSiteMcpServer>) => Object.keys((x as unknown as { _registeredTools: object })._registeredTools);
  it("is hidden unless the owner turned it on and the site has an open form", () => {
    expect(names(createSiteMcpServer(site(["get_pages"]), "https://amplify.is"))).not.toContain("submit_contact_form");
    expect(names(createSiteMcpServer(site(["submit_contact_form"], false), "https://amplify.is"))).not.toContain("submit_contact_form");
    expect(names(createSiteMcpServer(site(["submit_contact_form"]), "https://amplify.is"))).toContain("submit_contact_form");
  });
  it("previews first, sends only with confirm, alerts the owner without the message body", async () => {
    created.length = 0; alerts.length = 0;
    const c = await connect(createSiteMcpServer(site(["submit_contact_form"]), "https://amplify.is", undefined, `ip-${Date.now()}`));
    const data = { email: "a@b.is", msg: "SECRET-BODY hello" };
    const prev = await c.callTool({ name: "submit_contact_form", arguments: { form: "contact", data } });
    expect(JSON.stringify(prev.content)).toContain("preview");
    expect(created.length).toBe(0);
    const sent = await c.callTool({ name: "submit_contact_form", arguments: { form: "contact", data, confirm: true } });
    expect(JSON.stringify(sent.content)).toContain("sent");
    expect(created).toEqual([{ publicSlug: "studio-x", entityId: "contact", data }]);
    expect(JSON.stringify(alerts)).not.toContain("SECRET-BODY");
    const bad = await c.callTool({ name: "submit_contact_form", arguments: { form: "users", data, confirm: true } });
    expect(bad.isError).toBe(true);
    expect(created.length).toBe(1);
  });
  it("is rate limited per visitor", async () => {
    const c = await connect(createSiteMcpServer(site(["submit_contact_form"]), "https://amplify.is", undefined, `rl-${Date.now()}`));
    let blocked = false;
    for (let i = 0; i < 8; i++) { const r = await c.callTool({ name: "submit_contact_form", arguments: { form: "contact", data: { email: "a@b.is" }, confirm: true } }); if (r.isError) blocked = true; }
    expect(blocked).toBe(true);
  });
});
