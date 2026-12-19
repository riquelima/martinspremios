import fs from "node:fs";
import path from "node:path";
import { getWithdrawPageData, getFazendinhaCatalog, getPopularGamesMerged, getPopularExtractions, callRpc } from "../lib/supabase-backend.mjs";
import { listSysGames, sysConfigured, toLobbyCatalog } from "../lib/casino.mjs";
import {
  absolutizeBrandUrl,
  applyBrandLogo,
  contentTypeFor,
  isAppRoute,
  mergeNextData,
  parseCookies,
  resolveNextDataFile,
  resolvePageFile,
  resolveSafeFile,
  rewriteHtml,
  shiftDateCards,
  stripDevtoolGuard,
} from "../lib/clone.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const SERVER_DATA_DIR = path.join(ROOT, ".vercel_server_data");
const PUBLIC_DIR = path.join(ROOT, "public");
const DATA_DIR = fs.existsSync(SERVER_DATA_DIR) ? SERVER_DATA_DIR : PUBLIC_DIR;
const DISABLE_DEVTOOL = process.env.CLONE_DISABLE_DEVTOOL === "1";

const AUTH_TTL_MS = 4000;
let authCache = { ts: 0, value: false };
let mirrorSet = null;

function getMirrorSet() {
  if (mirrorSet !== null) return mirrorSet;
  const manifestPath = path.join(DATA_DIR, "_mirror_manifest.json");
  if (fs.existsSync(manifestPath)) {
    try {
      const keys = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
      mirrorSet = new Set(keys);
      return mirrorSet;
    } catch {
      mirrorSet = new Set();
      return mirrorSet;
    }
  }
  mirrorSet = false;
  return mirrorSet;
}

function isMirrored(host, reqPath) {
  const clean = (reqPath || "").replace(/^\/+/, "");
  if (!clean) return false;
  const set = getMirrorSet();
  if (set instanceof Set) {
    return set.has(`${host}/${clean}`);
  }
  return resolveSafeFile(PUBLIC_DIR, `mirror/${host}/${clean}`) !== null;
}

async function isAuthenticated(req) {
  const cookies = parseCookies(req.headers.cookie || "");
  const bridgeUrl = (process.env.CLONE_BRIDGE_URL || "").replace(/\/+$/, "");

  if (bridgeUrl) {
    const now = Date.now();
    if (now - authCache.ts < AUTH_TTL_MS) {
      return authCache.value;
    }
    try {
      const headers = {};
      if (process.env.CLONE_BRIDGE_SECRET) {
        headers["x-bridge-secret"] = process.env.CLONE_BRIDGE_SECRET;
      }
      const r = await fetch(`${bridgeUrl}/_auth`, {
        headers,
        signal: AbortSignal.timeout(2000),
      });
      if (r.ok) {
        const data = await r.json();
        const authed = Boolean(data && data.authenticated);
        authCache = { ts: now, value: authed };
        return authed;
      }
    } catch {
      // Fall back to cookie signal if bridge check times out
    }
  }

  return (
    cookies.clone_authed === "1" ||
    Boolean(cookies.mp_session) ||
    Boolean(cookies.v8s9)
  );
}

function send(res, status, body, contentType, extraHeaders = {}) {  const buf = Buffer.isBuffer(body) ? body : Buffer.from(body, "utf8");
  res.statusCode = status;
  res.setHeader("Content-Type", contentType);
  res.setHeader("Content-Length", String(buf.length));
  for (const [k, v] of Object.entries(extraHeaders)) {
    res.setHeader(k, v);
  }
  if (res.req?.method === "HEAD") {
    res.end();
  } else {
    res.end(buf);
  }
}

function pageOrigin(req) {
  const proto = String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim() || (process.env.VERCEL ? "https" : "http");
  const host = String(req.headers["x-forwarded-host"] || req.headers.host || "").split(",")[0].trim();
  return host ? `${proto}://${host}` : "";
}

