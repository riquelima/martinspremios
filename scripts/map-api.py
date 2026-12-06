#!/usr/bin/env python3
"""
Map the API endpoints the live anacional.net app calls.

Logs in with the same endpoint the web app uses and records every /api/*
response loaded by the home and the game pages. Credentials come from env vars
(ANACIONAL_LOGIN / ANACIONAL_PASSWORD) and are never written to the output.

Usage:
    ANACIONAL_LOGIN=... ANACIONAL_PASSWORD=... python3 scripts/map-api.py [out.json]
"""
import json
import os
import sys
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright

BASE = "https://anacional.net"
OUT = sys.argv[1] if len(sys.argv) > 1 else "reports/api-map-home.json"
DEBUG = os.environ.get("DEBUG") == "1"

PAGES = ["/", "/cassino", "/loterias/popular", "/loterias/instantaneas", "/esportes", "/bingo", "/prev-market"]

records = []
current_page = {"path": "/"}


def on_response(response):
    try:
        url = response.url
        parts = urlsplit(url)
        if DEBUG:
            print(current_page["path"], response.request.method, response.status, parts.netloc + parts.path)
        if "/api/" not in parts.path:
            return
        req = response.request
        records.append(
            {
                "page": current_page["path"],
                "method": req.method,
                "path": parts.path,
                "queryKeys": sorted({pair.split("=")[0] for pair in parts.query.split("&") if pair}),
                "status": response.status,
                "contentType": (response.headers or {}).get("content-type", ""),
                "resourceType": req.resource_type,
            }
        )
    except Exception:
        pass


def login(page, username, password):
    return page.evaluate(
        """async (cred) => {
            const r = await fetch('/api/gateway/auth/access', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'X-App-Source': 'WEB' },
                credentials: 'include',
                body: JSON.stringify(cred),
            });
            return { status: r.status, body: (await r.text()).slice(0, 200) };
        }""",
        {"username": username, "password": password, "identifier": "cpf"},
    )


def launch_chromium(p):
    import glob

    cache = os.path.expanduser("~/Library/Caches/ms-playwright")
    full = sorted(
        glob.glob(
            cache + "/chromium-*/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing"
        )
    )
    shell = sorted(
        glob.glob(cache + "/chromium_headless_shell-*/chrome-headless-shell-mac-*/chrome-headless-shell")
    )
    exe = (full or shell or [None])[-1]
    kwargs = {"headless": True, "args": ["--disable-blink-features=AutomationControlled"]}
    if exe:
        kwargs["executable_path"] = exe
    return p.chromium.launch(**kwargs)


def wait_for_challenge(page, timeout_s=45):
    for _ in range(timeout_s):
        title = page.title()
        if "moment" not in title.lower() and "atenção" not in title.lower():
            return True
        page.wait_for_timeout(1000)
    return False


def scroll_page(page, max_y=4000, step=700):
    for y in range(step, max_y + step, step):
        page.evaluate(f"window.scrollTo(0, {y})")
        page.wait_for_timeout(1200)


def main():
    username = os.environ.get("ANACIONAL_LOGIN", "")
    password = os.environ.get("ANACIONAL_PASSWORD", "")
    if not username or not password:
        print("Defina ANACIONAL_LOGIN e ANACIONAL_PASSWORD")
        return 1

    with sync_playwright() as p:
        browser = launch_chromium(p)
        ctx = browser.new_context(
            locale="pt-BR",
            timezone_id="America/Sao_Paulo",
            viewport={"width": 1280, "height": 900},
            user_agent=(
                "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
                "(KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36"
            ),
        )
        page = ctx.new_page()
        page.on("response", on_response)

        page.goto(BASE + "/", wait_until="domcontentloaded", timeout=90_000)
        wait_for_challenge(page)
        result = login(page, username, password)
        print("login status:", result.get("status"))

        for route in PAGES:
            current_page["path"] = route
            try:
                page.goto(BASE + route, wait_until="load", timeout=90_000)
                wait_for_challenge(page)
                page.wait_for_timeout(6000)
                scroll_page(page)
                page.wait_for_timeout(2000)
            except Exception as exc:  # noqa: BLE001
                print("page failed:", route, str(exc)[:120])
            if route == "/":
                page.screenshot(path="reports/home-auth.png", full_page=False)

        browser.close()

    unique = {}
    for r in records:
        key = (r["page"], r["method"], r["path"])
        if key not in unique:
            unique[key] = {**r, "hits": 0, "statuses": set()}
        unique[key]["hits"] += 1
        unique[key]["statuses"].add(r["status"])
    rows = []
    for item in sorted(unique.values(), key=lambda x: (x["page"], x["path"], x["method"])):
        rows.append(
            {
                "page": item["page"],
                "method": item["method"],
                "path": item["path"],
                "queryKeys": item["queryKeys"],
                "statuses": sorted(item["statuses"]),
                "hits": item["hits"],
                "contentType": item["contentType"],
                "resourceType": item["resourceType"],
            }
        )

    os.makedirs(os.path.dirname(OUT) or ".", exist_ok=True)
    with open(OUT, "w") as fh:
        json.dump(rows, fh, indent=2, ensure_ascii=False)

    print(f"{len(rows)} endpoints -> {OUT}")
    for r in rows:
        print(f'{r["page"]:20} {r["method"]:6} {r["path"]:58} {",".join(map(str, r["statuses"]))}')
    return 0


if __name__ == "__main__":
    sys.exit(main())
