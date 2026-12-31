import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { answerQaRequest, findChrome, probeChromium, qaFetchPatterns, type Page } from "./chrome";

describe("chromium launcher", () => {
  it("reports a missing binary instead of throwing", async () => {
    const saved = process.env.GAME_QA_CHROME;
    process.env.GAME_QA_CHROME = "/nonexistent/chromium";
    try {
      expect(findChrome()).toBeNull();
      const r = await probeChromium();
      expect(r.ok).toBe(false);
      expect(r.error).toBe("no browser binary");
    } finally {
      if (saved === undefined) delete process.env.GAME_QA_CHROME;
      else process.env.GAME_QA_CHROME = saved;
    }
  });
  it.skipIf(!findChrome())("starts and opens a tab", async () => {
    const r = await probeChromium();
    expect(r.error).toBeUndefined();
    expect(r.ok).toBe(true);
  }, 60_000);
});

import { REMOTE_BROWSER } from "./chrome";
describe("remote browser", () => {
  it("is selected when GAME_QA_BROWSER_WS is set, and never leaks the token", async () => {
    expect(findChrome({ GAME_QA_BROWSER_WS: "wss://example.invalid/chromium?token=SECRET" } as NodeJS.ProcessEnv)).toBe(REMOTE_BROWSER);
    const prev = process.env.GAME_QA_BROWSER_WS;
    process.env.GAME_QA_BROWSER_WS = "wss://127.0.0.1:1/?token=SECRET";
    try {
      const r = await probeChromium();
      expect(r.ok).toBe(false);
      expect(JSON.stringify(r)).not.toContain("SECRET");
    } finally {
      if (prev === undefined) delete process.env.GAME_QA_BROWSER_WS; else process.env.GAME_QA_BROWSER_WS = prev;
    }
  });
});

describe("remote browser gets the app files from this server", () => {
  let server: Server;
  let origin = "";
  const hits: string[] = [];
  beforeAll(async () => {
    server = createServer((req, res) => {
      hits.push(`${req.method} ${req.url}`);
      if (req.url === "/manus-storage/a.png") return void res.writeHead(307, { location: "https://cdn.example/a.png" }).end();
      if (req.url !== "/runtime/vendor.js") return void res.writeHead(404, { "content-type": "text/plain" }).end("no");
      res.writeHead(200, { "content-type": "text/javascript" }).end("vendor()");
    });
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => void server.close());

  const answer = async (url: string, method = "GET") => {
    const sent: Array<{ command: string; params: any }> = [];
    const page = { send: async (command: string, params: any) => void sent.push({ command, params }) } as unknown as Page;
    await answerQaRequest(page, { requestId: "r1", request: { url, method } }, `${origin}/__amplify_qa__/x`, "<h1>game</h1>");
    expect(sent).toHaveLength(1);
    const { command, params } = sent[0];
    const header = (name: string) => params.responseHeaders?.find((item: { name: string }) => item.name.toLowerCase() === name)?.value;
    return { command, status: params.responseCode, type: header("content-type"), location: header("location"), body: Buffer.from(params.body ?? "", "base64").toString("utf8") };
  };

  it("pauses only the document locally, but the whole app origin remotely", () => {
    const url = "http://127.0.0.1:3000/__amplify_qa__/x";
    expect(qaFetchPatterns(url, false)).toEqual([{ urlPattern: url, requestStage: "Request" }]);
    expect(qaFetchPatterns(url, true)).toEqual([{ urlPattern: "http://127.0.0.1:3000/*", requestStage: "Request" }]);
  });
  it("answers the document from memory and relays the runtime", async () => {
    expect(await answer(`${origin}/__amplify_qa__/x`)).toMatchObject({ command: "Fetch.fulfillRequest", status: 200, type: "text/html; charset=utf-8", body: "<h1>game</h1>" });
    expect(hits).toEqual([]);
    expect(await answer(`${origin}/runtime/vendor.js`)).toMatchObject({ command: "Fetch.fulfillRequest", status: 200, type: "text/javascript", body: "vendor()" });
    expect(await answer(`${origin}/runtime/missing.js`)).toMatchObject({ command: "Fetch.fulfillRequest", status: 404 });
  });
  it("passes redirects on, so the page's CSP still decides", async () => {
    expect(await answer(`${origin}/manus-storage/a.png`)).toMatchObject({ status: 307, location: "https://cdn.example/a.png" });
  });
  it("never fetches another origin or a non-GET request for the browser", async () => {
    hits.length = 0;
    const otherPort = origin.replace(/\d+$/, port => String(Number(port) - 1));
    for (const url of ["http://169.254.169.254/latest/meta-data/", `${otherPort}/runtime/vendor.js`]) expect((await answer(url)).command).toBe("Fetch.failRequest");
    expect((await answer(`${origin}/api/public/submit`, "POST")).command).toBe("Fetch.failRequest");
    expect(hits).toEqual([]);
  });
});
