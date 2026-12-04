#!/usr/bin/env python3
"""
A Nacional - clone server.

Serves the mirrored Next.js (Pages Router) app locally and proxies the
backend exactly the way the original deployment does:

    /api/<path>  ->  https://blp.cfsismal.com/<path>

The original app reaches its backend through a Next.js rewrite
(`/api/:path*`), which is why the client bundle uses `baseURL: "/api"`.

Why the proxy runs inside a browser
----------------------------------
blp.cfsismal.com sits behind Cloudflare bot protection: it answers plain
HTTP clients (curl, urllib, node fetch) with a "Just a moment..." challenge
and a 403. Only a real Chromium request passes. So the proxy rides on a
headless Chromium that stays on the anacional.net origin: the page is
https://anacional.net/robots.txt (same origin, no app code running), and
every /api call is issued from inside that page with the real session
cookies. Requests and responses pass through untouched, so login, wallet,
bets, lottery feeds and every other flow behave like the original.

Run:  python3 server.py [port]
Env:  CLONE_HEADLESS=0  to watch the bridge browser
      CLONE_BRIDGE_URL  to point the proxy at another origin
"""
import asyncio
import base64
import http.server
import json
import mimetypes
import os
import posixpath
import re
import sys
import threading
import time
import urllib.parse
from http.cookies import SimpleCookie

ROOT = os.path.dirname(os.path.abspath(__file__))
PUBLIC = os.path.join(ROOT, "public")
PORT = int(os.environ.get("PORT", "8765"))
HOST = os.environ.get("CLONE_HOST", "127.0.0.1")
BRIDGE_SECRET = os.environ.get("CLONE_BRIDGE_SECRET", "")
if __name__ == "__main__" and len(sys.argv) > 1:
    try:
        PORT = int(sys.argv[1])
    except ValueError:
        pass

BACKEND_ORIGIN = "https://anacional.net"     # origin the browser calls
BACKEND_HOST = "https://blp.cfsismal.com"     # real backend behind the rewrite
BUILD_ID = "seCKV5_LI3OptF0rxI_TJ"

EXTRA_MIME = {
    ".js": "application/javascript; charset=utf-8",
    ".mjs": "application/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".woff": "font/woff",
    ".woff2": "font/woff2",
    ".ttf": "font/ttf",
    ".otf": "font/otf",
    ".webp": "image/webp",
    ".ico": "image/x-icon",
    ".wasm": "application/wasm",
    ".map": "application/json; charset=utf-8",
}

APP_ROUTES = {
    "/", "/pesquisa", "/login", "/logout", "/cadastro", "/recuperar-senha",
    "/convite", "/loterias/bolao", "/loterias/bolao-da-copa", "/loterias/bolao-v2",
    "/loterias/instantaneas", "/loterias/popular", "/loterias/concursos",
    "/loterias/fazendinha", "/loterias/giro-da-copa", "/loterias/calculadora",
    "/loterias/bichos-atrasados", "/resultados", "/publico/resultados",
    "/publico/resultados/popular", "/publico/resultados/lotericos", "/relatorios",
    "/relatorio-movimento", "/relatorios/vendas-da-rede", "/relatorios/vendas-de-cassino",
    "/amigos", "/livro-dos-sonhos", "/saque", "/deposito", "/extrato", "/apostas",
    "/apostas/cancelar", "/loterias/como-jogar", "/loterias/duvidas-e-regras",
    "/cotacoes", "/cassino", "/cassino/jogo", "/cassino/categorias", "/perfil",
    "/perfil/sobre", "/perfil/informacoes-pessoais", "/perfil/permissoes",
    "/perfil/seguranca", "/recarga", "/bingo", "/esportes", "/prev-market",
    "/baixar-aplicativo",
}

ABS_URL = re.compile(r'https?://([a-zA-Z0-9.-]+)(/[^\s"\'<>\\]*)?')
PROTO_REL = re.compile(r'(?<![:\w])//([a-zA-Z0-9.-]+)(/[^\s"\'<>\\]*)?')

# The original app installs a devtools detector: when DevTools is open it
# spams an alert and forces the router back to the home page. That is
# original behaviour, so the clone keeps it. Set CLONE_DISABLE_DEVTOOL=1
# to switch it off while working on the clone.
DEVTOOL_GUARD = (
    "ondevtoolopen:()=>{p.current=!0,g(!0),alert(ta),"
    "v.current.pathname!==E.Pages.HOME&&v.current.replace(E.Pages.HOME)}")
DEVTOOL_PATCH = "ondevtoolopen:()=>{}"
DISABLE_DEVTOOL = os.environ.get("CLONE_DISABLE_DEVTOOL", "0") == "1"

