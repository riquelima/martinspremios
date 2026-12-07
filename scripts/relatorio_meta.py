#!/usr/bin/env python3
"""Relatório da Meta dos disparos Martins Prêmios.

Consulta a Graph API (analytics + pricing + limite) de cada WABA do dia
(00:00 BRT até agora), monta a tabela no formato do relatório já enviado,
salva PNG/CSV em reports/ e manda a imagem no WhatsApp.

Uso:
    python3 scripts/relatorio_meta.py [--sem-whatsapp] [--token TOKEN]

Token: --token, $META_ACCESS_TOKEN ou META_ACCESS_TOKEN=... em .env
(na raiz do projeto ou em "/Users/teste/Documents/Workana Application/.env.meta").
"""
from __future__ import annotations

import argparse
import csv
import json
import mimetypes
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
REPORTS = ROOT / "reports"
GRAPH = "https://graph.facebook.com/v23.0"

# (rótulo, WABA id, phone number id)
WABAS = [
    ("WABA 1", "1729534022100934", "1471734939360951"),
    ("WABA 2", "1504836235082690", "1525553937310284"),
    ("WABA 3", "1134864685983335", "1509392585591321"),
    ("WABA 4", "1544830820808215", "1434200569785316"),
    ("WABA 5", "29651531291199074", "1463240186878690"),
    ("WABA 6", "1835019867751177", "1527084903813817"),
    ("WABA 7", "1185142294202595", "1460776003789880"),
    ("WABA 8", "2323416525177026", "1551514771369674"),
    ("WABA 9", "1709500990767398", "1546449268546657"),
    ("WABA 10", "1844060849856884", "1466001106602898", "META_WABA10_TOKEN"),
]

# Envio do relatório: número do Henrique via WABA "Henrique 3"
DESTINO = "5571999088651"
REMETENTE = "1198213270034893"

BRT = timezone(timedelta(hours=-3))

# Paleta
BG = "#0d1117"
BG_ROW = "#0f141b"
BG_ROW_ALT = "#0b0f15"
BG_HEAD = "#161b22"
LINE = "#20262f"
TXT = "#c9d1d9"
TXT_DIM = "#8b949e"
TXT_TITLE = "#a9b7cc"
COR = {
    "RED": "#f85149",
    "YELLOW": "#d29922",
    "GREEN": "#3fb950",
    "UNKNOWN": "#8b949e",
}

FONT_DIR = Path("/System/Library/Fonts/Supplemental")
FONT_REG = FONT_DIR / "Arial.ttf"
FONT_BOLD = FONT_DIR / "Arial Bold.ttf"


# ---------------------------------------------------------------- token

def carrega_token(arg: str | None) -> str:
    if arg:
        return arg.strip()
    if os.environ.get("META_ACCESS_TOKEN"):
        return os.environ["META_ACCESS_TOKEN"].strip()
    for env in (
        ROOT / ".env",
        Path("/Users/teste/Documents/Workana Application/.env.meta"),
    ):
        if not env.exists():
            continue
        for linha in env.read_text(errors="ignore").splitlines():
            linha = linha.strip()
            if linha.startswith("META_ACCESS_TOKEN="):
                return linha.split("=", 1)[1].strip().strip("'\"")
    sys.exit("META_ACCESS_TOKEN não encontrado (--token, env ou .env)")


def token_do_env(nome: str) -> str | None:
    """Le um token especifico (WABA de outra BM) do ambiente ou do .env."""
    if os.environ.get(nome):
        return os.environ[nome].strip()
    env = ROOT / ".env"
    if env.exists():
        for linha in env.read_text(errors="ignore").splitlines():
            linha = linha.strip()
            if linha.startswith(nome + "="):
                return linha.split("=", 1)[1].strip().strip("'\"")
    return None


# ---------------------------------------------------------------- graph

