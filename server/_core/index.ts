// First: some modules read their settings when they load.
import "dotenv/config";
import { assertSafeDevDatabase, registerDevLogin, registerDevStorage } from "./devMode";
import { handlePaypalWebhook } from "../paypal";
import { findChrome } from "../gameQa/chrome";
import { qaEnabled } from "../gameQa";
import { registerWhiteLabelRoutes } from "../whiteLabel/http";
import { registerMcpRoutes } from "../mcp/server";
import { registerProjectMcpRoutes } from "../mcp/projectMcp";
import { registerPlatformOauthRoutes } from "../mcp/platformOauth";
import { registerGameScoreRoutes } from "../gameScores";
import { registerMcpOauthRoutes } from "../mcp/oauth";
import { registerAppBackendRoutes } from "../appRoutes";
import { registerTelegramRoutes } from "../telegramRoutes";
import { registerWhopRoutes, registerWhopWebhook } from "../whopRoutes";
import { registerGeoRoutes } from "../geoLang";
import { hostCapacity } from "../hostCapacity";
import { isCodeSaveRequest, isVisualReviewRequest } from "./bodyLimits";
import express from "express";
import { createServer } from "http";
import { registerGameRooms } from "../gameRooms";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { registerOAuthRoutes } from "./oauth";
import { onSqlite } from "../../drizzle/table";
import { registerAmplifyLogin } from "./amplifyLogin";
import { registerOpenRouterConnect } from "./openRouterKey";
import { copyOldFiles } from "./copyOldFiles";
import { askDatabase } from "./sqliteDb";
import { publicPlatformScript } from "./publicConfig";
import { appRouter } from "../routers";
import { closeDb, pingDatabase, prepareDatabase } from "../db";
import { createContext } from "./context";
import { validateRuntimeEnv } from "./env";
import { serveStatic } from "./static";
import { BillingUnavailableError, WebhookSignatureError, handleStripeWebhook } from "../billing";
import { registerMarketingRoutes } from "../marketing/http";
import { registerSocialRoutes } from "../social/http";
import { registerBetaPublicRoutes, registerExportRoutes } from "../exportRoutes";
import { registerGithubRoutes } from "../github/http";
import { failOrphanedImageJobs } from "../marketing/store";
import { startVisualChargeRecovery } from "../visualRecovery";
import { isTrustedBrowserOrigin } from "./origin";
import { registerMediaProxy } from "../mediaProxy";
import { registerGameAssetRoutes } from "../gameAssetRoutes";
import { registerPublishedPages } from "../publishedPages";
import { registerGeoDiscovery } from "../geoDiscovery";
import { urlCanonicalMiddleware } from "../urlCanonical";
import { registerModelUpload } from "../modelUpload";
import { unfinishedBuilds } from "../codegen/worker";

