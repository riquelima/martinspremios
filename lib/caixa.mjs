// Resultados oficiais das loterias da Caixa.
// API pública: https://servicebus2.caixa.gov.br/portaldeloterias/api/<jogo>

const BASE = "https://servicebus2.caixa.gov.br/portaldeloterias/api";

// ids usados pelo frontend (>= 1001) -> slug da Caixa
export const CAIXA_MODALITIES = [
  { id: 1001, slug: "megasena", name: "MEGA-SENA" },
  { id: 1002, slug: "quina", name: "QUINA" },
  { id: 1003, slug: "lotofacil", name: "LOTOFÁCIL" },
  { id: 1004, slug: "lotomania", name: "LOTOMANIA" },
  { id: 1005, slug: "timemania", name: "TIMEMANIA" },
  { id: 1006, slug: "duplasena", name: "DUPLA SENA" },
];

const byId = new Map(CAIXA_MODALITIES.map((m) => [m.id, m]));
const cache = new Map(); // chave -> { ts, value }
const TTL = 120_000;

export function caixaModality(id) {
  return byId.get(Number(id)) || null;
}

async function fetchJson(url) {
  const now = Date.now();
  const hit = cache.get(url);
  if (hit && now - hit.ts < TTL) return hit.value;
  const res = await fetch(url, {
    headers: {
      "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36",
      Accept: "application/json",
    },
    signal: AbortSignal.timeout(12_000),
  });
  if (!res.ok) throw new Error(`Caixa ${res.status}`);
  const value = await res.json();
  cache.set(url, { ts: now, value });
  return value;
}

function brDateToIso(br) {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(br || ""));
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
}

// Busca o concurso mais recente; se pedir uma data, anda para trás até o mais recente até aquela data.
export async function getCaixaResult(slug, isoDate) {
  let data = await fetchJson(`${BASE}/${slug}`);
  if (!isoDate) return data;
  const target = String(isoDate).slice(0, 10);
  let attempts = 0;
  while (data && brDateToIso(data.dataApuracao) > target && attempts < 15) {
    const nr = Number(data.numero) - 1;
    if (!nr || nr < 1) break;
    data = await fetchJson(`${BASE}/${slug}/${nr}`);
    attempts++;
  }
  return data && brDateToIso(data.dataApuracao) <= target ? data : null;
}

export function toAppResult(modality, data) {  const numbers = Array.isArray(data?.listaDezenas) ? data.listaDezenas : [];
  return {
    results: [
      {
        id: data.numero,
        time: data.dataApuracao,
        modalityName: modality.name,
        numbers,
        extra: {
          premio: data.valorPremio ?? null,
          acumulado: !!data.acumulado,
          proximoConcurso: data.numeroConcursoProximo ?? null,
          dataProximoConcurso: data.dataProximoConcurso ?? null,
          valorEstimadoProximoConcurso: data.valorEstimadoProximoConcurso ?? null,
          listaRateioPremio: data.listaRateioPremio ?? [],
          ganhadores: (data.listaRateioPremio || []).reduce((acc, f) => acc + (f.numeroDeGanhadores || 0), 0),
        },
      },
    ],
  };
}

// Últimos resultados de todas as modalidades oficiais (para o card da tela de Resultados).
export async function getAllCaixaResults(isoDate) {
  const items = await Promise.all(
    CAIXA_MODALITIES.map(async (m) => {
      try {
        const d = await getCaixaResult(m.slug, isoDate);
        if (!d) return null;
        return {
          id: m.id,
          name: m.name,
          numero: d.numero,
          date: d.dataApuracao,
          numbers: Array.isArray(d.listaDezenas) ? d.listaDezenas : [],
          acumulado: !!d.acumulado,
          premio: d.valorPremio ?? null,
          estimativa: d.valorEstimadoProximoConcurso ?? null,
          ganhadores: (d.listaRateioPremio || []).reduce((a, f) => a + (f.numeroDeGanhadores || 0), 0),
        };
      } catch {
        return null;
      }
    })
  );
  return items.filter(Boolean);
}

const ANIMALS = [
  "Avestruz", "Águia", "Burro", "Borboleta", "Cachorro", "Cabra", "Carneiro", "Camelo", "Cobra", "Coelho",
  "Cavalo", "Elefante", "Galo", "Gato", "Jacaré", "Leão", "Macaco", "Porco", "Pavão", "Peru",
  "Touro", "Tigre", "Urso", "Veado", "Vaca",
];

// Grupo do bicho a partir das duas últimas cifras (00 = grupo 25).
export function bichoGroup(number) {
  const d = Math.abs(Number(number)) % 100;
  const g = d === 0 ? 25 : Math.ceil(d / 4);
  return { groupNumber: String(g).padStart(2, "0"), groupName: ANIMALS[g - 1] };
}

// Resultado da Loteria Federal (Caixa), com as 5 frações convertidas em prêmios do bicho.
export async function getFederal() {
  const d = await fetchJson(`${BASE}/federal`);
  const [dd, mm, yyyy] = String(d.dataApuracao || "").split("/");
  const iso = dd ? `${yyyy}-${mm}-${dd}T22:00:00.000Z` : new Date().toISOString();
  const dezenas = Array.isArray(d.listaDezenas) ? d.listaDezenas : [];
  const drawResults = dezenas.map((n, i) => {
    const g = bichoGroup(n);
    return { prizePosition: `${i + 1}º`, resultNumber: String(n), groupNumber: g.groupNumber, groupName: g.groupName };
  });
  return {
    numero: d.numero,
    date: d.dataApuracao,
    iso,
    drawResults,
  };
}
