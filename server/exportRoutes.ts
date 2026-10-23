import { BetaRateLimitError, betaRateLimitHit, galleryItems, insertSignup, signupSchema } from "./betaSignup";
/**
 * Phase 36 — Express routes for static exports.
 *
 * `POST /api/public/submit` receives form submissions from exported sites hosted on users'
 * own domains (Access-Control-Allow-Origin: * — the endpoint is unauthenticated by design
 * and rate limited per visitor and per app, exactly like the in-app sharedSubmit mutation).
 *
 * `GET /api/export/:projectId` streams the standalone static ZIP of the current compiled
 * code version to the signed-in owner/editor.
 */
import type { Express, Request, Response } from "express";
import { z } from "zod";
import { requireProjectAccess, createPublicEntityRecord, listPublicEntityRecordsBySlug, getProjectCodeVersion, getProjectCodeFiles, getProjectSpecForVersion, getDb } from "./db";
import { amplifySubmitBase, buildStaticExport } from "./exportStatic";
import { buildGameAdBundle } from "./playableAdBundle";
import { unzipSync } from "fflate";
import { buildNativeExport } from "./nativeExport";
import { buildDeveloperExport } from "./devExport";
import type { CodeFile } from "./codegen/files";
import { isGameSpec } from "../shared/gameListing";
import { PublicSubmitRateLimitError, PublicReadRateLimitError, enforcePublicSubmitRateLimit, enforcePublicReadRateLimit, publicSubmitInputSchema, visitorKey } from "./publicSubmit";
import { createContext } from "./_core/context";
import express from "express";
import { buildProductAdBundle } from "./playableAdBundle";
import { alertOwner } from "./ownerAlerts";

const bodySchema = publicSubmitInputSchema;

const EXPORT_WINDOW_MS = 60_000;
const MAX_EXPORTS_PER_MINUTE = 6;
const exportHits = new Map<string, { windowStart: number; count: number }>();

export class ExportRateLimitError extends Error {
  constructor() {
    super("Of margir útflutningar á örstuttum tíma. Reyndu aftur í smástund.");
    this.name = "ExportRateLimitError";
  }
}

export function enforceExportRateLimit(openId: string, now = Date.now()) {
  const entry = exportHits.get(openId);
  if (!entry || now - entry.windowStart >= EXPORT_WINDOW_MS) {
    exportHits.set(openId, { windowStart: now, count: 1 });
    if (exportHits.size > 5000) {
      for (const [key, value] of exportHits) if (now - value.windowStart >= EXPORT_WINDOW_MS) exportHits.delete(key);
    }
    return;
  }
  if (entry.count >= MAX_EXPORTS_PER_MINUTE) throw new ExportRateLimitError();
  entry.count += 1;
}

function cors(res: Response) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader("Vary", "Origin");
}

async function sessionOpenId(req: Request, res: Response): Promise<string | null> {
  const ctx = await createContext({ req, res } as Parameters<typeof createContext>[0]);
  return ctx.user?.openId ?? null;
}

