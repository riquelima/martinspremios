#!/usr/bin/env python3
"""Check every local asset reference in the captured pages against disk.

App routes are resolved by the server (a captured page, or the closest
captured parent route), so only static files are checked here.
"""
import os
import re
import sys
from collections import defaultdict

ROOT = os.path.dirname(os.path.abspath(__file__))
PUBLIC = os.path.join(ROOT, "public")

sys.path.insert(0, ROOT)
from server import is_app_route  # noqa: E402

REF = re.compile(r'(?:src|href)="(/[^"]+)"')


def main():
    missing = defaultdict(set)
    checked = skipped = 0
    for dirpath, _dirs, files in os.walk(PUBLIC):
        for name in files:
            if not name.endswith(".html"):
                continue
            path = os.path.join(dirpath, name)
            rel = os.path.relpath(path, PUBLIC)
            html = open(path, encoding="utf-8", errors="replace").read()
            for m in REF.finditer(html):
                url = m.group(1)
                if url.startswith("//"):
                    continue
                base = url.split("?")[0].split("#")[0]
                if not base or base == "/":
                    continue
                if is_app_route(base):
                    skipped += 1
                    continue
                checked += 1
                if base.startswith("/_next/"):
                    cand = os.path.join(PUBLIC, "mirror", "anacional.net",
                                        base.lstrip("/"))
                else:
                    cand = os.path.join(PUBLIC, base.lstrip("/"))
                if not os.path.isfile(cand):
                    missing[base].add(rel)

    print(f"static references checked: {checked}   app routes (server-resolved): {skipped}")
    print(f"missing targets: {len(missing)}")
    for url, pages in sorted(missing.items()):
        print(f"  {url}\n      <- {', '.join(sorted(pages)[:2])}")
    return 1 if missing else 0


if __name__ == "__main__":
    sys.exit(main())
