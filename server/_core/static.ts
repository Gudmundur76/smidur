import express, { type Express } from "express";
import fs from "node:fs";
import path from "node:path";

const NON_PAGE_PREFIXES = ["/api/", "/assets/", "/runtime/", "/manus-storage/"];

/**
 * True when a request path should receive the SPA shell (index.html).
 * Missing files (anything with an extension), API calls and runtime/asset
 * folders must get a real 404 so callers never execute HTML as JavaScript.
 */
export function isSpaRoute(requestPath: string): boolean {
  const pathname = requestPath.split("?")[0] || "/";
  if (pathname === "/api" || NON_PAGE_PREFIXES.some(prefix => pathname.startsWith(prefix))) {
    return false;
  }
  const lastSegment = pathname.slice(pathname.lastIndexOf("/") + 1);
  return !/\.[a-z0-9]{1,8}$/i.test(lastSegment);
}

export function serveStatic(app: Express) {
  const distPath = path.resolve(import.meta.dirname, "public");
  if (!fs.existsSync(distPath)) {
    console.error(`[Static] Build directory missing: ${distPath}`);
  }

  // Hashed Vite assets never change; everything else revalidates hourly.
  app.use(
    "/assets",
    express.static(path.join(distPath, "assets"), { etag: true, immutable: true, maxAge: "1y", fallthrough: true })
  );
  app.use(express.static(distPath, { etag: true, maxAge: "1h" }));

  app.use("*", (req, res) => {
    if ((req.method === "GET" || req.method === "HEAD") && isSpaRoute(req.originalUrl)) {
      res.sendFile(path.resolve(distPath, "index.html"));
      return;
    }
    res.status(404).type("text/plain; charset=utf-8").send("Fannst ekki");
  });
}
