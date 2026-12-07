import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import test from "node:test";
import pageHandler from "../api/page.mjs";
import proxyHandler from "../api/proxy.mjs";
import {
  BUILD_ID,
  DEVTOOL_GUARD,
  DEVTOOL_PATCH,
  isAppRoute,
  patchAppJs,
  resolveNextDataFile,
  resolvePageFile,
  resolveSafeFile,
  rewriteHtml,
} from "../lib/clone.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const SERVER_DATA = path.join(ROOT, ".vercel_server_data");
const VERCEL_PUBLIC = path.join(ROOT, ".vercel_public");

function createMockRes(req) {
  const headers = {};
  let resolveDone;
  const done = new Promise((r) => {
    resolveDone = r;
  });
  const res = {
    req,
    statusCode: 200,
    setHeader(k, v) {
      headers[k.toLowerCase()] = v;
    },
    getHeader(k) {
      return headers[k.toLowerCase()];
    },
    end(chunk) {
      this.body = chunk ? (Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)) : Buffer.alloc(0);
      this.headers = headers;
      resolveDone();
    },
    done,
  };
  return res;
}

async function callHandler(handler, { method = "GET", url = "/", headers = {}, body = undefined }) {
  const req = { method, url, headers, body };
  const res = createMockRes(req);
  await handler(req, res);
  await res.done;
  return res;
}

test("build artifacts exist and _next/static is mapped for CDN", () => {
  assert.ok(fs.existsSync(VERCEL_PUBLIC), ".vercel_public exists");
  assert.ok(fs.existsSync(SERVER_DATA), ".vercel_server_data exists");
  assert.ok(fs.existsSync(path.join(VERCEL_PUBLIC, "manifest.json")), "manifest.json in .vercel_public");
  assert.ok(
    fs.existsSync(path.join(VERCEL_PUBLIC, "_next", "static", BUILD_ID, "_buildManifest.js")),
    "_next/static buildManifest present in .vercel_public"
  );
  assert.ok(
    !fs.existsSync(path.join(VERCEL_PUBLIC, "index.html")),
    "index.html must NOT be in .vercel_public so api/page.mjs handles auth switching"
  );
});

test("isAppRoute and resolveSafeFile prevent traversal", () => {
  assert.equal(isAppRoute("/"), true);
  assert.equal(isAppRoute("/apostas?foo=1"), true);
  assert.equal(isAppRoute("/cassino/jogo/fortune-rabbit"), true);
  assert.equal(isAppRoute("/_next/static/chunks/abc.js"), false);
  assert.equal(resolveSafeFile(SERVER_DATA, "../package.json"), null);
  assert.equal(resolveSafeFile(SERVER_DATA, "index.html") !== null, true);
});

test("rewriteHtml rewrites anacional.net and mirrored URLs", () => {
  const mirrored = (host, p) => host === "www.googletagmanager.com" && p.startsWith("/gtm");
  const raw = `<script src="https://anacional.net/_next/static/chunks/a.js"></script><a href="https://anacional.net/apostas">x</a><script src="https://www.googletagmanager.com/gtm.js"></script><img src="https://image.boxnary.com/logo.png"/>`;
  const out = rewriteHtml(raw, mirrored);
  assert.ok(out.includes(`src="/_next/static/chunks/a.js"`));
  assert.ok(out.includes(`href="/apostas"`));
  assert.ok(out.includes(`src="/mirror/www.googletagmanager.com/gtm.js"`));
  assert.ok(out.includes(`src="https://image.boxnary.com/logo.png"`));
});

test("rewriteHtml replaces the support phone in page payloads", () => {
  const raw = `<script>{"supportPhone":"21923690621","promoterPhone":"+5571689464863"}</script>`;
  const out = rewriteHtml(raw, () => false);
  assert.ok(out.includes(`"supportPhone":"71993138881"`));
  assert.ok(out.includes(`"promoterPhone":"+5571993138881"`));
  assert.ok(!out.includes("21923690621"));
});

test("patchAppJs guards the deposit page birthDate call", () => {
  const src = 'birthDate:u?.birthDate.replaceAll(/\\D/g,"")??""';
  const out = patchAppJs(src);
  assert.ok(out.includes('typeof u?.birthDate=="string"'));
  assert.ok(!out.includes('u?.birthDate.replaceAll'));
  assert.equal(patchAppJs("const x = 1;"), "const x = 1;");
});

test("resolvePageFile and resolveNextDataFile switch auth vs anon and fallback dynamic routes", () => {
  const anonApostas = resolvePageFile("/apostas", false, SERVER_DATA);
  const authApostas = resolvePageFile("/apostas", true, SERVER_DATA);
  assert.ok(anonApostas.endsWith(path.join("apostas", "index.html")));
  assert.ok(authApostas.endsWith(path.join("apostas", "index.auth.html")));

  const dynGame = resolvePageFile("/cassino/jogo/some-random-slot", false, SERVER_DATA);
  assert.ok(dynGame.endsWith(path.join("cassino", "jogo", "index.html")));

  const anonData = resolveNextDataFile(`${BUILD_ID}/apostas.json`, false, SERVER_DATA);
  const authData = resolveNextDataFile(`${BUILD_ID}/apostas.json`, true, SERVER_DATA);
  assert.ok(anonData.endsWith("apostas.json"));
  assert.ok(authData.endsWith("apostas.auth.json"));

  const dynCatData = resolveNextDataFile(`${BUILD_ID}/cassino/categorias/slots.json`, false, SERVER_DATA);
  assert.ok(dynCatData.endsWith(path.join("cassino", "categorias.json")));

  const dynGameData = resolveNextDataFile(`${BUILD_ID}/cassino/jogo/some-slot.json`, false, SERVER_DATA);
  assert.ok(dynGameData.endsWith("cassino.json"));
});

