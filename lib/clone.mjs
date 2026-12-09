import fs from "node:fs";
import path from "node:path";
import posixPath from "node:path/posix";

export const BUILD_ID = "seCKV5_LI3OptF0rxI_TJ";

const BRAND_LOGO_FILE = path.resolve(import.meta.dirname, "..", "public", "assets", "brand", "logo.png");
const BRAND_LOGO_URL = "/assets/brand/logo.png";
const BRAND_ASSET_ID = "33e8b4be-8e18-48d3-aa67-c9b6a2c72a32";
const BRAND_ASSET_NAME =
  /^(logo|logoPdf|icon|social-preview-512x512|twitter-icon-120x120|android-icon-\d+x\d+|favicon-\d+x\d+|apple-icon-\d+x\d+)$/;
const BRAND_ASSET_ABS = new RegExp(
  `https://image\\.boxnary\\.com/web/assets/${BRAND_ASSET_ID}/([a-zA-Z0-9._-]+)`,
  "g"
);
const BRAND_ASSET_REL = new RegExp(
  `/cdn/web/assets/${BRAND_ASSET_ID}/([a-zA-Z0-9._-]+)`,
  "g"
);
const BRAND_ASSET_MIRROR = new RegExp(
  `/mirror/image\\.boxnary\\.com/web/assets/${BRAND_ASSET_ID}/([a-zA-Z0-9._-]+)`,
  "g"
);

export function brandLogoAvailable() {
  try {
    return fs.statSync(BRAND_LOGO_FILE).isFile();
  } catch {
    return false;
  }
}

function replaceBrandAssets(text, re) {
  return text.replace(re, (full, name) => {
    if (!BRAND_ASSET_NAME.test(name)) return full;
    if (name.startsWith("apple-icon-")) return "/assets/brand/apple-touch-icon.png";
    if (name.startsWith("android-icon-")) return "/assets/brand/icon-512.png";
    if (name.startsWith("social-preview-") || name.startsWith("twitter-icon-")) {
      return "/assets/brand/og-image.png";
    }
    return BRAND_LOGO_URL;
  });
}

const BRAND_PHONES = [
  ["+5571689464863", "+5571993138881"],
  ["21923690621", "71993138881"],
];

export function applyBrandLogo(text) {
  if (!text) return text;
  let out = text;
  out = replaceBrandAssets(out, BRAND_ASSET_ABS);
  out = replaceBrandAssets(out, BRAND_ASSET_MIRROR);
  out = replaceBrandAssets(out, BRAND_ASSET_REL);
  for (const [from, to] of BRAND_PHONES) out = out.split(from).join(to);
  return out.replaceAll("A Nacional", "Banca Diamante").replaceAll("A NACIONAL", "BANCA DIAMANTE");
}

export function shiftDateCards(html) {
  const weekdays = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];
  const now = new Date(Date.now() - 3 * 3600 * 1000);
  const base = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  let idx = 0;
  return html.replace(
    /(__header"><span>)([^<]+)(<\/span><\/div><div class="[^"]*__content"><span class="[^"]*__dayNumber[^"]*">)(\d+)(<)/g,
    (m, a, label, b, day, c) => {
      const d = new Date(base + idx * 86400000);
      const lbl = idx === 0 ? "Hoje" : idx === 1 ? "Amanhã" : weekdays[d.getUTCDay()];
      idx++;
      return a + lbl + b + d.getUTCDate() + c;
    }
  );
}

export function absolutizeBrandUrl(html, origin) {
  if (!html || !origin) return html;
  return html.replace(
    /((?:property="og:image"|name="twitter:image") content=")(\/assets\/brand\/[^"]+)"/g,
    `$1${origin}$2"`
  );
}

export const DEVTOOL_GUARD =
  "ondevtoolopen:()=>{p.current=!0,g(!0),alert(ta)," +
  "v.current.pathname!==E.Pages.HOME&&v.current.replace(E.Pages.HOME)}";
export const DEVTOOL_PATCH = "ondevtoolopen:()=>{}";