function replaceNextData(html, mutate) {
  const m = /<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/.exec(html);
  if (!m) return html;
  try {
    const data = JSON.parse(m[1]);
    if (!mutate(data)) return html;
    const json = JSON.stringify(data).replace(/<\/script/gi, "<\\/script");
    return html.replace(m[0], `<script id="__NEXT_DATA__" type="application/json">${json}</script>`);
  } catch {
    return html;
  }
}

function patchBichoPage(html) {
  const times = ["10:20", "12:20", "15:20", "19:20", "20:00", "21:20"];
  return replaceNextData(html, (data) => {
    const pp = data && data.props && data.props.pageProps;
    if (!pp || !pp.extractions) return false;
    pp.extractions = {
      BAHIA: times.map((t, i) => ({ id: i + 1, title: `${t} PARATODOS` })),
    };
    return true;
  });
}

// Substitui o catálogo capturado do site original pelo catálogo real do agregador
// nos dados do cassino (jogos, categorias, provedores, mais jogados).
async function patchCasinoLobbyData(text) {
  if (!sysConfigured()) return text;
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return text;
  }
  let sysGames;
  try {
    sysGames = await listSysGames();
  } catch {
    return text;
  }
  if (!sysGames?.length) return text;
  const lobby = toLobbyCatalog(sysGames);
  const slugs = Object.keys(lobby.games);
  let changed = false;

  const queries = data?.pageProps?.dehydratedState?.queries;
  if (Array.isArray(queries)) {
    for (const q of queries) {
      const d = q?.state?.data;
      if (!d || typeof d !== "object" || !d.games || !d.categories) continue;
      d.games = lobby.games;
      d.categories = lobby.categories;
      if (d.providers) d.providers = lobby.providers;
      if (Array.isArray(d.mostWonGames)) d.mostWonGames = [];
      changed = true;
    }
  }

  const cd = data?.pageProps?.casinoData;
  if (cd && typeof cd === "object") {
    if (Array.isArray(cd.mostPlayedGames)) {
      cd.mostPlayedGames = slugs.slice(0, 10).map((s, i) => ({ gameSlug: s, timesPlayed: 1000 - i }));
    }
    if (Array.isArray(cd.lastPlayedGames)) cd.lastPlayedGames = [];
    if (Array.isArray(cd.aiRecommendations)) {
      cd.aiRecommendations = slugs.slice(10, 13).map((s, i) => ({ gameSlug: s, requestId: `rec-${i}`, source: "recommend" }));
    }
    changed = true;
  }

  return changed ? JSON.stringify(data) : text;
}

// --- substituição de valores JSON embutidos no HTML (payload RSC) ---
function jsonValueEnd(text, start) {
  const open = text[start];
  const close = open === "{" ? "}" : "]";
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === "\\") esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === open) depth++;
    else if (ch === close) {
      depth--;
      if (depth === 0) return i + 1;
    }
  }
  return -1;
}

function replaceFirstJsonValue(text, key, value, want) {
  let from = 0;
  while (true) {
    const i = text.indexOf(`"${key}":`, from);
    if (i < 0) return text;
    let start = i + key.length + 3;
    while (start < text.length && /\s/.test(text[start])) start++;
    const ch = text[start];
    if ((want === "object" && ch === "{") || (want === "array" && ch === "[")) {
      const end = jsonValueEnd(text, start);
      if (end < 0) return text;
      return text.slice(0, start) + JSON.stringify(value) + text.slice(end);
    }
    from = i + 1;
  }
}

// Troca o catálogo capturado da fazendinha (HTML ou JSON) pelo atual,
// com as rifas criadas no admin.
async function patchFazendinhaText(text) {
  try {
    const merged = await getFazendinhaCatalog();
    if (!merged || !Array.isArray(merged.days)) return text;
    return replaceFirstJsonValue(text, "days", merged.days, "array");
  } catch {
    return text;
  }
}