def graph(url: str, token: str, tentativas: int = 3) -> dict:
    erro = None
    for n in range(tentativas):
        req = urllib.request.Request(url, headers={"Authorization": f"Bearer {token}"})
        try:
            with urllib.request.urlopen(req, timeout=40) as r:
                return json.loads(r.read().decode())
        except urllib.error.HTTPError as exc:
            corpo = exc.read().decode(errors="ignore")
            erro = f"HTTP {exc.code}: {corpo[:300]}"
            if exc.code in (429, 500, 502, 503, 504) and n + 1 < tentativas:
                time.sleep(2 * (n + 1))
                continue
            raise RuntimeError(erro) from None
        except (urllib.error.URLError, TimeoutError) as exc:
            erro = str(exc)
            if n + 1 < tentativas:
                time.sleep(2 * (n + 1))
                continue
            raise RuntimeError(erro) from None
    raise RuntimeError(erro or "falha desconhecida")


def consulta_waba(token: str, inicio: int, fim: int, item) -> dict:
    rotulo, waba, pid = item[0], item[1], item[2]
    # item[3] opcional: nome da variavel de ambiente com o token da WABA
    if len(item) > 3 and item[3]:
        token = token_do_env(item[3]) or token
    campos = urllib.parse.quote(
        f"analytics.start({inicio}).end({fim}).granularity(DAY),"
        "health_status,whatsapp_business_manager_messaging_limit"
    )
    w = graph(f"{GRAPH}/{waba}?fields={campos}&access_token={token}", token)
    p = graph(
        f"{GRAPH}/{pid}?fields=display_phone_number,status,quality_rating&access_token={token}",
        token,
    )
    preco = graph(
        f"{GRAPH}/{waba}/pricing_analytics?start={inicio}&end={fim}"
        f"&granularity=DAILY&access_token={token}",
        token,
    )

    pontos = (w.get("analytics") or {}).get("data_points") or []
    enviadas = sum(int(d.get("sent") or 0) for d in pontos)
    entregues = sum(int(d.get("delivered") or 0) for d in pontos)
    custo = 0.0
    for bloco in preco.get("data") or []:
        for d in bloco.get("data_points") or []:
            custo += float(d.get("cost") or 0)

    return {
        "rotulo": rotulo,
        "waba": waba,
        "phone_id": pid,
        "numero": p.get("display_phone_number") or "",
        "status": p.get("status") or "?",
        "qualidade": p.get("quality_rating") or "UNKNOWN",
        "limite": w.get("whatsapp_business_manager_messaging_limit") or "",
        "pode_enviar": (w.get("health_status") or {}).get("can_send_message") or "",
        "enviadas": enviadas,
        "entregues": entregues,
        "taxa": (entregues / enviadas * 100) if enviadas else 0.0,
        "custo": round(custo, 2),
    }


# ---------------------------------------------------------------- formato

def num(v: int) -> str:
    return f"{v:,}".replace(",", ".")


def real(v: float) -> str:
    return "R$ " + f"{v:,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")


def pct(v: float) -> str:
    return f"{v:.2f}%".replace(".", ",")


# ---------------------------------------------------------------- imagem

def fonte(caminho: Path, tamanho: int) -> ImageFont.FreeTypeFont:
    try:
        return ImageFont.truetype(str(caminho), tamanho)
    except OSError:
        return ImageFont.load_default(tamanho)