// The deposit page calls birthDate.replaceAll() without checking the type.
// Older profile payloads can carry a non-string birthDate, which crashes the
// deposit button ("u.birthDate.replaceAll is not a function"). Guard it.
export const BIRTHDATE_GUARD = 'u?.birthDate.replaceAll(/\\D/g,"")';
export const BIRTHDATE_PATCH =
  '(typeof u?.birthDate=="string"?u.birthDate.replaceAll(/\\D/g,""):"")';

export function patchAppJs(text) {
  if (!text || !text.includes(BIRTHDATE_GUARD)) return text;
  return text.replaceAll(BIRTHDATE_GUARD, BIRTHDATE_PATCH);
}

export const EXTRA_MIME = {
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".wasm": "application/wasm",
  ".map": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
};

export const APP_ROUTES = new Set([
  "/",
  "/pesquisa",
  "/login",
  "/logout",
  "/cadastro",
  "/recuperar-senha",
  "/convite",
  "/loterias/bolao",
  "/loterias/bolao-da-copa",
  "/loterias/bolao-v2",
  "/loterias/instantaneas",
  "/loterias/popular",
  "/loterias/concursos",
  "/loterias/fazendinha",
  "/loterias/giro-da-copa",
  "/loterias/calculadora",
  "/loterias/bichos-atrasados",
  "/resultados",
  "/publico/resultados",
  "/publico/resultados/popular",
  "/publico/resultados/lotericos",
  "/relatorios",
  "/relatorio-movimento",
  "/relatorios/vendas-da-rede",
  "/relatorios/vendas-de-cassino",
  "/amigos",
  "/livro-dos-sonhos",
  "/saque",
  "/deposito",
  "/extrato",
  "/apostas",
  "/apostas/cancelar",
  "/loterias/como-jogar",
  "/loterias/duvidas-e-regras",
  "/cotacoes",
  "/cassino",
  "/cassino/jogo",
  "/cassino/categorias",
  "/perfil",
  "/perfil/sobre",
  "/perfil/informacoes-pessoais",
  "/perfil/permissoes",
  "/perfil/seguranca",
  "/recarga",
  "/bingo",
  "/esportes",
  "/prev-market",
  "/baixar-aplicativo",
]);

