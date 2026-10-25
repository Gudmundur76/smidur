import { describe, expect, it } from "vitest";
import { BUILD_SCOPE, TEMPLATE_CATALOG, hasBuildScope } from "./platformTools";
describe("platform MCP tools", () => {
  it("only keys with the build scope may build or publish", () => {
    expect(hasBuildScope({ tokenId: 1, openId: "x", scopes: ["read", "export"] })).toBe(false);
    expect(hasBuildScope({ tokenId: 1, openId: "x", scopes: ["read", "export", BUILD_SCOPE] })).toBe(true);
  });
  it("lists the engine templates incl. website; all games are 2D", () => {
    const ids = TEMPLATE_CATALOG.map(t => t.id);
    expect(ids).toEqual(expect.arrayContaining(["match3", "quiz", "idle", "td", "platformer", "runner", "tafl", "website"]));
    expect(TEMPLATE_CATALOG.every(t => !/3d/i.test(t.say))).toBe(true);
  });
});
