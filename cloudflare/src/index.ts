/**
 * Runs the original builder on Cloudflare: this Worker answers for the stored files itself and passes everything else
 * to one container with the ordinary server from this repository. The container's data is in a Durable Object and its
 * files in a bucket; it reaches both at addresses that only exist inside it. Setup is described in ../README.md.
 */
import { DurableObject, WorkerEntrypoint } from "cloudflare:workers";
import { Database } from "./database";
import { FILES_PATH, serveContainerFile, servePublicFile, type FileStore } from "./files";
import { createKey, createPass, KEYS_PATH, publicHalf, type Key } from "./oldDatabase";
import { Runner } from "./runner";

export { Database };

interface Env {
  BUILDER: DurableObjectNamespace<Builder>;
  DATABASE: DurableObjectNamespace<Database>;
  FILES: R2Bucket;
  OLD_FILES_ORIGIN?: string;
  HIDE_FROM_SEARCH?: string;
  AMPLIFY_PUBLIC_ORIGIN?: string;
  MANUS_JWT_SECRET?: string;
  AMPLIFY_LOGIN_EMAILS?: string;
  /** Where the data is moved from: PostgreSQL itself, or its Data API. */
  DATABASE_URL?: string;
  OLD_DATABASE_API?: string;
}

const FILES_HOST = "files.internal";
const DATABASE_HOST = "database.internal";
const OLD_DATABASE_HOST = "old-database.internal";

/** Set once the data has been moved, so that this is not asked for every visitor. */
let filled = false;

/** The one object of its kind. It stays in the EU, and the container runs where its object may be. */
function only<T extends DurableObject<Env>>(namespace: DurableObjectNamespace<T>): DurableObjectStub<T> {
  try {
    return namespace.jurisdiction("eu").getByName("builder");
  } catch (error) {
    // `wrangler dev` on a computer has no jurisdictions.
    if (!String(error).includes("not implemented in workerd")) throw error;
    return namespace.getByName("builder");
  }
}

const filesOf = (env: Env): FileStore => ({ bucket: env.FILES, oldOrigin: env.OLD_FILES_ORIGIN });
const randomKey = () => crypto.randomUUID() + crypto.randomUUID();
const text = (body: string, status: number) => new Response(`${body}\n`, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });

function unavailable(error: unknown): Response {
  console.error(JSON.stringify({ message: "builder unavailable", error: error instanceof Error ? error.message : String(error) }));
  return text("Smiðurinn svarar ekki eins og er. Reyndu aftur eftir smástund.\nThe builder is not answering right now. Please try again in a moment.", 503);
}

/** Answers http://files.internal, an address that only exists inside the container. */
export class FileGateway extends WorkerEntrypoint<Env> {
  fetch(request: Request): Promise<Response> {
    return serveContainerFile(request, filesOf(this.env));
  }
}

/**
 * True when the server is asking. The container also has a browser that plays the games that users make, and a page in it
 * can send requests to any address.
 */
const isServer = (request: Request, key: string) => request.headers.get("Authorization") === `Bearer ${key}`;

/** Answers http://database.internal. */
export class DatabaseGateway extends WorkerEntrypoint<Env, { key: string }> {
  async fetch(request: Request): Promise<Response> {
    if (!isServer(request, this.ctx.props.key)) return new Response("Forbidden", { status: 403 });
    return only(this.env.DATABASE).fetch(request);
  }
}