const ABS_URL = /https?:\/\/([a-zA-Z0-9.-]+)(\/[^\s"'<>\\]*)?/g;
const PROTO_REL = /(?<![:\w])\/\/([a-zA-Z0-9.-]+)(\/[^\s"'<>\\]*)?/g;

export function contentTypeFor(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  return EXTRA_MIME[ext] || "application/octet-stream";
}

export function isAppRoute(reqPath) {
  const p = reqPath.split("?")[0].split("#")[0];
  if (APP_ROUTES.has(p)) return true;
  for (const r of APP_ROUTES) {
    if (r !== "/" && p.startsWith(r + "/")) return true;
  }
  return false;
}

export function stripDevtoolGuard(text) {
  return text.replaceAll(DEVTOOL_GUARD, DEVTOOL_PATCH);
}

/**
 * Resolve a safe path inside baseDir, preventing directory traversal.
 */
export function resolveSafeFile(baseDir, relpath) {
  const safe = posixPath.normalize("/" + relpath.replace(/^\/+/, "")).replace(/^\/+/, "");
  if (!safe || safe.startsWith("..")) return null;
  const rootAbs = path.resolve(baseDir);
  const full = path.resolve(rootAbs, safe);
  if (full !== rootAbs && !full.startsWith(rootAbs + path.sep)) return null;
  try {
    const st = fs.statSync(full);
    return st.isFile() ? full : null;
  } catch {
    return null;
  }
}

export function rewriteHtml(html, mirrored) {
  const rewriteMatch = (full, host, reqPath = "") => {
    if (host === "anacional.net") {
      if (reqPath.startsWith("/_next/")) {
        return "/_next/" + reqPath.slice("/_next/".length);
      }
      if (reqPath === "/manifest.json") {
        return "/manifest.json";
      }
      if (isAppRoute(reqPath)) {
        return reqPath || "/";
      }
      if (mirrored(host, reqPath)) {
        return "/mirror/anacional.net" + reqPath;
      }
      return full;
    }
    if (mirrored(host, reqPath)) {
      return `/mirror/${host}${reqPath}`;
    }
    return full;
  };

  let out = html.replace(ABS_URL, rewriteMatch);
  out = out.replace(PROTO_REL, (full, host, reqPath = "") => {
    if (host === "anacional.net") {
      if (reqPath.startsWith("/_next/")) {
        return "/_next/" + reqPath.slice("/_next/".length);
      }
      if (isAppRoute(reqPath)) {
        return reqPath || "/";
      }
      if (mirrored(host, reqPath)) {
        return "/mirror/anacional.net" + reqPath;
      }
      return full;
    }
    if (mirrored(host, reqPath)) {
      return `/mirror/${host}${reqPath}`;
    }
    return full;
  });
  return applyBrandLogo(out);
}

/**
 * Resolve captured HTML page for a route, respecting auth state and dynamic
 * parent-route fallbacks (matching server.py).
 */
export function resolvePageFile(reqPath, authed, dataDir) {
  const clean = (reqPath || "/").split("?")[0].split("#")[0];
  const trimmed = clean.replace(/^\/+/, "");

  const pickDirPage = (dirRel) => {
    const prefix = dirRel ? `${dirRel}/` : "";
    if (authed) {
      const authFile = resolveSafeFile(dataDir, `${prefix}index.auth.html`);
      if (authFile) return authFile;
    }
    return resolveSafeFile(dataDir, `${prefix}index.html`);
  };

  if (clean === "" || clean === "/") {
    const rootPage = pickDirPage("");
    if (rootPage) return rootPage;
  }

  let page = pickDirPage(trimmed);
  if (page) return page;

  if (trimmed) {
    page = resolveSafeFile(dataDir, `${trimmed}.html`);
    if (page) return page;
  }

  // Dynamic segments (e.g. /cassino/jogo/<slug>) fall back to closest parent
  const parts = clean.replace(/^\/+|\/+$/g, "").split("/").filter(Boolean);
  while (parts.length > 1) {
    parts.pop();
    const parent = parts.join("/");
    page = pickDirPage(parent);
    if (page) return page;
  }

  return null;
}

/**
 * Resolve Pages Router /_next/data/<rest> JSON with auth + parent fallback.
 */
export function resolveNextDataFile(restPath, authed, dataDir) {
  const cleanRest = restPath.replace(/^\/+/, "");
  const suffix = authed ? ".auth.json" : ".json";
  const withoutExt = cleanRest.endsWith(".json")
    ? cleanRest.slice(0, -5)
    : cleanRest;
  const segs = withoutExt.split("/").filter(Boolean);

  for (let i = segs.length; i >= 1; i--) {
    const slug = segs.slice(0, i).join("/");
    const hit = resolveSafeFile(
      dataDir,
      `mirror/anacional.net/_next/data/${slug}${suffix}`
    );
    if (hit) return hit;
    if (authed) {
      const anonHit = resolveSafeFile(
        dataDir,
        `mirror/anacional.net/_next/data/${slug}.json`
      );
      if (anonHit) return anonHit;
    }
  }
  return null;
}

export function mergeNextData(jsonText, htmlText) {
  try {
    const data = JSON.parse(jsonText);
    const m = /<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/.exec(htmlText);
    if (!m) return jsonText;
    const html = JSON.parse(m[1]);
    const hp = html && html.props && html.props.pageProps && html.props.pageProps.dehydratedState
      ? html.props.pageProps.dehydratedState.queries
      : null;
    const dp = data && data.pageProps && data.pageProps.dehydratedState
      ? data.pageProps.dehydratedState.queries
      : null;
    if (!Array.isArray(hp) || !Array.isArray(dp)) return jsonText;
    const key = (q) => q.queryHash || JSON.stringify(q.queryKey);
    const have = new Set(dp.map(key));
    let added = 0;
    for (const q of hp) {
      if (have.has(key(q))) continue;
      dp.push(q);
      have.add(key(q));
      added++;
    }
    return added ? JSON.stringify(data) : jsonText;
  } catch {
    return jsonText;
  }
}

export function parseCookies(cookieHeader) {
  const cookies = {};
  if (!cookieHeader) return cookies;
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const name = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    try {
      cookies[name] = decodeURIComponent(val);
    } catch {
      cookies[name] = val;
    }
  }
  return cookies;
}
