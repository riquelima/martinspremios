import { handleSupabaseApi } from "../lib/supabase-backend.mjs";

const HOP_BY_HOP = new Set([
  "host",
  "content-length",
  "accept-encoding",
  "connection",
  "keep-alive",
  "transfer-encoding",
  "upgrade",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "x-forwarded-host",
  "x-forwarded-port",
  "x-forwarded-proto",
  "x-forwarded-for",
  "x-vercel-id",
  "x-vercel-deployment-url",
  "x-vercel-forwarded-for",
  "x-vercel-ip-continent",
  "x-vercel-ip-country",
  "x-vercel-ip-country-region",
  "x-vercel-ip-city",
  "x-vercel-ip-latitude",
  "x-vercel-ip-longitude",
  "x-vercel-ip-timezone",
  "x-vercel-proxied-for",
  "x-real-ip",
]);

const PASS_RESP_HEADERS = new Set([
  "content-type",
  "redirect-reason",
  "retry-after",
  "location",
]);

async function readRawBody(req) {
  if (req.method === "GET" || req.method === "HEAD") return undefined;
  if (Buffer.isBuffer(req.body)) return req.body;
  if (typeof req.body === "string") return Buffer.from(req.body, "utf8");
  if (req.body && typeof req.body === "object") {
    const ct = String(req.headers["content-type"] || "");
    if (ct.includes("application/x-www-form-urlencoded")) {
      return Buffer.from(new URLSearchParams(req.body).toString(), "utf8");
    }
    return Buffer.from(JSON.stringify(req.body), "utf8");
  }
  if (typeof req[Symbol.asyncIterator] !== "function") return undefined;
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
  }
  return chunks.length ? Buffer.concat(chunks) : undefined;
}

function setCorsHeaders(res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Private-Network", "true");
  res.setHeader("Access-Control-Allow-Headers", "*");
  res.setHeader(
    "Access-Control-Allow-Methods",
    "GET,POST,PUT,PATCH,DELETE,OPTIONS,HEAD"
  );
}

function sendJson(res, status, payload) {
  const buf = Buffer.from(JSON.stringify(payload), "utf8");
  res.statusCode = status;
  setCorsHeaders(res);
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Content-Length", String(buf.length));
  res.setHeader("Cache-Control", "no-store");
  res.end(buf);
}

export default async function handler(req, res) {
  if (req.method === "OPTIONS") {
    res.statusCode = 204;
    setCorsHeaders(res);
    res.setHeader("Access-Control-Max-Age", "600");
    res.setHeader("Content-Length", "0");
    res.end();
    return;
  }

  const url = new URL(req.url || "/api", "http://localhost");
  let apiSubpath;
  if (url.searchParams.has("__path")) {
    const raw = url.searchParams.get("__path") || "";
    apiSubpath = "/" + raw.replace(/^\/+/, "");
    url.searchParams.delete("__path");
  } else {
    apiSubpath = url.pathname.startsWith("/api")
      ? url.pathname.slice("/api".length) || "/"
      : url.pathname;
  }
  const qs = url.searchParams.toString();
  const suffix = qs ? `${apiSubpath}?${qs}` : apiSubpath;

  const bridgeUrl = (process.env.CLONE_BRIDGE_URL || "").replace(/\/+$/, "");
  const upstreamUrl = (process.env.CLONE_UPSTREAM_URL || "").replace(/\/+$/, "");
  const body = await readRawBody(req);

  if (!bridgeUrl && !upstreamUrl) {
    let bodyObj = {};
    if (body && body.length) {
      try {
        bodyObj = JSON.parse(body.toString("utf8"));
      } catch {
        bodyObj = {};
      }
    }
    try {
      const result = await handleSupabaseApi({
        method: req.method || "GET",
        apiSubpath,
        queryParams: url.searchParams,
        headers: req.headers,
        bodyObj,
      });
      if (result.setCookies?.length) {
        res.setHeader("Set-Cookie", result.setCookies);
      }
      if (result.rawBody) {
        res.statusCode = result.status || 200;
        setCorsHeaders(res);
        res.setHeader("Content-Type", result.contentType || "application/octet-stream");
        res.setHeader("Cache-Control", result.cacheControl || "public, max-age=86400, s-maxage=604800, stale-while-revalidate=86400");
        res.setHeader("Content-Length", String(result.rawBody.length));
        return res.end(result.rawBody);
      }
      return sendJson(res, result.status || 200, result.body ?? {});
    } catch (err) {
      return sendJson(res, 500, {
        success: false,
        status: 500,
        title: "Erro!",
        message: err?.message || String(err),
      });
    }
  }

  const targetUrl = bridgeUrl
    ? `${bridgeUrl}/api${suffix}`
    : `${upstreamUrl}${suffix}`;

  const fwdHeaders = {};
  for (const [k, v] of Object.entries(req.headers)) {
    const kl = k.toLowerCase();
    if (HOP_BY_HOP.has(kl) || v === undefined) continue;
    fwdHeaders[k] = Array.isArray(v) ? v.join(", ") : String(v);
  }
  if (bridgeUrl && process.env.CLONE_BRIDGE_SECRET) {
    fwdHeaders["x-bridge-secret"] = process.env.CLONE_BRIDGE_SECRET;
  }
  let upstreamRes;
  try {
    upstreamRes = await fetch(targetUrl, {
      method: req.method,
      headers: fwdHeaders,
      body,
      redirect: "manual",
      signal: AbortSignal.timeout(25_000),
    });
  } catch (err) {
    return sendJson(res, 503, {
      success: false,
      status: 503,
      title: "Erro!",
      message: `bridge indisponivel: ${err?.message || String(err)}`,
    });
  }

  const data = Buffer.from(await upstreamRes.arrayBuffer());
  res.statusCode = upstreamRes.status;
  setCorsHeaders(res);
  res.setHeader("Cache-Control", "no-store");

  for (const [k, v] of upstreamRes.headers.entries()) {
    const kl = k.toLowerCase();
    if (PASS_RESP_HEADERS.has(kl)) {
      const cleanVal =
        kl === "content-type" && String(v).includes(",")
          ? String(v).split(",")[0].trim()
          : v;
      res.setHeader(k, cleanVal);
    }
  }
  if (!upstreamRes.headers.has("content-type")) {
    res.setHeader("Content-Type", "application/json; charset=utf-8");
  }

  const setCookies =
    typeof upstreamRes.headers.getSetCookie === "function"
      ? [...upstreamRes.headers.getSetCookie()]
      : [];

  if (bridgeUrl) {
    if (
      (apiSubpath.includes("auth/access") || apiSubpath === "/gateway/user") &&
      upstreamRes.status === 200
    ) {
      setCookies.push("clone_authed=1; Path=/; HttpOnly; SameSite=Lax");
    } else if (
      apiSubpath.includes("auth/logout") ||
      (apiSubpath === "/gateway/user" && upstreamRes.status === 401)
    ) {
      setCookies.push("clone_authed=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax");
    }
  }

  if (setCookies.length) {
    res.setHeader("Set-Cookie", setCookies);
  }

  res.setHeader("Content-Length", String(data.length));
  if (req.method === "HEAD") {
    res.end();
  } else {
    res.end(data);
  }
}
