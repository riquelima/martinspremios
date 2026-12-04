#!/usr/bin/env python3
"""
Fill in the local assets the captured pages still point at.

Anything the pages reference as a root-relative path (Next.js chunks, the
public/ folder) is fetched from the live origin and stored under public/,
so the clone serves it instead of asking the network for it.
"""
import base64
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from server import PUBLIC, Bridge, is_app_route  # noqa: E402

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
    return { ok: true, status: r.status, b64: btoa(bin) };
  } catch (e) {
    return { ok: false, status: 0, err: String(e) };
  }
}
"""

REF = re.compile(r'(?:src|href)="(/[^"?#]+)"')
CHUNK = re.compile(r'"(static/[^"]+)"')
# turbopack names its sibling chunks as bare hashed file names
CHUNK_NAME = re.compile(
    r'(?<![A-Za-z0-9_-])'
    r'(?=[A-Za-z0-9_\-]*\d)(?=[A-Za-z0-9_\-]*[A-Za-z])'
    r'[A-Za-z0-9_\-]{11,}\.(?:js|css)')


def local_target(path):
    """Where a root-relative reference is stored, and whether it exists."""
    if path.startswith("/_next/"):
        rel = os.path.join("mirror", "anacional.net", path.lstrip("/"))
    else:
        rel = path.lstrip("/")
    return rel, os.path.join(PUBLIC, rel)


def main():
    base = sys.argv[1] if len(sys.argv) > 1 else "https://anacional.net"
    bridge = Bridge(origin=base, headless=True)
    if not bridge.ready.wait(timeout=180):
        print("bridge failed:", bridge.error)
        return 1

    def fetch(url):
        res = bridge.eval_js(FETCH_JS, url)
        if not res or not res.get("ok"):
            return None
        return base64.b64decode(res["b64"])

    seen = set()
    fetched = 0
    failed = []

    def collect():
        """Every root-relative reference the captured pages make, plus the
        chunks the Next.js build manifest lists (loaded at runtime)."""
        wanted = set()
        for dirpath, _dirs, files in os.walk(PUBLIC):
            for name in files:
                if not name.endswith(".html"):
                    continue
                html = open(os.path.join(dirpath, name), encoding="utf-8",
                            errors="replace").read()
                for m in REF.finditer(html):
                    path = m.group(1)
                    if path in ("/", "") or path.startswith("//"):
                        continue
                    if path in seen or is_app_route(path):
                        continue
                    rel, full = local_target(path)
                    if not os.path.isfile(full) and not os.path.isdir(full):
                        wanted.add((path, rel))

        # chunks the Next.js runtime loads, listed in the build manifest
        for dirpath, _dirs, files in os.walk(PUBLIC):
            for name in files:
                if not name.endswith("_buildManifest.js"):
                    continue
                manifest = open(os.path.join(dirpath, name), encoding="utf-8",
                                errors="replace").read()
                for m in CHUNK.finditer(manifest):
                    path = "/_next/" + m.group(1)
                    if path in seen:
                        continue
                    rel, full = local_target(path)
                    if not os.path.isfile(full):
                        wanted.add((path, rel))
                break

        # sibling chunks named inside the chunk files themselves
        chunks_dir = os.path.join(PUBLIC, "mirror", "anacional.net",
                                  "_next", "static", "chunks")
        if os.path.isdir(chunks_dir):
            for name in os.listdir(chunks_dir):
                if not name.endswith(".js"):
                    continue
                body = open(os.path.join(chunks_dir, name), encoding="utf-8",
                            errors="replace").read()
                for m in CHUNK_NAME.finditer(body):
                    token = m.group(0)
                    if token == name:
                        continue
                    path = "/_next/static/chunks/" + token
                    if path in seen:
                        continue
                    rel, full = local_target(path)
                    if not os.path.isfile(full):
                        wanted.add((path, rel))
        return wanted

    for _round in range(8):
        wanted = collect()
        if not wanted:
            break
        for path, rel in sorted(wanted):
            seen.add(path)
            data = fetch(base + path)
            if data is None:
                failed.append(path)
                continue
            full = os.path.join(PUBLIC, rel)
            os.makedirs(os.path.dirname(full), exist_ok=True)
            with open(full, "wb") as fh:
                fh.write(data)
            fetched += 1
            print(f"  + {rel} ({len(data)} bytes)")

    print(f"\nfetched: {fetched}   failed: {len(failed)}")
    for f in failed[:20]:
        print("  FAIL", f)
    return 0


if __name__ == "__main__":
    sys.exit(main())