def render(linhas: list[dict], agora: datetime, saida: Path) -> None:
    L = 32
    col_waba, col_status, col_env, col_ent, col_taxa, col_custo = 430, 300, 150, 150, 170, 168
    largura = L * 2 + col_waba + col_status + col_env + col_ent + col_taxa + col_custo
    xs = [L]
    for w in (col_waba, col_status, col_env, col_ent, col_taxa, col_custo):
        xs.append(xs[-1] + w)

    f_titulo = fonte(FONT_BOLD, 27)
    f_head = fonte(FONT_BOLD, 19)
    f_waba = fonte(FONT_BOLD, 21)
    f_sub = fonte(FONT_REG, 16)
    f_cell = fonte(FONT_REG, 20)
    f_cell_b = fonte(FONT_BOLD, 20)
    f_subtotal = fonte(FONT_BOLD, 20)

    head_h, row_h, sub_h, top = 54, 78, 92, 108
    altura = top + head_h + row_h * len(linhas) + sub_h + 34

    img = Image.new("RGB", (largura, altura), BG)
    d = ImageDraw.Draw(img)

    d.text((L, 34), f"Relatório da Meta ({agora:%d/%m}, consolidado até {agora:%H:%M:%S})",
           font=f_titulo, fill=TXT_TITLE)

    # cabeçalho
    d.rectangle([L, top, largura - L, top + head_h], fill=BG_HEAD)
    cabecalhos = ["Waba", "Status e Qualidade", "Enviadas", "Entregues", "Taxa de Entrega", "Custo"]
    for i, txt in enumerate(cabecalhos):
        if i < 2:
            d.text((xs[i] + 18, top + 17), txt, font=f_head, fill=TXT)
        else:
            cx = xs[i] + (xs[i + 1] - xs[i]) / 2
            tw = d.textlength(txt, font=f_head)
            d.text((cx - tw / 2, top + 17), txt, font=f_head, fill=TXT)

    y = top + head_h
    for idx, r in enumerate(linhas):
        d.rectangle([L, y, largura - L, y + row_h], fill=BG_ROW if idx % 2 == 0 else BG_ROW_ALT)
        d.line([L, y, largura - L, y], fill=LINE, width=1)

        d.text((xs[0] + 18, y + 15), r["rotulo"], font=f_waba, fill=TXT)
        d.text((xs[0] + 18, y + 44), f"( {r['waba']} / {r['numero']} )", font=f_sub, fill=TXT_DIM)

        prefixo = f"{r['status']} / "
        d.text((xs[1] + 18, y + 15), prefixo, font=f_cell, fill=TXT)
        px = xs[1] + 18 + d.textlength(prefixo, font=f_cell)
        d.text((px, y + 15), r["qualidade"], font=f_cell_b, fill=COR.get(r["qualidade"], TXT))
        d.text((xs[1] + 18, y + 44), f"( {r['limite'] or '—'} )", font=f_sub, fill=TXT_DIM)

        for i, valor in ((2, num(r["enviadas"])), (3, num(r["entregues"])),
                         (4, pct(r["taxa"])), (5, real(r["custo"]))):
            cx = xs[i] + (xs[i + 1] - xs[i]) / 2
            tw = d.textlength(valor, font=f_cell)
            d.text((cx - tw / 2, y + 26), valor, font=f_cell, fill=TXT)
        y += row_h

    # subtotal
    ativas = [r for r in linhas if r["enviadas"] > 0]
    contagem: dict[str, int] = {}
    for r in ativas:
        contagem[r["qualidade"]] = contagem.get(r["qualidade"], 0) + 1
    resumo = ", ".join(f"{q} {n}" for q, n in contagem.items()) or "nenhuma"
    tot_env = sum(r["enviadas"] for r in ativas)
    tot_ent = sum(r["entregues"] for r in ativas)
    tot_custo = sum(r["custo"] for r in ativas)

    d.rectangle([L, y, largura - L, y + sub_h], fill=BG_HEAD)
    d.line([L, y, largura - L, y], fill=LINE, width=1)
    d.text((xs[0] + 18, y + 20), "Subtotal contabilizado até", font=f_subtotal, fill=TXT)
    d.text((xs[0] + 18, y + 48), "agora", font=f_subtotal, fill=TXT)
    d.text((xs[1] + 18, y + 34), f"{len(ativas)} ativas ( {resumo} )", font=f_cell, fill=TXT)
    for i, valor in ((2, num(tot_env)), (3, num(tot_ent)),
                     (4, pct(tot_ent / tot_env * 100 if tot_env else 0)), (5, real(tot_custo))):
        cx = xs[i] + (xs[i + 1] - xs[i]) / 2
        tw = d.textlength(valor, font=f_cell_b)
        d.text((cx - tw / 2, y + 33), valor, font=f_cell_b, fill=TXT)

    saida.parent.mkdir(parents=True, exist_ok=True)
    img.save(saida, "PNG", optimize=True)


# ---------------------------------------------------------------- whatsapp

def _multipart(campos: dict, arquivo: tuple[str, bytes, str]) -> tuple[bytes, str]:
    fronteira = "----" + uuid.uuid4().hex
    partes: list[bytes] = []
    for nome, valor in campos.items():
        partes.append(
            f'--{fronteira}\r\nContent-Disposition: form-data; name="{nome}"\r\n\r\n{valor}\r\n'.encode()
        )
    nome, dados, tipo = arquivo
    partes.append(
        (
            f'--{fronteira}\r\nContent-Disposition: form-data; name="file"; filename="{nome}"\r\n'
            f"Content-Type: {tipo}\r\n\r\n"
        ).encode()
        + dados
        + b"\r\n"
    )
    partes.append(f"--{fronteira}--\r\n".encode())
    return b"".join(partes), f"multipart/form-data; boundary={fronteira}"


