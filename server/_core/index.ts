import "dotenv/config";
import express from "express";
import { createServer } from "http";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { registerOAuthRoutes } from "./oauth";
import { publicPlatformScript } from "./publicConfig";
import { appRouter } from "../routers";
import { closeDb, pingDatabase } from "../db";
import { createContext } from "./context";
import { validateRuntimeEnv } from "./env";
import { serveStatic } from "./static";

async function startServer() {
  validateRuntimeEnv();
  const app = express();
  const server = createServer(app);
  app.disable("x-powered-by");
  app.use(express.json({ limit: "100kb" }));
  app.use((req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    next();
  });
  app.get("/api/health", (_req, res) => res.json({ status: "ok" }));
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
  registerOAuthRoutes(app);
  // tRPC API
  app.use(
    "/api/trpc",
    (req, res, next) => {
      if (req.method === "GET" || req.method === "HEAD") return next();
      const origin = req.get("origin");
      if (!origin) return next();
      try {
        const parsed = new URL(origin);
        const host = req.get("host") ?? "";
        const allowed = parsed.host === host || parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1" || parsed.hostname.endsWith(".manus.computer") || parsed.hostname.endsWith(".manus.space");
        if (allowed) return next();
      } catch { /* reject below */ }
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
  server.listen(port, "0.0.0.0", () => console.log(`Server listening on port ${port}`));
}

startServer().catch(error => { console.error(error); process.exit(1); });