async function startServer() {
  validateRuntimeEnv();
  assertSafeDevDatabase();
  await prepareDatabase();
  const app = express();
  const server = createServer(app);
  registerGameRooms(server);
  app.disable("x-powered-by");
  // Stripe signs the exact bytes it sends, so this route must receive the raw
  // body and be registered before the JSON parser. It is server-to-server and
  // authenticated by signature, so it sits outside the browser CSRF check.
  // Phase 122: Whop webhook also needs the raw body, so it sits before the JSON parser.
  registerWhopWebhook(app);
  app.post("/api/stripe/webhook", express.raw({ type: "application/json", limit: "1mb" }), async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      const result = await handleStripeWebhook(req.body as Buffer, req.get("stripe-signature") ?? undefined);
      console.log("[Stripe] Webhook processed", { eventId: result.eventId, type: result.type, duplicate: result.duplicate, outcome: result.outcome });
      res.json({ received: true });
    } catch (error) {
      if (error instanceof WebhookSignatureError) return res.status(400).json({ error: "Invalid signature" });
      if (error instanceof BillingUnavailableError) return res.status(503).json({ error: "Billing not configured" });
      console.error("[Stripe] Webhook processing failed:", error instanceof Error ? error.message : error);
      // 500 makes Stripe retry; fulfilment is idempotent so a retry is safe.
      res.status(500).json({ error: "Webhook processing failed" });
    }
  });
  // Phase 105: PayPal webhook — raw body, verified server-to-server via PayPal's verify-webhook-signature API.
  app.post("/api/paypal/webhook", express.raw({ type: () => true, limit: "1mb" }), async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      const headers: Record<string, string | undefined> = {};
      for (const name of ["paypal-auth-algo", "paypal-cert-url", "paypal-transmission-id", "paypal-transmission-sig", "paypal-transmission-time"]) headers[name] = req.get(name) ?? undefined;
      const result = await handlePaypalWebhook(req.body as Buffer, headers);
      console.log("[PayPal] Webhook processed", result);
      res.json({ received: true });
    } catch (error) {
      if (error instanceof WebhookSignatureError) return res.status(400).json({ error: "Invalid signature" });
      if (error instanceof BillingUnavailableError) return res.status(503).json({ error: "Billing not configured" });
      console.error("[PayPal] Webhook processing failed:", error instanceof Error ? error.message : error);
      res.status(500).json({ error: "Webhook processing failed" });
    }
  });
  // Phase 56: GLB model upload (Visual Kit) — raw binary body, must precede the JSON parser.
  app.use("/api/visual-model-upload", express.raw({ type: () => true, limit: "12mb" }));
  registerModelUpload(app);
  // Hand-edited code (up to 250 kB of source) is the only large JSON body; everything else stays at 100 kB.
  const defaultJson = express.json({ limit: "100kb" });
  const codeSaveJson = express.json({ limit: "800kb" });
  // Phase 74: screenshot reviews carry up to two ~390 kB JPEG data URLs (desktop + mobile).
  const reviewJson = express.json({ limit: "1200kb" });
  app.use((req, res, next) => {
    if (req.path === "/api/playable/product") return next(); // own 24 MB parser in exportRoutes
    return (isCodeSaveRequest(req.path) ? codeSaveJson : isVisualReviewRequest(req.path) ? reviewJson : defaultJson)(req, res, next);
  });
  app.use(urlCanonicalMiddleware);
  app.use((req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    next();
  });
  // Public OFL fonts for generated apps: the sandboxed code frame has an opaque ("null") origin and
  // browsers fetch @font-face in CORS mode, so these static files (only) allow any origin.
  // Phase 67: the Draco decoder (wrapper JS + wasm) is fetched by DRACOLoader from the same opaque origin.
  app.use("/runtime/draco", (_req, res, next) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
    res.setHeader("Cache-Control", "public, max-age=604800");
    next();
  });
  app.use("/runtime/fonts", (_req, res, next) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
    res.setHeader("Cache-Control", "public, max-age=604800");
    next();
  });
  // Visual Kit images for the sandboxed code frame (same origin; see server/mediaProxy.ts).
  registerMediaProxy(app);
  registerGameAssetRoutes(app);
  // Phase 97: `gameQa` reports whether the playtest browser is installed (no paths or versions).
  app.get("/api/health", (_req, res) => res.json({ status: "ok", gameQa: qaEnabled() && findChrome() !== null }));
  // Coarse host capacity (no secrets): used to decide whether heavy jobs
  // such as Blender sprite rendering can run on this instance.
  app.get("/api/health/host", async (_req, res) => {
    res.json(await hostCapacity());
  });
  // Asked before the container is replaced after a deploy (cloudflare/src/runner.ts).
  app.get("/api/health/builds", (_req, res) => res.json({ builds: unfinishedBuilds() }));
  app.get("/api/health/ready", async (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const startedAt = Date.now();
    try {
      await pingDatabase();
      res.json({ status: "ready", database: "ok", latencyMs: Date.now() - startedAt });
    } catch (error) {
      console.error("[Health] Database readiness failed:", error instanceof Error ? error.message : error);
      res.status(503).json({ status: "unavailable", database: "unreachable" });
    }
  });
  app.get("/api/platform/config.js", (_req, res) => {
    res.set("Cache-Control", "no-store").type("application/javascript").send(publicPlatformScript());
  });
  registerDevLogin(app);
  registerDevStorage(app);
  registerOAuthRoutes(app);
  registerAmplifyLogin(app);
  if (onSqlite) await registerOpenRouterConnect(app, await askDatabase());
  registerMarketingRoutes(app);
  registerSocialRoutes(app);
  registerExportRoutes(app);
  registerAppBackendRoutes(app);
  registerTelegramRoutes(app);
  registerGeoRoutes(app);
  registerWhopRoutes(app);
  registerBetaPublicRoutes(app);
  registerGithubRoutes(app);
  // Phase 83: Amplify MCP server (personal tokens) + export downloads.
  registerMcpRoutes(app);
  registerProjectMcpRoutes(app);
  registerMcpOauthRoutes(app);
  registerPlatformOauthRoutes(app);
  registerGameScoreRoutes(app);
  registerWhiteLabelRoutes(app);
  // tRPC API
  app.use(
    "/api/trpc",
    (req, res, next) => {
      if (req.method === "GET" || req.method === "HEAD") return next();
      if (isTrustedBrowserOrigin(req.get("origin"), { host: req.get("host"), forwardedHost: req.get("x-forwarded-host") })) return next();
      return res.status(403).json({ error: "Ógildur uppruni beiðni." });
    },
    createExpressMiddleware({
      router: appRouter,
      createContext,
      onError: ({ path, error }) => {
        console.error("[tRPC] Request failed", { path, code: error.code, message: error.message });
      },
    })
  );
  // development mode uses Vite, production mode uses static files
  // Phase 63: dynamic sitemap + per-page head for published projects must win over the static shell.
  registerGeoDiscovery(app);
  registerPublishedPages(app);

  if (process.env.NODE_ENV === "development") {
    // Keep the dev-only module out of the production esbuild graph.
    const viteModule = "./vite";
    const { setupVite } = await import(viteModule);
    await setupVite(app, server);
  } else {
    serveStatic(app);
  }

  const port = Number(process.env.PORT || "3000");
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid PORT");
  server.on("error", error => { console.error("Server failed:", error.message); process.exit(1); });
  const shutdown = async (signal: string) => {
    console.log(`[Server] ${signal} received; shutting down gracefully.`);
    server.close(async () => {
      await closeDb();
      process.exit(0);
    });
  };
  process.once("SIGTERM", () => void shutdown("SIGTERM"));
  process.once("SIGINT", () => void shutdown("SIGINT"));
  server.listen(port, "0.0.0.0", () => {
    console.log(`Server listening on port ${port}`);
    // Only jobs older than the stale limit: a rolling deploy may still be finishing younger ones.
    void failOrphanedImageJobs()
      .then(count => count && console.warn("[Marketing] Refunded orphaned image jobs", { count }))
      .catch(error => console.warn("[Marketing] Orphaned job sweep failed", error instanceof Error ? error.message : error));
    // Visual Kit: refund images that were charged but never delivered (process died mid-generation).
    startVisualChargeRecovery();
    if (onSqlite && process.env.OLD_FILES_ORIGIN) {
      void askDatabase()
        .then(copyOldFiles)
        .catch(error => console.warn("[Files] The old files could not be brought over", error instanceof Error ? error.message : error));
    }
    // QA gate health: log once per boot whether this container can start Chromium and open a tab,
    // so a silently skipped playtest always has a visible reason in the production logs.
    setTimeout(() => {
      void import("../gameQa/chrome")
        .then(m => m.probeChromium())
        .then(r => console.log("[Game QA] chromium probe", JSON.stringify(r)))
        .catch(error => console.warn("[Game QA] chromium probe crashed", error instanceof Error ? error.message : error));
    }, 15_000);
  });
}

startServer().catch(error => { console.error(error); process.exit(1); });

