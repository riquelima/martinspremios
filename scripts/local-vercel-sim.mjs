#!/usr/bin/env node
/**
 * Local simulator for the Vercel deployment:
 *   - Serves static assets from .vercel_public/ first (just like Vercel Edge CDN)
 *   - Rewrites /api/* -> api/proxy.mjs
 *   - Rewrites all other routes (and /_health, /_next/data/*) -> api/page.mjs
 */
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import pageHandler from "../api/page.mjs";
import proxyHandler from "../api/proxy.mjs";
import { contentTypeFor, resolveSafeFile } from "../lib/clone.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const VERCEL_PUBLIC = path.join(ROOT, ".vercel_public");
const PORT = Number(process.env.PORT || 3000);

const server = http.createServer(async (req, res) => {
  res.req = req;
  const url = new URL(req.url || "/", "http://localhost");
  const pathname = url.pathname;

  // 1. Static files in .vercel_public/ (served by Edge CDN before rewrites)
  if ((req.method === "GET" || req.method === "HEAD") && pathname !== "/") {
    const staticFile = resolveSafeFile(
      VERCEL_PUBLIC,
      pathname.replace(/^\/+/, "")
    );
    if (staticFile) {
      const data = fs.readFileSync(staticFile);
      res.statusCode = 200;
      res.setHeader("Content-Type", contentTypeFor(staticFile));
      res.setHeader("Content-Length", String(data.length));
      if (req.method === "HEAD") res.end();
      else res.end(data);
      return;
    }
  }

  // 2. /api/* -> api/proxy.mjs
  if (pathname.startsWith("/api/")) {
    const subpath = pathname.slice("/api/".length);
    url.searchParams.set("__path", subpath);
    req.url = `/api/proxy?${url.searchParams.toString()}`;
    return proxyHandler(req, res);
  }

  // 3. Everything else -> api/page.mjs
  url.searchParams.set("__path", pathname);
  req.url = `/api/page?${url.searchParams.toString()}`;
  return pageHandler(req, res);
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`[vercel-sim] http://127.0.0.1:${PORT}`);
});
