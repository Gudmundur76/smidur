import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createLocalJWKSet, jwtVerify } from "jose";
import { serveContainerFile, servePublicFile, type FileStore } from "../cloudflare/src/files";
import { AUDIENCE, createKey, createPass, publicHalf } from "../cloudflare/src/oldDatabase";
import { forwarded, Runner, type Container } from "../cloudflare/src/runner";
import { OPENROUTER_DEFAULT_MODELS } from "./codegen/llm";
import { storageGetSignedUrl, storagePublicUrl, storagePut } from "./storage";

const SITE = "https://trial.example";
const OLD = "https://old.example";

/** An R2 bucket in memory. */
function memoryBucket() {
  const files = new Map<string, { data: ArrayBuffer; contentType: string }>();
  const bucket: FileStore["bucket"] = {
    async get(key) {
      const file = files.get(key);
      if (!file) return null;
      return { body: new Response(file.data).body, httpEtag: `"${file.data.byteLength}"`, writeHttpMetadata: headers => headers.set("Content-Type", file.contentType) };
    },
    async put(key, value, { httpMetadata }) {
      files.set(key, { data: await new Response(value).arrayBuffer(), contentType: httpMetadata.contentType });
    },
  };
  return { files, bucket };
}

describe("stored files on Cloudflare", () => {
  let store: ReturnType<typeof memoryBucket>;
  let old: Record<string, () => Response>;
  let copied: string[];
  const files = (): FileStore => ({ bucket: store.bucket, oldOrigin: OLD });
  const open = (address: string, method = "GET") => servePublicFile(new Request(`${SITE}/manus-storage/${address}`, { method }), files());

  beforeEach(() => {
    store = memoryBucket();
    old = {};
    copied = [];
    vi.stubEnv("AMPLIFY_FILES_URL", "http://files.internal");
    vi.stubEnv("AMPLIFY_PUBLIC_ORIGIN", SITE);
    vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
      const url = new URL(input);
      // What the container asks for goes to the Worker, as interceptOutboundHttp arranges it.
      if (url.host === "files.internal") return serveContainerFile(new Request(url, init), files());
      copied.push(url.href);
      return old[url.pathname]?.() ?? new Response("<Error/>", { status: 403, headers: { "Content-Type": "application/xml" } });
    });
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("keeps what the server stores and gives it to visitors under the same path as on Manus", async () => {
    const { key, url } = await storagePut("visual-kit/knight.png", Buffer.from("picture"), "image/png");
    expect(url).toBe(`/manus-storage/${key}`);
    expect(key).toMatch(/^visual-kit\/knight_[a-z0-9]+\.png$/);
    const page = await open(key);
    expect([page.status, page.headers.get("content-type"), await page.text()]).toEqual([200, "image/png", "picture"]);
    expect(page.headers.get("cache-control")).toContain("immutable");
    // Nothing that somebody uploaded may run as a page on the builder's own address.
    expect(page.headers.get("content-security-policy")).toContain("sandbox");
    expect(await (await fetch(await storageGetSignedUrl(key))).text()).toBe("picture");
    expect(await storagePublicUrl(key)).toBe(`${SITE}/manus-storage/${key}`);
    expect(copied).toEqual([]);
  });

  it("copies a file from the old address once, the first time somebody needs it", async () => {
    old["/manus-storage/visual-kit/old_1.glb"] = () => new Response("model", { headers: { "Content-Type": "model/gltf-binary", "Content-Length": "5" } });
    for (let visit = 0; visit < 2; visit += 1) {
      const res = await open("visual-kit/old_1.glb");
      expect([res.status, res.headers.get("content-type"), await res.text()]).toEqual([200, "model/gltf-binary", "model"]);
    }
    expect(copied).toEqual([`${OLD}/manus-storage/visual-kit/old_1.glb`]);
  });

  it("copies old files for the server too", async () => {
    old["/manus-storage/game/hut_2.webp"] = () => new Response("hut", { headers: { "Content-Type": "image/webp" } });
    expect(await (await fetch(await storageGetSignedUrl("game/hut_2.webp"))).text()).toBe("hut");
    expect(store.files.get("game/hut_2.webp")?.contentType).toBe("image/webp");
  });

  it("answers 404 and stores nothing when the old address does not have the file", async () => {
    old["/manus-storage/visual-kit/page_3.png"] = () => new Response("<html>", { headers: { "Content-Type": "text/html; charset=utf-8" } });
    expect((await open("visual-kit/missing_4.png")).status).toBe(404);
    expect((await open("visual-kit/page_3.png")).status).toBe(404);
    expect(store.files.size).toBe(0);
  });

  it("keeps exports private, takes no writes from visitors and refuses odd paths", async () => {
    const { key } = await storagePut("mcp-exports/project.zip", Buffer.from("source"), "application/zip");
    expect((await open(key)).status).toBe(404);
    expect((await open(encodeURIComponent(key))).status).toBe(404);
    expect(await (await fetch(await storageGetSignedUrl(key))).text()).toBe("source");
    for (const method of ["PUT", "POST", "DELETE"]) expect((await open("visual-kit/a.png", method)).status).toBe(405);
    for (const odd of ["", "..%2fsecret", "a//b", "a%2f..%2fb", "%E0%A4%A", "a%00b"]) expect((await open(odd)).status, odd).toBe(404);
    expect(copied).toEqual([]);
  });
});

