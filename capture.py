#!/usr/bin/env python3
"""
Re-capture the live app into the local clone.

The capture runs inside the bridge browser, on the anacional.net origin,
because the live site's Content-Security-Policy only allows same-origin
requests - a page there cannot POST to localhost, and a plain HTTP client
cannot get past Cloudflare in front of blp.cfsismal.com.

Usage:  python3 capture.py [base-url]
Writes into public/ :
  <route>/index.html                       captured page
  mirror/<host>/<path>                     static assets
  mirror/anacional.net/_next/data/<b>/<r>.json   Pages Router data
"""
import base64
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from server import PUBLIC, BUILD_ID, Bridge  # noqa: E402

ROUTES = [
    "/", "/pesquisa", "/login", "/cadastro", "/recuperar-senha",
    "/loterias/bolao", "/loterias/bolao-da-copa", "/loterias/bolao-v2",
    "/loterias/instantaneas", "/loterias/popular", "/loterias/concursos",
    "/loterias/fazendinha", "/loterias/giro-da-copa", "/loterias/calculadora",
    "/loterias/bichos-atrasados", "/resultados", "/relatorios",
    "/relatorio-movimento", "/relatorios/vendas-da-rede", "/relatorios/vendas-de-cassino",
    "/amigos", "/livro-dos-sonhos", "/saque", "/deposito", "/extrato", "/apostas",
    "/apostas/cancelar", "/loterias/como-jogar", "/loterias/duvidas-e-regras",
    "/cotacoes", "/cassino", "/cassino/categorias", "/perfil",
    "/perfil/sobre", "/perfil/informacoes-pessoais", "/perfil/permissoes",
    "/perfil/seguranca", "/recarga", "/bingo", "/esportes", "/prev-market",
    "/baixar-aplicativo",
]

# routes that need a query string to render at all
DYNAMIC_ROUTES = [
    "/cassino/jogo?id=fortune-rabbit",
    "/convite?code=ANACIONAL",
]

# /logout ends the session - always capture it last
LOGOUT_ROUTE = "/logout"

FETCH_JS = """
async (url) => {
  try {
    const r = await fetch(url, { credentials: 'include', cache: 'no-store' });
    if (!r.ok) return { ok: false, status: r.status };
    const buf = new Uint8Array(await r.arrayBuffer());
    let bin = '';
    const chunk = 0x8000;
    for (let i = 0; i < buf.length; i += chunk) {
      bin += String.fromCharCode.apply(null, buf.subarray(i, i + chunk));
    }
    return { ok: true, status: r.status, b64: btoa(bin),
             ct: r.headers.get('content-type') || '' };
  } catch (e) {
    return { ok: false, status: 0, err: String(e) };
  }
}
"""

LOGIN_JS = """
async (cred) => {
  const r = await fetch('/api/gateway/auth/access', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-App-Source': 'WEB' },
    credentials: 'include',
    body: JSON.stringify(cred),
  });
  return { status: r.status, body: (await r.text()).slice(0, 160) };
}
"""

LINK_RE = re.compile(r'(?:href|src)=["\'](https://anacional\.net[^"\']*)["\']')
ASSET_RE = re.compile(
    r'(?:href|src)=["\']([^"\']+?\.(?:js|css|woff2?|ttf|otf|png|jpe?g|webp|svg|gif|ico|json)(?:\?[^"\']*)?)["\']')
ABS_RE = re.compile(r'https://([a-zA-Z0-9.-]+)(/[^\s"\'<>\\]*)')
SKIP_HOST = re.compile(r'googletagmanager|facebook\.com|clarity\.ms|kwai|ap4r|google-analytics')


def slug_of(path):
    base = path.split("?")[0].rstrip("/")
    return "index" if base == "" else base.lstrip("/")


def page_path(slug, suffix):
    """Where a captured page is written inside public/."""
    if slug == "index":
        return "index" + suffix + ".html"
    return slug + "/index" + suffix + ".html"


def write(relpath, data: bytes):
    full = os.path.join(PUBLIC, relpath)
    os.makedirs(os.path.dirname(full), exist_ok=True)
    with open(full, "wb") as fh:
        fh.write(data)
    return len(data)


