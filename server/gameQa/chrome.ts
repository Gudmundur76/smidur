/**
 * Phase 97 — minimal headless Chromium driver for automatic game playtests.
 *
 * Talks the DevTools protocol over Node's built-in WebSocket (no puppeteer dependency). One
 * browser per playtest, launched with a throwaway profile and killed afterwards, so a crashing or
 * runaway game can never leak state into the next build. Production installs Debian's `chromium`
 * package (Dockerfile); `GAME_QA_CHROME` overrides the binary path.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CANDIDATES = ["/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable"];

/** Path of a usable Chromium binary, or null when the QA gate cannot run on this machine. */
export function findChrome(env: NodeJS.ProcessEnv = process.env): string | null {
  const override = env.GAME_QA_CHROME?.trim();
  if (override) return existsSync(override) ? override : null;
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

/** Launches headless Chromium and connects to its browser-level DevTools endpoint. */
export async function launchBrowser(binary: string, timeoutMs = 20_000): Promise<Browser> {
  const profile = mkdtempSync(join(tmpdir(), "amp-qa-"));
  const args = [
    "--headless=new",
    "--no-sandbox",
    "--disable-dev-shm-usage",
    "--no-first-run",
    "--no-default-browser-check",
    "--mute-audio",
    "--autoplay-policy=no-user-gesture-required",
    "--hide-scrollbars",
    "--use-angle=swiftshader",
    "--enable-unsafe-swiftshader",
    "--disable-accelerated-2d-canvas",
    "--disable-background-timer-throttling",
    "--disable-renderer-backgrounding",
    "--remote-debugging-port=0",
    `--user-data-dir=${profile}`,
    "about:blank",
  ];
  const proc: ChildProcess = spawn(binary, args, { stdio: ["ignore", "ignore", "pipe"] });
  const cleanup = () => {
    try {
      proc.kill("SIGKILL");
    } catch {
      /* gone */
    }
    try {
      rmSync(profile, { recursive: true, force: true });
    } catch {
      /* best effort */
    }
  };
  const wsUrl = await new Promise<string>((resolve, reject) => {
    let buffer = "";
    const timer = setTimeout(() => reject(new Error("Chromium did not start in time")), timeoutMs);
    proc.stderr?.on("data", chunk => {
      buffer += String(chunk);
      const match = buffer.match(/DevTools listening on (ws:\/\/\S+)/);
      if (match) {
        clearTimeout(timer);
        resolve(match[1]);
      }
    });
    proc.on("exit", code => {
      clearTimeout(timer);
      reject(new Error(`Chromium exited early (code ${code})`));
    });
  }).catch(error => {
    cleanup();
    throw error;
  });
  const ws = new WebSocket(wsUrl);
  await new Promise<void>((resolve, reject) => {
    ws.addEventListener("open", () => resolve(), { once: true });
    ws.addEventListener("error", () => reject(new Error("Could not connect to Chromium")), { once: true });
  }).catch(error => {
    cleanup();
    throw error;
  });
  const cdp = new CdpClient(ws);
  return {
    cdp,
    close: () => {
      cdp.close();
      cleanup();
    },
  };
}

/** One page (tab) attached with a flat session, so all calls carry its sessionId. */
export async function openPage(cdp: CdpClient) {
  const { targetId } = await cdp.send<{ targetId: string }>("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await cdp.send<{ sessionId: string }>("Target.attachToTarget", { targetId, flatten: true });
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
