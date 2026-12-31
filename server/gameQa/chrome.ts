/**
 * Phase 97 — minimal headless Chromium driver for automatic game playtests.
 *
 * Talks the DevTools protocol over Node's built-in WebSocket (no puppeteer dependency). One
 * browser per playtest, launched with a throwaway profile and killed afterwards, so a crashing or
 * runaway game can never leak state into the next build. Production installs Debian's `chromium`
 * package (Dockerfile); `GAME_QA_CHROME` overrides the binary path.
 */
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CANDIDATES = ["/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable"];

/** Path of a usable Chromium binary, or null when the QA gate cannot run on this machine. */
/** Sentinel returned by findChrome() when QA should drive a remote browser over CDP. */
export const REMOTE_BROWSER = "remote";
export function findChrome(env: NodeJS.ProcessEnv = process.env): string | null {
  const override = env.GAME_QA_CHROME?.trim();
  if (override) return existsSync(override) ? override : null;
  // Production containers (gVisor) cannot start Chromium; a remote CDP endpoint (wss://...) is used instead.
  if (env.GAME_QA_BROWSER_WS?.trim()) return REMOTE_BROWSER;
  return CANDIDATES.find(path => existsSync(path)) ?? null;
}

type Pending = { resolve: (value: any) => void; reject: (error: Error) => void; timer: NodeJS.Timeout };
type Listener = (params: any, sessionId?: string) => void;

