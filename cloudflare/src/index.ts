/**
 * Runs the original builder on Cloudflare: this Worker answers for the stored files itself and passes everything else
 * to one container with the ordinary server from this repository. Setup is described in ../README.md.
 */
import { DurableObject, WorkerEntrypoint } from "cloudflare:workers";
import { FILES_PATH, serveContainerFile, servePublicFile, type FileStore } from "./files";
import { Runner } from "./runner";

interface Env {
  BUILDER: DurableObjectNamespace<Builder>;
  FILES: R2Bucket;
  OLD_FILES_ORIGIN?: string;
  HIDE_FROM_SEARCH?: string;
  AMPLIFY_PUBLIC_ORIGIN?: string;
  MANUS_JWT_SECRET?: string;
  DATABASE_URL?: string;
  OPENROUTER_API_KEY?: string;
  AMPLIFY_LOGIN_EMAILS?: string;
}

const FILES_HOST = "files.internal";
const REQUIRED = ["DATABASE_URL", "OPENROUTER_API_KEY", "AMPLIFY_LOGIN_EMAILS"] as const;

const filesOf = (env: Env): FileStore => ({ bucket: env.FILES, oldOrigin: env.OLD_FILES_ORIGIN });
const text = (body: string, status: number) => new Response(`${body}\n`, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });

/** Answers http://files.internal, an address that only exists inside the container. */
export class FileGateway extends WorkerEntrypoint<Env> {
  fetch(request: Request): Promise<Response> {
    return serveContainerFile(request, filesOf(this.env));
  }
}

export class Builder extends DurableObject<Env> {
  private origin = "";
  private runner = new Runner(
    this.ctx.container!,
    async () => {
      const origin = this.env.AMPLIFY_PUBLIC_ORIGIN || (await this.keep("origin", () => this.origin));
      // Every text setting of the Worker, plain or secret, is a setting of the builder.
      const settings = Object.fromEntries(Object.entries(this.env).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
      return {
        image: this.ctx.container!.images.app,
        env: {
          NODE_ENV: "production",
          PORT: "3000",
          MANUS_JWT_SECRET: await this.keep("session-secret", () => crypto.randomUUID() + crypto.randomUUID()),
          PUBLIC_APP_ORIGIN: origin,
          PUBLIC_SITE_ORIGIN: origin,
          ...settings,
          AMPLIFY_PUBLIC_ORIGIN: origin,
          AMPLIFY_FILES_URL: `http://${FILES_HOST}`,
        },
      };
    },
    () => this.ctx.container!.interceptOutboundHttp(FILES_HOST, this.ctx.exports.FileGateway),
  );

  async fetch(request: Request): Promise<Response> {
    this.origin = new URL(request.url).origin;
    try {
      return await this.runner.fetch(request);
    } catch (error) {
      console.error(JSON.stringify({ message: "builder unavailable", error: error instanceof Error ? error.message : String(error) }));
      return text("Smiðurinn svarar ekki eins og er. Reyndu aftur eftir smástund.\nThe builder is not answering right now. Please try again in a moment.", 503);
    }
  }

  /** A value that is chosen once and then kept, so that restarts neither sign people out nor change the address. */
  private async keep(name: string, choose: () => string): Promise<string> {
    const kept = await this.ctx.storage.get<string>(name);
    if (kept) return kept;
    const chosen = choose();
    await this.ctx.storage.put(name, chosen);
    return chosen;
  }
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname.startsWith(FILES_PATH)) return servePublicFile(request, filesOf(env));
    if (env.HIDE_FROM_SEARCH && pathname === "/robots.txt") return text("User-agent: *\nDisallow: /", 200);
    const missing = REQUIRED.filter(name => !env[name]);
    if (missing.length) return text(`Það vantar stillingar á Workerinn: ${missing.join(", ")}\nSjá cloudflare/README.md.`, 503);
    // In the EU, next to the database. The container runs where its Durable Object may run.
    const response = await env.BUILDER.jurisdiction("eu").getByName("builder").fetch(request);
    if (!env.HIDE_FROM_SEARCH || response.webSocket) return response;
    const hidden = new Response(response.body, response);
    hidden.headers.set("X-Robots-Tag", "noindex, nofollow");
    return hidden;
  },
} satisfies ExportedHandler<Env>;
