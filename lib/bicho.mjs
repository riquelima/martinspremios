// Resultados do Jogo do Bicho lidos das páginas públicas da Resultado Fácil.
// Cada banca (Paratodos Bahia, PT-RIO, PT-SP, Nacional, Look, Loteca, Lotep, Maluca)
// tem a mesma estrutura de tabela: Prêmio | Milhar | Grupo | Bicho.

const BASE = "https://www.resultadofacil.com.br";

export const BANCAS = {
  bahia: { slug: "paratodos-bahia", name: "PARATODOS", category: "BAHIA" },
  maluca: { slug: "maluca-bahia", name: "MALUCA", category: "BAHIA" },
  rio: { slug: "pt-rio", name: "PT-RIO", category: "RIO" },
  sp: { slug: "pt-sp", name: "PT-SP", category: "SÃO PAULO" },
  nacional: { slug: "loteria-nacional", name: "NACIONAL", category: "NACIONAL" },
  look: { slug: "look-loterias", name: "LOOK", category: "LOOK/GOIÁS" },
  lotece: { slug: "lotece---loteria-dos-sonhos", name: "LOTECE", category: "LOTECE" },
  lotep: { slug: "lotep", name: "LOTEP", category: "LOTEP PB" },
};

const TTL = 120_000;
const cache = new Map(); // key -> { ts, value }
const histCache = new Map();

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
  const d = new Date(`${m[3]}-${m[2]}-${m[1]}T${time}:00-03:00`);
  return Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
}

// Parser genérico: blocos "… - Resultado do dia DD/MM/AAAA" com a tabela de prêmios.
export function parseBanca(html, { name = "PARATODOS", category = "BAHIA" } = {}) {
  const text = stripHtml(html);
  const marker = /Resultado do dia (\d{2}\/\d{2}\/\d{4})/g;
  const blocks = [];
  let m;
  while ((m = marker.exec(text))) {
    blocks.push({ date: m[1], start: m.index + m[0].length, end: text.length });
  }
  for (let i = 0; i < blocks.length; i++) {
    if (i + 1 < blocks.length) blocks[i].end = blocks[i + 1].start;
  }

  const draws = [];
  for (const b of blocks) {
    const slice = text.slice(b.start, Math.min(b.end, b.start + 3000));
    const rows = [...slice.matchAll(/(\d{1,2})º\s+(\d{4})\s+(\d{2})\s+([A-Za-zÀ-ÿ]+)/g)];
    if (!rows.length) continue;
    const explicit = /das (\d{2}:\d{2}) do dia/.exec(slice);
    const before = text.slice(Math.max(0, b.start - 400), b.start);
    const near = [...before.matchAll(/(\d{2}:\d{2})/g)].pop();
    const time = explicit ? explicit[1] : near ? near[1] : null;
    if (!time) continue;
    const drawResults = rows.slice(0, 10).map((r) => ({
      prizePosition: `${r[1]}º`,
      resultNumber: r[2],
      groupNumber: r[3],
      groupName: r[4],
    }));
    const iso = toIso(b.date, time);
    draws.push({
      type: "popular",
      timestamp: iso,
      extractionName: name,
      extractionTime: iso,
      extractionCategory: category,
      raffleId: Number(time.replace(":", "")) || 0,
      drawResults,
    });
  }
  return draws;
}

// Compatibilidade: parser da Paratodos Bahia.
export function parseBicho(html) {
  return parseBanca(html, BANCAS.bahia);
}

function headers() {
  return {
    "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36",
    Accept: "text/html",
  };
}

async function fetchPage(url) {
  const res = await fetch(url, { headers: headers(), signal: AbortSignal.timeout(12_000) });
  if (!res.ok) throw new Error(`Resultado Fácil ${res.status}`);
  return res.text();
}

// Sorteios de hoje de uma banca.
export async function getBancaDraws(key) {
  const banca = BANCAS[key];
  if (!banca) throw new Error(`Banca desconhecida: ${key}`);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.ts < TTL) return hit.value;
  const html = await fetchPage(`${BASE}/resultados-${banca.slug}-de-hoje`);
  const draws = parseBanca(html, banca);
  cache.set(key, { ts: Date.now(), value: draws });
  return draws;
}

export async function getBichoDraws() {
  return getBancaDraws("bahia");
}

// Histórico dos últimos dias de uma banca (hoje + dias anteriores).
export async function getBancaHistory(key, days = 10) {
  const banca = BANCAS[key];
  if (!banca) throw new Error(`Banca desconhecida: ${key}`);
  const hit = histCache.get(key);
  if (hit && Date.now() - hit.ts < TTL && hit.days >= days) return hit.value;
  const today = new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10);
  const base = Date.parse(today + "T12:00:00Z");
  const urls = [];
  for (let i = 0; i < days; i++) {
    const d = new Date(base - i * 86400000).toISOString().slice(0, 10);
    urls.push(i === 0 ? `${BASE}/resultados-${banca.slug}-de-hoje` : `${BASE}/resultados-${banca.slug}-do-dia-${d}`);
  }
  const pages = await Promise.all(urls.map((u) => fetchPage(u).catch(() => "")));
  const draws = pages.flatMap((h) => (h ? parseBanca(h, banca) : []));
  draws.sort((a, b) => new Date(b.extractionTime) - new Date(a.extractionTime));
  histCache.set(key, { ts: Date.now(), days, value: draws });
  return draws;
}

export async function getBichoHistory(days = 10) {
  return getBancaHistory("bahia", days);
}

// Banca que liquida a extração do bilhete (pelo nome/categoria mostrados na aposta).
export function bancaKeyForExtraction(extraction = {}) {
  const text = `${extraction.title || ""} ${extraction.description || ""} ${extraction.categoryName || ""}`.toUpperCase();
  if (extraction.isFederal || /FEDERAL/.test(text)) return "federal";
  if (/MALUCA/.test(text)) return "maluca";
  if (/BAHIA/.test(text) || /\bBA\b/.test(text)) return "bahia";
  if (/RIO/.test(text) || /\bRJ\b/.test(text)) return "rio";
  if (/S[ÃA]O PAULO/.test(text) || /\bSP\b/.test(text)) return "sp";
  if (/NACIONAL/.test(text)) return "nacional";
  if (/LOOK|GOI[ÁA]S/.test(text)) return "look";
  if (/LOTECE/.test(text)) return "lotece";
  if (/LOTEP/.test(text)) return "lotep";
  return "bahia";
}

// Para cada um dos 25 bichos: dias desde a última aparição no 1º prêmio.
export function computeDelayed(draws, fallbackDays = 10) {
  const lastSeen = new Map();
  for (const d of draws) {
    const g = Number(d.drawResults?.[0]?.groupNumber);
    if (!g) continue;
    const day = String(d.extractionTime).slice(0, 10);
    if (!lastSeen.has(g) || day > lastSeen.get(g)) lastSeen.set(g, day);
  }
  const today = new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10);
  const out = [];
  for (let n = 1; n <= 25; n++) {
    const seen = lastSeen.get(n);
    const diff = seen ? Math.max(0, Math.round((Date.parse(today) - Date.parse(seen)) / 86400000)) : fallbackDays;
    out.push({ number: n, daysSinceLastDraw: diff });
  }
  return out.sort((a, b) => b.daysSinceLastDraw - a.daysSinceLastDraw || a.number - b.number);
}