// Aplica as regras de premiação do bicho (editadas no admin) no catálogo embutido.
async function patchPopularPayouts(text) {
  try {
    const games = await getPopularGamesMerged();
    if (!Array.isArray(games) || !games.length) return text;
    // A página de apostas usa "games"; a de cotações usa "popularGames".
    let out = replaceFirstJsonValue(text, "popularGames", games, "array");
    if (out === text) out = replaceFirstJsonValue(text, "games", games, "array");
    // só datas de hoje em diante
    const extractions = await getPopularExtractions();
    if (extractions && extractions.extractionsByDate) {
      out = replaceFirstJsonValue(out, "extractionsByDate", extractions.extractionsByDate, "object");
    }
    return out;
  } catch (err) {
    console.error("patchPopularPayouts falhou:", err && (err.stack || err.message || err));
    return text + "<!--bdpop:err-->";
  }
}

async function patchCasinoLobbyHtml(html) {
  if (!sysConfigured()) return html;
  let sysGames;
  try {
    sysGames = await listSysGames();
  } catch {
    return html;
  }
  if (!sysGames?.length) return html;
  const lobby = toLobbyCatalog(sysGames);
  const slugs = Object.keys(lobby.games);
  let out = html;
  out = replaceFirstJsonValue(out, "categories", lobby.categories, "object");
  out = replaceFirstJsonValue(out, "games", lobby.games, "object");
  out = replaceFirstJsonValue(out, "providers", lobby.providers, "object");
  out = replaceFirstJsonValue(out, "mostWonGames", [], "array");
  out = replaceFirstJsonValue(out, "mostPlayedGames", slugs.slice(0, 10).map((s, i) => ({ gameSlug: s, timesPlayed: 1000 - i })), "array");
  out = replaceFirstJsonValue(out, "lastPlayedGames", [], "array");
  out = replaceFirstJsonValue(out, "aiRecommendations", slugs.slice(10, 13).map((s, i) => ({ gameSlug: s, requestId: `rec-${i}`, source: "recommend" })), "array");
  return out;
}

// Tema verde da Banca Diamante: sobrescreve a paleta azul do clone.
export const THEME_CSS =
  ":root{" +
  "--brand-5:#04240f;--brand-10:#052e16;--brand-20:#14532d;--brand-30:#166534;" +
  "--brand-40:#15803d;--brand-50:#16a34a;--brand-60:#22c55e;--brand-70:#4ade80;" +
  "--brand-80:#bbf7d0;--brand-90:#dcfce7;--brand-95:#f0fdf4;" +
  "--brand-5-contrast:#ffffff;--brand-10-contrast:#ffffff;--brand-20-contrast:#ffffff;" +
  "--brand-30-contrast:#ffffff;--brand-40-contrast:#ffffff;--brand-50-contrast:#ffffff;" +
  "--brand-60-contrast:#052e16;--brand-70-contrast:#052e16;--brand-80-contrast:#052e16;" +
  "--brand-90-contrast:#052e16;--brand-95-contrast:#052e16;" +
  "}";

const MOBILE_CSS =
  "@media (max-width:899px){input:not([type=checkbox]):not([type=radio]):not([type=file]),select,textarea{font-size:16px!important}}" +
  "a,button,[role=button]{-webkit-tap-highlight-color:transparent}" +
  "nav a,nav button,[class*=menuButton]{-webkit-touch-callout:none}" +
  "img{-webkit-user-drag:none}" +
  "[data-bd-balance-chip]{padding-bottom:calc(12px + env(safe-area-inset-bottom,0px))}";