def envia_whatsapp(token: str, imagem: Path, legenda: str) -> dict:
    dados, tipo = _multipart(
        {"messaging_product": "whatsapp", "type": "image/png"},
        (imagem.name, imagem.read_bytes(), "image/png"),
    )
    req = urllib.request.Request(
        f"{GRAPH}/{REMETENTE}/media",
        data=dados,
        headers={"Authorization": f"Bearer {token}", "Content-Type": tipo},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=60) as r:
        mid = json.loads(r.read().decode())["id"]

    corpo = json.dumps({
        "messaging_product": "whatsapp",
        "recipient_type": "individual",
        "to": DESTINO,
        "type": "image",
        "image": {"id": mid, "caption": legenda},
    }).encode()
    req = urllib.request.Request(
        f"{GRAPH}/{REMETENTE}/messages",
        data=corpo,
        headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.loads(r.read().decode())


# ---------------------------------------------------------------- main

def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--token")
    ap.add_argument("--sem-whatsapp", action="store_true")
    ap.add_argument("--saida", type=Path)
    args = ap.parse_args()

    token = carrega_token(args.token)
    agora = datetime.now(BRT)
    inicio = int(datetime(agora.year, agora.month, agora.day, tzinfo=BRT).timestamp())
    fim = int(time.time())

    with ThreadPoolExecutor(max_workers=9) as pool:
        linhas = list(pool.map(lambda w: consulta_waba(token, inicio, fim, w), WABAS))

    REPORTS.mkdir(parents=True, exist_ok=True)
    saida = args.saida or REPORTS / f"relatorio_meta_{agora:%Y%m%d_%H%M%S}.png"
    render(linhas, agora, saida)
    (REPORTS / "ultimo.png").write_bytes(saida.read_bytes())

    with (REPORTS / "historico.csv").open("a", newline="") as fh:
        w = csv.writer(fh)
        if fh.tell() == 0:
            w.writerow(["timestamp", "waba", "waba_id", "numero", "status", "qualidade",
                        "limite", "enviadas", "entregues", "taxa", "custo"])
        for r in linhas:
            w.writerow([agora.isoformat(timespec="seconds"), r["rotulo"], r["waba"], r["numero"],
                        r["status"], r["qualidade"], r["limite"], r["enviadas"],
                        r["entregues"], f"{r['taxa']:.2f}", f"{r['custo']:.2f}"])

    ativas = [r for r in linhas if r["enviadas"] > 0]
    tot_env = sum(r["enviadas"] for r in ativas)
    tot_ent = sum(r["entregues"] for r in ativas)
    tot_custo = sum(r["custo"] for r in ativas)
    print(f"Relatório {agora:%d/%m %H:%M:%S} -> {saida}")
    for r in linhas:
        print(f"  {r['rotulo']} {r['numero']:<18} {r['status']}/{r['qualidade']:<8} "
              f"env={r['enviadas']:>5} ent={r['entregues']:>5} {r['taxa']:5.1f}% {real(r['custo'])}")
    print(f"  TOTAL {len(ativas)} ativas env={tot_env} ent={tot_ent} "
          f"{tot_ent / tot_env * 100 if tot_env else 0:.1f}% {real(tot_custo)}")

    if not args.sem_whatsapp:
        legenda = (
            f"Relatório da Meta ({agora:%d/%m} {agora:%H:%M}) — {len(ativas)} WABAs ativas\n"
            f"Enviadas: {num(tot_env)} | Entregues: {num(tot_ent)} "
            f"({pct(tot_ent / tot_env * 100 if tot_env else 0)}) | Custo: {real(tot_custo)}"
        )
        resp = envia_whatsapp(token, saida, legenda)
        print(f"  WhatsApp: {resp.get('messages', [{}])[0].get('id', resp)}")


if __name__ == "__main__":
    main()