/** Answers http://old-database.internal while the data is being moved. It can only be read. */
export class OldDatabaseGateway extends WorkerEntrypoint<Env, { key: string; pass: string }> {
  async fetch(request: Request): Promise<Response> {
    if (!isServer(request, this.ctx.props.key) || request.method !== "GET") return new Response("Forbidden", { status: 403 });
    const { pathname, search } = new URL(request.url);
    return fetch(`${this.env.OLD_DATABASE_API}${pathname}${search}`, { headers: { Authorization: `Bearer ${this.ctx.props.pass}` } });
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
          MANUS_JWT_SECRET: await this.keep("session-secret", randomKey),
          PUBLIC_APP_ORIGIN: origin,
          PUBLIC_SITE_ORIGIN: origin,
          ...settings,
          AMPLIFY_PUBLIC_ORIGIN: origin,
          AMPLIFY_FILES_URL: `http://${FILES_HOST}`,
          AMPLIFY_DATABASE_URL: `http://${DATABASE_HOST}`,
          AMPLIFY_DATABASE_KEY: await this.databaseKey(),
          ...(this.env.OLD_DATABASE_API ? { AMPLIFY_OLD_DATABASE_API: `http://${OLD_DATABASE_HOST}` } : {}),
        },
      };
    },
    async () => {
      const key = await this.databaseKey();
      await this.ctx.container!.interceptOutboundHttp(FILES_HOST, this.ctx.exports.FileGateway);
      await this.ctx.container!.interceptOutboundHttp(DATABASE_HOST, this.ctx.exports.DatabaseGateway({ props: { key } }));
      const oldKey = this.env.OLD_DATABASE_API ? await this.oldDatabaseKey() : null;
      if (oldKey) await this.ctx.container!.interceptOutboundHttp(OLD_DATABASE_HOST, this.ctx.exports.OldDatabaseGateway({ props: { key, pass: await createPass(oldKey, this.origin) } }));
    },
  );

  async fetch(request: Request): Promise<Response> {
    this.origin = new URL(request.url).origin;
    try {
      return await this.runner.fetch(request);
    } catch (error) {
      const { problem } = await only(this.env.DATABASE).copied().catch(() => ({ problem: null }));
      return problem ? text(`Það tókst ekki að sækja gögnin úr gamla gagnagrunninum: ${problem}`, 503) : unavailable(error);
    }
  }

  /** What Neon checks the passes with (oldDatabase.ts). Empty once the data has been moved. */
  async publicKeys(): Promise<Array<ReturnType<typeof publicHalf>>> {
    const key = await this.oldDatabaseKey();
    return key ? [publicHalf(key)] : [];
  }

  private async oldDatabaseKey(): Promise<Key | null> {
    if (!(await only(this.env.DATABASE).copied()).done) return this.keep("old-database-key", createKey);
    await this.ctx.storage.delete("old-database-key");
    return null;
  }

  private databaseKey(): Promise<string> {
    return this.keep("database-key", randomKey);
  }

  /** A value that is chosen once and then kept, so that restarts neither sign people out nor change the address. */
  private async keep<T>(name: string, choose: () => T | Promise<T>): Promise<T> {
    const kept = await this.ctx.storage.get<T>(name);
    if (kept) return kept;
    const chosen = await choose();
    // Somebody else may have been first in the meantime.
    const other = await this.ctx.storage.get<T>(name);
    if (other) return other;
    await this.ctx.storage.put(name, chosen);
    return chosen;
  }
}

async function answer(request: Request, env: Env): Promise<Response> {
  const { pathname } = new URL(request.url);
  if (pathname.startsWith(FILES_PATH)) return servePublicFile(request, filesOf(env));
  if (env.HIDE_FROM_SEARCH && pathname === "/robots.txt") return text("User-agent: *\nDisallow: /", 200);
  if (pathname === KEYS_PATH) return Response.json({ keys: await only(env.BUILDER).publicKeys() }, { headers: { "Cache-Control": "no-store" } });
  const missing = env.AMPLIFY_LOGIN_EMAILS ? [] : ["AMPLIFY_LOGIN_EMAILS"];
  // Only needed until the data has been moved.
  if (!env.DATABASE_URL && !env.OLD_DATABASE_API && !(filled ||= (await only(env.DATABASE).copied()).done)) missing.unshift("DATABASE_URL");
  if (missing.length) return text(`Það vantar stillingar á Workerinn: ${missing.join(", ")}\nSjá cloudflare/README.md.`, 503);
  const response = await only(env.BUILDER).fetch(request);
  if (!env.HIDE_FROM_SEARCH || response.webSocket) return response;
  const hidden = new Response(response.body, response);
  hidden.headers.set("X-Robots-Tag", "noindex, nofollow");
  return hidden;
}

export default {
  fetch: (request, env) => answer(request, env).catch(unavailable),
} satisfies ExportedHandler<Env>;