_MIRROR_CACHE = {}


def _default_mirrored(host, path):
    """Is this third-party file present under public/mirror/<host><path>?"""
    key = (host, path)
    hit = _MIRROR_CACHE.get(key)
    if hit is None:
        full = os.path.join(PUBLIC, "mirror", host, path.lstrip("/"))
        hit = os.path.isfile(full)
        _MIRROR_CACHE[key] = hit
    return hit

# headers that must not be forwarded (hop-by-hop / browser specific)
SKIP_REQ_HEADERS = {
    "host", "content-length", "accept-encoding", "connection", "keep-alive",
    "transfer-encoding", "upgrade", "proxy-authenticate", "proxy-authorization",
    "te", "trailer", "origin", "referer", "cookie", "sec-fetch-site",
    "sec-fetch-mode", "sec-fetch-dest", "sec-fetch-user", "user-agent",
    "accept-language",
}


def is_app_route(path: str) -> bool:
    p = path.split("?")[0].split("#")[0]
    if p in APP_ROUTES:
        return True
    for r in APP_ROUTES:
        if r != "/" and p.startswith(r + "/"):
            return True
    return False


def rewrite_html(html: str, mirrored=None) -> str:
    """Point every absolute URL at the local server.

    Mirrored third-party files keep their path under /mirror/<host>/<path>.
    Files that were never mirrored (the live site's Content-Security-Policy
    blocks fetching some asset hosts, so they cannot be downloaded) keep
    their absolute URL and load from the network, exactly as the original.
    """
    if mirrored is None:
        mirrored = _default_mirrored

    def repl(m):
        host = m.group(1)
        path = m.group(2) or ""
        if host == "anacional.net":
            if path.startswith("/_next/"):
                return "/_next/" + path[len("/_next/"):]
            if path == "/manifest.json":
                return "/manifest.json"
            if is_app_route(path):
                return path or "/"
            if mirrored(host, path):
                return "/mirror/anacional.net" + path
            return m.group(0)
        if mirrored(host, path):
            return f"/mirror/{host}{path}"
        return m.group(0)

    html = ABS_URL.sub(repl, html)

    def repl_rel(m):
        host = m.group(1)
        path = m.group(2) or ""
        if host == "anacional.net":
            if path.startswith("/_next/"):
                return "/_next/" + path[len("/_next/"):]
            if is_app_route(path):
                return path or "/"
            if mirrored(host, path):
                return "/mirror/anacional.net" + path
            return m.group(0)
        if mirrored(host, path):
            return f"/mirror/{host}{path}"
        return m.group(0)

    return PROTO_REL.sub(repl_rel, html)


# ---------------------------------------------------------------- bridge
def find_chromium():
    """Locate a Chromium that matches the installed Playwright version.

    The pip and npm Playwright builds disagree on browser revisions, so
    prefer whatever is actually on disk over the bundled default.
    """
    env = os.environ.get("CLONE_CHROMIUM")
    if env and os.path.exists(env):
        return env
    cache = os.path.expanduser("~/Library/Caches/ms-playwright")
    candidates = []
    if os.path.isdir(cache):
        for d in sorted(os.listdir(cache), reverse=True):
            if not d.startswith(("chromium-", "chromium_headless_shell-")):
                continue
            base = os.path.join(cache, d)
            for rel in (
                "chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing",
                "chrome-mac/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing",
                "chrome-linux/chrome",
                "chrome-headless-shell-mac-arm64/chrome-headless-shell",
                "chrome-headless-shell-linux64/chrome-headless-shell",
            ):
                p = os.path.join(base, rel)
                if os.path.exists(p):
                    candidates.append(p)
    # full Chromium first (better fingerprint), headless shell as fallback
    candidates.sort(key=lambda p: 0 if "chrome-headless-shell" not in p else 1)
    return candidates[0] if candidates else None