describe("the pass to the old database", () => {
  it("can be checked with the public half of the key, which gives nothing else away", async () => {
    const key = await createKey();
    const shown = publicHalf(key);
    expect(Object.keys(shown).sort()).toEqual(["alg", "crv", "kid", "kty", "use", "x", "y"]);
    const pass = await createPass(key, SITE);
    const { payload } = await jwtVerify(pass, createLocalJWKSet({ keys: [shown] }), { issuer: SITE, audience: AUDIENCE });
    expect([payload.role, payload.exp! - payload.iat!]).toEqual(["authenticated", 3600]);
    const other = publicHalf({ ...(await createKey()), kid: key.kid });
    await expect(jwtVerify(pass, createLocalJWKSet({ keys: [other] }))).rejects.toThrow("signature");
  });
});

/** ctx.container with a builder in it that answers as soon as it has started. */
function fakeContainer() {
  const state = { running: false, version: "", image: "", builds: 0, deaf: 0, crashes: false, starts: 0, signals: [] as number[], timeouts: [] as number[], requests: [] as Request[] };
  let exited = () => undefined as void;
  const exit = () => { state.running = false; exited(); };
  const container: Container = {
    get running() { return state.running; },
    start({ image, labels }) {
      Object.assign(state, { running: !state.crashes, image, version: labels.version, starts: state.starts + 1 });
    },
    inspect: async () => (state.running ? { labels: { version: state.version } } : null),
    monitor: () => new Promise<void>(resolve => { exited = resolve; }),
    signal(signal) { state.signals.push(signal); setTimeout(exit, 0); },
    destroy: async () => exit(),
    setInactivityTimeout: async ms => void state.timeouts.push(ms),
    getTcpPort: () => ({
      fetch: async (input, init) => {
        const request = new Request(input, init);
        const { pathname } = new URL(request.url);
        if (!state.running || state.deaf-- > 0) throw new Error("connection refused");
        if (pathname === "/api/health") return Response.json({ status: "ok" });
        if (pathname === "/api/health/builds") return Response.json({ builds: state.builds });
        state.requests.push(request);
        return new Response(state.image);
      },
    }),
  };
  return { state, container };
}

