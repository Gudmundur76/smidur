import { createHash } from "node:crypto";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { registerOpenRouterConnect } from "./_core/openRouterKey";
import { inThisProcess, type Ask } from "./_core/sqliteDb";

const PUBLIC = "https://trial.example";
const KEY = "sk-or-v1-only-for-this-test";

describe("connecting OpenRouter with one press", () => {
  const servers: Server[] = [];
  let ask: Ask;
  let user: { role: string } | null;
  let exchanges: Array<Record<string, string>>;
  const realFetch = fetch;

  /** A server that has just started. */
  async function start() {
    const app = express();
    await registerOpenRouterConnect(app, ask, async () => {
      if (!user) throw new Error("not signed in");
      return user;
    });
    const server = await new Promise<Server>(resolve => { const listening = app.listen(0, "127.0.0.1", () => resolve(listening)); });
    servers.push(server);
    const site = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    return (path: string, cookie = "") => realFetch(`${site}/api/openrouter/${path}`, { redirect: "manual", headers: { cookie, "accept-language": "is" } });
  }
  async function begin(visit: Awaited<ReturnType<typeof start>>) {
    const response = await visit("connect");
    const address = new URL(response.headers.get("location")!);
    return { address, state: address.searchParams.get("state")!, cookie: response.headers.getSetCookie()[0].split(";")[0] };
  }

  beforeEach(async () => {
    vi.stubEnv("MANUS_JWT_SECRET", "test-secret-that-is-long-enough");
    vi.stubEnv("AMPLIFY_PUBLIC_ORIGIN", PUBLIC);
    vi.stubEnv("OPENROUTER_API_KEY", "");
    ask = await inThisProcess(":memory:");
    user = { role: "admin" };
    exchanges = [];
    vi.stubGlobal("fetch", async (address: string, init: RequestInit) => {
      expect(address).toBe("https://openrouter.ai/api/v1/auth/keys");
      exchanges.push(JSON.parse(init.body as string));
      return exchanges.at(-1)!.code === "good" ? Response.json({ key: KEY }) : Response.json({ error: "Invalid code" }, { status: 403 });
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    for (const server of servers.splice(0)) server.close();
  });

  it("gives the builder a key that it still has after a restart, and never stores it as it is", async () => {
    const visit = await start();
    const { address, state, cookie } = await begin(visit);
    expect([address.origin + address.pathname, address.searchParams.get("callback_url")]).toEqual(["https://openrouter.ai/auth", `${PUBLIC}/api/openrouter/callback`]);
    const page = await visit(`callback?code=good&state=${state}`, cookie);
    expect([page.status, await page.text()]).toEqual([200, expect.stringContaining("OpenRouter er tengt")]);
    expect(createHash("sha256").update(exchanges[0].code_verifier).digest("base64url")).toBe(address.searchParams.get("code_challenge"));
    expect(process.env.OPENROUTER_API_KEY).toBe(KEY);
    expect(JSON.stringify((await ask({ sql: "SELECT * FROM server_settings", params: [] })).rows)).not.toContain(KEY);
    process.env.OPENROUTER_API_KEY = "";
    await start();
    expect(process.env.OPENROUTER_API_KEY).toBe(KEY);
    process.env.OPENROUTER_API_KEY = "sk-or-from-the-settings";
    await start();
    expect(process.env.OPENROUTER_API_KEY).toBe("sk-or-from-the-settings");
  });

  it("is only for an admin, who is asked to sign in first", async () => {
    const visit = await start();
    user = null;
    expect((await visit("connect")).headers.get("location")).toBe("/api/login?returnTo=%2Fapi%2Fopenrouter%2Fconnect");
    user = { role: "user" };
    expect((await visit("connect")).status).toBe(403);
    user = { role: "admin" };
    const { state, cookie } = await begin(visit);
    user = { role: "user" };
    expect((await visit(`callback?code=good&state=${state}`, cookie)).status).toBe(403);
    expect(exchanges).toEqual([]);
  });

  it("only finishes what was started in the same browser", async () => {
    const visit = await start();
    const { state, cookie } = await begin(visit);
    for (const [path, sent] of [[`callback?code=good&state=${state}`, ""], ["callback?code=good&state=other", cookie], [`callback?state=${state}`, cookie], ["callback?error=access_denied", cookie]]) {
      expect((await visit(path, sent)).status, path).toBe(403);
    }
    expect(exchanges).toEqual([]);
    expect((await visit(`callback?code=bad&state=${state}`, cookie)).status).toBe(502);
    expect(process.env.OPENROUTER_API_KEY).toBe("");
  });
});