export function registerExportRoutes(app: Express) {
  app.options("/api/public/submit", (req, res) => {
    cors(res);
    res.status(204).end();
  });

  app.post("/api/public/submit", async (req, res) => {
    cors(res);
    res.setHeader("Cache-Control", "no-store");
    const parsed = bodySchema.safeParse(typeof req.body === "object" && req.body !== null ? req.body : {});
    if (!parsed.success) {
      res.status(400).json({ ok: false, error: "Ekki tókst að senda formið. Athugaðu reitina og reyndu aftur." });
      return;
    }
    try {
      enforcePublicSubmitRateLimit(visitorKey(req), parsed.data.slug);
      const record = await createPublicEntityRecord({ publicSlug: parsed.data.slug, entityId: parsed.data.entityId, data: parsed.data.data });
      res.json({ ok: true, id: record.id });
    } catch (error) {
      if (error instanceof PublicSubmitRateLimitError) {
        res.status(429).json({ ok: false, error: error.message });
        return;
      }
      res.status(400).json({ ok: false, error: "Ekki tókst að senda formið. Athugaðu reitina og reyndu aftur." });
    }
  });

  /** Phase 43: public leaderboard reads for exported/published apps (25 newest, spec fields only). */
  app.get("/api/public/entries", async (req, res) => {
    cors(res);
    res.setHeader("Cache-Control", "no-store");
    const slug = String(req.query.slug ?? "");
    const entity = String(req.query.entity ?? "");
    if (!/^[a-z0-9-]{3,80}$/.test(slug) || !/^[a-z][a-z0-9-]{1,48}$/.test(entity)) {
      res.status(400).json({ ok: false, error: "Ógild fyrirspurn." });
      return;
    }
    try {
      enforcePublicReadRateLimit(visitorKey(req), slug);
      const result = await listPublicEntityRecordsBySlug(slug, entity);
      res.json({ ok: true, entries: result.entries });
    } catch (error) {
      if (error instanceof PublicReadRateLimitError) {
        res.status(429).json({ ok: false, error: error.message });
        return;
      }
      res.status(404).json({ ok: false, error: "Listinn fannst ekki." });
    }
  });

  const orientationSchema = z.enum(["any", "portrait", "landscape"]).optional();
  const exportHandler = (native: boolean, source = false) => async (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      const openId = await sessionOpenId(req, res);
      if (!openId) {
        res.status(401).json({ ok: false, error: "Skráðu þig inn til að sækja útflutninginn." });
        return;
      }
      const projectId = z.coerce.number().int().positive().safeParse(req.params.projectId);
      if (!projectId.success) {
        res.status(404).end();
        return;
      }
      const db = await getDb();
      if (!db) throw new Error("Database is not available");
      const access = await requireProjectAccess(db, openId, projectId.data, "editor");
      enforceExportRateLimit(openId);
      const version = await getProjectCodeVersion(openId, projectId.data);
      if (version.kind !== "code" || !version.bundle) {
        res.status(400).json({ ok: false, error: "Verkefnið hefur enga kóðaútgáfu sem má flytja út." });
        return;
      }
      const submitBase = amplifySubmitBase();
      const isGame = isGameSpec(await getProjectSpecForVersion(projectId.data, version.version));
      const common = {
        title: access.project.name,
        bundle: version.bundle,
        css: version.css ?? "",
        submitBase,
        publicSlug: access.project.publicSlug ?? null,
        lang: isGame ? "en" : undefined,
      };
      const orientation = orientationSchema.safeParse(req.query.orientation);
      let sourceFiles: CodeFile[] = [];
      if (source) {
        const stored = await getProjectCodeFiles(openId, projectId.data, version.version);
        sourceFiles = Array.isArray(stored?.files) ? (stored.files as CodeFile[]).filter(file => typeof file?.path === "string" && typeof file?.content === "string") : [];
        if (!sourceFiles.length) {
          res.status(400).json({ ok: false, error: "Þessi útgáfa á enga frumkóðaskrá." });
          return;
        }
      }
      const result = source
        ? await buildDeveloperExport({ ...common, files: sourceFiles })
        : native
        ? await buildNativeExport({ ...common, projectId: projectId.data, isGame, orientation: orientation.success ? orientation.data : undefined })
        : await buildStaticExport(common);
      res.setHeader("Content-Type", "application/zip");
      res.setHeader("Content-Disposition", `attachment; filename="${result.fileName}"`);
      res.send(Buffer.from(result.zip));
    } catch (error) {
      if (error instanceof ExportRateLimitError) {
        res.status(429).json({ ok: false, error: error.message });
        return;
      }
      if (error instanceof Error && (error.message === "Project not found" || error.message === "Project access denied")) {
        res.status(404).end();
        return;
      }
      console.error("[Export] failed", error instanceof Error ? error.message : error);
      res.status(500).json({ ok: false, error: "Útflutningur mistókst. Reyndu aftur." });
    }
  };

  // Playable product ad builder (signed-in users). Body carries up to 5 resized photos, so it has its own parser.
  const adSchema = z.object({
    brand: z.string().trim().min(1).max(40), product: z.string().trim().min(1).max(60),
    price: z.string().trim().max(16).optional(), cta: z.string().trim().max(24).optional(),
    clickUrl: z.string().trim().url().max(500),
    svg: z.string().max(60_000).optional(),
    colors: z.array(z.object({ name: z.string().trim().min(1).max(24), hex: z.string().regex(/^#[0-9a-fA-F]{6}$/), imageData: z.string().max(6_000_000).optional() })).min(1).max(5),
    features: z.array(z.object({ label: z.string().trim().min(1).max(28), text: z.string().trim().min(1).max(120), x: z.number().min(0).max(100), y: z.number().min(0).max(100) })).min(1).max(4),
  });
  app.post("/api/playable/product", express.json({ limit: "24mb" }), async (req: Request, res: Response) => {
    try {
      const openId = await sessionOpenId(req, res);
      if (!openId) return void res.status(401).json({ ok: false, error: "Sign in first." });
      enforceExportRateLimit(openId);
      const input = adSchema.parse(req.body);
      const out = await buildProductAdBundle(input);
      res.json({ ok: true, html: out.html, bytes: out.bytes, warnings: out.warnings, zipBase64: Buffer.from(out.zip).toString("base64") });
    } catch (error) {
      if (error instanceof ExportRateLimitError) return void res.status(429).json({ ok: false, error: "Too many requests. Try again in a minute." });
      if (error instanceof z.ZodError) return void res.status(400).json({ ok: false, error: "Check the form: " + error.issues[0]?.path.join(".") + " " + error.issues[0]?.message });
      res.status(400).json({ ok: false, error: error instanceof Error ? error.message : "Could not build the ad." });
    }
  });
  app.get("/api/playable/game/:projectId", async (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      const openId = await sessionOpenId(req, res);
      if (!openId) return void res.status(401).json({ ok: false, error: "Sign in first." });
      const projectId = z.coerce.number().int().positive().safeParse(req.params.projectId);
      if (!projectId.success) return void res.status(404).end();
      const q = z.object({
        clickUrl: z.string().url().max(500),
        cta: z.string().trim().min(1).max(24).optional(),
        seconds: z.coerce.number().int().min(10).max(60).optional(),
      }).parse(req.query);
      const db = await getDb();
      if (!db) throw new Error("Database is not available");
      const access = await requireProjectAccess(db, openId, projectId.data, "editor");
      enforceExportRateLimit(openId);
      const version = await getProjectCodeVersion(openId, projectId.data);
      if (version.kind !== "code" || !version.bundle) return void res.status(400).json({ ok: false, error: "This project has no built game yet." });
      if (!isGameSpec(await getProjectSpecForVersion(projectId.data, version.version))) return void res.status(400).json({ ok: false, error: "Only games can be turned into a playable ad." });
      const exp = await buildStaticExport({ title: access.project.name, bundle: version.bundle, css: version.css ?? "", submitBase: amplifySubmitBase(), publicSlug: access.project.publicSlug ?? null, lang: "en" });
      const out = await buildGameAdBundle({ title: access.project.name, clickUrl: q.clickUrl, cta: q.cta, seconds: q.seconds, files: unzipSync(exp.zip) });
      res.json({ ok: true, bytes: out.bytes, warnings: out.warnings, notes: out.notes, fileName: `${(access.project.publicSlug ?? "game")}-playable-ad.zip`, zipBase64: Buffer.from(out.zip).toString("base64") });
    } catch (error) {
      if (error instanceof ExportRateLimitError) return void res.status(429).json({ ok: false, error: "Too many requests. Try again in a minute." });
      if (error instanceof z.ZodError) return void res.status(400).json({ ok: false, error: "Enter a valid https:// link for the button." });
      if (error instanceof Error && (error.message === "Project not found" || error.message === "Project access denied")) return void res.status(404).end();
      res.status(400).json({ ok: false, error: error instanceof Error ? error.message : "Could not build the ad." });
    }
  });
  app.get("/api/export/:projectId", exportHandler(false));
  // Phase 122: developer export — source files + build script + the deployable build.
  app.get("/api/export/:projectId/source", exportHandler(false, true));
  // Phase 89: Capacitor project (Android + iOS) wrapping the same standalone build.
  app.get("/api/export/:projectId/native", exportHandler(true));
}

/** Phase 64: beta — landing signup (public) and gallery of published projects. */
export function registerBetaPublicRoutes(app: Express) {
  app.options("/api/beta/signup", (req, res) => {
    cors(res);
    res.status(204).end();
  });
  app.post("/api/beta/signup", async (req, res) => {
    cors(res);
    res.setHeader("Cache-Control", "no-store");
    const parsed = signupSchema.safeParse(typeof req.body === "object" && req.body !== null ? req.body : {});
    if (!parsed.success) {
      res.status(400).json({ ok: false, error: "Fylltu út nafn og gilt netfang." });
      return;
    }
    try {
      if (!betaRateLimitHit(`signup:${visitorKey(req)}`, 5)) throw new BetaRateLimitError();
      const outcome = await insertSignup(parsed.data);
      if (outcome === "created") alertOwner("Ný fyrirspurn á amplify.is", [`Nafn: ${parsed.data.name}`, `Netfang: ${parsed.data.email}`, parsed.data.note ? `Skilaboð: ${parsed.data.note}` : null], `signup:${parsed.data.email.toLowerCase()}`);
      res.json({ ok: true, outcome, message: outcome === "created" ? "Takk! Við höfum skráð þig og höfum samband." : "Þú ert nú þegar á listaðnum — við höfum samband." });
    } catch (error) {
      if (error instanceof BetaRateLimitError) {
        res.status(429).json({ ok: false, error: error.message });
        return;
      }
      res.status(500).json({ ok: false, error: "Skráningin tókst ekki. Reyndu aftur." });
    }
  });
  app.get("/api/public/gallery", async (req, res) => {
    cors(res);
    res.setHeader("Cache-Control", "public, max-age=60");
    try {
      if (!betaRateLimitHit(`gallery:${visitorKey(req)}`, 60)) throw new BetaRateLimitError();
      res.json({ ok: true, items: await galleryItems(8) });
    } catch (error) {
      if (error instanceof BetaRateLimitError) {
        res.status(429).json({ ok: false, error: error.message });
        return;
      }
      res.status(500).json({ ok: false, error: "Galleríið komst ekki. Reyndu aftur." });
    }
  });
}
