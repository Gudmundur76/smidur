import { Readable } from "node:stream";
import type { Express, Request, Response } from "express";
import { storageGetSignedUrl } from "./storage";

/**
 * Same-origin image proxy for generated apps.
 *
 * Visual Kit images are stored as `/manus-storage/<key>`; the platform serves that path with a 307
 * redirect to a signed CDN URL. The sandboxed code frame only allows `img-src <app origin>`, and CSP
 * also applies to redirect targets, so the frame loads `/api/media/<key>` instead (see
 * `sandboxMediaPaths` in shared/codeFrame.ts). Only Visual Kit keys are served; source code and
 * specs keep the canonical `/manus-storage/` paths.
 */
export const MEDIA_PROXY_PREFIX = "/api/media/";
const MEDIA_KEY_PATTERN = /^visual-kit\/[A-Za-z0-9._-]{1,200}$/;
const SIGNED_URL_TTL_MS = 20 * 60 * 1000;
const MAX_CACHED_URLS = 1000;
const UPSTREAM_TIMEOUT_MS = 15_000;

const signedUrls = new Map<string, { url: string; expiresAt: number }>();

export function mediaKeyFromPath(path: string): string | null {
  let key: string;
  try {
    key = decodeURIComponent(path.replace(/^\/+/, ""));
  } catch {
    return null;
  }
  if (!MEDIA_KEY_PATTERN.test(key) || key.includes("..")) return null;
  return key;
}

async function signedUrlFor(key: string, sign: (key: string) => Promise<string>): Promise<string> {
  const cached = signedUrls.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.url;
  const url = await sign(key);
  if (signedUrls.size >= MAX_CACHED_URLS) {
    const oldest = signedUrls.keys().next().value;
    if (oldest) signedUrls.delete(oldest);
  }
  signedUrls.set(key, { url, expiresAt: Date.now() + SIGNED_URL_TTL_MS });
  return url;
}

export function createMediaProxyHandler(deps: { sign?: (key: string) => Promise<string>; fetchImpl?: typeof fetch } = {}) {
  const sign = deps.sign ?? storageGetSignedUrl;
  const fetchImpl = deps.fetchImpl ?? fetch;
  return async (req: Request, res: Response) => {
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.status(405).end();
      return;
    }
    const key = mediaKeyFromPath(req.path);
    if (!key) {
      res.status(404).end();
      return;
    }
    try {
      const upstream = await fetchImpl(await signedUrlFor(key, sign), { signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS) });
      const type = upstream.headers.get("content-type") ?? "";
      const mediaType = type.split(";")[0].trim().toLowerCase();
      const isImage = /^image\/(jpeg|png|webp|avif|gif)$/.test(mediaType);
      // Phase 44: GLB 3D models for game builds (extension-pinned; the CDN does not always keep the type).
      const isModel = key.endsWith(".glb") && (mediaType === "model/gltf-binary" || mediaType === "application/octet-stream");
      // Phase 82: sprite atlas metadata (frame grid + clips) next to its WebP sheet.
      const isAtlas = /-atlas_[A-Za-z0-9]+\.json$/.test(key) && (mediaType === "application/json" || mediaType === "application/octet-stream" || mediaType === "text/plain");
      if (!upstream.ok || !upstream.body || (!isImage && !isModel && !isAtlas)) {
        if (!upstream.ok) signedUrls.delete(key);
        res.status(404).end();
        return;
      }
      res.setHeader("Content-Type", type);
      const length = upstream.headers.get("content-length");
      if (length && /^\d+$/.test(length)) res.setHeader("Content-Length", length);
      // Keys are unique per generated image, so the response never changes.
      res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
      // The opaque-origin sandbox loads these as no-cors images.
      res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
      // Phase 44: GLB models are fetched (CORS mode) from the opaque-origin sandbox, whose Origin
      // header is "null". These are public, unauthenticated assets, so a credential-less wildcard is safe.
      res.setHeader("Access-Control-Allow-Origin", "*");
      if (req.method === "HEAD") {
        res.status(200).end();
        await upstream.body.cancel().catch(() => undefined);
        return;
      }
      Readable.fromWeb(upstream.body as import("node:stream/web").ReadableStream).on("error", () => res.destroy()).pipe(res);
    } catch (error) {
      console.warn("[MediaProxy] failed", key, error instanceof Error ? error.message : "unknown");
      if (!res.headersSent) res.status(502).end();
    }
  };
}

export function registerMediaProxy(app: Express) {
  app.use(MEDIA_PROXY_PREFIX.slice(0, -1), createMediaProxyHandler());
}

export function clearMediaProxyCache() {
  signedUrls.clear();
}