export class CdpClient {
  private id = 0;
  private pending = new Map<number, Pending>();
  private listeners = new Map<string, Set<Listener>>();
  constructor(private ws: WebSocket) {
    ws.addEventListener("message", event => {
      let message: any;
      try {
        message = JSON.parse(String(event.data));
      } catch {
        return;
      }
      if (typeof message.id === "number") {
        const waiter = this.pending.get(message.id);
        if (!waiter) return;
        this.pending.delete(message.id);
        clearTimeout(waiter.timer);
        if (message.error) waiter.reject(new Error(`${message.error.message ?? "CDP error"}`));
        else waiter.resolve(message.result ?? {});
        return;
      }
      if (typeof message.method === "string") {
        for (const listener of this.listeners.get(message.method) ?? []) listener(message.params ?? {}, message.sessionId);
      }
    });
    ws.addEventListener("close", () => {
      for (const [, waiter] of this.pending) {
        clearTimeout(waiter.timer);
        waiter.reject(new Error("Browser connection closed"));
      }
      this.pending.clear();
    });
  }
  send<T = any>(method: string, params: Record<string, unknown> = {}, sessionId?: string, timeoutMs = 20_000): Promise<T> {
    this.id += 1;
    const id = this.id;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP ${method} timed out`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }
  on(method: string, listener: Listener) {
    let set = this.listeners.get(method);
    if (!set) this.listeners.set(method, (set = new Set()));
    set.add(listener);
    return () => set?.delete(listener);
  }
  close() {
    try {
      this.ws.close();
    } catch {
      /* already closed */
    }
  }
}

export type Browser = { cdp: CdpClient; close: () => void };

/** Last lines of Chromium's stderr, so a failed start explains itself in the QA verdict and the logs. */
function tail(text: string, max = 160) {
  const lines = text.split("\n").map(line => line.trim()).filter(Boolean);
  return lines.slice(-3).join(" | ").replace(/\s+/g, " ").slice(-max);
}
const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
function chromeArgs(profile: string, variant = 0) {
  return [
    "--headless=new",
    "--no-sandbox",
    "--disable-dev-shm-usage",
    "--no-first-run",
    "--no-default-browser-check",
    "--mute-audio",
    "--autoplay-policy=no-user-gesture-required",
    "--hide-scrollbars",
    ...(variant === 0 ? ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] : ["--disable-gpu", "--disable-software-rasterizer", "--enable-logging=stderr", "--v=0"]),
    // Containers: a separate GPU process, the zygote and crash reporting are the usual reasons a
    // browser hangs during start-up or never answers Target.createTarget.
    "--in-process-gpu",
    "--no-zygote",
    "--disable-crash-reporter",
    "--disable-breakpad",
    "--disable-extensions",
    "--disable-component-update",
    "--disable-background-networking",
    "--disable-sync",
    "--disable-default-apps",
    "--disable-features=Translate,MediaRouter,OptimizationHints,AutofillServerCommunication",
    "--disable-accelerated-2d-canvas",
    "--disable-background-timer-throttling",
    "--disable-renderer-backgrounding",
    "--remote-debugging-address=127.0.0.1",
    "--remote-debugging-port=0",
    `--user-data-dir=${profile}`,
    "about:blank",
  ];
}
/** Isolated environment: no dbus (Chromium waits for it in containers), writable HOME/XDG dirs. */
function chromeEnv(profile: string): NodeJS.ProcessEnv {
  return {
    ...process.env,
    HOME: profile,
    XDG_CONFIG_HOME: join(profile, "cfg"),
    XDG_CACHE_HOME: join(profile, "cache"),
    DBUS_SESSION_BUS_ADDRESS: "disabled:",
    DBUS_SYSTEM_BUS_ADDRESS: "disabled:",
    LANG: "C.UTF-8",
  };
}
async function launchOnce(binary: string, timeoutMs: number, variant = 0): Promise<Browser> {
  const profile = mkdtempSync(join(tmpdir(), "amp-qa-"));
  // detached = own process group, so one kill takes the renderer/utility children with it. Leaked
  // children otherwise pile up in the container and starve every later build's QA run.
  const proc: ChildProcess = spawn(binary, chromeArgs(profile, variant), { stdio: ["ignore", "ignore", "pipe"], env: chromeEnv(profile), detached: true });
  const cleanup = () => {
    for (const target of [-(proc.pid ?? 0), proc.pid ?? 0]) {
      if (!target) continue;
      try {
        process.kill(target, "SIGKILL");
      } catch {
        /* gone */
      }
    }
    try {
      rmSync(profile, { recursive: true, force: true });
    } catch {
      /* best effort */
    }
  };
  let stderr = "";
  proc.stderr?.on("data", chunk => {
    stderr = (stderr + String(chunk)).slice(-4000);
  });
  let exited: number | null | undefined;
  proc.on("exit", code => {
    exited = code;
  });
  proc.on("error", error => {
    stderr += `\nspawn error: ${error.message}`;
    exited = -1;
  });
  // The DevToolsActivePort file in the profile is the contract Chromium keeps; stderr is the backup.
  const wsUrl = await (async () => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const fromStderr = stderr.match(/DevTools listening on (ws:\/\/\S+)/);
      if (fromStderr) return fromStderr[1];
      try {
        const [port, path] = readFileSync(join(profile, "DevToolsActivePort"), "utf8").split("\n");
        if (port && path) return `ws://127.0.0.1:${port.trim()}${path.trim()}`;
      } catch {
        /* not written yet */
      }
      if (exited !== undefined) throw new Error(`Chromium exited early (code ${exited}): ${tail(stderr)}`);
      await sleep(100);
    }
    throw new Error(`Chromium did not start in ${Math.round(timeoutMs / 1000)}s: ${tail(stderr) || "no output"}`);
  })().catch(error => {
    cleanup();
    throw error;
  });
  const ws = new WebSocket(wsUrl);
  await new Promise<void>((resolve, reject) => {
    ws.addEventListener("open", () => resolve(), { once: true });
    ws.addEventListener("error", () => reject(new Error(`Could not connect to Chromium (${wsUrl.replace(/\/devtools\/.*/, "")})`)), { once: true });
  }).catch(error => {
    cleanup();
    throw error;
  });
  const cdp = new CdpClient(ws);
  // A browser that connects but cannot open a tab is as useless as one that never started:
  // prove it with a real round trip so the caller can retry on a fresh process.
  try {
    await cdp.send("Browser.getVersion", {}, undefined, Math.min(timeoutMs, 15_000));
  } catch (error) {
    cdp.close();
    cleanup();
    throw new Error(`${error instanceof Error ? error.message : String(error)}: ${tail(stderr)}`);
  }
  return {
    cdp,
    close: () => {
      cdp.close();
      cleanup();
    },
  };
}
/** Connects to a hosted browser (Browserless etc.). The URL carries a token, so it must never appear in logs or errors. */
async function connectRemote(url: string, timeoutMs: number): Promise<Browser> {
  if (!/^wss?:\/\//.test(url)) throw new Error("GAME_QA_BROWSER_WS is not a ws(s) URL");
  const ws = new WebSocket(url);
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      try { ws.close(); } catch { /* ignore */ }
      reject(new Error(`Remote browser did not connect in ${Math.round(timeoutMs / 1000)}s`));
    }, timeoutMs);
    ws.addEventListener("open", () => { clearTimeout(timer); resolve(); }, { once: true });
    ws.addEventListener("error", () => { clearTimeout(timer); reject(new Error("Could not connect to the remote browser (check GAME_QA_BROWSER_WS)")); }, { once: true });
  });
  const cdp = new CdpClient(ws);
  return { cdp, close: () => cdp.close() };
}
/** Debian's /usr/bin/chromium is a shell wrapper around this binary; skipping it removes a whole layer that can hang in sandboxed containers. */
const DIRECT_BINARY = "/usr/lib/chromium/chromium";
/** Launches headless Chromium and connects to its browser-level DevTools endpoint.
 * Attempt 1: the normal binary with SwiftShader (WebGL for 3D backdrops). Attempt 2: the real binary directly, with no GPU path (2D canvas only). */