// Ajustes de PWA/mobile no <head>: manifest, tema verde, tags da Apple.
function patchMobileHead(html) {
  if (!html) return html;
  let out = html;
  if (!/rel="manifest"/i.test(out)) {
    out = out.replace(/<\/head>/i, '<link rel="manifest" href="/manifest.json" /></head>');
  }
  if (/<meta name="theme-color"/i.test(out)) {
    out = out.replace(/<meta name="theme-color"[^>]*>/gi, '<meta name="theme-color" content="#166534" />');
  } else {
    out = out.replace(/<\/head>/i, '<meta name="theme-color" content="#166534" /></head>');
  }
  const apple = [];
  if (!/apple-mobile-web-app-capable/i.test(out)) apple.push('<meta name="apple-mobile-web-app-capable" content="yes" />');
  if (!/apple-mobile-web-app-status-bar-style/i.test(out)) apple.push('<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />');
  if (apple.length) out = out.replace(/<\/head>/i, apple.join("") + "</head>");
  return out;
}

function injectTheme(html) {
  if (!html || html.includes('id="bd-theme"')) return html;
  return html.replace(
    /<\/head>/i,
    `<style id="bd-theme">${THEME_CSS}${MOBILE_CSS}</style></head>`
  );
}

// A paleta do app também vem nos dados (estilos inline), que vencem o :root do CSS.
// Substitui o azul pelo verde em qualquer texto servido (HTML ou JSON).
const BRAND_BLUE_TO_GREEN = {
  "#162456": "#04240f",
  "#1c398e": "#052e16",
  "#193c88": "#14532d",
  "#1447e6": "#166534",
  "#155dfc": "#15803d",
  "#2b7fff": "#16a34a",
  "#51a2ff": "#22c55e",
  "#bdebff": "#bbf7d0",
  "#dbeafe": "#dcfce7",
  "#eff6ff": "#f0fdf4",
};
const ASSET_CDN_RE = /https?:\/\/image\.boxnary\.com/g;

// O app monta URLs de imagem com o CDN original (image.boxnary.com), que serve a
// arte antiga por cima da nossa. Nos dados servidos, aponta para o nosso espelho.
function mirrorBanners(text, origin) {
  if (!text || !origin) return text;
  return String(text).replace(ASSET_CDN_RE, `${origin}/mirror/image.boxnary.com`);
}

const BRAND_COLOR_RE = /#(162456|1c398e|193c88|1447e6|155dfc|2b7fff|51a2ff|bdebff|dbeafe|eff6ff)\b/gi;
function applyBrandGreen(text) {
  return String(text || "").replace(BRAND_COLOR_RE, (h) => BRAND_BLUE_TO_GREEN[h.toLowerCase()] || h);
}

// Insere o card de Bingo na home, logo após o card do Cassino.
function addBingoCard(html) {
  if (!html || html.includes("data-bd-bingo")) return html;
  const marker = html.includes("home_casino") ? "home_casino" : "home_cassino";
  const i = html.indexOf(marker);
  if (i < 0) return html;
  const j = html.indexOf("</a></div>", i);
  if (j < 0) return html;
  const end = j + "</a></div>".length;
  const card =
    '<div class="GameCard-module-scss-module___lKLXq__gameCardDouble" data-bd-bingo="1">' +
    '<a tabindex="0" href="/cassino/categorias/bingo" class="GameCard-module-scss-module___lKLXq__gameCard" aria-label="Ir para Bingo">' +
    '<img alt="Bingo" loading="lazy" width="500" height="150" decoding="async" data-nimg="1" class="GameCard-module-scss-module___lKLXq__gameCardImage" style="color:transparent" src="/assets/brand/bingo-card-verde.jpg" />' +
    "</a></div>";
  return html.slice(0, end) + card + html.slice(end);
}

function patchSportsData(html, req) {
  // Com o Betby contratado (BETBY_BRAND_ID definido), usa a integração real.
  if (process.env.BETBY_BRAND_ID) return html;
  const origin = pageOrigin(req);
  return replaceNextData(html, (data) => {
    const pp = data && data.props && data.props.pageProps;
    if (!pp) return false;
    pp.provider = "mock";
    pp.betbyIntegration = null;
    pp.origin = origin;
    pp.sportsbookOrigin = origin;
    pp.token = `mock-${Date.now()}`;
    return true;
  });
}

