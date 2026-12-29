/**
 * The builder's stored files, kept in an R2 bucket. Keys and addresses (/manus-storage/<key>) are the same as on
 * Manus, so projects made there need no change. A file that is not in the bucket yet is copied from the old address
 * the first time somebody asks for it.
 */
export const FILES_PATH = "/manus-storage/";
/** Exports are downloaded through /api/mcp/…, which checks the token and the expiry time. */
const PRIVATE_KEYS = /^mcp-exports\//;

type StoredFile = { body: ReadableStream | null; httpEtag: string; writeHttpMetadata(headers: Headers): void };
/** The part of an R2 bucket that is used here. */
type Bucket = {
  get(key: string): Promise<StoredFile | null>;
  put(key: string, value: ReadableStream | ArrayBuffer, options: { httpMetadata: { contentType: string } }): Promise<unknown>;
};
export type FileStore = { bucket: Bucket; oldOrigin?: string };

const notFound = () => new Response("Not found", { status: 404 });

/** The key a path stands for, or null when it cannot be one. */
function keyOf(path: string): string | null {
  let key: string;
  try {
    key = decodeURIComponent(path);
  } catch {
    return null;
  }
  const plain = /^[\w.~-]+(\/[\w.~-]+)*$/.test(key) && !key.split("/").some(part => part === "." || part === "..");
  return plain && key.length <= 400 ? key : null;
}

async function copyFromOldAddress({ bucket, oldOrigin }: FileStore, key: string): Promise<StoredFile | null> {
  if (!oldOrigin) return null;
  const old = await fetch(`${oldOrigin}${FILES_PATH}${key}`);
  const contentType = old.headers.get("content-type") ?? "application/octet-stream";
  // A missing file is an error status there; a web page means the address did not lead to a file at all.
  if (!old.ok || !old.body || contentType.startsWith("text/html")) {
    await old.body?.cancel();
    return null;
  }
  // R2 has to know the size in advance, and a stream only has one when the old address sent it.
  const sized = old.headers.has("content-length") && !old.headers.has("content-encoding");
  await bucket.put(key, sized ? old.body : await old.arrayBuffer(), { httpMetadata: { contentType } });
  return bucket.get(key);
}

async function read(files: FileStore, key: string): Promise<Response> {
  const file = (await files.bucket.get(key)) ?? (await copyFromOldAddress(files, key));
  if (!file) return notFound();
  const headers = new Headers({
    // Every key ends in a random suffix, so what it stands for never changes.
    "Cache-Control": "public, max-age=31536000, immutable",
    "Access-Control-Allow-Origin": "*",
    // The files share the builder's own address: nothing in them may run as a page there.
    "Content-Security-Policy": "default-src 'none'; sandbox",
    "X-Content-Type-Options": "nosniff",
    ETag: file.httpEtag,
  });
  file.writeHttpMetadata(headers);
  return new Response(file.body, { headers });
}

/** https://<builder>/manus-storage/<key>: read only, for everybody. */
export async function servePublicFile(request: Request, files: FileStore): Promise<Response> {
  const key = keyOf(new URL(request.url).pathname.slice(FILES_PATH.length));
  if (request.method !== "GET" && request.method !== "HEAD") return new Response("Method not allowed", { status: 405 });
  return key && !PRIVATE_KEYS.test(key) ? read(files, key) : notFound();
}

/** http://files.internal/<key>: read and write, only for the builder's own container (server/storage.ts). */
export async function serveContainerFile(request: Request, files: FileStore): Promise<Response> {
  const key = keyOf(new URL(request.url).pathname.slice(1));
  if (!key) return new Response("Invalid key", { status: 400 });
  if (request.method !== "PUT") return read(files, key);
  if (!request.body) return new Response("Empty file", { status: 400 });
  await files.bucket.put(key, request.body, { httpMetadata: { contentType: request.headers.get("content-type") ?? "application/octet-stream" } });
  return new Response(null, { status: 204 });
}