class Bridge:
    """Keeps a Chromium on the live origin and issues the API calls from
    inside it, so Cloudflare lets them through."""

    def __init__(self, origin=BACKEND_ORIGIN, headless=True):
        self.origin = origin
        self.headless = headless
        self.loop = None
        self.page = None
        self.ready = threading.Event()
        self.error = None
        self._thread = threading.Thread(target=self._run, daemon=True)
        self._thread.start()

    # -- lifecycle
    def _run(self):
        try:
            asyncio.run(self._amain())
        except Exception as e:  # noqa: BLE001
            self.error = repr(e)
            sys.stderr.write(f"[bridge] failed: {self.error}\n")

    async def _amain(self):
        from playwright.async_api import async_playwright
        exe = find_chromium()
        if exe:
            sys.stderr.write(f"[bridge] chromium: {exe}\n")
        async with async_playwright() as pw:
            launch_kw = dict(
                headless=self.headless,
                args=["--disable-blink-features=AutomationControlled"],
            )
            if exe:
                launch_kw["executable_path"] = exe
            browser = await pw.chromium.launch(**launch_kw)
            ctx = await browser.new_context(
                locale="pt-BR",
                timezone_id="America/Sao_Paulo",
                viewport={"width": 1280, "height": 900},
                user_agent=("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
                            "AppleWebKit/537.36 (KHTML, like Gecko) "
                            "Chrome/158.0.0.0 Safari/537.36"),
            )
            await ctx.add_init_script("window.alert = () => {};")
            page = await ctx.new_page()
            # The bridge runs the real app page, not a bare document: the app
            # writes the point/terminal cookies (w8n4, j5h1, p3y2, t92m)
            # from client-side JavaScript, and the backend refuses
            # point-scoped endpoints (422 POINT_DATA_MISSING) without them.
            await page.goto(self.origin + "/", wait_until="domcontentloaded",
                            timeout=90_000)
            await page.wait_for_timeout(4000)
            self.page = page
            self.loop = asyncio.get_running_loop()
            self.ready.set()
            sys.stderr.write("[bridge] ready\n")
            while True:
                await asyncio.sleep(3600)

    async def _refresh(self):
        """Reload the app page so it picks up a new session and writes the
        point cookies again."""
        try:
            await self.page.reload(wait_until="domcontentloaded", timeout=60_000)
            await self.page.wait_for_timeout(3500)
        except Exception:  # noqa: BLE001
            pass

    def refresh(self):
        if not self.ready.wait(timeout=60):
            return
        fut = asyncio.run_coroutine_threadsafe(self._refresh(), self.loop)
        try:
            fut.result(timeout=90)
        except Exception:  # noqa: BLE001
            pass

    # -- request
    def is_authenticated(self):
        """True when the bridge browser holds a live session."""
        try:
            res = self.eval_js(AUTH_CHECK_JS, self.origin + "/api/gateway/user")
            return bool(res and res.get("status") == 200)
        except Exception:  # noqa: BLE001
            return False

    def eval_js(self, script, arg=None):
        """Run JS inside the bridge page (same origin as the live app)."""
        if not self.ready.wait(timeout=120):
            raise RuntimeError("bridge not ready: " + str(self.error))
        fut = asyncio.run_coroutine_threadsafe(
            self.page.evaluate(script, arg), self.loop)
        return fut.result(timeout=120)

    def request(self, method, path, query, headers, body):
        if not self.ready.wait(timeout=120):
            raise RuntimeError("bridge not ready: " + str(self.error))
        fut = asyncio.run_coroutine_threadsafe(
            self._request(method, path, query, headers, body), self.loop)
        return fut.result(timeout=90)

    async def _request(self, method, path, query, headers, body):
        url = self.origin + path
        if query:
            url += "?" + query
        hdrs = {k: v for k, v in headers.items()
                if k.lower() not in SKIP_REQ_HEADERS}
        payload = {
            "method": method,
            "url": url,
            "headers": hdrs,
            "body": body.decode("utf-8", "replace") if body else None,
        }
        return await self.page.evaluate(API_FETCH_JS, payload)


API_FETCH_JS = """
async ({ method, url, headers, body }) => {
  const init = { method, headers, credentials: 'include', cache: 'no-store' };
  if (body !== null && body !== undefined) init.body = body;
  const res = await fetch(url, init);
  const buf = new Uint8Array(await res.arrayBuffer());
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < buf.length; i += chunk) {
    bin += String.fromCharCode.apply(null, buf.subarray(i, i + chunk));
  }
  const h = {};
  res.headers.forEach((v, k) => { h[k] = v; });
  return { status: res.status, headers: h, body: btoa(bin) };
}
"""

AUTH_CHECK_JS = """
async (url) => {
  try {
    const r = await fetch(url, { credentials: 'include', cache: 'no-store' });
    return { status: r.status };
  } catch (e) {
    return { status: 0 };
  }
}
"""


BRIDGE = None
AUTH_CACHE = [0.0, False]
AUTH_LOCK = threading.Lock()
AUTH_TTL = 4.0


