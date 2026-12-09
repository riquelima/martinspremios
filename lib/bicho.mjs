// Resultados do Jogo do Bicho (PT-RIO) lidos da página pública da Resultado Fácil.

const SOURCE = "https://www.resultadofacil.com.br/resultados-pt-rio-de-hoje";
const cache = { ts: 0, value: null };
const TTL = 120_000;

function stripHtml(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<svg[\s\S]*?<\/svg>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&[a-z]+;/gi, " ")
    .replace(/\s+/g, " ");
}

function toIso(dateBr, time) {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(dateBr || "");
  if (!m) return new Date().toISOString();
  const iso = `${m[3]}-${m[2]}-${m[1]}T${time}:00-03:00`;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
}

export function parseBicho(html) {
  const text = stripHtml(html);
  const header = /PT-RIO, RJ, (\d{2}:\d{2}), ([^-]{1,20}?) - Resultado do dia (\d{2}\/\d{2}\/\d{4})/g;
  const blocks = [];
  let m;
  while ((m = header.exec(text))) {
    blocks.push({ time: m[1], label: m[2].trim(), date: m[3], start: m.index + m[0].length, end: text.length });
  }
  for (let i = 0; i < blocks.length; i++) {
    if (i + 1 < blocks.length) blocks[i].end = blocks[i + 1].start;
  }
  const draws = [];
  for (const b of blocks) {
    const slice = text.slice(b.start, Math.min(b.end, b.start + 3000));
    const rows = [...slice.matchAll(/(\d)º\s+(\d{4})\s+(\d{2})\s+([A-Za-zÀ-ÿ]+)/g)];
    if (!rows.length) continue;
    const drawResults = rows.slice(0, 10).map((r) => ({
      prizePosition: `${r[1]}º`,
      resultNumber: r[2],
      groupNumber: r[3],
      groupName: r[4],
    }));
    const iso = toIso(b.date, b.time);
    draws.push({
      type: "popular",
      timestamp: iso,
      extractionName: b.label,
      extractionTime: iso,
      extractionCategory: "RIO DE JANEIRO",
      raffleId: Number(b.time.replace(":", "")) || 0,
      drawResults,
    });
  }
  return draws;
}

export async function getBichoDraws() {
  if (cache.value && Date.now() - cache.ts < TTL) return cache.value;
  const res = await fetch(SOURCE, {
    headers: {
      "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36",
      Accept: "text/html",
    },
    signal: AbortSignal.timeout(12_000),
  });
  if (!res.ok) throw new Error(`Resultado Fácil ${res.status}`);
  const draws = parseBicho(await res.text());
  cache.ts = Date.now();
  cache.value = draws;
  return draws;
}
