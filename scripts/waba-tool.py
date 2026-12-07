#!/usr/bin/env python3
"""Opera uma WABA pela Graph API (status, registro de numero, PIN).

Uso:
    python3 scripts/waba-tool.py status      [--waba ID] [--token T]
    python3 scripts/waba-tool.py register    --phone-id ID --pin 123456
    python3 scripts/waba-tool.py request-code --phone-id ID [--method SMS]
    python3 scripts/waba-tool.py verify-code --phone-id ID --code 123456
    python3 scripts/waba-tool.py subscribe   --waba ID --app-id ID
    python3 scripts/waba-tool.py verify-name --phone-id ID --name "Banca X"

Token: --token, $META_WABA10_TOKEN ou a primeira variavel META_*_TOKEN do .env.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
GRAPH = "https://graph.facebook.com/v23.0"

FIELDS_WABA = ",".join(
    [
        "id",
        "name",
        "currency",
        "timezone_id",
        "account_review_status",
        "business_verification_status",
        "ownership_certification_status",
        "message_template_namespace",
        "country_callback_enabled",
    ]
)

FIELDS_PHONE = ",".join(
    [
        "id",
        "display_phone_number",
        "verified_name",
        "code_verification_status",
        "quality_rating",
        "name_status",
        "new_name_status",
        "platform_type",
        "status",
        "is_official_business_account",
        "account_mode",
        "certificate",
    ]
)


def load_env() -> dict[str, str]:
    env = {}
    path = ROOT / ".env"
    if path.exists():
        for line in path.read_text().splitlines():
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, value = line.split("=", 1)
            env[key.strip()] = value.strip().strip('"').strip("'")
    return env


def resolve_token(arg: str | None) -> str:
    if arg:
        return arg
    if os.environ.get("META_WABA10_TOKEN"):
        return os.environ["META_WABA10_TOKEN"]
    env = load_env()
    for key in ("META_WABA10_TOKEN", "META_ACCESS_TOKEN"):
        if env.get(key):
            return env[key]
    for key, value in env.items():
        if key.startswith("META_") and key.endswith("_TOKEN") and value:
            return value
    raise SystemExit("Token nao encontrado (.env META_WABA10_TOKEN)")


def call(method: str, path: str, token: str, params: dict | None = None) -> dict:
    params = dict(params or {})
    params["access_token"] = token
    url = f"{GRAPH}/{path.lstrip('/')}"
    data = None
    if method == "GET":
        url += "?" + urllib.parse.urlencode(params)
    else:
        data = urllib.parse.urlencode(params).encode()
    req = urllib.request.Request(url, data=data, method=method)
    try:
        with urllib.request.urlopen(req, timeout=60) as resp:
            return json.loads(resp.read().decode() or "{}")
    except urllib.error.HTTPError as exc:
        body = exc.read().decode()
        try:
            parsed = json.loads(body)
        except Exception:  # noqa: BLE001
            parsed = {"raw": body}
        parsed["_http_status"] = exc.code
        return parsed


def cmd_status(args, token: str) -> int:
    waba = args.waba
    print("== WABA", waba)
    info = call("GET", waba, token, {"fields": FIELDS_WABA})
    print(json.dumps(info, indent=2, ensure_ascii=False))

    print("\n== Numeros")
    numbers = call("GET", f"{waba}/phone_numbers", token, {"fields": FIELDS_PHONE, "limit": 50})
    print(json.dumps(numbers, indent=2, ensure_ascii=False))

    print("\n== Apps inscritos")
    apps = call("GET", f"{waba}/subscribed_apps", token)
    print(json.dumps(apps, indent=2, ensure_ascii=False))

    print("\n== Contagem de templates por status")
    templates = call(
        "GET",
        f"{waba}/message_templates",
        token,
        {"fields": "id,name,status,category,language", "limit": 100},
    )
    rows = templates.get("data") or []
    counts: dict[str, int] = {}
    for row in rows:
        counts[row.get("status", "?")] = counts.get(row.get("status", "?"), 0) + 1
    print(json.dumps({"total": len(rows), "porStatus": counts, "erro": templates.get("error")}, indent=2, ensure_ascii=False))
    return 0


def cmd_register(args, token: str) -> int:
    body = {"messaging_product": "whatsapp", "pin": args.pin}
    if args.data_localization_region:
        body["data_localization_region"] = args.data_localization_region
    out = call("POST", f"{args.phone_id}/register", token, body)
    print(json.dumps(out, indent=2, ensure_ascii=False))
    print("\n== status pos-registro")
    print(json.dumps(call("GET", args.phone_id, token, {"fields": FIELDS_PHONE}), indent=2, ensure_ascii=False))
    return 0


def cmd_request_code(args, token: str) -> int:
    body = {"code_method": args.method, "language": args.language}
    out = call("POST", f"{args.phone_id}/request_code", token, body)
    print(json.dumps(out, indent=2, ensure_ascii=False))
    return 0


def cmd_verify_code(args, token: str) -> int:
    out = call("POST", f"{args.phone_id}/verify_code", token, {"code": args.code})
    print(json.dumps(out, indent=2, ensure_ascii=False))
    print("\n== status pos-verificacao")
    print(json.dumps(call("GET", args.phone_id, token, {"fields": FIELDS_PHONE}), indent=2, ensure_ascii=False))
    return 0


def cmd_subscribe(args, token: str) -> int:
    out = call("POST", f"{args.waba}/subscribed_apps", token)
    print(json.dumps(out, indent=2, ensure_ascii=False))
    return 0


def cmd_verify_name(args, token: str) -> int:
    out = call("POST", f"{args.phone_id}/request_verification_code", token)
    print(json.dumps(out, indent=2, ensure_ascii=False))
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="Opera uma WABA pela Graph API")
    parser.add_argument("--token", default=None)
    parser.add_argument("--waba", default=os.environ.get("META_WABA10_ID", "1844060849856884"))
    sub = parser.add_subparsers(dest="cmd", required=True)

    sub.add_parser("status")
    p = sub.add_parser("register")
    p.add_argument("--phone-id", required=True)
    p.add_argument("--pin", required=True)
    p.add_argument("--data-localization-region", default=None)
    p = sub.add_parser("request-code")
    p.add_argument("--phone-id", required=True)
    p.add_argument("--method", default="SMS")
    p.add_argument("--language", default="pt_BR")
    p = sub.add_parser("verify-code")
    p.add_argument("--phone-id", required=True)
    p.add_argument("--code", required=True)
    p = sub.add_parser("subscribe")
    p.add_argument("--app-id", required=True)
    p = sub.add_parser("verify-name")
    p.add_argument("--phone-id", required=True)
    p.add_argument("--name", default="")

    args = parser.parse_args()
    env = load_env()
    if args.waba in (None, "") and env.get("META_WABA10_ID"):
        args.waba = env["META_WABA10_ID"]
    token = resolve_token(args.token)

    handlers = {
        "status": cmd_status,
        "register": cmd_register,
        "request-code": cmd_request_code,
        "verify-code": cmd_verify_code,
        "subscribe": cmd_subscribe,
        "verify-name": cmd_verify_name,
    }
    return handlers[args.cmd](args, token)


if __name__ == "__main__":
    sys.exit(main())
