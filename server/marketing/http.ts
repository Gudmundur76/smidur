import express, { type Express, type Request, type Response } from "express";
import { MARKETING_FORMATS, MASTER_FAMILIES, exportFileName, type MarketingImage, type MasterFamily } from "../../shared/marketing";
import { createContext } from "../_core/context";
import { isTrustedBrowserOrigin } from "../_core/origin";
import { storagePut } from "../storage";
import { ExportNotReadyError, MarketingRateLimitError, UPLOAD_MAX_BYTES, UPLOAD_TYPES, UploadRejectedError, buildCampaignZip, enforceMarketingRateLimit, prepareUpload, renderCampaignFormat } from "./service";
import { CampaignNotFoundError, getCampaign, setCampaignLogo, setCampaignVisual } from "./store";

/** Header a cross-site form cannot send; forces a CORS preflight that this server never approves. */
export const UPLOAD_HEADER = "x-amplify-upload";

async function requireUser(req: Request, res: Response) {
  const ctx = await createContext({ req, res } as Parameters<typeof createContext>[0]);
  if (!ctx.user) {
    res.status(401).json({ error: "Skráðu þig inn til að halda áfram." });
    return null;
  }
  return ctx.user;
}

function campaignIdFrom(req: Request) {
  const id = Number(req.params.id);
  return Number.isInteger(id) && id > 0 ? id : null;
}

function sendError(res: Response, error: unknown) {
  if (error instanceof CampaignNotFoundError) return res.status(404).json({ error: error.message });
  if (error instanceof MarketingRateLimitError) return res.status(429).json({ error: error.message });
  if (error instanceof UploadRejectedError || error instanceof ExportNotReadyError) return res.status(400).json({ error: error.message });
  console.error("[Marketing] HTTP route failed", error instanceof Error ? error.message : error);
  return res.status(500).json({ error: "Eitthvað fór úrskeiðis. Reyndu aftur." });
}

/** ASCII fallback plus RFC 5987 UTF-8 name, so Icelandic file names survive every browser. */
export function contentDisposition(fileName: string) {
  const ascii = fileName.normalize("NFKD").replace(/[^\x20-\x7e]/g, "").replace(/["\\]/g, "") || "markadsefni";
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}

export function registerMarketingRoutes(app: Express) {
  app.post(
    "/api/marketing/campaigns/:id/upload",
    (req, res, next) => {
      res.setHeader("Cache-Control", "no-store");
      if (!isTrustedBrowserOrigin(req.get("origin"), { host: req.get("host"), forwardedHost: req.get("x-forwarded-host") }) || req.get(UPLOAD_HEADER) !== "1") return res.status(403).json({ error: "Ógildur uppruni beiðni." });
      const type = (req.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
      if (!(UPLOAD_TYPES as readonly string[]).includes(type)) return res.status(415).json({ error: "Notaðu JPG, PNG eða WebP." });
      next();
    },
    express.raw({ type: [...UPLOAD_TYPES], limit: UPLOAD_MAX_BYTES }),
    async (req, res) => {
      try {
        const user = await requireUser(req, res);
        if (!user) return;
        const campaignId = campaignIdFrom(req);
        if (!campaignId) return res.status(404).json({ error: "Herferðin fannst ekki." });
        const slot = String(req.query.slot ?? "");
        const isLogo = slot === "logo";
        if (!isLogo && !MASTER_FAMILIES.includes(slot as MasterFamily)) return res.status(400).json({ error: "Óþekkt myndasnið." });
        enforceMarketingRateLimit("upload", user.openId);
        // Access is checked before storing anything so strangers cannot fill storage.
        const { campaign, role } = await getCampaign(user.openId, campaignId);
        if (role === "viewer") throw new CampaignNotFoundError();
        const prepared = await prepareUpload(req.body as Buffer, isLogo ? "logo" : "photo");
        const stored = await storagePut(`marketing/${campaign.projectId}/${campaign.id}/${isLogo ? "logo" : `${slot}-upload`}.${prepared.extension}`, prepared.buffer, prepared.contentType);
        if (isLogo) {
          const updated = await setCampaignLogo(user.openId, campaignId, { key: stored.key, width: prepared.width, height: prepared.height });
          return res.json({ ok: true, revision: updated.revision });
        }
        const image: MarketingImage = { key: stored.key, width: prepared.width, height: prepared.height, source: "upload", focusY: 0.5 };
        const updated = await setCampaignVisual(user.openId, campaignId, slot as MasterFamily, image);
        return res.json({ ok: true, revision: updated.revision });
      } catch (error) {
        return sendError(res, error);
      }
    },
  );

  app.get("/api/marketing/campaigns/:id/export.zip", async (req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    try {
      const user = await requireUser(req, res);
      if (!user) return;
      const campaignId = campaignIdFrom(req);
      if (!campaignId) return res.status(404).json({ error: "Herferðin fannst ekki." });
      enforceMarketingRateLimit("export", user.openId);
      const { campaign } = await getCampaign(user.openId, campaignId);
      const zip = await buildCampaignZip(campaign);
      res.setHeader("Content-Type", "application/zip");
      res.setHeader("Content-Disposition", contentDisposition(zip.fileName));
      res.setHeader("Content-Length", String(zip.buffer.length));
      return res.end(zip.buffer);
    } catch (error) {
      return sendError(res, error);
    }
  });

  app.get("/api/marketing/campaigns/:id/formats/:formatId.jpg", async (req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    try {
      const user = await requireUser(req, res);
      if (!user) return;
      const campaignId = campaignIdFrom(req);
      const format = MARKETING_FORMATS.find(item => item.id === req.params.formatId);
      if (!campaignId || !format) return res.status(404).json({ error: "Sniðið fannst ekki." });
      enforceMarketingRateLimit("export", user.openId);
      const { campaign } = await getCampaign(user.openId, campaignId);
      if (!campaign.copy) throw new ExportNotReadyError("Skrifaðu eða búðu til texta herferðarinnar áður en efnið er sótt.");
      const result = await renderCampaignFormat(campaign, format.id);
      res.setHeader("Content-Type", "image/jpeg");
      res.setHeader("Content-Disposition", contentDisposition(exportFileName(campaign.name, format)));
      res.setHeader("Content-Length", String(result.buffer.length));
      return res.end(result.buffer);
    } catch (error) {
      return sendError(res, error);
    }
  });
}