// Código de indicação do usuário logado: o generalData vem hidratado da captura
// original (código da A Nacional), então reescrevemos com o código do nosso banco.
const affiliateCodeCache = new Map(); // token -> { ts, code }
async function referralCodeFor(req) {
  try {
    const cookies = parseCookies(req.headers.cookie || "");
    const token = cookies.mp_session;
    if (!token) return null;
    const hit = affiliateCodeCache.get(token);
    if (hit && Date.now() - hit.ts < 60_000) return hit.code;
    const r = await callRpc("mp_rpc_session_user", { p_token: token });
    const code = r?.user?.referralCode || r?.user?.referral_code || null;
    affiliateCodeCache.set(token, { ts: Date.now(), code });
    return code;
  } catch {
    return null;
  }
}

async function patchAffiliateCodes(text, req) {
  const code = await referralCodeFor(req);
  if (!code) return text;
  return text
    .replace(/"referralCode":"[A-Za-z0-9]+"/g, `"referralCode":"${code}"`)
    .replace(/"invitationCode":"[A-Za-z0-9]+"/g, `"invitationCode":"${code}"`);
}

// Mesma correção do /saque, na rota de dados (navegação interna do app/PWA).
async function patchWithdrawJson(text, req) {
  try {
    const cookies = parseCookies(req.headers.cookie || "");
    if (!cookies.mp_session) return text;
    const live = await getWithdrawPageData(cookies.mp_session);
    if (!live) return text;
    const data = JSON.parse(text);
    if (!data || !data.pageProps) return text;
    data.pageProps.walletBalance = live.walletBalance;
    data.pageProps.withdrawHistory = live.withdrawHistory;
    return JSON.stringify(data);
  } catch {
    return text;
  }
}

// Depósito: sem a seção de bônus e com limite maior para o valor digitado.
const DEPOSIT_MAX_CENTS = 500000; // R$ 5.000,00
function patchaDepositoProps(props) {
  if (!props) return;
  props.promotions = [];
  const fixMax = (o) => {
    if (!o || typeof o !== "object") return;
    if (o.valorMax != null && Number(o.valorMax) <= 50000) o.valorMax = DEPOSIT_MAX_CENTS;
    for (const v of Object.values(o)) fixMax(v);
  };
  fixMax(props.paymentMethods);
}

async function patchDepositData(html) {
  const m = /<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/.exec(html);
  if (!m) return html;
  try {
    const data = JSON.parse(m[1]);
    patchaDepositoProps(data && data.props && data.props.pageProps);
    const json = JSON.stringify(data).replace(/<\/script/gi, "<\\/script");
    return html
      .replace(m[0], `<script id="__NEXT_DATA__" type="application/json">${json}</script>`)
      .replace(/<\/head>/i, '<style>[class*="promotionsSection"]{display:none!important}</style></head>');
  } catch {
    return html;
  }
}

async function patchDepositJson(text) {
  try {
    const data = JSON.parse(text);
    patchaDepositoProps(data && data.props && data.props.pageProps);
    return JSON.stringify(data);
  } catch {
    return text;
  }
}

async function patchWithdrawData(html, req) {
  const cookies = parseCookies(req.headers.cookie || "");
  if (!cookies.mp_session) return html;
  const live = await getWithdrawPageData(cookies.mp_session);
  if (!live) return html;
  const m = /<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/.exec(html);
  if (!m) return html;
  try {
    const data = JSON.parse(m[1]);
    const props = data && data.props && data.props.pageProps;
    if (!props) return html;
    props.walletBalance = live.walletBalance;
    props.withdrawHistory = live.withdrawHistory;
    const json = JSON.stringify(data).replace(/<\/script/gi, "<\\/script");
    return html.replace(m[0], `<script id="__NEXT_DATA__" type="application/json">${json}</script>`);
  } catch {
    return html;
  }
}