# ---------------------------------------------------------------- server
class Handler(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "ANacionalClone/2.0"

    def log_message(self, fmt, *a):
        msg = fmt % a
        if any(code in msg for code in (" 404 ", " 502 ", " 500 ", " 503 ")):
            sys.stderr.write("[miss] " + msg + "\n")

    def _send(self, code, body, ctype="text/html; charset=utf-8", extra=None):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Private-Network", "true")
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def _ctype(self, path):
        ext = os.path.splitext(path)[1].lower()
        if ext in EXTRA_MIME:
            return EXTRA_MIME[ext]
        return mimetypes.guess_type(path)[0] or "application/octet-stream"

    def _read_file(self, relpath):
        safe = posixpath.normpath("/" + relpath.lstrip("/")).lstrip("/")
        full = os.path.join(PUBLIC, safe)
        if not os.path.abspath(full).startswith(os.path.abspath(PUBLIC)):
            return None
        return full if os.path.isfile(full) else None

    def _read(self, path):
        with open(path, "rb") as fh:
            return fh.read()

    # ---------------------------------------------------------------- api
    def _proxy_api(self, path, query):
        length = int(self.headers.get("Content-Length") or 0)
        body = self.rfile.read(length) if length else None
        headers = {k: v for k, v in self.headers.items()}
        is_login = "auth/access" in path
        if is_login or "auth/logout" in path:
            self._invalidate_auth()
        try:
            res = BRIDGE.request(self.command, "/api" + path, query, headers, body)
        except Exception as e:  # noqa: BLE001
            msg = json.dumps({
                "success": False, "status": 503, "title": "Erro!",
                "message": f"bridge indisponivel: {e}",
            }).encode()
            return self._send(503, msg, "application/json; charset=utf-8")

        data = base64.b64decode(res["body"] or "")
        extra = {}
        for k, v in res.get("headers", {}).items():
            kl = k.lower()
            if kl in ("content-type", "content-length", "set-cookie",
                      "redirect-reason", "retry-after", "location"):
                extra[k] = v
        self._send(res["status"], data,
                   res.get("headers", {}).get("content-type",
                                              "application/json; charset=utf-8"),
                   extra)
        # a fresh session needs the app to write the point cookies again
        if is_login and res["status"] == 200:
            BRIDGE.refresh()

    # ---------------------------------------------------------------- auth
    def _authed(self):
        """Is the live session in the bridge signed in? Cached briefly."""
        global AUTH_CACHE
        now = time.time()
        with AUTH_LOCK:
            if now - AUTH_CACHE[0] < AUTH_TTL:
                return AUTH_CACHE[1]
        val = BRIDGE.is_authenticated() if BRIDGE else False
        with AUTH_LOCK:
            AUTH_CACHE[0] = now
            AUTH_CACHE[1] = val
        return val

    def _invalidate_auth(self):
        global AUTH_CACHE
        with AUTH_LOCK:
            AUTH_CACHE[0] = 0.0
            AUTH_CACHE[1] = False

    # ---------------------------------------------------------------- routes
    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Private-Network", "true")
        self.send_header("Access-Control-Allow-Headers", "*")
        self.send_header("Access-Control-Allow-Methods",
                         "GET,POST,PUT,PATCH,DELETE,OPTIONS,HEAD")
        self.send_header("Access-Control-Max-Age", "600")
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_HEAD(self):
        self.do_GET()

    def do_GET(self):
        u = urllib.parse.urlparse(self.path)
        path, query = u.path, u.query

        if path == "/_save":
            return self._save(query)
        if path == "/_health":
            ready = BRIDGE is not None and BRIDGE.ready.is_set()
            return self._send(200, json.dumps({
                "ok": True, "bridge": ready,
                "bridge_error": BRIDGE.error if BRIDGE else None,
            }).encode(), "application/json")
        if path == "/_auth":
            if BRIDGE_SECRET and self.headers.get("X-Bridge-Secret", "") != BRIDGE_SECRET:
                return self._send(401, b'{"error":"unauthorized"}', "application/json")
            return self._send(200, json.dumps({
                "authenticated": self._authed(),
            }).encode(), "application/json")
        if path.startswith("/api/"):
            if BRIDGE_SECRET and self.headers.get("X-Bridge-Secret", "") != BRIDGE_SECRET:
                return self._send(401, b'{"error":"unauthorized"}', "application/json")
            return self._proxy_api(path[len("/api"):], query)

        page = self._read_file(path.lstrip("/") + "/index.html")
        if self._authed():
            authed = self._read_file(path.lstrip("/") + "/index.auth.html")
            if authed:
                page = authed
        if page:
            return self._serve_html(page)
        page = self._read_file(path.lstrip("/") + ".html")
        if page:
            return self._serve_html(page)
        if path in ("", "/"):
            page = self._read_file("index.html")
            if page:
                return self._serve_html(page)

        # dynamic segments (e.g. /cassino/jogo/<slug>) fall back to the
        # closest captured parent route
        parts = [p for p in path.strip("/").split("/") if p]
        while len(parts) > 1:
            parts.pop()
            parent = "/".join(parts)
            page = self._read_file(parent + "/index.html")
            if self._authed():
                authed = self._read_file(parent + "/index.auth.html")
                if authed:
                    page = authed
            if page:
                return self._serve_html(page)

        if path.startswith("/_next/"):
            if path.startswith("/_next/data/"):
                rest = path[len("/_next/data/"):]
                suffix = ".auth.json" if self._authed() else ".json"
                # exact hit, then the closest captured parent route
                segs = rest[:-5].split("/") if rest.endswith(".json") \
                    else rest.split("/")
                candidates = ["/".join(segs[:i])
                              for i in range(len(segs), 0, -1)]
                for slug in candidates:
                    f = self._read_file(
                        f"mirror/anacional.net/_next/data/{slug}{suffix}")
                    if f:
                        return self._send(200, self._read(f), "application/json")
            for cand in ("mirror/anacional.net" + path, "mirror" + path):
                f = self._read_file(cand)
                if f:
                    data = self._read(f)
                    if DISABLE_DEVTOOL and f.endswith(".js"):
                        data = data.replace(DEVTOOL_GUARD.encode(),
                                            DEVTOOL_PATCH.encode())
                    return self._send(200, data, self._ctype(f))
        if path == "/manifest.json":
            f = self._read_file("mirror/anacional.net/manifest.json")
            if f:
                return self._send(200, self._read(f), "application/json")

        f = self._read_file(path.lstrip("/"))
        if f:
            data = self._read(f)
            if DISABLE_DEVTOOL and f.endswith(".js"):
                data = data.replace(DEVTOOL_GUARD.encode(),
                                    DEVTOOL_PATCH.encode())
            return self._send(200, data, self._ctype(f))

        self._send(404, b"<!doctype html><meta charset=utf-8><h1>404</h1>"
                          b"<p>rota nao capturada: " + path.encode() + b"</p>",
                   "text/html; charset=utf-8")

    def do_POST(self):
        u = urllib.parse.urlparse(self.path)
        if u.path == "/_save":
            return self._save(u.query)
        if u.path.startswith("/api/"):
            if BRIDGE_SECRET and self.headers.get("X-Bridge-Secret", "") != BRIDGE_SECRET:
                return self._send(401, b'{"error":"unauthorized"}', "application/json")
            return self._proxy_api(u.path[len("/api"):], u.query)
        self._send(404, b"not found", "text/plain")

    def do_PUT(self):
        self.do_POST()

    def do_DELETE(self):
        self.do_POST()

    # ---------------------------------------------------------------- helpers
    def _serve_html(self, path):
        raw = self._read(path)
        try:
            html = raw.decode("utf-8")
        except UnicodeDecodeError:
            return self._send(200, raw, "text/html; charset=utf-8")
        html = rewrite_html(html)
        self._send(200, html.encode("utf-8"), "text/html; charset=utf-8")

    def _save(self, query):
        """Capture sink used by the capture step."""
        q = urllib.parse.parse_qs(query)
        rel = q.get("path", [""])[0]
        length = int(self.headers.get("Content-Length") or 0)
        data = self.rfile.read(length) if length else b""
        safe = posixpath.normpath("/" + rel.lstrip("/")).lstrip("/")
        if safe.startswith("..") or not safe:
            return self._send(400, b"bad path", "text/plain")
        full = os.path.join(PUBLIC, safe)
        if self.command == "HEAD":
            return self._send(200 if os.path.isfile(full) else 404, b"",
                              "text/plain")
        os.makedirs(os.path.dirname(full), exist_ok=True)
        with open(full, "wb") as fh:
            fh.write(data)
        sys.stderr.write(f"[save] {safe} ({len(data)} bytes)\n")
        self._send(200, json.dumps({"ok": True, "path": safe,
                                    "bytes": len(data)}).encode(),
                   "application/json")


class Server(__import__("socketserver").ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True


if __name__ == "__main__":
    headless = os.environ.get("CLONE_HEADLESS", "1") != "0"
    origin = os.environ.get("CLONE_BRIDGE_URL", BACKEND_ORIGIN)
    BRIDGE = Bridge(origin=origin, headless=headless)
    with Server((HOST, PORT), Handler) as httpd:
        sys.stderr.write(f"[clone] {PUBLIC}\n")
        sys.stderr.write(f"[clone] http://{HOST}:{PORT}\n")
        sys.stderr.write(f"[clone] /api/* -> {origin}/api/* (via browser bridge)\n")
        httpd.serve_forever()
