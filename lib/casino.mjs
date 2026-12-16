// Integração com o Aggregator de cassino (Syssoft): conversões e configuração.

// Chave do cabeçalho X-Api-Key que o Aggregator envia nas chamadas à nossa wallet.
// Configure CASINO_WALLET_KEY no ambiente e use o mesmo valor no painel do operador.
export const CASINO_WALLET_KEY =
  process.env.CASINO_WALLET_KEY || "f05db4d67d730a8f17ee821b712fec1da61490c31eb49fb6";

// URL base do Aggregator e secret do cliente (UUID). Em homologação:
// SYS_BASE_URL=https://develop-api.syssoft1.com · em produção: https://api.syssoft1.com
export const SYS_BASE_URL = process.env.SYS_BASE_URL || "";
export const SYS_SECRET = process.env.SYS_SECRET || "";

export function sysConfigured() {
  return Boolean(SYS_BASE_URL && SYS_SECRET);
}

// Provedores ocultos do catálogo enquanto não funcionam no ambiente do agregador.
// Configurável por CASINO_HIDDEN_PROVIDERS (lista separada por vírgula).
export function hiddenProviderNames() {
  const raw = process.env.CASINO_HIDDEN_PROVIDERS ?? "Vibra GS,Hacksaw Gaming";
  return raw
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

export function isProviderHidden(name, hidden = hiddenProviderNames()) {
  return hidden.includes(String(name || "").trim().toLowerCase());
}

export function filterHiddenProviders(games) {
  const hidden = hiddenProviderNames();
  return (Array.isArray(games) ? games : []).filter((g) => !isProviderHidden(g.provider, hidden));
}

// Marcas ocultas (ex.: TADA da AWC ainda não ativada em produção).
export function hiddenBrandNames() {
  const raw = process.env.CASINO_HIDDEN_BRANDS ?? "tada";
  return raw
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

export function filterHiddenBrands(rawGames) {
  const hidden = hiddenBrandNames();
  if (!hidden.length) return Array.isArray(rawGames) ? rawGames : [];
  return (Array.isArray(rawGames) ? rawGames : []).filter((g) => {
    const brand = `${g?.brand?.name || ""} ${g?.brand?.brand_id || ""} ${g?.brand?.slug || ""}`.toLowerCase();
    return !hidden.some((h) => brand.includes(h));
  });
}

// O Aggregator trabalha em unidades da moeda (10.5 = R$ 10,50); nossa wallet em centavos.
export function toCents(amount) {
  const n = Number(amount);
  return Number.isFinite(n) ? Math.round(n * 100) : NaN;
}

export function toUnits(cents) {
  return Math.round(Number(cents || 0)) / 100;
}

async function sysGet(path, params = {}, headers = {}, timeoutMs = 15_000) {
  if (!sysConfigured()) throw new Error("Syssoft não configurado (SYS_BASE_URL/SYS_SECRET)");
  const base = SYS_BASE_URL.replace(/\/+$/, "");
  const url = new URL(`${base}/${SYS_SECRET}${path}`);
  for (const [k, v] of Object.entries(params)) {
    if (v !== null && v !== undefined && v !== "") url.searchParams.set(k, String(v));
  }
  const res = await fetch(url, {
    headers: { Accept: "application/json", ...headers },
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    const err = new Error(data?.message || `Syssoft ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return data;
}

// Imagens externas passam pelo nosso proxy (evita bloqueio de hotlink dos CDNs).
export function proxiedImage(url) {
  const u = String(url || "");
  if (!/^https?:\/\//i.test(u)) return u;
  return "/api/media?u=" + encodeURIComponent(u);
}

// CDNs que não respondem nem pelo proxy: usam o logo da marca como miniatura.
const DEAD_MEDIA_HOSTS = new Set(["lh3.googleusercontent.com", "rl-cdn.launchdigi.stg-digi.com"]);

export function gameImage(url) {
  const u = String(url || "");
  if (!u) return "/assets/brand/logo.png";
  // já é caminho local (proxy aplicado ou placeholder): mantém
  if (!/^https?:\/\//i.test(u)) return u;
  try {
    if (DEAD_MEDIA_HOSTS.has(new URL(u).hostname)) return "/assets/brand/logo.png";
  } catch {
    return "/assets/brand/logo.png";
  }
  return proxiedImage(u);
}

function slugify(value) {
  return String(value || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

// Converte um jogo da Syssoft para o formato do catálogo do clone.
function mapSysGame(g, usedSlugs) {
  let slug = slugify(g.name) || `jogo-${g.id}`;
  if (usedSlugs.has(slug)) slug = `${slug}-${g.id}`;
  usedSlugs.add(slug);
  const categories = (Array.isArray(g.categories) ? g.categories : [])
    .map((c) => (typeof c === "string" ? c : c?.slug))
    .filter(Boolean);
  return {
    id: String(g.id),
    name: g.name,
    image: gameImage(g.cdn_image || g.cdn_image_horizontal),
    values: { min: 0, max: 0 },
    releaseDate: null,
    provider: g.provider?.name || "",
    rtp: null,
    tax: null,
    hasFunMode: false,
    slug,
    categories,
    mainCategory: categories[0] || "cassino",
    priority: 0,
    categoryPriority: null,
  };
}

// Converte a lista bruta da Syssoft para o catálogo do clone (slugs únicos).
export function mapSysGames(rawGames) {
  const usedSlugs = new Set();
  return (Array.isArray(rawGames) ? rawGames : []).map((g) => mapSysGame(g, usedSlugs));
}

const CATEGORY_LABELS = {
  slots: "Slots",
  slot: "Slots",
  crash: "Crash",
  "live-casino": "Cassino ao Vivo",
  livecasino: "Cassino ao Vivo",
  "table-games": "Jogos de Mesa",
  tablegames: "Jogos de Mesa",
  "video-poker": "Vídeo Poker",
  bingo: "Bingo",
  ruleta: "Roleta",
  roulette: "Roleta",
  baccarat: "Baccarat",
  nuevos: "Novidades",
  casino: "Cassino",
  popular: "Populares",
  sports: "Esportes",
  "arcade-games": "Arcade",
  arcade: "Arcade",
  animals: "Animais",
};

function categoryLabel(slug) {
  if (CATEGORY_LABELS[slug]) return CATEGORY_LABELS[slug];
  return String(slug || "")
    .split(/[-_]/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

// Monta o catálogo do lobby (games/categories/providers) a partir dos jogos da Syssoft,
// no mesmo formato que a página do cassino espera.
export function toLobbyCatalog(sysGames) {
  const games = {};
  const categories = {};
  const providers = {};
  let order = 1;
  const addCategory = (slug, name, isHighlight) => {
    if (!categories[slug]) {
      categories[slug] = {
        slug,
        name,
        icon: null,
        gameSlugs: [],
        totalGames: 0,
        order: order++,
        isHighlight: Boolean(isHighlight),
      };
    }
    return categories[slug];
  };
  const HIGHLIGHT = new Set(["slots", "live-casino", "crash", "table-games", "video-poker", "bingo"]);
  const base = addCategory("cassino", "Cassino", false);

  for (const g of sysGames || []) {
    const slug = g.slug;
    if (!slug || games[slug]) continue;
    const cats = Array.isArray(g.categories) && g.categories.length ? g.categories : ["casino"];
    games[slug] = {
      id: String(g.id),
      slug,
      name: g.name,
      image: gameImage(g.image),
      mainCategory: cats[0],
      categories: cats,
      values: { min: 0, max: 0 },
      provider: g.provider || "",
      tax: null,
      hasFunMode: false,
      rtp: null,
    };
    base.gameSlugs.push(slug);
    base.totalGames++;
    for (const c of cats) {
      const cat = addCategory(c, categoryLabel(c), HIGHLIGHT.has(c));
      cat.gameSlugs.push(slug);
      cat.totalGames++;
    }
    if (g.provider) {
      const p = providers[g.provider] || (providers[g.provider] = {
        slug: slugify(g.provider),
        icon: null,
        name: g.provider,
        gamesAmount: 0,
        gameSlugs: [],
      });
      p.gameSlugs.push(slug);
      p.gamesAmount++;
      const pc = addCategory(p.slug, g.provider, false);
      pc.gameSlugs.push(slug);
      pc.totalGames++;
    }
  }
  for (const k of Object.keys(categories)) {
    if (!categories[k].totalGames) delete categories[k];
  }
  return { games, categories, providers, mostWonGames: [] };
}

const SYS_GAMES_TTL_MS = 10 * 60 * 1000;
let sysGamesCache = null; // { ts, games }

// Catálogo completo da Syssoft (todas as páginas), com cache em memória.
export async function listSysGames({ force = false } = {}) {
  if (!sysConfigured()) return null;
  if (!force && sysGamesCache && Date.now() - sysGamesCache.ts < SYS_GAMES_TTL_MS) {
    return sysGamesCache.games;
  }
  // 1000 itens por página: o catálogo inteiro em ~3 requisições (limite de 60 req/min).
  const perPage = 1000;
  const first = await sysGet("/games", { per_page: perPage, page: 1 });
  const totalPages = Number(first?.pagination?.total_pages || 1);
  const pages = [first];
  for (let page = 2; page <= totalPages; page++) {
    pages.push(await sysGet("/games", { per_page: perPage, page }));
  }
  const raw = [];
  for (const p of pages) {
    for (const g of Array.isArray(p?.data) ? p.data : []) raw.push(g);
  }
  let games = filterHiddenProviders(mapSysGames(filterHiddenBrands(raw)));
  // Sem arte original do jogo, não inventamos capa: fica fora da vitrine.
  // CASINO_SHOW_NO_IMAGE_GAMES=1 reexibe (com o logo da marca como miniatura).
  if (process.env.CASINO_SHOW_NO_IMAGE_GAMES !== "1") {
    games = games.filter((g) => g.image && !g.image.endsWith("/assets/brand/logo.png"));
  }
  sysGamesCache = { ts: Date.now(), games };
  return games;
}

function openParams({
  gameId,
  userId,
  username,
  currency = "BRL",
  country = "BR",
  mobile = false,
  language = "pt-BR",
  returnUrl,
}) {
  return {
    game: gameId,
    user: String(userId),
    username,
    currency,
    country,
    // a API valida como booleano: aceita 1/0, não a string "true"
    mobile: mobile ? 1 : 0,
    language,
    return_url: returnUrl || undefined,
  };
}

// Abre um jogo na Syssoft e devolve a resposta completa (inclui renderer/sportsbook no esporte).
export async function openSysGameFull(opts) {
  const data = await sysGet(
    "/open",
    openParams(opts),
    {
      "x-user-ip": opts.userIp || "127.0.0.1",
      "x-user-agent": opts.userAgent || "BancaDiamante/1.0",
    },
    20_000
  );
  return data || {};
}

// Abre um jogo na Syssoft e devolve a URL de lançamento.
export async function openSysGame(opts) {
  const data = await openSysGameFull(opts);
  return data?.url || null;
}

// Configuração do sportsbook Betby para visitante (sem token).
export async function getSysSportsbook(lang = "pt-br") {
  return await sysGet("/sportsbook/betby", { lang });
}

// Escolhe o jogo de Esportes no catálogo (o sportsbook vem com categoria própria).
export function pickSportsGame(games) {
  const list = Array.isArray(games) ? games : [];
  return (
    list.find((g) => (Array.isArray(g.categories) ? g.categories : []).includes("sportsbook")) ||
    list.find((g) => /^(esportes|sports ?book|sports)$/i.test(String(g.name || "").trim())) ||
    null
  );
}