export async function launchBrowser(binary: string, timeoutMs = 25_000): Promise<Browser> {
  if (binary === REMOTE_BROWSER) return connectRemote(process.env.GAME_QA_BROWSER_WS ?? "", Math.max(timeoutMs, 30_000));
  try {
    return await launchOnce(binary, timeoutMs, 0);
  } catch (first) {
    console.warn("[Game QA] chromium start failed, retrying direct without GPU:", first instanceof Error ? first.message : first);
    await sleep(1000);
    const direct = binary !== DIRECT_BINARY && existsSync(DIRECT_BINARY) && !process.env.GAME_QA_CHROME ? DIRECT_BINARY : binary;
    return await launchOnce(direct, timeoutMs, 1);
  }
}
/** Facts about the container that explain a browser that hangs silently. Async with short timeouts: it must never block the server. */
export async function chromeEnvironmentReport(binary: string): Promise<string> {
  const run = (cmd: string, ms = 6000) =>
    new Promise<string>(resolve => {
      execFile("bash", ["-c", cmd], { encoding: "utf8", timeout: ms, killSignal: "SIGKILL" }, (error, stdout, stderr) => {
        const out = `${stdout ?? ""} ${stderr ?? ""}`.trim().replace(/\s+/g, " ").slice(0, 260);
        resolve(error && (error as { killed?: boolean }).killed ? `TIMEOUT ${ms}ms ${out}` : out || (error ? `ERR ${error.message.slice(0, 120)}` : "(empty)"));
      });
    });
  // Production finding (2026-10-22): the container is gVisor (4.19.0-gvisor) and even reading 60 MB of the Chromium binary or running --version does not finish
  // in 40-90 s, so a browser cannot start there. Keep the report tiny so the probe itself never leaves hung processes behind.
  const keys = ["kernel", "id", "cpus"];
  const results = await Promise.all([run("uname -r", 4000), run("id -un", 4000), run("nproc; free -m | sed -n 2p", 4000)]);
  return JSON.stringify(Object.fromEntries(keys.map((k, i) => [k, results[i]])));
}
export type ChromiumProbe = { ok: boolean; ms: number; version?: string; error?: string; binary: string | null };
/** One-shot health check used at boot and by tests: can this machine start the browser and open a tab? */
export async function probeChromium(): Promise<ChromiumProbe> {
  const binary = findChrome();
  const started = Date.now();
  if (!binary) return { ok: false, ms: 0, error: "no browser binary", binary };
  try {
    const browser = await launchBrowser(binary, 30_000);
    try {
      const page = await openPage(browser.cdp);
      const version = await browser.cdp.send<{ product?: string }>("Browser.getVersion");
      await page.close();
      return { ok: true, ms: Date.now() - started, version: version.product, binary };
    } finally {
      browser.close();
    }
  } catch (error) {
    if (binary !== REMOTE_BROWSER) console.warn("[Game QA] chromium environment", await chromeEnvironmentReport(binary));
    return { ok: false, ms: Date.now() - started, error: (error instanceof Error ? error.message : String(error)).slice(0, 400), binary };
  }
}
/** One page (tab) attached with a flat session, so all calls carry its sessionId. */
export async function openPage(cdp: CdpClient) {
  const { targetId } = await cdp.send<{ targetId: string }>("Target.createTarget", { url: "about:blank" }, undefined, 40_000);
  const { sessionId } = await cdp.send<{ sessionId: string }>("Target.attachToTarget", { targetId, flatten: true }, undefined, 30_000);
  const send = <T = any>(method: string, params: Record<string, unknown> = {}, timeoutMs?: number) => cdp.send<T>(method, params, sessionId, timeoutMs);
  return {
    sessionId,
    send,
    on: (method: string, listener: (params: any) => void) => cdp.on(method, (params, sid) => {
      if (sid === sessionId) listener(params);
    }),
    close: () => cdp.send("Target.closeTarget", { targetId }).catch(() => undefined),
  };
}
export type Page = Awaited<ReturnType<typeof openPage>>;

