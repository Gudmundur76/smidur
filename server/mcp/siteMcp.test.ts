import { describe, expect, it } from "vitest";
import { publicPagesFromSpec, searchPages, createSiteMcpServer } from "./siteMcp";
import { resolveMcpSettings, SITE_MCP_TOOLS } from "../../shared/projectMcp";
import type { AppPage } from "../../shared/appSpec";

const pages = [
  { id: "home", title: "Heim", path: "/", layout: "landing", sections: [{ type: "hero", heading: "Kaffihús í Reykjavík", body: "Nýbakað brauð alla daga." }, { type: "features", heading: "Matseðill", items: [{ title: "Súrdeigsbrauð", body: "Bakað á staðnum" }] }] },
  { id: "admin", title: "Pantanir", path: "/pantanir", layout: "table", entityId: "order", sections: [{ type: "text", heading: "Leyndó", body: "private" }] },
] as unknown as AppPage[];

describe("site MCP", () => {
  it("exposes only copy pages, never entity-bound data pages", () => {
    const p = publicPagesFromSpec(pages);
    expect(p.map(x => x.path)).toEqual(["/"]);
    expect(p[0].text).toContain("Súrdeigsbrauð");
    expect(JSON.stringify(p)).not.toContain("private");
  });
  it("searches page text and ranks title hits first", () => {
    const p = publicPagesFromSpec(pages);
    expect(searchPages(p, "brauð")[0].path).toBe("/");
    expect(searchPages(p, "zzzz")).toEqual([]);
  });
  it("registers only enabled read-only tools", () => {
    const mcp = resolveMcpSettings({ enabled: true, tools: ["get_page", "submit_contact_form"] }, SITE_MCP_TOOLS.map(t => t.id));
    expect(mcp.tools).toEqual(["get_page"]);
    const s = createSiteMcpServer({ id: 1, name: "X", slug: "x", description: "", pages: publicPagesFromSpec(pages), mcp }, "https://amplify.is");
    expect(Object.keys((s as unknown as { _registeredTools: object })._registeredTools)).toEqual(["get_page"]);
  });
});

import { eligibleEntities, selectedEntities } from "./siteMcp";
import type { AppSpec } from "../../shared/appSpec";
describe("site MCP data contract", () => {
  const spec = {
    pages: [{ sections: [{ type: "contact", entityId: "msg" }] }],
    entities: [
      { id: "post", label: "Post", pluralLabel: "Posts", access: "public", fields: [{ id: "title", label: "Title", type: "text" }, { id: "mail", label: "Mail", type: "email" }, { id: "tel", label: "Tel", type: "phone" }] },
      { id: "msg", label: "Message", pluralLabel: "Messages", fields: [{ id: "body", label: "Body", type: "text" }] },
      { id: "inquiry", label: "Inquiry", pluralLabel: "Inquiries", fields: [{ id: "body", label: "Body", type: "text" }] },
      { id: "notes", label: "Note", pluralLabel: "Notes", access: "member-owned", fields: [{ id: "t", label: "T", type: "text" }] },
      { id: "feed", label: "Feed", pluralLabel: "Feed", access: "members-shared", fields: [{ id: "t", label: "T", type: "text" }] },
    ],
  } as unknown as AppSpec;
  it("only public-access collections are eligible; contact/inquiry/member data never", () => {
    expect(eligibleEntities(spec).map(e => e.id)).toEqual(["post"]);
  });
  it("strips email and phone fields", () => {
    expect(eligibleEntities(spec)[0].fields.map(f => f.id)).toEqual(["title"]);
  });
  it("owner opt-in is required and ineligible choices are ignored", () => {
    expect(selectedEntities(spec, [])).toEqual([]);
    expect(selectedEntities(spec, ["msg", "notes", "post"]).map(e => e.id)).toEqual(["post"]);
  });
  it("defaults to no exposed entities", () => {
    expect(resolveMcpSettings(null, SITE_MCP_TOOLS.map(t => t.id)).entities).toEqual([]);
    expect(resolveMcpSettings({ entities: ["post", "Bad id", 5] }, SITE_MCP_TOOLS.map(t => t.id)).entities).toEqual(["post"]);
  });
});
