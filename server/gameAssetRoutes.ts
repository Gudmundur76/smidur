import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import type { Express, Request, Response } from "express";
import { GAME_ASSET_ID_PATTERN, GAME_ASSET_ROUTE, type GameAsset, type GameAssetCatalog } from "../shared/gameAssets";
import { storageGetSignedUrl } from "./storage";

/**
 * Phase 77: `/api/game-assets/<id>[/<slot>]` serves the CC0 asset library to sandboxed games.
 *
 * Only ids in the committed catalogue are served (no arbitrary storage keys), each from project
 * storage via a cached signed URL. The opaque-origin code frame fetches with Origin "null", so the
 * public, credential-less assets carry `Access-Control-Allow-Origin: *` and an immutable cache.
 */
const SIGNED_URL_TTL_MS = 20 * 60 * 1000;
const UPSTREAM_TIMEOUT_MS = 20_000;
const CONTENT_TYPES: Record<GameAsset["kind"], string> = {
  model: "model/gltf-binary",
  character: "model/gltf-binary",
  hdri: "image/vnd.radiance",
  texture: "image/webp",
};

let catalog: GameAssetCatalog | null = null;
let byId: Map<string, GameAsset> | null = null;

export function gameAssetCatalogPath() {
  const candidates = [
    path.resolve(import.meta.dirname, "..", "shared", "gameAssetCatalog.json"),
    path.resolve(import.meta.dirname, "runtime-libs", "game-asset-catalog.json"),
    path.resolve(process.cwd(), "dist", "runtime-libs", "game-asset-catalog.json"),
    path.resolve(process.cwd(), "shared", "gameAssetCatalog.json"),
  ];
  return candidates.find(candidate => existsSync(candidate)) ?? null;
}

/** The catalogue (empty when the build has none, e.g. in a fresh checkout). */
export function getGameAssetCatalog(): GameAssetCatalog {
  if (!catalog) {
    const file = gameAssetCatalogPath();
    try {
      catalog = file ? (JSON.parse(readFileSync(file, "utf8")) as GameAssetCatalog) : null;
    } catch (error) {
      console.warn("[GameAssets] catalogue unreadable", error instanceof Error ? error.message : error);
      catalog = null;
    }
    catalog ??= { version: 1, generatedAt: "", assets: [] };
    byId = new Map(catalog.assets.map(asset => [asset.id, asset]));
  }
  return catalog;
}

export function setGameAssetCatalogForTests(next: GameAssetCatalog | null) {
  catalog = next;
  byId = next ? new Map(next.assets.map(asset => [asset.id, asset])) : null;
}

/** Parses `<id>` or `<id>/<slot>` (texture sets) into a catalogue entry and storage key. */
export function resolveGameAssetPath(rawPath: string): { asset: GameAsset; key: string } | null {
  let value: string;
  try {
    value = decodeURIComponent(rawPath.replace(/^\/+/, ""));
  } catch {
    return null;
  }
  if (value.length > 200 || value.includes("..")) return null;
  getGameAssetCatalog();
  const direct = byId?.get(value);
  if (direct && GAME_ASSET_ID_PATTERN.test(value)) return { asset: direct, key: direct.key };
  const slash = value.lastIndexOf("/");
  if (slash > 0) {
    const asset = byId?.get(value.slice(0, slash));
    const slot = value.slice(slash + 1);
    const key = asset?.kind === "texture" ? asset.maps?.[slot] : undefined;
    if (asset && key) return { asset, key };
  }
  return null;
}

const signed = new Map<string, { url: string; expiresAt: number }>();
async function signedUrl(key: string, sign: (key: string) => Promise<string>) {
  const hit = signed.get(key);
  if (hit && hit.expiresAt > Date.now()) return hit.url;
  const url = await sign(key);
  if (signed.size > 2000) signed.delete(signed.keys().next().value as string);
  signed.set(key, { url, expiresAt: Date.now() + SIGNED_URL_TTL_MS });
  return url;
}

export function createGameAssetHandler(deps: { sign?: (key: string) => Promise<string>; fetchImpl?: typeof fetch } = {}) {
  const sign = deps.sign ?? storageGetSignedUrl;
  const fetchImpl = deps.fetchImpl ?? fetch;
  return async (req: Request, res: Response) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
    if (req.method === "OPTIONS") {
      res.setHeader("Access-Control-Allow-Methods", "GET, HEAD");
      res.status(204).end();
      return;
    }
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.status(405).end();
      return;
    }
    const resolved = resolveGameAssetPath(req.path);
    if (!resolved) {
      res.status(404).json({ error: "unknown asset" });
      return;
    }
    try {
      const url = await signedUrl(resolved.key, sign);
      const upstream = await fetchImpl(url, { signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS) });
      if (!upstream.ok || !upstream.body) {
        signed.delete(resolved.key);
        res.status(502).end();
        return;
      }
      res.setHeader("Content-Type", CONTENT_TYPES[resolved.asset.kind]);
      const length = upstream.headers.get("content-length");
      if (length && /^\d+$/.test(length)) res.setHeader("Content-Length", length);
      res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
      if (req.method === "HEAD") {
        res.status(200).end();
        await upstream.body.cancel().catch(() => undefined);
        return;
      }
      Readable.fromWeb(upstream.body as import("node:stream/web").ReadableStream)
        .on("error", () => res.destroy())
        .pipe(res);
    } catch (error) {
      console.warn("[GameAssets] failed", resolved.asset.id, error instanceof Error ? error.message : "unknown");
      if (!res.headersSent) res.status(502).end();
    }
  };
}

export function registerGameAssetRoutes(app: Express) {
  app.use(GAME_ASSET_ROUTE.slice(0, -1), createGameAssetHandler());
}
