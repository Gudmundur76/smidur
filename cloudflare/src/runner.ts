/** Keeps the one container that runs the builder going: starts it, waits until it answers and replaces it after a deploy. */
const PORT = 3000;
/**
 * The container stops this long after the last request. Work inside it does not count as activity, so this has to be
 * longer than the longest build (a game can take well over half an hour) for somebody who starts one and leaves.
 */
const IDLE_MS = 60 * 60_000;
const START_MS = 120_000;
const STOP_MS = 25_000;
const RECHECK_MS = 60_000;
const SIGTERM = 15;

/** Four processors, because Chromium plays the games here without a graphics card and Blender draws characters. Only what they use is paid for. */
const SIZE = { vcpu: 4, memoryMib: 6144, diskMb: 12_000 };

type StartOptions = { image: string; instance: typeof SIZE; enableInternet: boolean; env: Record<string, string>; labels: Record<string, string> };
/** The part of ctx.container that is used here. */
export type Container = {
  readonly running: boolean;
  start(options: StartOptions): void;
  inspect(): Promise<{ labels: Record<string, string> } | null>;
  monitor(): Promise<void>;
  signal(signal: number): void;
  destroy(): Promise<void>;
  setInactivityTimeout(ms: number): Promise<void>;
  getTcpPort(port: number): { fetch(input: string | Request, init?: RequestInit): Promise<Response> };
};
export type Setup = { image: string; env: Record<string, string> };

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

/** Changes whenever the image or a setting does. It is a hash because the settings include secrets, cut short to fit a label. */
async function versionOf(setup: Setup): Promise<string> {
  const text = JSON.stringify([setup.image, Object.entries(setup.env).sort()]);
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(hash, 0, 16)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

/** The request as the app expects it behind a proxy. These headers are set here, so a visitor cannot make them up. */
export function forwarded(request: Request): Request {
  const url = new URL(request.url);
  const { host, protocol } = url;
  url.protocol = "http:";
  const inner = new Request(url, request);
  inner.headers.delete("host");
  inner.headers.set("X-Forwarded-Host", host);
  inner.headers.set("X-Forwarded-Proto", protocol.slice(0, -1));
  inner.headers.set("X-Forwarded-For", request.headers.get("CF-Connecting-IP") ?? "");
  return inner;
}

export class Runner {
  private starting: Promise<void> | null = null;
  private checkAt = 0;

  /** `connect` lets the container reach its files and data. It lasts as long as one container and may be repeated. */
  constructor(private container: Container, private setup: () => Promise<Setup>, private connect: () => Promise<void>) {}

  async fetch(request: Request): Promise<Response> {
    if (!this.container.running || Date.now() >= this.checkAt) {
      this.starting ??= this.ensureRunning().finally(() => { this.starting = null; });
      await this.starting;
    }
    return this.port.fetch(forwarded(request));
  }

  private get port() {
    return this.container.getTcpPort(PORT);
  }

  private async ensureRunning(): Promise<void> {
    const setup = await this.setup();
    const version = await versionOf(setup);
    // A deploy or a new setting does not touch a running container. It keeps going until no build needs it.
    const label = this.container.running ? (await this.container.inspect())?.labels.version : undefined;
    const outdated = label !== undefined && label !== version;
    const waitForBuilds = outdated && (await this.isBuilding());
    if (outdated && !waitForBuilds) await this.stop();
    await this.connect();
    if (!this.container.running) {
      this.container.start({ image: setup.image, instance: SIZE, enableInternet: true, env: setup.env, labels: { version } });
    }
    // Set again for a running container too: the timeout is lost when the Durable Object restarts.
    await this.container.setInactivityTimeout(IDLE_MS);
    await this.untilItAnswers();
    this.checkAt = waitForBuilds ? Date.now() + RECHECK_MS : Infinity;
  }

  private async isBuilding(): Promise<boolean> {
    try {
      const response = await this.port.fetch("http://builder/api/health/builds", { signal: AbortSignal.timeout(5000) });
      return ((await response.json()) as { builds: number }).builds > 0;
    } catch {
      return false; // It does not answer, so there is nothing to wait for.
    }
  }

  private async stop(): Promise<void> {
    this.container.signal(SIGTERM);
    await Promise.race([this.container.monitor().catch(() => undefined), sleep(STOP_MS)]);
    if (this.container.running) await this.container.destroy();
  }

  private async untilItAnswers(): Promise<void> {
    const deadline = Date.now() + START_MS;
    while (Date.now() < deadline) {
      if (!this.container.running) throw new Error("The container stopped while it was starting");
      try {
        const response = await this.port.fetch("http://builder/api/health", { signal: AbortSignal.timeout(2000) });
        await response.body?.cancel();
        if (response.ok) return;
      } catch {
        // Not listening yet.
      }
      await sleep(300);
    }
    throw new Error("The container did not answer in time");
  }
}