describe("the container that runs the builder", () => {
  afterEach(() => { vi.restoreAllMocks(); });
  const visit = async (runner: Runner) => (await runner.fetch(new Request(`${SITE}/`))).text();
  const runnerFor = (container: Container, image: string, env: Record<string, string> = {}) => {
    const connect = vi.fn(async () => undefined);
    // A new Runner is what a restarted Durable Object has: it remembers nothing about the running container.
    return { runner: new Runner(container, async () => ({ image, env }), connect), connect };
  };

  it("starts once for visitors that arrive together, and answers them when it is ready", async () => {
    const { state, container } = fakeContainer();
    state.deaf = 1;
    const { runner, connect } = runnerFor(container, "v1");
    expect(await Promise.all([visit(runner), visit(runner), visit(runner)])).toEqual(["v1", "v1", "v1"]);
    expect([state.starts, connect.mock.calls.length, state.timeouts.length]).toEqual([1, 1, 1]);
  });

  it("goes on with a running container after a restart, and sets again what a restart loses", async () => {
    const { state, container } = fakeContainer();
    await visit(runnerFor(container, "v1").runner);
    const { runner, connect } = runnerFor(container, "v1");
    expect(await visit(runner)).toBe("v1");
    expect([state.starts, state.signals.length, connect.mock.calls.length, state.timeouts.length]).toEqual([1, 0, 1, 2]);
  });

  it("replaces the container after a deploy or a changed setting", async () => {
    const { state, container } = fakeContainer();
    await visit(runnerFor(container, "v1").runner);
    expect(await visit(runnerFor(container, "v2").runner)).toBe("v2");
    await visit(runnerFor(container, "v2", { OPENROUTER_API_KEY: "new" }).runner);
    expect([state.starts, state.signals]).toEqual([3, [15, 15]]);
  });

  it("lets a build finish in the old container first", async () => {
    const { state, container } = fakeContainer();
    await visit(runnerFor(container, "v1").runner);
    state.builds = 1;
    const { runner } = runnerFor(container, "v2");
    const start = Date.now();
    const clock = vi.spyOn(Date, "now");
    clock.mockReturnValue(start);
    expect(await visit(runner)).toBe("v1");
    state.builds = 0;
    clock.mockReturnValue(start + 59_000);
    expect(await visit(runner)).toBe("v1");
    clock.mockReturnValue(start + 60_000);
    expect(await visit(runner)).toBe("v2");
  });

  it("reports a container that stops while starting, and tries again for the next visitor", async () => {
    const { state, container } = fakeContainer();
    state.crashes = true;
    const { runner } = runnerFor(container, "v1");
    await expect(visit(runner)).rejects.toThrow("stopped while it was starting");
    state.crashes = false;
    expect(await visit(runner)).toBe("v1");
  });

  it("tells the app who is asking and for which address, whatever the visitor claims", async () => {
    const headers = { "CF-Connecting-IP": "203.0.113.7", "X-Forwarded-For": "1.2.3.4", "X-Forwarded-Host": "evil.example", "X-Forwarded-Proto": "http", Cookie: "a=b" };
    const inner = forwarded(new Request(`${SITE}/api/x?y=1`, { method: "POST", headers, body: "data" }));
    expect([inner.url, inner.method, await inner.text()]).toEqual(["http://trial.example/api/x?y=1", "POST", "data"]);
    expect(["x-forwarded-for", "x-forwarded-host", "x-forwarded-proto", "cookie"].map(name => inner.headers.get(name))).toEqual(["203.0.113.7", "trial.example", "https", "a=b"]);
  });
});

describe("cloudflare/wrangler.jsonc", () => {
  const config = JSON.parse(fs.readFileSync(path.resolve("cloudflare/wrangler.jsonc"), "utf8").replace(/^\s*\/\/.*$/gm, ""));

  it("uses the default models that do not need Manus", () => {
    expect(config.vars.CODEGEN_MODELS).toBe(OPENROUTER_DEFAULT_MODELS.join(","));
  });
  it("stays away from amplify.is", () => {
    expect([config.routes, config.route, config.workers_dev]).toEqual([undefined, undefined, true]);
  });
});