def main():
    base = sys.argv[1] if len(sys.argv) > 1 else "https://anacional.net"
    cred = None
    if len(sys.argv) > 2:
        cred = {"username": sys.argv[2], "password": os.environ.get("CLONE_PASSWORD", ""),
                "identifier": "cpf"}

    bridge = Bridge(origin=base, headless=True)
    if not bridge.ready.wait(timeout=180):
        print("bridge failed:", bridge.error)
        return 1

    saved = failed = 0
    pages = {}          # slug -> html text
    routes_done = []
    data_urls = set()

    def fetch(url):
        res = bridge.eval_js(FETCH_JS, url)
        if not res or not res.get("ok"):
            return None
        return base64.b64decode(res["b64"])

    def capture_route(route, suffix, slug=None):
        """Capture one route's HTML and its Pages Router data payload."""
        nonlocal saved, failed
        html = fetch(base + route)
        if html is None:
            failed += 1
            return None
        slug = slug or slug_of(route)
        text = html.decode("utf-8", "replace")
        pages[slug + suffix] = text
        saved += write(page_path(slug, suffix), html)
        data_url = f"{base}/_next/data/{BUILD_ID}/{slug}.json"
        data = fetch(data_url)
        if data is not None:
            saved += write(
                f"mirror/anacional.net/_next/data/{BUILD_ID}/{slug}"
                + (".auth.json" if suffix else ".json"), data)
            data_urls.add(slug + suffix)
        return len(html)

    # -- pass 1: anonymous pages + their Pages Router data
    for route in ROUTES + DYNAMIC_ROUTES:
        n = capture_route(route, "")
        if n is None:
            print(f"  FAIL page {route}")
        else:
            routes_done.append(route)
            print(f"  page {route} ({n} bytes)")

    # -- pass 2: internal links found in the captured pages
    extra = set()
    for text in pages.values():
        for m in LINK_RE.finditer(text):
            u = m.group(1)
            if u.startswith(base):
                path = u[len(base):]
                if path and not path.startswith("/_next/") and path != "/":
                    extra.add(path)
    known = {r.rstrip("/") or "/" for r in ROUTES + DYNAMIC_ROUTES}
    for path in sorted(extra)[:60]:
        base_path = path.split("?")[0].rstrip("/") or "/"
        if base_path in known:
            continue
        n = capture_route(path, "")
        if n is None:
            continue
        routes_done.append(path)
        print(f"  page {path} ({n} bytes)")

    # -- pass 3: the same routes with a signed-in session, so the pages
    #    that redirect to /login for anonymous visitors are captured too
    if cred:
        res = bridge.eval_js(LOGIN_JS, cred)
        print(f"  login -> {res.get('status')}")
        if res.get("status") == 200:
            for route in routes_done:
                n = capture_route(route, ".auth")
                if n is not None:
                    print(f"  auth page {route} ({n} bytes)")
        else:
            print("  login failed:", res.get("body"))

    # -- pass 3b: /logout ends the session, so it goes last
    n = capture_route(LOGOUT_ROUTE, "")
    if n is not None:
        print(f"  page {LOGOUT_ROUTE} ({n} bytes)")

    # -- pass 4: static assets
    assets = set()
    for text in pages.values():
        for m in ASSET_RE.finditer(text):
            u = m.group(1)
            if u.startswith("/_next/"):
                u = base + u
            if u.startswith("http"):
                assets.add(u.split("#")[0])
        for m in ABS_RE.finditer(text):
            host, path = m.group(1), m.group(2)
            if SKIP_HOST.search(host):
                continue
            if host == "anacional.net" and path.startswith("/_next/"):
                assets.add(base + path)
            elif host == "anacional.net":
                continue
            else:
                assets.add(f"https://{host}{path}")

    for u in sorted(assets):
        host = u.split("/")[2]
        path = u.split(host, 1)[1]
        rel = "mirror/" + host + path
        if os.path.exists(os.path.join(PUBLIC, rel)):
            continue
        data = fetch(u)
        if data is None:
            failed += 1
            continue
        saved += write(rel, data)
        print(f"  asset {rel} ({len(data)} bytes)")

    print(f"\nroutes: {len(routes_done)}   files written: {saved}   failures: {failed}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