const RELAY_TIMEOUT_MS = 30_000;
type PausedRequest = { requestId: string; request: { url: string; method: string } };

/** Requests of a QA page that this server answers: only the document, or the whole app origin for a remote browser. */
export function qaFetchPatterns(url: string, remote: boolean) {
  return [{ urlPattern: remote ? `${new URL(url).origin}/*` : url, requestStage: "Request" }];
}
/**
 * Answers one paused request of a QA page. The document comes from memory. A remote browser runs on another
 * machine, where 127.0.0.1 is not this server, so its requests for the runtime, fonts and images are read
 * here and passed on. The browser is a third party: only GETs to our own origin are ever fetched for it.
 */
export async function answerQaRequest(page: Pick<Page, "send">, paused: PausedRequest, url: string, html: string): Promise<void> {
  const { requestId, request } = paused;
  try {
    let status = 200;
    let headers = [{ name: "Content-Type", value: "text/html; charset=utf-8" }];
    let body = Buffer.from(html, "utf8");
    if (request.url !== url) {
      if (request.method !== "GET" || new URL(request.url).origin !== new URL(url).origin) throw new Error("not relayed");
      const response = await fetch(request.url, { redirect: "manual", signal: AbortSignal.timeout(RELAY_TIMEOUT_MS) });
      status = response.status;
      headers = ["content-type", "location"].flatMap(name => {
        const value = response.headers.get(name);
        return value ? [{ name, value }] : [];
      });
      body = Buffer.from(await response.arrayBuffer());
    }
    await page.send("Fetch.fulfillRequest", {
      requestId,
      responseCode: status,
      responseHeaders: [...headers, { name: "Cache-Control", value: "no-store" }],
      body: body.toString("base64"),
    }, RELAY_TIMEOUT_MS);
  } catch {
    await page.send("Fetch.failRequest", { requestId, errorReason: "Failed" }).catch(() => undefined);
  }
}