test("api/page.mjs serves /, /apostas (anon vs cookie auth), /_health, /_next/data, and 404", async () => {
  const health = await callHandler(pageHandler, { url: "/api/page?__path=/_health" });
  assert.equal(health.statusCode, 200);
  assert.equal(JSON.parse(health.body.toString()).ok, true);

  const anonRes = await callHandler(pageHandler, { url: "/api/page?__path=/apostas" });
  assert.equal(anonRes.statusCode, 200);
  assert.ok(anonRes.body.toString().includes('"page":"/login"'));

  const authRes = await callHandler(pageHandler, {
    url: "/api/page?__path=/apostas",
    headers: { cookie: "clone_authed=1" },
  });
  assert.equal(authRes.statusCode, 200);
  assert.ok(authRes.body.toString().includes('"page":"/apostas"'));

  const dataRes = await callHandler(pageHandler, {
    url: `/api/page?__path=/_next/data/${BUILD_ID}/apostas.json`,
    headers: { cookie: "clone_authed=1" },
  });
  assert.equal(dataRes.statusCode, 200);
  assert.ok(dataRes.body.toString().includes('"userId":"965249"'));

  const notFound = await callHandler(pageHandler, { url: "/api/page?__path=/rota-inexistente-xyz" });
  assert.equal(notFound.statusCode, 404);
});

test("api/proxy.mjs handles Supabase mode and CLONE_BRIDGE_URL forwarding", async () => {
  delete process.env.CLONE_BRIDGE_URL;
  delete process.env.CLONE_UPSTREAM_URL;

  const hc = await callHandler(proxyHandler, { url: "/api/proxy?__path=healthcheck" });
  assert.equal(hc.statusCode, 200);
  assert.equal(JSON.parse(hc.body.toString()).mode, "supabase");

  const userAnon = await callHandler(proxyHandler, { url: "/api/proxy?__path=gateway/user" });
  assert.equal(userAnon.statusCode, 401);

  const methodsRes = await callHandler(proxyHandler, { url: "/api/proxy?__path=gateway/wallet/methods" });
  assert.equal(methodsRes.statusCode, 200);
  assert.ok(Array.isArray(JSON.parse(methodsRes.body.toString()).groups));

  const lotteriesRes = await callHandler(proxyHandler, { url: "/api/proxy?__path=gateway/lotteries/popular" });
  assert.equal(lotteriesRes.statusCode, 200);
  assert.ok(Array.isArray(JSON.parse(lotteriesRes.body.toString()).games));

  const casinoRes = await callHandler(proxyHandler, { url: "/api/proxy?__path=gateway/casino/games" });
  assert.equal(casinoRes.statusCode, 200);
  assert.ok(Array.isArray(JSON.parse(casinoRes.body.toString()).games));

  // Spin up a local mock bridge server to test proxy forwarding + auth cookie sync
  const mockBridge = http.createServer((req, res) => {
    if (req.url === "/_auth") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ authenticated: true }));
      return;
    }
    if (req.url.startsWith("/api/gateway/auth/access")) {
      assert.equal(req.headers["x-bridge-secret"], "top-secret");
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true, received: JSON.parse(raw) }));
      });
      return;
    }
    if (req.url.startsWith("/api/gateway/auth/logout")) {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true }));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise((r) => mockBridge.listen(0, "127.0.0.1", r));
  const { port } = mockBridge.address();
  process.env.CLONE_BRIDGE_URL = `http://127.0.0.1:${port}`;
  process.env.CLONE_BRIDGE_SECRET = "top-secret";

  try {
    const loginRes = await callHandler(proxyHandler, {
      method: "POST",
      url: "/api/proxy?__path=gateway/auth/access&foo=bar",
      headers: { "content-type": "application/json" },
      body: { username: "000", password: "secret" },
    });
    assert.equal(loginRes.statusCode, 200);
    assert.equal(JSON.parse(loginRes.body.toString()).received.username, "000");
    assert.ok(
      String(loginRes.headers["set-cookie"]).includes("clone_authed=1"),
      "sets clone_authed=1 on successful login"
    );

    const logoutRes = await callHandler(proxyHandler, {
      method: "POST",
      url: "/api/proxy?__path=gateway/auth/logout",
    });
    assert.equal(logoutRes.statusCode, 200);
    assert.ok(
      String(logoutRes.headers["set-cookie"]).includes("Max-Age=0"),
      "clears clone_authed on logout"
    );
  } finally {
    delete process.env.CLONE_BRIDGE_URL;
    delete process.env.CLONE_BRIDGE_SECRET;
    mockBridge.close();
  }
});

test("devtool guard presence check in chunk", () => {
  const chunk = fs.readFileSync(
    path.join(VERCEL_PUBLIC, "_next", "static", "chunks", "0iuvyf12766g1.js"),
    "utf8"
  );
  assert.ok(!chunk.includes(DEVTOOL_GUARD), "build removes the devtool guard");
  assert.ok(chunk.includes(DEVTOOL_PATCH), "build applies the no-op patch");
});
