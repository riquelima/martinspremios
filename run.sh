#!/usr/bin/env bash
# Sobe o clone da A Nacional em http://127.0.0.1:8765
#
#   ./run.sh                 # porta 8765
#   ./run.sh 9000            # outra porta
#   CLONE_DISABLE_DEVTOOL=1 ./run.sh   # desliga o detector de DevTools
#
# O backend (blp.cfsismal.com) fica atrás do Cloudflare e só aceita
# requisições de um navegador real. Por isso o servidor sobe um Chromium
# headless que fica na origem https://anacional.net e faz as chamadas de
# /api/* por ele.

set -euo pipefail
cd "$(dirname "$0")"

PORT="${1:-8765}"

if ! command -v python3 >/dev/null 2>&1; then
  echo "python3 nao encontrado" >&2
  exit 1
fi

if ! python3 -c "import playwright" >/dev/null 2>&1; then
  echo "faltou o Playwright:  pip3 install playwright && python3 -m playwright install chromium" >&2
  exit 1
fi

echo "A Nacional (clone) -> http://127.0.0.1:${PORT}"
exec python3 server.py "$PORT"