export default async function handler(req, res) {
  const url = new URL(req.url || "/", "http://localhost");
  const rawPath = url.searchParams.has("__path")
    ? url.searchParams.get("__path") || "/"
    : url.pathname;
  const reqPath = rawPath.startsWith("/") ? rawPath : `/${rawPath}`;
  const origin = pageOrigin(req);

  // imagens do CDN comum (bichos etc.) vêm do espelho estático
  if (reqPath.startsWith("/cdn/web/common/")) {
    res.statusCode = 302;
    res.setHeader("Location", "/mirror/image.boxnary.com" + reqPath.slice("/cdn".length));
    res.setHeader("Content-Length", "0");
    res.setHeader("Cache-Control", "public, max-age=86400");
    res.end();
    return;
  }

  if (reqPath === "/_health") {    return send(
      res,
      200,
      JSON.stringify({
        ok: true,
        mode: "vercel",
        supabase_configured: true,
        bridge_configured: Boolean(process.env.CLONE_BRIDGE_URL),
        upstream_configured: Boolean(process.env.CLONE_UPSTREAM_URL),
      }),
      "application/json; charset=utf-8",
      { "Cache-Control": "no-store" }
    );
  }

  if (reqPath === "/admin" || reqPath === "/admin/" || reqPath === "/admin/index.html") {
    const bundledAdmin = path.join(DATA_DIR, "_admin.html");
    const adminPage = fs.existsSync(bundledAdmin)
      ? bundledAdmin
      : path.join(ROOT, "admin", "admin.html");
    if (fs.existsSync(adminPage)) {
      return send(res, 200, fs.readFileSync(adminPage), "text/html; charset=utf-8", {
        "Cache-Control": "no-store",
      });
    }
  }

  if (reqPath === "/chat" || reqPath.startsWith("/chat/")) {
    // chat removido: links antigos voltam para a home
    return send(res, 302, "", "text/plain; charset=utf-8", {
      Location: "/",
      "Cache-Control": "no-store",
    });
  }

  if (reqPath === "/sport" || reqPath === "/sport/") {
    const bundledSports = path.join(DATA_DIR, "_sports.html");
    const sportsPage = fs.existsSync(bundledSports)
      ? bundledSports
      : path.join(ROOT, "sports", "sports.html");
    if (fs.existsSync(sportsPage)) {
      return send(res, 200, fs.readFileSync(sportsPage), "text/html; charset=utf-8", {
        "Cache-Control": "no-store",
      });
    }
  }

  if (reqPath === "/splash" || reqPath === "/splash/") {
    const bundledSplash = path.join(DATA_DIR, "_splash.html");
    const splashPage = fs.existsSync(bundledSplash)
      ? bundledSplash
      : path.join(ROOT, "splash", "splash-banca-diamante.html");
    if (fs.existsSync(splashPage)) {
      return send(res, 200, fs.readFileSync(splashPage), "text/html; charset=utf-8", {
        "Cache-Control": "no-store",
      });
    }
  }

  // Bicho Instantâneo (nossa página, no lugar da tela capturada do original)
  if (reqPath === "/loterias/instantaneas" || reqPath === "/loterias/instantaneas/") {
    const bundledInstant = path.join(DATA_DIR, "_instant.html");
    const instantPage = fs.existsSync(bundledInstant)
      ? bundledInstant
      : path.join(ROOT, "instant", "instant.html");
    if (fs.existsSync(instantPage)) {
      return send(res, 200, fs.readFileSync(instantPage), "text/html; charset=utf-8", {
        "Cache-Control": "no-store",
      });
    }
  }

  const authed = await isAuthenticated(req);

  if (reqPath.startsWith("/_next/data/")) {
    const rest = reqPath.slice("/_next/data/".length);
    const dataFile = resolveNextDataFile(rest, authed, DATA_DIR);
    if (dataFile) {
      let text = fs.readFileSync(dataFile, "utf8");
      const segs = rest.split("/").filter(Boolean);
      if (segs.length > 1) {
        const last = segs.slice(1).join("/").replace(/\.json$/, "");
        const pagePath = last === "index" ? "/" : `/${last}`;
        const htmlFile = resolvePageFile(pagePath, authed, DATA_DIR);
        if (htmlFile) {
          text = mergeNextData(text, fs.readFileSync(htmlFile, "utf8"));
        }
      }
      let patched = applyBrandGreen(await patchCasinoLobbyData(text));
      if (rest.includes("fazendinha")) patched = await patchFazendinhaText(patched);
      if (rest.includes("loterias/popular") || rest.includes("cotacoes")) patched = await patchPopularPayouts(patched);
      if (rest.includes("saque")) patched = await patchWithdrawJson(patched, req);
      if (rest.includes("deposito")) patched = await patchDepositJson(patched);
      if (authed) patched = await patchAffiliateCodes(patched, req);
      patched = mirrorBanners(patched, origin);
      return send(
        res,
        200,
        applyBrandLogo(patched),
        "application/json; charset=utf-8",
        { "Cache-Control": "no-store" }
      );
    }
  }

  // Link de convite (/convite/CODIGO): pessoa convidada vai direto ao cadastro
  // com o código de indicação preenchido.
  if (reqPath === "/convite" || reqPath.startsWith("/convite/")) {
    const code = reqPath.slice("/convite/".length).split("/")[0].split("?")[0].trim();
    const qs = code ? `?invitationCode=${encodeURIComponent(code)}` : "";
    return send(res, 302, "", "text/plain; charset=utf-8", {
      Location: `/cadastro${qs}`,
      "Cache-Control": "no-store",
    });
  }

  // A tela de bingo do clone não tem backend; os jogos de bingo vêm do agregador,
  // dentro do cassino. Encaminha /bingo para a categoria correspondente.
  if (reqPath === "/bingo" || reqPath.startsWith("/bingo/")) {
    return send(res, 302, "", "text/plain; charset=utf-8", {
      Location: "/cassino/categorias/bingo",
      "Cache-Control": "no-store",
    });
  }

  const pageFile = resolvePageFile(reqPath, authed, DATA_DIR);
  if (pageFile) {
    const proto = String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim() || (process.env.VERCEL ? "https" : "http");
    const host = String(req.headers["x-forwarded-host"] || req.headers.host || "").split(",")[0].trim();
    const origin = host ? `${proto}://${host}` : "";
    const html = shiftDateCards(
      absolutizeBrandUrl(rewriteHtml(fs.readFileSync(pageFile, "utf8"), isMirrored), origin)
    );
    const withChatNav =
      isAppRoute(reqPath) && !reqPath.startsWith("/admin") && !reqPath.startsWith("/chat")
        ? html.replace(
            /<\/body>/i,
            '<script defer src="/assets/app-mobile.js?v=6"></script><script defer src="/assets/live-balance.js?v=5"></script><script defer src="/assets/avatar.js?v=4"></script><script defer src="/assets/coming-soon.js?v=2"></script><script defer src="/assets/install-app.js?v=1"></script><script defer src="/assets/push.js?v=1"></script><script defer src="/assets/prize-splash.js?v=3"></script><script defer src="/assets/cache-bust.js?v=1"></script>' +
              (reqPath.startsWith("/resultados") ? '<script defer src="/assets/caixa-results.js?v=1"></script>' : "") +
              (reqPath.startsWith("/esportes") ? '<script defer src="/assets/sports-betby.js?v=1"></script>' : "") +
              (reqPath.startsWith("/saque") ? '<script defer src="/assets/withdraw-live.js?v=1"></script>' : "") +
              (reqPath.startsWith("/loterias/fazendinha") ? '<script defer src="/assets/fazendinha-auto.js?v=1"></script>' : "") +
              (reqPath.startsWith("/loterias/popular") ? '<script defer src="/assets/popular-retry.js?v=1"></script>' : "") +
              "</body>"
          )
        : html;
    let finalHtml = withChatNav;
    if (authed && isAppRoute(reqPath)) {
      finalHtml = await patchAffiliateCodes(finalHtml, req);
    }
    if (reqPath === "/saque" || reqPath === "/saque/") {
      finalHtml = await patchWithdrawData(finalHtml, req);
    } else if (reqPath === "/deposito" || reqPath === "/deposito/") {
      finalHtml = await patchDepositData(finalHtml);
    } else if (reqPath === "/esportes" || reqPath.startsWith("/esportes/")) {
      finalHtml = patchSportsData(finalHtml, req);
    } else if (reqPath === "/loterias/bichos-atrasados" || reqPath.startsWith("/loterias/bichos-atrasados/")) {
      finalHtml = patchBichoPage(finalHtml);
    } else if (reqPath === "/loterias/fazendinha" || reqPath.startsWith("/loterias/fazendinha/")) {
      finalHtml = await patchFazendinhaText(finalHtml);
    } else if (reqPath === "/loterias/popular" || reqPath.startsWith("/loterias/popular/") || reqPath.startsWith("/cotacoes")) {
      finalHtml = await patchPopularPayouts(finalHtml);
    }
    if (reqPath === "/" || reqPath === "/index.html") {
      finalHtml = addBingoCard(finalHtml).replace(
        /<\/body>/i,
        '<script defer src="/assets/home-bingo.js?v=3"></script></body>'
      );
    }
    if (reqPath === "/cassino" || reqPath.startsWith("/cassino/")) {
      finalHtml = await patchCasinoLobbyHtml(finalHtml);
      finalHtml = finalHtml.replace(
        /<\/body>/i,
        '<script defer src="/assets/casino-guard.js?v=1"></script><script defer src="/assets/casino-game-fix.js?v=2"></script>' +
          (reqPath.startsWith("/cassino/categorias/") ? '<script defer src="/assets/casino-category-fix.js?v=1"></script>' : "") +
          "</body>"
      );
    }
    const pageHeaders = { "Cache-Control": "no-store" };
    // ?reset=1 limpa o cache do site no navegador (uma vez), tirando imagens antigas presas.
    // "storage" apaga dados locais e service worker (mantém cookies/login).
    if (url.searchParams.get("reset") === "1") {
      pageHeaders["Clear-Site-Data"] = '"cache", "storage"';
    }
    finalHtml = mirrorBanners(finalHtml, origin);
    return send(res, 200, injectTheme(patchMobileHead(applyBrandGreen(finalHtml))), "text/html; charset=utf-8", pageHeaders);
  }

  // Fallback for static files if invoked directly without CDN hit
  const staticCandidates = [];
  if (reqPath.startsWith("/_next/")) {
    staticCandidates.push(`mirror/anacional.net${reqPath}`, `mirror${reqPath}`);
  } else if (reqPath === "/manifest.json") {
    staticCandidates.push("mirror/anacional.net/manifest.json", "manifest.json");
  } else {
    staticCandidates.push(reqPath.replace(/^\/+/, ""));
  }

  for (const cand of staticCandidates) {
    const file =
      resolveSafeFile(DATA_DIR, cand) || resolveSafeFile(PUBLIC_DIR, cand);
    if (file) {
      let data = fs.readFileSync(file);
      if (DISABLE_DEVTOOL && file.endsWith(".js")) {
        data = Buffer.from(stripDevtoolGuard(data.toString("utf8")), "utf8");
      }
      return send(res, 200, data, contentTypeFor(file));
    }
  }

  return send(
    res,
    404,
    `<!doctype html><meta charset="utf-8"><h1>404</h1><p>rota nao capturada: ${reqPath.replace(/[<>&"]/g, "")}</p>`,
    "text/html; charset=utf-8",
    { "Cache-Control": "no-store" }
  );
}
