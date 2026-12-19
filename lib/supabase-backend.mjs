import fs from "node:fs";
import path from "node:path";
import { createHash, timingSafeEqual } from "node:crypto";
import { base32Encode, verifyTotp } from "./totp.mjs";
import { mapWithdrawHistory } from "./withdraw.mjs";
import { mergePayouts, sanitizeOverride } from "./bicho-payouts.mjs";
import { ANIMALS, groupPosition, makeDraw } from "./instant.mjs";
import { buildExtractions } from "./extractions.mjs";
import { parseCookies } from "./clone.mjs";
import { VAPID_PUBLIC_KEY, PUSH_SECRET, getWebPush } from "./push-config.mjs";
import { CAIXA_MODALITIES, caixaModality, getAllCaixaResults, getCaixaResult, getFederal, toAppResult } from "./caixa.mjs";
import { BANCAS, getBichoDraws, getBichoHistory, computeDelayed, getBancaDraws, getBancaHistory, bancaKeyForExtraction } from "./bicho.mjs";
import { drawToPrizes, matchExtraction, settleTicket, prizeMultiplier, composedComponents } from "./settle.mjs";
import { CASINO_WALLET_KEY, toCents, toUnits, listSysGames, openSysGame, openSysGameFull, getSysSportsbook, pickSportsGame, sysConfigured } from "./casino.mjs";
import { createZettamxClient, isZettamxConfigured, zettamxConfigFromEnv, zettamxTxId } from "./zettamx.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const CATALOG_SEED_PATH = path.join(ROOT, "lib", "catalog-seed.json");

const DEFAULT_SUPABASE_URL = "https://pyezsemdvyynwzyhpexx.supabase.co";
const DEFAULT_SUPABASE_KEY =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InB5ZXpzZW1kdnl5bnd6eWhwZXh4Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODc4NjgyMDMsImV4cCI6MjEwMzQ0NDIwM30.7V-YYkiLqtWF4jn15yajlxTstBlxSk7f1Rw5XqsGiRs";

let seedCache = null;
let zettamxClientCache = null;
const catalogMemCache = new Map();
const CATALOG_TTL_MS = 30_000;

function getZettamxClient() {
  if (!zettamxClientCache) zettamxClientCache = createZettamxClient(zettamxConfigFromEnv());
  return zettamxClientCache;
}

// Chave PIX de telefone é registrada no formato E.164 (+55DDDnúmero);
// sem isso a Zetta interpreta 11 dígitos como CPF e recusa.
function normalizePixKey(key, type) {
  const k = String(key || "").trim();
  if (!/phone|celular|telefone/i.test(String(type || ""))) return k;
  if (k.startsWith("+")) return k;
  const d = k.replace(/\D/g, "");
  if (!d) return k;
  if (d.length === 13 && d.startsWith("55")) return `+${d}`;
  if (d.length === 11 || d.length === 10) return `+55${d}`;
  return k;
}

// Comparação em tempo constante para segredos de webhook.
function verifyWebhookSecret(received, expected) {
  if (!expected) return false;
  const a = Buffer.from(String(received || ""));
  const b = Buffer.from(String(expected));
  return a.length === b.length && timingSafeEqual(a, b);
}

function getSupabaseConfig() {
  const url = (process.env.SUPABASE_URL || DEFAULT_SUPABASE_URL).replace(/\/+$/, "");
  const key =
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    DEFAULT_SUPABASE_KEY;
  return { url, key };
}

function getCatalogSeed() {
  if (seedCache !== null) return seedCache;
  // Em produção o catálogo vai junto dos dados do servidor (ver scripts/build-vercel.mjs).
  const candidates = [CATALOG_SEED_PATH, path.join(ROOT, ".vercel_server_data", "_catalog-seed.json")];
  for (const file of candidates) {
    try {
      seedCache = JSON.parse(fs.readFileSync(file, "utf8"));
      return seedCache;
    } catch {
      // tenta o próximo
    }
  }
  seedCache = {};
  return seedCache;
}

export async function callRpc(fnName, params = {}) {
  const { url, key } = getSupabaseConfig();
  const res = await fetch(`${url}/rest/v1/rpc/${fnName}`, {
    method: "POST",
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(params),
    signal: AbortSignal.timeout(10_000),
  });
  const text = await res.text();
  let parsed = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = null;
  }
  if (!res.ok) {
    throw new Error(
      `Supabase RPC ${fnName} failed (${res.status}): ${parsed?.message || text}`
    );
  }
  return parsed;
}

async function uploadChatMedia({ dataUrl, filename }) {
  const m = /^data:((?:image\/(?:png|jpe?g|webp|gif))|(?:audio\/(?:webm|ogg|mpeg|mp4|wav|x-m4a|mp3)))(?:;[^,]*)?;base64,([A-Za-z0-9+/=]+)$/.exec(
    String(dataUrl || "")
  );
  if (!m) {
    return { ok: false, status: 422, message: "Formato inválido (use PNG, JPG, WEBP, GIF, MP3, OGG, WEBM, WAV ou M4A)" };
  }
  const mime = m[1];
  const isAudio = mime.startsWith("audio/");
  const bytes = Buffer.from(m[2], "base64");
  const limit = isAudio ? 10 * 1024 * 1024 : 4 * 1024 * 1024;
  if (bytes.length > limit) {
    return { ok: false, status: 413, message: isAudio ? "Áudio maior que 10 MB" : "Imagem maior que 4 MB" };
  }
  const extMap = {
    "image/jpeg": "jpg", "image/jpg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif",
    "audio/webm": "webm", "audio/ogg": "ogg", "audio/mpeg": "mp3", "audio/mp3": "mp3",
    "audio/mp4": "m4a", "audio/x-m4a": "m4a", "audio/wav": "wav",
  };
  const ext = extMap[mime] || (isAudio ? "webm" : "png");
  const safe =
    String(filename || "imagem")
      .replace(/\.[a-z0-9]+$/i, "")
      .replace(/[^a-zA-Z0-9._-]/g, "")
      .slice(-40) || "imagem";
  const objectPath = `chat/${Date.now()}-${crypto.randomUUID().slice(0, 8)}-${safe}.${ext}`;
  const { url, key } = getSupabaseConfig();
  const res = await fetch(`${url}/storage/v1/object/chat-media/${objectPath}`, {
    method: "POST",
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      "Content-Type": mime,
      "Cache-Control": "max-age=31536000",
    },
    body: bytes,
    signal: AbortSignal.timeout(15_000),
  });
  const text = await res.text();
  if (!res.ok) {
    return { ok: false, status: 502, message: `Falha no upload: ${text.slice(0, 200)}` };
  }
  return {
    ok: true,
    url: `${url}/storage/v1/object/public/chat-media/${objectPath}`,
    mediaType: mime,
  };
}

// ---------- utilidades do admin ----------
function csvCell(v) {
  const s = v == null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function toCsv(rows, cols) {
  const head = cols.join(",");
  const lines = (Array.isArray(rows) ? rows : []).map((r) => cols.map((c) => csvCell(r[c])).join(","));
  return [head, ...lines].join("\n");
}

function playerUsername(u) {
  return (
    String(u?.name || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-zA-Z0-9@._-]/g, "")
      .slice(0, 30) || `user${u?.id || 0}`
  );
}

let sportsGameCache = { ts: 0, id: null };
async function findSportsGameId() {
  if (process.env.SYS_SPORTS_GAME_ID) return Number(process.env.SYS_SPORTS_GAME_ID);
  if (Date.now() - sportsGameCache.ts < 10 * 60 * 1000) return sportsGameCache.id;
  const games = await listSysGames();
  const hit = pickSportsGame(games);
  sportsGameCache = { ts: Date.now(), id: hit ? Number(hit.id) : null };
  return sportsGameCache.id;
}

// Saques até este valor são aprovados e pagos automaticamente no pedido.
// O valor é configurável no admin (mp_settings: auto_withdraw_limit_cents);
// a variável de ambiente é só o padrão inicial.
const DEFAULT_AUTO_WITHDRAW_LIMIT_CENTS = Number(process.env.AUTO_WITHDRAW_LIMIT_CENTS || 30000);
const settingsValueCache = new Map(); // key -> { ts, value }

async function getSettingValue(key, { token = null, force = false, ttl = 60_000 } = {}) {
  const cached = settingsValueCache.get(key);
  if (!force && cached && Date.now() - cached.ts < ttl) return cached.value;
  try {
    const tok = token || (await systemAdminToken());
    if (!tok) return cached ? cached.value : null;
    const r = await callRpc("mp_rpc_admin_settings", { p_token: tok });
    const value = (r?.items && r.items[key] && r.items[key].value) ?? null;
    settingsValueCache.set(key, { ts: Date.now(), value });
    return value;
  } catch {
    return cached ? cached.value : null;
  }
}

// Normaliza apostas modelo salvas: prize pode ser string (formato antigo) ou objeto;
// palpite pode vir em guesses (antigo) ou guessNumbers (atual).
function sanitizeBetModels(models) {
  if (!Array.isArray(models)) return [];
  const out = [];
  for (const model of models) {
    if (!model || typeof model !== "object") continue;
    const bets = (Array.isArray(model.bets) ? model.bets : [])
      .filter((b) => b && typeof b === "object")
      .map((b) => {
        let prize = b.prize;
        if (typeof prize === "string" || typeof prize === "number") prize = { value: String(prize) };
        prize = prize && typeof prize === "object" && prize.value != null && String(prize.value) !== ""
          ? { ...prize, value: String(prize.value) }
          : { value: "1.5", label: "1 ao 5" };
        const guesses = Array.isArray(b.guesses) ? b.guesses.filter((g) => g && g.value != null) : [];
        const guessNumbers = Array.isArray(b.guessNumbers)
          ? b.guessNumbers.filter((g) => g != null)
          : (Array.isArray(b.guesses) ? b.guesses.map((g) => (g && g.value != null ? g.value : g)).filter((g) => g != null) : []);
        const totalValue = b.totalValue != null ? b.totalValue : b.value;
        return { ...b, prize, guesses, guessNumbers, totalValue };
      })
      .filter((b) => (b.guesses.length > 0 || b.guessNumbers.length > 0) && b.totalValue != null);
    if (bets.length) out.push({ ...model, bets });
  }
  return out;
}

// Teto de aposta por jogador (mp_settings: bet_limits = { "<userId>": centavos }).
async function getUserBetLimitCents(userId) {
  const map = await getSettingValue("bet_limits");
  const n = Number(map && typeof map === "object" ? map[String(userId)] : 0);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function betLimitMessage(cents) {
  return `Limite por aposta: ${(cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}. Fale com o suporte para ajustar.`;
}

async function getAutoWithdrawLimitCents() {
  const v = await getSettingValue("auto_withdraw_limit_cents");
  const raw = v && typeof v === "object" ? v.cents : v;
  const n = raw == null || raw === "" ? NaN : Number(raw);
  if (Number.isFinite(n) && n >= 0) return n;
  return DEFAULT_AUTO_WITHDRAW_LIMIT_CENTS;
}

// Token de admin usado internamente para a aprovação automática.
let sysAdminCache = null;
async function systemAdminToken() {
  const email = process.env.MP_ADMIN_EMAIL || "";
  const pass = process.env.MP_ADMIN_PASSWORD || "";
  if (!email || !pass) return null;
  if (sysAdminCache && sysAdminCache.expires > Date.now()) return sysAdminCache.token;
  const r = await callRpc("mp_rpc_admin_login", { p_email: email, p_password: pass });
  if (!r?.ok) return null;
  sysAdminCache = { token: r.token, expires: Date.now() + 10 * 60 * 1000 };
  return sysAdminCache.token;
}

// Regras de premiação do bicho ajustadas no admin (mp_settings: bicho_payouts).
let bichoOverridesCache = { ts: 0, data: {} };
async function getBichoOverrides({ token = null, force = false } = {}) {
  if (!force && Date.now() - bichoOverridesCache.ts < 60_000) return bichoOverridesCache.data;
  try {
    const tok = token || (await systemAdminToken());
    if (!tok) return bichoOverridesCache.data;
    const r = await callRpc("mp_rpc_admin_settings", { p_token: tok });
    const data = (r?.items && r.items.bicho_payouts && r.items.bicho_payouts.value) || {};
    bichoOverridesCache = { ts: Date.now(), data };
    return data;
  } catch {
    return bichoOverridesCache.data;
  }
}

export async function getPopularGamesMerged() {
  const data = await getCatalog("lotteries_popular");
  const games = Array.isArray(data?.games) ? data.games : [];
  return mergePayouts(games, await getBichoOverrides());
}

// Extrações do bicho: grade completa do dia de hoje (sem datas passadas).
export async function getPopularExtractions() {
  const data = (await getCatalog("lotteries_extractions")) || { extractionsByDate: {} };
  // hoje + próximos 7 dias
  return { ...data, extractionsByDate: buildExtractions(data.extractionsByDate, todayStr(), { days: 8 }) };
}

async function userRestriction(userId, kind) {
  try {
    return await callRpc("mp_rpc_user_restriction", { p_user: Number(userId), p_kind: kind });
  } catch {
    return { blocked: false };
  }
}

let disabledGamesCache = { ts: 0, ids: new Set() };
async function disabledGameIds() {
  if (Date.now() - disabledGamesCache.ts < 60_000) return disabledGamesCache.ids;
  try {
    const r = await callRpc("mp_rpc_catalog_disabled");
    const ids = new Set((Array.isArray(r) ? r : []).map(String));
    disabledGamesCache = { ts: Date.now(), ids };
    return ids;
  } catch {
    return disabledGamesCache.ids;
  }
}

function getPublicSupabaseConfig() {
  const url = (process.env.SUPABASE_URL || DEFAULT_SUPABASE_URL).replace(/\/+$/, "");
  const key = process.env.SUPABASE_ANON_KEY || DEFAULT_SUPABASE_KEY;
  return { url, key };
}

function adminRealtimeConfig() {
  return getPublicSupabaseConfig();
}

async function broadcastChat(topic, payload, event = "new_message") {
  if (!topic) return;
  const { url, key } = getPublicSupabaseConfig();
  try {
    await fetch(`${url}/realtime/v1/api/broadcast`, {
      method: "POST",
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        messages: [{ topic, event, payload, private: false }],
      }),
      signal: AbortSignal.timeout(3000),
    });
  } catch {
    // Realtime é aceleração; o polling do cliente cobre a falha.
  }
}

// Catálogo da fazendinha com as rifas próprias (mp_raffles) injetadas.
export async function getFazendinhaCatalog() {
  const data = (await getCatalog("lotteries_fazendinha")) || { days: [] };
  const shifted = shiftDateKeys(data, todayStr());
  const today = todayStr();
  // só a data de hoje em diante: o jogador não precisa escolher data
  if (Array.isArray(shifted.days)) {
    shifted.days = shifted.days.filter((d) => String(d.date || "").slice(0, 10) >= today);
  }
  try {
    const active = await callRpc("mp_rpc_raffles_active");
    if (Array.isArray(active) && active.length) {
      const days = Array.isArray(shifted.days) ? shifted.days : (shifted.days = []);
      const tpl = days.find((d) => d.raffles?.length)?.raffles?.[0] || {};
      const byDay = new Map();
      for (const r of active) {
        const total = Math.max(1, Number(r.totalNumbers || 100));
        const digits = String(total - 1).length;
        const drawAt = r.drawAt ? new Date(r.drawAt) : null;
        const drawLabel = drawAt
          ? "Sorteio " +
            drawAt.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", timeZone: "America/Sao_Paulo" }) +
            " às " +
            drawAt.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" })
          : "Sorteio em breve";
        // cada rifa aparece no dia do seu sorteio (o admin escolhe a data ao cadastrar)
        const dayKey = drawAt ? new Date(drawAt.getTime() - 3 * 3600 * 1000).toISOString().slice(0, 10) : today;
        if (!byDay.has(dayKey)) byDay.set(dayKey, []);
        // tipo do número: o escolhido no admin ou deduzido da quantidade (100 = dezena)
        const grouping =
          String(r.metadata?.grouping || "").trim() ||
          (digits === 2 ? "Dezena" : digits === 3 ? "Centena" : digits === 4 ? "Milhar" : total <= 25 ? "Grupo" : "Número");
        byDay.get(dayKey).push({
          raffleId: r.id,
          prizeDescription: r.prizeDescription || "Rifa Banca Diamante",
          extractionId: tpl.extractionId ?? 52,
          extractionDescription: drawLabel,
          price: Number(r.priceCents || 0) / 100,
          gameId: 1920,
          gameName: r.title,
          groupingName: grouping,
          slotLength: digits,
          slotMin: 1,
          slotMax: 1,
          blockDateTime: r.drawAt || new Date(Date.now() + 86400_000).toISOString(),
          isGroup: false,
          soldPercentage: Math.min(100, (Number(r.sold || 0) / total) * 100),
          initialNumber: 0,
          finalNumber: total - 1,
        });
      }
      // o seletor de datas mostra exatamente os dias das rifas criadas pelo admin
      if (byDay.size) {
        shifted.days = [...byDay.entries()]
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([date, raffles]) => ({ date, isFederal: false, raffles }));
      }
    }
  } catch {
    // mantém o catálogo estático
  }
  return shifted;
}

export async function getWithdrawPageData(token) {
  const sess = token ? await callRpc("mp_rpc_session_user", { p_token: token }) : { ok: false };
  if (!sess?.ok) return null;
  const w = sess.wallet || {};
  const hist = await callRpc("mp_rpc_wallet_withdraw_history", { p_token: token });
  const reais = Number(w.balanceCents || 0) / 100;
  const bonusReais = Number(w.bonusCents || 0) / 100;
  return {
    walletBalance: {
      success: true,
      message: "Saldo carregado com sucesso",
      data: {
        totalValue: reais,
        totalBonus: bonusReais,
        availableForWithdraw: reais,
        cash: reais,
        bonuses: { LOT: null, CAS: null, ESP: null, JB: null, FZ: null, LT: null, JBI: null },
      },
    },
    withdrawHistory: {
      success: true,
      message: "Histórico carregado com sucesso",
      withdrawRequests: mapWithdrawHistory(hist?.withdrawRequests),
    },
  };
}

async function sendPushTo(items, payload) {
  if (!Array.isArray(items) || !items.length) return { sent: 0, failed: 0 };
  const webpush = getWebPush();
  const body = JSON.stringify(payload);
  const results = await Promise.allSettled(
    items.map((s) =>
      webpush.sendNotification(
        { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
        body,
        { TTL: 3600 }
      )
    )
  );
  let sent = 0;
  let failed = 0;
  for (const r of results) {
    if (r.status === "fulfilled") sent++;
    else failed++;
  }
  return { sent, failed };
}

export async function runPopularSettlement({ apply = false, date = null } = {}) {
  const SETTLE_SECRET = process.env.SETTLE_SECRET || "c273020f5d3e9288bd24309c0fefedc29ce7343da65c498d";
  const todayBr = new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10);
  const day = date || todayBr;

  const games = {};
  const overrides = await getBichoOverrides();
  for (const g of mergePayouts(getCatalogSeed()?.lotteries_popular?.games || [], overrides)) {
    games[Number(g.gameId)] = g;
  }

  // resultados por banca (cada extração do bilhete liquida contra a sua)
  const drawCache = new Map();
  async function drawsFor(key, dateStr) {
    const cacheKey = `${key}:${dateStr || ""}`;
    if (drawCache.has(cacheKey)) return drawCache.get(cacheKey);
    let value = [];
    if (key === "federal") {
      const fed = await getFederal().catch(() => null);
      if (fed && String(fed.iso || "").slice(0, 10) === dateStr) {
        value = [{
          type: "popular",
          timestamp: fed.iso,
          extractionName: "FEDERAL",
          extractionTime: fed.iso,
          extractionCategory: "FEDERAL",
          raffleId: fed.numero,
          drawResults: fed.drawResults,
        }];
      }
    } else if (dateStr && dateStr < todayBr) {
      const diff = Math.max(1, Math.round((Date.parse(todayBr + "T12:00:00Z") - Date.parse(dateStr + "T12:00:00Z")) / 86400000) + 1);
      value = await getBancaHistory(key, Math.min(15, diff)).catch(() => []);
    } else {
      value = await getBancaDraws(key).catch(() => []);
    }
    drawCache.set(cacheKey, value);
    return value;
  }

  const candidates = await callRpc("mp_rpc_settle_candidates", { p_secret: SETTLE_SECRET, p_date: day });
  if (!candidates?.ok) throw new Error("Falha ao listar bilhetes abertos");

  const results = [];
  for (const t of candidates.items || []) {
    let draw = null;
    let extraction = null;
    for (const e of t.payload?.extractions || []) {
      // ainda não chegou a hora do sorteio (+10min de publicação): não busca à toa
      const hm = /(\d{2}):(\d{2})/.exec(String(e?.description || e?.title || ""));
      const exDate = e?.date ? String(e.date).slice(0, 10) : null;
      if (hm && exDate) {
        const quando = new Date(`${exDate}T${hm[1]}:${hm[2]}:00-03:00`).getTime();
        if (!Number.isNaN(quando) && Date.now() < quando + 10 * 60 * 1000) continue;
      }
      const hit = matchExtraction(e, await drawsFor(bancaKeyForExtraction(e), exDate));
      if (hit) {
        draw = hit;
        extraction = e;
        break;
      }
    }
    if (!draw) {
      results.push({ ticketId: t.id, ticketNumber: t.ticketNumber, skipped: true, reason: "sem extração correspondente ainda", prizeCents: 0 });
      continue;
    }
    const { prizeCents, details } = settleTicket({ payload: t.payload, prizes: drawToPrizes(draw), games });
    let applied = null;
    if (apply) {
      applied = await callRpc("mp_rpc_settle_apply", {
        p_secret: SETTLE_SECRET,
        p_ticket_id: t.id,
        p_extraction_time: draw.extractionTime,
        p_prize_cents: prizeCents,
        p_details: { details, prizes: drawToPrizes(draw) },
      });
      if (applied?.ok && applied.status === "won" && prizeCents > 0 && !applied.already) {
        try {
          const targets = await callRpc("mp_rpc_push_user_targets", { p_secret: SETTLE_SECRET, p_user_id: t.userId });
          if (targets?.ok && targets.items?.length) {
            const reais = (prizeCents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
            await sendPushTo(targets.items.slice(0, 20), {
              title: "🎉 Você ganhou no Jogo do Bicho!",
              body: `Prêmio de ${reais} no bilhete ${t.ticketNumber}.`,
              url: "/apostas",
            });
          }
        } catch {
          // o prêmio já foi creditado; o push é aviso extra
        }
      }
    }
    results.push({
      ticketId: t.id,
      ticketNumber: t.ticketNumber,
      extraction: extraction?.description || null,
      draw: draw.extractionName,
      extractionTime: draw.extractionTime,
      prizeCents,
      applied,
    });
  }
  const totalDraws = [...drawCache.values()].reduce((n, v) => n + (v?.length || 0), 0);
  return { ok: true, date: day, draws: totalDraws, settled: results.length, results };
}

async function getCatalog(key) {  const now = Date.now();
  const cached = catalogMemCache.get(key);
  if (cached && now - cached.ts < CATALOG_TTL_MS) {
    return cached.data;
  }
  const { url, key: apiKey } = getSupabaseConfig();
  try {
    const res = await fetch(
      `${url}/rest/v1/mp_catalog?key=eq.${encodeURIComponent(key)}&select=data`,
      {
        headers: {
          apikey: apiKey,
          Authorization: `Bearer ${apiKey}`,
        },
        signal: AbortSignal.timeout(4000),
      }
    );
    if (res.ok) {
      const rows = await res.json();
      if (Array.isArray(rows) && rows[0]?.data !== undefined) {
        catalogMemCache.set(key, { ts: now, data: rows[0].data });
        return rows[0].data;
      }
    }
  } catch {
    // Fall back to local catalog seed
  }
  const seed = getCatalogSeed();
  return seed[key] ?? null;
}

function moneyObj(cents) {
  const val = Number(cents || 0);
  return {
    value: val,
    config: {},
    __serializable__: { obj: "Money", args: [val, {}] },
  };
}

function parseCentsValue(val) {
  if (typeof val === "number" && Number.isFinite(val)) {
    return Number.isInteger(val) ? val : Math.round(val * 100);
  }
  if (typeof val === "string") {
    const trimmed = val.trim();
    if (/^\d+$/.test(trimmed)) return Number(trimmed);
    const num = Number(trimmed.replace(",", "."));
    if (Number.isFinite(num)) return Math.round(num * 100);
  }
  if (val && typeof val === "object") {
    if (typeof val.value === "number") return Math.round(val.value);
    if (Array.isArray(val.args) && typeof val.args[0] === "number") {
      return Math.round(val.args[0]);
    }
  }
  return 0;
}

function todayStr() {
  // data de Brasília (UTC-3), não a data UTC
  return new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10);
}

// Data do sorteio do bilhete no fuso de Brasília (o banco grava o dia UTC).
function raffleDateFor(t) {
  const created = t?.createdAt ? new Date(t.createdAt) : null;
  const brt = created && !Number.isNaN(created.getTime())
    ? new Date(created.getTime() - 3 * 3600 * 1000).toISOString().slice(0, 10)
    : null;
  const dia = brt || (t?.gameDate ? String(t.gameDate).slice(0, 10) : null);
  return dia ? `${dia}T12:00:00.000Z` : t?.createdAt || null;
}

// Rótulos de exibição das modalidades (o valor interno continua 'popular').
const DISPLAY_MODALITY = { popular: "Jogo do Bicho", fazendinha: "Rifas", concurso: "Lotéricos", casino: "Cassino" };
function displayModality(v) {
  return DISPLAY_MODALITY[String(v || "").toLowerCase()] || v;
}

// Data/hora do sorteio de acordo com a extração que o jogador escolheu.
function drawAtFor(t) {
  const ex = (Array.isArray(t?.payload?.extractions) ? t.payload.extractions : [])[0];
  const dia = ex?.date ? String(ex.date).slice(0, 10) : ex?.iso ? String(ex.iso).slice(0, 10) : null;
  const hm = /(\d{2}):(\d{2})/.exec(String(ex?.description || ex?.title || ""));
  if (dia && hm) {
    const d = new Date(`${dia}T${hm[1]}:${hm[2]}:00-03:00`);
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }
  return raffleDateFor(t);
}

// ---- Rifas: resolve título/prêmio/data/status conforme a rifa do bilhete ----
function seedRaffleByGameId(gameId) {
  const days = getCatalogSeed()?.lotteries_fazendinha?.days || [];
  for (const d of days) {
    for (const r of d.raffles || []) {
      if (String(r.gameId) === String(gameId)) return r;
    }
  }
  return null;
}

function parsePrizeCentsFromDesc(desc) {
  const vals = [...String(desc || "").matchAll(/R\$\s*([\d.]+(?:,\d{2})?)/g)].map((m) => m[1]);
  if (!vals.length) return 0;
  const n = Number(vals[vals.length - 1].replace(/\./g, "").replace(",", "."));
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
}

function ticketNumbersOf(payload) {
  if (Array.isArray(payload?.numbers)) return payload.numbers.map(String);
  return (Array.isArray(payload?.bets) ? payload.bets : []).flatMap((b) =>
    Array.isArray(b.numbers) ? b.numbers.map(String) : []
  );
}

// Casa: mp_raffles via RPC pública. Catálogo antigo: item do seed pelo gameId.
async function resolveRaffleInfo(t, cache) {
  const payload = t?.payload || {};
  const rid = payload.raffleId || payload.rifaId;
  if (rid) {
    const key = String(rid);
    if (cache?.has(key)) return cache.get(key);
    let info = null;
    try {
      const rp = await callRpc("mp_rpc_raffle_public", { p_raffle_id: Number(rid) });
      if (rp?.ok) {
        info = {
          source: "house",
          id: Number(rid),
          title: rp.title,
          prizeDescription: rp.prizeDescription,
          prizeCents: Number(rp.prizeCents || 0) || parsePrizeCentsFromDesc(rp.prizeDescription),
          drawAt: rp.drawAt || null,
          status: rp.status || null,
          winnerNumber: rp.winnerNumber != null ? rp.winnerNumber : null,
        };
      }
    } catch {
      // sem os dados da rifa o comprovante continua válido
    }
    cache?.set(key, info);
    if (info) return info;
  }
  const bet0 = (Array.isArray(payload.bets) ? payload.bets : [{}])[0] || {};
  const seed = seedRaffleByGameId(bet0.gameType ?? bet0.gameId ?? payload.gameId);
  if (!seed) return null;
  return {
    source: "seed",
    id: seed.raffleId ?? null,
    title: seed.gameName || null,
    prizeDescription: seed.prizeDescription || null,
    prizeCents: parsePrizeCentsFromDesc(seed.prizeDescription),
    drawAt: seed.blockDateTime || null,
    status: null,
    winnerNumber: null,
    grouping: seed.groupingName || null,
  };
}

// Cruza o status do bilhete com o sorteio da rifa (casa: número sorteado pelo
// admin; catálogo antigo: resultado da extração do bicho).
async function crossRaffleStatus(t, info) {
  const status = String(t.status || "open").toLowerCase();
  const prizeDb = Number(t.prizeCents ?? t.prize ?? 0);
  if (!info || status !== "open") return { status, prizeCents: prizeDb, winnerNumber: null };
  const nums = ticketNumbersOf(t.payload || {});
  if (info.source === "house") {
    if (info.status === "drawn" && info.winnerNumber != null) {
      const won = nums.some((n) => Number(n) === Number(info.winnerNumber));
      return { status: won ? "won" : "lost", prizeCents: won ? info.prizeCents : 0, winnerNumber: info.winnerNumber };
    }
    if (info.status === "cancelled") return { status: "cancelled", prizeCents: 0, winnerNumber: null };
    return { status, prizeCents: prizeDb, winnerNumber: null };
  }
  // catálogo antigo: sorteio é a extração do bicho indicada no bilhete
  const ex = (Array.isArray(t.payload?.extractions) ? t.payload.extractions : [])[0];
  if (!ex) return { status, prizeCents: prizeDb, winnerNumber: null };
  const hm = /(\d{2}):(\d{2})/.exec(String(ex.description || ex.title || ""));
  const exDate = ex.date ? String(ex.date).slice(0, 10) : null;
  if (!hm || !exDate) return { status, prizeCents: prizeDb, winnerNumber: null };
  const quando = new Date(`${exDate}T${hm[1]}:${hm[2]}:00-03:00`).getTime();
  if (Number.isNaN(quando) || Date.now() < quando + 45 * 60 * 1000) return { status, prizeCents: prizeDb, winnerNumber: null };
  try {
    const banca = bancaKeyForExtraction(ex);
    const hoje = new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10);
    let draws = [];
    if (banca === "federal") {
      const fed = await getFederal().catch(() => null);
      if (fed && String(fed.iso || "").slice(0, 10) === exDate) {
        draws = [{ extractionTime: fed.iso, drawResults: fed.drawResults }];
      }
    } else if (exDate < hoje) {
      const diff = Math.min(15, Math.max(1, Math.round((Date.parse(hoje + "T12:00:00Z") - Date.parse(exDate + "T12:00:00Z")) / 86400000) + 1));
      draws = await getBancaHistory(banca, diff).catch(() => []);
    } else {
      draws = await getBancaDraws(banca).catch(() => []);
    }
    const draw = matchExtraction(ex, draws);
    const first = draw?.drawResults?.[0];
    if (!first) return { status, prizeCents: prizeDb, winnerNumber: null };
    const grouping = String(info.grouping || "").toLowerCase();
    let winning;
    if (grouping.includes("grupo")) winning = String(first.groupNumber || "").padStart(2, "0");
    else if (grouping.includes("milhar")) winning = String(first.resultNumber || "").replace(/\D/g, "").padStart(4, "0");
    else if (grouping.includes("centena")) winning = String(first.resultNumber || "").replace(/\D/g, "").slice(-3).padStart(3, "0");
    else winning = String(first.resultNumber || "").replace(/\D/g, "").slice(-2).padStart(2, "0");
    const won = nums.some((n) => String(n).replace(/\D/g, "").padStart(winning.length, "0") === winning);
    return { status: won ? "won" : "lost", prizeCents: won ? info.prizeCents : 0, winnerNumber: winning };
  } catch {
    return { status, prizeCents: prizeDb, winnerNumber: null };
  }
}

function shiftDateKeys(obj, targetDate) {
  if (!obj || typeof obj !== "object") return obj;
  const json = JSON.stringify(obj).replace(/2026-12-04/g, targetDate);
  return JSON.parse(json);
}

function adminCookieHeaders(token) {
  if (!token) {
    return ["mp_admin=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax"];
  }
  const maxAge = 60 * 60 * 24 * 7;
  return [`mp_admin=${encodeURIComponent(token)}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Lax`];
}

function sessionCookieHeaders(token) {
  if (!token) {
    return [
      "mp_session=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax",
      "clone_authed=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax",
    ];
  }
  const maxAge = 60 * 60 * 24 * 30;
  return [
    `mp_session=${encodeURIComponent(token)}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Lax`,
    `clone_authed=1; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Lax`,
  ];
}

export async function handleSupabaseApi({ method, apiSubpath, queryParams, headers, bodyObj }) {
  const cookies = parseCookies(headers.cookie || "");
  const token = cookies.mp_session || "";
  const body = bodyObj && typeof bodyObj === "object" ? bodyObj : {};

  // ---- Health & Static/Public App Routes ----
  if (apiSubpath === "/healthcheck") {
    return { status: 200, body: { ok: true, mode: "supabase" } };
  }

  // ---- Proxy de imagens dos provedores de jogo (evita bloqueio de hotlink) ----
  if (apiSubpath === "/media") {
    let target;
    try {
      target = new URL(String(queryParams.get("u") || ""));
    } catch {
      return { status: 400, body: { ok: false, message: "URL inválida" } };
    }
    if (target.protocol !== "https:") return { status: 400, body: { ok: false, message: "Somente HTTPS" } };
    const MEDIA_HOSTS = new Set([
      // produção
      "syssoft1.sfo3.digitaloceanspaces.com",
      "app-e.insvr.com",
      "cdn.launchdigi-z387t73p-alt67.click",
      "cdn.launchdigi-z387t73p-alt66.click",
      "mgportal.ag",
      "assets.slotslaunch.com",
      "ufdgh.intplaynet.com",
      "drive.google.com",
      "lh3.googleusercontent.com",
      // homologação / legado
      "tttuat.apihub55.com",
      "common-static.ppgames.net",
      "rl-cdn.launchdigi.stg-digi.com",
      "app-test.insvr.com",
      "sandbox.mgportal.ag",
      "image.boxnary.com",
      "assetspnext.sitecontents.net",
    ]);
    if (!MEDIA_HOSTS.has(target.hostname)) {
      return { status: 403, body: { ok: false, message: "Host não permitido" } };
    }
    try {
      const upstream = await fetch(target, {
        headers: { "User-Agent": "Mozilla/5.0", Accept: "image/*" },
        redirect: "follow",
        signal: AbortSignal.timeout(12_000),
      });
      const contentType = String(upstream.headers.get("content-type") || "");
      if (!upstream.ok || !contentType.startsWith("image/")) {
        return { status: 502, body: { ok: false, message: `Imagem indisponível (${upstream.status})` } };
      }
      const rawBody = Buffer.from(await upstream.arrayBuffer());
      if (rawBody.length > 6 * 1024 * 1024) {
        return { status: 413, body: { ok: false, message: "Imagem muito grande" } };
      }
      return { status: 200, rawBody, contentType };
    } catch (err) {
      return { status: 502, body: { ok: false, message: err?.message || "Falha ao buscar imagem" } };
    }
  }

  // ---- Cron: liquidação das apostas populares contra o resultado do bicho ----
  if (apiSubpath === "/cron/settle-popular") {
    const secret = process.env.CRON_SECRET || "";
    const auth = String(headers.authorization || "");
    const isCron = headers["x-vercel-cron"] === "1" || (secret && auth === `Bearer ${secret}`);
    if (!isCron) return { status: 403, body: { ok: false, message: "Forbidden" } };
    try {
      const r = await runPopularSettlement({ apply: true });
      return { status: 200, body: r };
    } catch (err) {
      return { status: 500, body: { ok: false, message: err?.message || String(err) } };
    }
  }

  // ---- Cron: reconcilia saques pendentes com a Zetta (PIX enviado mas não confirmado) ----
  if (apiSubpath === "/cron/reconcile-withdrawals") {
    const secret = process.env.CRON_SECRET || "";
    const auth = String(headers.authorization || "");
    const ua = String(headers["user-agent"] || "");
    const isCron = headers["x-vercel-cron"] === "1" || /vercel-cron/i.test(ua) || (secret && auth === `Bearer ${secret}`);
    if (!isCron) return { status: 403, body: { ok: false, message: "Forbidden" } };
    if (!isZettamxConfigured()) return { status: 200, body: { ok: true, skipped: "sem zetta" } };
    const adminToken = await systemAdminToken();
    if (!adminToken) return { status: 200, body: { ok: false, message: "sem admin" } };
    const list = await callRpc("mp_rpc_admin_withdrawals", { p_token: adminToken, p_status: "pending" });
    const pendentes = (list?.items || []).slice(0, 50);
    const audit = await callRpc("mp_rpc_admin_audit_list", { p_token: adminToken, p_limit: 200, p_offset: 0 });
    const auditoria = audit?.items || [];
    const resultados = [];
    const jaAvisado = new Set(
      auditoria
        .filter((a) => String(a.action) === "withdraw.payout_failed" && a.details?.transactionId)
        .map((a) => `${a.target_id}:${a.details.transactionId}`)
    );
    // todas as tentativas de PIX por saque (um saque pode ter várias)
    const tentativasPorSaque = new Map();
    for (const a of auditoria) {
      if (!/^withdraw\.payout/.test(String(a.action)) || !a.details?.transactionId) continue;
      const k = String(a.target_id);
      if (!tentativasPorSaque.has(k)) tentativasPorSaque.set(k, new Set());
      tentativasPorSaque.get(k).add(String(a.details.transactionId));
    }
    for (const wd of pendentes) {
      const tentativas = [...(tentativasPorSaque.get(String(wd.id)) || [])];
      if (!tentativas.length) continue;
      try {
        let pago = null;
        let emAndamento = null;
        let falha = null;
        for (const transactionId of tentativas) {
          const conf = await getZettamxClient().getCashout(transactionId);
          const d = conf?.data || conf || {};
          const st = String(d.status || "").toUpperCase();
          if (st === "DONE") {
            pago = { transactionId, d, st };
            break;
          }
          if (d.rejectReasonJson && String(d.rejectReasonJson) !== "null") {
            falha = falha || { transactionId, d, st };
          } else {
            emAndamento = emAndamento || { transactionId, d, st };
          }
        }
        if (pago) {
          const r = await callRpc("mp_rpc_admin_withdraw_decision", { p_token: adminToken, p_withdraw_id: Number(wd.id), p_decision: "approve" });
          await callRpc("mp_rpc_admin_audit_add", {
            p_token: adminToken,
            p_action: "withdraw.payout_reconciled",
            p_target_type: "withdrawal",
            p_target_id: String(wd.id),
            p_details: { provider: "zettamx", txId: pago.d.txId || null, transactionId: pago.transactionId, status: pago.st, endToEndId: pago.d.endToEndId || null, cron: true },
          }).catch(() => {});
          resultados.push({ id: wd.id, status: r?.ok ? "pago" : "falha ao marcar pago" });
        } else if (emAndamento) {
          resultados.push({ id: wd.id, status: emAndamento.st || "sem status" });
        } else if (falha) {
          // PIX recusado pela Zetta: registra o motivo uma única vez e mantém o saque pendente
          const motivo = falha.d.rejectReasonJson?.reason || String(falha.d.rejectReasonJson);
          const chave = `${wd.id}:${falha.transactionId}`;
          if (!jaAvisado.has(chave)) {
            await callRpc("mp_rpc_admin_audit_add", {
              p_token: adminToken,
              p_action: "withdraw.payout_failed",
              p_target_type: "withdrawal",
              p_target_id: String(wd.id),
              p_details: { provider: "zettamx", txId: falha.d.txId || null, transactionId: falha.transactionId, status: falha.st, motivo, cron: true },
            }).catch(() => {});
            jaAvisado.add(chave);
          }
          resultados.push({ id: wd.id, status: falha.st, motivo });
        }
      } catch (err) {
        resultados.push({ id: wd.id, erro: String(err?.message || err) });
      }
    }
    return { status: 200, body: { ok: true, pendentes: pendentes.length, resultados } };
  }

  // ---- Zetta Mx webhook (server-to-server, no user session) ----
  // Recebe os eventos de entrada/saída e registra para a integração.
  if (apiSubpath === "/webhooks/zettamx" || apiSubpath === "/webhooks/zettamx/pix") {
    if (method !== "POST") return { status: 200, body: { ok: true } };
    const header = (name) => {
      const k = Object.keys(headers || {}).find((h) => h.toLowerCase() === name);
      return k ? String(headers[k]) : "";
    };
    const expected = process.env.ZETTA_WEBHOOK_SECRET || "";
    const received = header("x-webhook-secret") || String(queryParams.get("secret") || "");
    const authed = !expected || verifyWebhookSecret(received, expected);
    try {
      const safeHeaders = {};
      for (const [k, v] of Object.entries(headers || {})) {
        if (/^(cookie|authorization)$/i.test(k)) continue;
        safeHeaders[k] = String(v).slice(0, 500);
      }
      await callRpc("mp_rpc_webhook_event", {
        p_provider: "zettamx",
        p_headers: safeHeaders,
        p_payload: body && typeof body === "object" ? body : { raw: String(body ?? "") },
      });
    } catch {
      // nunca derruba o provedor: respondemos 200 mesmo sem registrar
    }
    if (!authed) return { status: 401, body: { ok: false } };
    const evt = body && typeof body === "object" ? body : {};
    const tipo = String(evt.event || evt.type || "").toUpperCase();
    const d = evt.data || {};
    // PIX recebido: confirma apenas depósito criado por nós com esse txId.
    if (tipo === "PIX_IN" && String(d.status || "").toUpperCase() === "PAID" && d.txId) {
      const paid = Number(d.amountPaid ?? d.amount ?? 0);
      const conf = await callRpc("mp_rpc_confirm_deposit_by_txid", {
        p_txid: String(d.txId),
        p_paid_cents: Number.isFinite(paid) && paid > 0 ? Math.round(paid) : null,
      }).catch(() => null);
      if (conf?.ok && conf.depositId && !conf.already) {
        await callRpc("mp_rpc_apply_deposit_promotion", { p_deposit_id: conf.depositId }).catch(() => {});
      }
    }
    return { status: 200, body: { ok: true } };
  }

  // ---- Admin ----
  if (apiSubpath === "/gateway/admin/login" && method === "POST") {
    const r = await callRpc("mp_rpc_admin_login", {
      p_email: String(body.email || ""),
      p_password: String(body.password || ""),
    });
    if (!r?.ok) {
      return { status: 401, body: { success: false, message: r?.message || "Credenciais inválidas" } };
    }
    const two = await callRpc("mp_rpc_admin_totp", { p_token: r.token, p_action: "get" });
    if (two?.ok && two.enabled && two.secret && !verifyTotp(two.secret, body.code)) {
      await callRpc("mp_rpc_admin_logout", { p_token: r.token }).catch(() => {});
      return {
        status: 401,
        body: {
          success: false,
          requires2fa: true,
          message: body.code ? "Código 2FA inválido" : "Informe o código do autenticador",
        },
      };
    }
    return {
      status: 200,
      setCookies: adminCookieHeaders(r.token),
      body: { ok: true, email: r.email, role: r.role, realtime: adminRealtimeConfig() },
    };
  }

  if (apiSubpath.startsWith("/gateway/admin/")) {
    const adminToken = cookies.mp_admin || "";
    if (!adminToken) {
      return { status: 401, body: { ok: false, status: 401, message: "Não autenticado" } };
    }
    if (apiSubpath === "/gateway/admin/logout" && method === "POST") {
      await callRpc("mp_rpc_admin_logout", { p_token: adminToken });
      return { status: 200, setCookies: adminCookieHeaders(""), body: { ok: true } };
    }
    if (apiSubpath === "/gateway/admin/session") {
      const r = await callRpc("mp_rpc_admin_session", { p_token: adminToken });
      return {
        status: r?.ok ? 200 : 401,
        body: r?.ok ? { ...r, realtime: adminRealtimeConfig() } : r || { ok: false },
      };
    }
    if (apiSubpath === "/gateway/admin/stats") {
      const r = await callRpc("mp_rpc_admin_stats", { p_token: adminToken });
      return { status: r?.ok ? 200 : 401, body: r || { ok: false } };
    }
    if (apiSubpath === "/gateway/admin/users") {
      const r = await callRpc("mp_rpc_admin_users", {
        p_token: adminToken,
        p_search: queryParams.get("search") || "",
        p_limit: Number(queryParams.get("limit") || 50),
        p_offset: Number(queryParams.get("offset") || 0),
      });
      return { status: r?.ok ? 200 : 401, body: r || { ok: false } };
    }
    if (apiSubpath === "/gateway/admin/user") {
      const r = await callRpc("mp_rpc_admin_user_detail", {
        p_token: adminToken,
        p_user_id: Number(queryParams.get("id") || body.id || 0),
      });
      return { status: r?.ok ? 200 : 401, body: r || { ok: false } };
    }
    if (apiSubpath === "/gateway/admin/deposits" && method !== "POST") {
      const r = await callRpc("mp_rpc_admin_deposits", {
        p_token: adminToken,
        p_status: queryParams.get("status") || "",
      });
      return { status: r?.ok ? 200 : 401, body: r || { ok: false } };
    }
    if (apiSubpath === "/gateway/admin/deposits/confirm" && method === "POST") {
      const r = await callRpc("mp_rpc_admin_confirm_deposit", {
        p_token: adminToken,
        p_deposit_id: String(body.id || body.idDeposito || ""),
      });
      return { status: r?.ok ? 200 : r?.status || 400, body: r || { ok: false } };
    }
    if (apiSubpath === "/gateway/admin/deposits/cancel" && method === "POST") {
      const r = await callRpc("mp_rpc_admin_cancel_deposit", {
        p_token: adminToken,
        p_deposit_id: String(body.id || ""),
      });
      return { status: r?.ok ? 200 : r?.status || 400, body: r || { ok: false } };
    }
    if (apiSubpath === "/gateway/admin/withdrawals" && method !== "POST") {
      const r = await callRpc("mp_rpc_admin_withdrawals", {
        p_token: adminToken,
        p_status: queryParams.get("status") || "",
      });
      if (!r?.ok) return { status: 200, body: r || { ok: false } };
      // anexa a última tentativa de PIX de cada saque (auditoria) para o admin ver o que houve
      try {
        const audit = await callRpc("mp_rpc_admin_audit_list", { p_token: adminToken, p_limit: 200, p_offset: 0 });
        const porSaque = new Map();
        for (const a of audit?.items || []) {
          if (!/^withdraw\.payout/.test(String(a.action))) continue;
          const k = String(a.target_id);
          if (!porSaque.has(k)) porSaque.set(k, a); // lista vem da mais recente
        }
        const items = (r.items || []).map((x) => {
          const a = porSaque.get(String(x.id));
          if (!a) return x;
          let motivo = a.details?.motivo ?? null;
          if (typeof motivo === "string") {
            try {
              const m = JSON.parse(motivo);
              motivo = m?.reason || m?.message || motivo;
            } catch {}
          }
          return { ...x, payoutStatus: a.details?.status ?? null, payoutMotivo: motivo, payoutTxId: a.details?.txId ?? null, payoutAt: a.created_at ?? null };
        });
        return { status: 200, body: { ...r, items } };
      } catch {
        return { status: 200, body: r };
      }
    }
    if (apiSubpath === "/gateway/admin/withdrawals/auto-limit") {
      if (method === "POST") {
        const cents = Number(body.cents);
        if (!Number.isFinite(cents) || cents < 0) {
          return { status: 422, body: { ok: false, message: "Valor inválido" } };
        }
        const r = await callRpc("mp_rpc_admin_settings_update", {
          p_token: adminToken,
          p_key: "auto_withdraw_limit_cents",
          p_value: { cents },
        });
        if (!r?.ok) return { status: r?.status || 400, body: r || { ok: false } };
        settingsValueCache.delete("auto_withdraw_limit_cents");
        return { status: 200, body: { ok: true, cents } };
      }
      return { status: 200, body: { ok: true, cents: await getAutoWithdrawLimitCents() } };
    }
    if (apiSubpath === "/gateway/admin/withdrawals/payout-status") {
      const id = Number(queryParams.get("id") || 0);
      if (!id) return { status: 422, body: { ok: false, message: "id obrigatório" } };
      if (!isZettamxConfigured()) return { status: 503, body: { ok: false, message: "Zetta Mx não configurada" } };
      let wd = null;
      for (const st of ["pending", "paid"]) {
        const list = await callRpc("mp_rpc_admin_withdrawals", { p_token: adminToken, p_status: st });
        wd = (list?.items || []).find((x) => Number(x.id) === id);
        if (wd) break;
      }
      // última tentativa de pagamento registrada na auditoria
      let txId = null;
      let transactionId = null;
      try {
        const audit = await callRpc("mp_rpc_admin_audit_list", { p_token: adminToken, p_limit: 200, p_offset: 0 });
        const hit = (audit?.items || []).find(
          (a) => String(a.target_id) === String(id) && /^withdraw\.payout/.test(String(a.action)) && (a.details?.txId || a.details?.idEnvio)
        );
        if (hit) {
          txId = String(hit.details.txId || hit.details.idEnvio || "");
          transactionId = hit.details.transactionId || null;
        }
      } catch {
        // segue sem o histórico
      }
      let status = null;
      let endToEndId = null;
      try {
        if (transactionId) {
          const conf = await getZettamxClient().getCashout(transactionId);
          const d = conf?.data || conf || {};
          status = d.status || null;
          endToEndId = d.endToEndId || null;
        }
      } catch (err) {
        status = `ERRO_${err?.status || ""}`;
      }
      let balanceCents = null;
      try {
        const bal = await getZettamxClient().getBalance();
        const d = bal?.data || bal || {};
        if (Number.isFinite(Number(d.availableBalance))) balanceCents = Number(d.availableBalance);
      } catch {
        balanceCents = null;
      }
      await callRpc("mp_rpc_admin_audit_add", {
        p_token: adminToken,
        p_action: "withdraw.payout_check",
        p_target_type: "withdrawal",
        p_target_id: String(id),
        p_details: { provider: "zettamx", txId, transactionId, status, endToEndId, withdrawStatus: wd?.status || null, balanceCents },
      }).catch(() => {});
      const confirmedOk = String(status || "").toUpperCase() === "DONE";
      const paid = wd && String(wd.status).toLowerCase() === "paid";
      let warning = null;
      if (paid && !confirmedOk) {
        warning = "Saque marcado como pago, mas o PIX não foi confirmado pela Zetta. Reconcilie manualmente.";
      } else if (!paid && confirmedOk) {
        warning = "O PIX foi confirmado pela Zetta, mas o saque não está marcado como pago. Aprove no painel.";
      }
      return {
        status: 200,
        body: {
          ok: true,
          id,
          idEnvio: txId,
          transactionId,
          withdrawalStatus: wd?.status || null,
          amountCents: wd?.amountCents ?? null,
          pixStatus: status,
          endToEndId,
          confirmed: confirmedOk,
          balanceCents,
          warning,
        },
      };
    }
    if (apiSubpath === "/gateway/admin/withdrawals/decision" && method === "POST") {
      const withdrawId = Number(body.id || 0);
      const decision = String(body.decision || "");

      // Ao aprovar, envia o PIX pelo provedor antes de marcar como pago.
      // Só marca como pago se o provedor confirmar; em falha o saque continua pendente.
      const usaZetta = isZettamxConfigured();
      if (decision === "approve" && !body.manual && !usaZetta) {
        return {
          status: 503,
          body: { ok: false, message: "Nenhum provedor PIX configurado: não é possível pagar o saque automaticamente." },
        };
      }
      if (decision === "approve" && !body.manual && usaZetta) {
        const list = await callRpc("mp_rpc_admin_withdrawals", { p_token: adminToken, p_status: "pending" });
        const wd = (list?.items || []).find((x) => Number(x.id) === withdrawId);
        if (!wd) return { status: 404, body: { ok: false, message: "Saque pendente não encontrado" } };
        if (!String(wd.pixKey || "").trim()) {
          return { status: 422, body: { ok: false, message: "Saque sem chave PIX cadastrada. Recuse e o jogador refaz." } };
        }
        // Reconciliação: se este saque já teve PIX enviado, confirma todas as tentativas antes de enviar outro.
        try {
          const audit = await callRpc("mp_rpc_admin_audit_list", { p_token: adminToken, p_limit: 200, p_offset: 0 });
          const tentativas = [
            ...new Set(
              (audit?.items || [])
                .filter((x) => String(x.target_id) === String(withdrawId) && /^withdraw\.payout/.test(String(x.action)) && x.details?.transactionId)
                .map((x) => String(x.details.transactionId))
            ),
          ];
          let emAndamento = null;
          for (const transactionId of tentativas) {
            const conf = await getZettamxClient().getCashout(transactionId).catch(() => null);
            const dd = conf?.data || conf || {};
            const st = String(dd.status || "").toUpperCase();
            if (st === "DONE") {
              const rr = await callRpc("mp_rpc_admin_withdraw_decision", { p_token: adminToken, p_withdraw_id: withdrawId, p_decision: "approve" });
              await callRpc("mp_rpc_admin_audit_add", {
                p_token: adminToken,
                p_action: "withdraw.payout_reconciled",
                p_target_type: "withdrawal",
                p_target_id: String(withdrawId),
                p_details: { provider: "zettamx", txId: dd.txId || null, transactionId, status: st, endToEndId: dd.endToEndId || null },
              }).catch(() => {});
              return {
                status: 200,
                body: { ...(rr || {}), ok: true, reconciled: true, payout: { idEnvio: dd.txId || null, transactionId, status: st } },
              };
            }
            const rejeitado = dd.rejectReasonJson && String(dd.rejectReasonJson) !== "null";
            if (!rejeitado) emAndamento = emAndamento || { transactionId, st };
          }
          if (emAndamento) {
            return {
              status: 409,
              body: {
                ok: false,
                pending: true,
                transactionId: emAndamento.transactionId,
                pixStatus: emAndamento.st || null,
                message: `Já existe um PIX em processamento para este saque (${emAndamento.st || "sem status"}). Aguarde a confirmação - NÃO envie outro.`,
              },
            };
          }
        } catch {
          // sem histórico de auditoria segue o fluxo normal
        }
        const txId = zettamxTxId("WD");
        let enviado;
        try {
          enviado = await getZettamxClient().withdrawDirect({
            amountCents: Number(wd.amountCents || 0),
            txId,
            pixKey: normalizePixKey(String(wd.pixKey || ""), wd.pixKeyType || wd.pix_key_type),
          });
        } catch (err) {
          await callRpc("mp_rpc_admin_audit_add", {
            p_token: adminToken,
            p_action: "withdraw.payout_error",
            p_target_type: "withdrawal",
            p_target_id: String(withdrawId),
            p_details: { provider: "zettamx", txId, erro: String(err?.message || err) },
          }).catch(() => {});
          return { status: 502, body: { ok: false, message: `Falha no PIX da Zetta: ${err?.message || err}`, txId } };
        }
        const transactionId = enviado?.data?.transactionId || enviado?.transactionId || null;
        let status = String(enviado?.data?.status || enviado?.status || "");
        for (let i = 0; transactionId && i < 8 && status !== "DONE"; i++) {
          await new Promise((resolve) => setTimeout(resolve, 1500));
          try {
            const conf = await getZettamxClient().getCashout(transactionId);
            status = String(conf?.data?.status || conf?.status || status);
          } catch {
            break;
          }
        }
        if (status !== "DONE") {
          await callRpc("mp_rpc_admin_audit_add", {
            p_token: adminToken,
            p_action: "withdraw.payout_pending",
            p_target_type: "withdrawal",
            p_target_id: String(withdrawId),
            p_details: { provider: "zettamx", txId, transactionId, status },
          }).catch(() => {});
          return {
            status: 409,
            body: {
              ok: false,
              pending: true,
              txId,
              transactionId,
              pixStatus: status || null,
              message: `A Zetta não confirmou o PIX (${status || "sem status"}). O saque NÃO foi marcado como pago - confira antes de tentar de novo.`,
            },
          };
        }
        const r = await callRpc("mp_rpc_admin_withdraw_decision", {
          p_token: adminToken,
          p_withdraw_id: withdrawId,
          p_decision: "approve",
        });
        const payoutInfo = { idEnvio: txId, transactionId, endToEndId: null, status };
        await callRpc("mp_rpc_admin_audit_add", {
          p_token: adminToken,
          p_action: r?.ok ? "withdraw.payout" : "withdraw.payout_unmarked",
          p_target_type: "withdrawal",
          p_target_id: String(withdrawId),
          p_details: { ...payoutInfo, provider: "zettamx", amountCents: wd.amountCents, pixKey: wd.pixKey, erro: r?.ok ? null : r?.message || null },
        }).catch(() => {});
        if (!r?.ok) {
          return {
            status: r?.status || 500,
            body: {
              ...(r || {}),
              ok: false,
              message: r?.message || "PIX enviado, mas falhou ao marcar o saque como pago. Verifique no banco.",
              payout: payoutInfo,
            },
          };
        }
        return { status: 200, body: { ...r, payout: payoutInfo } };
      }

      const r = await callRpc("mp_rpc_admin_withdraw_decision", {
        p_token: adminToken,
        p_withdraw_id: withdrawId,
        p_decision: decision,
      });
      return { status: r?.ok ? 200 : r?.status || 400, body: r || { ok: false } };
    }
    if (apiSubpath === "/gateway/admin/tickets") {
      const r = await callRpc("mp_rpc_admin_tickets", { p_token: adminToken });
      return { status: r?.ok ? 200 : 401, body: r || { ok: false } };
    }
    if (apiSubpath === "/gateway/admin/transactions") {
      const r = await callRpc("mp_rpc_admin_transactions", { p_token: adminToken });
      return { status: r?.ok ? 200 : 401, body: r || { ok: false } };
    }
    if (apiSubpath === "/gateway/admin/wallet/adjust" && method === "POST") {
      const r = await callRpc("mp_rpc_admin_adjust_balance", {
        p_token: adminToken,
        p_user_id: Number(body.userId || 0),
        p_amount_cents: Number(body.amountCents || 0),
        p_reason: String(body.reason || ""),
      });
      return { status: r?.ok ? 200 : r?.status || 400, body: r || { ok: false } };
    }
    if (apiSubpath === "/gateway/admin/wallet/bet-limit") {
      const userId = Number((method === "POST" ? body.userId : queryParams.get("id")) || 0);
      if (!userId) return { status: 422, body: { ok: false, message: "userId obrigatório" } };
      const map = (await getSettingValue("bet_limits", { token: adminToken, force: true })) || {};
      if (method === "POST") {
        const raw = body.cents;
        const cents = raw == null || raw === "" ? null : Number(raw);
        if (cents != null && (!Number.isFinite(cents) || cents < 0)) {
          return { status: 422, body: { ok: false, message: "Valor inválido" } };
        }
        const next = { ...map };
        if (cents == null || cents === 0) delete next[String(userId)];
        else next[String(userId)] = Math.round(cents);
        const r = await callRpc("mp_rpc_admin_settings_update", { p_token: adminToken, p_key: "bet_limits", p_value: next });
        if (!r?.ok) return { status: r?.status || 400, body: r || { ok: false } };
        settingsValueCache.delete("bet_limits");
        await callRpc("mp_rpc_admin_audit_add", {
          p_token: adminToken,
          p_action: "user.bet_limit",
          p_target_type: "user",
          p_target_id: String(userId),
          p_details: { cents: cents || 0 },
        }).catch(() => {});
        return { status: 200, body: { ok: true, cents: cents || 0 } };
      }
      return { status: 200, body: { ok: true, cents: Number(map[String(userId)] || 0) } };
    }
    if (apiSubpath === "/gateway/admin/push/subscribe" && method === "POST") {
      const keys = body.keys || {};
      const r = await callRpc("mp_rpc_admin_push_subscribe", {
        p_token: adminToken,
        p_endpoint: String(body.endpoint || ""),
        p_p256dh: String(keys.p256dh || ""),
        p_auth: String(keys.auth || ""),
        p_ua: String(headers["user-agent"] || ""),
      });
      return { status: r?.ok ? 200 : r?.status || 400, body: r || { ok: false } };
    }
    if (apiSubpath === "/gateway/admin/push/self") {
      const r = await callRpc("mp_rpc_admin_push_self", { p_token: adminToken });
      return { status: r?.ok ? 200 : 401, body: r || { ok: false } };
    }
    if (apiSubpath === "/gateway/admin/push/history") {
      const r = await callRpc("mp_rpc_admin_push_history", { p_token: adminToken });
      return { status: r?.ok ? 200 : 401, body: r || { ok: false } };
    }
    if (apiSubpath === "/gateway/admin/push/subscriptions") {
      const r = await callRpc("mp_rpc_admin_push_subscriptions", { p_token: adminToken });
      return { status: r?.ok ? 200 : 401, body: r || { ok: false } };
    }
    if (apiSubpath === "/gateway/admin/push/send" && method === "POST") {
      const title = String(body.title || "").trim();
      const message = String(body.body || "").trim();
      const targetUrl = String(body.url || "/").trim() || "/";
      if (!title) return { status: 422, body: { ok: false, message: "Informe o título da notificação" } };
      const subs = await callRpc("mp_rpc_admin_push_subscriptions", { p_token: adminToken });
      if (!subs?.ok) return { status: 401, body: { ok: false } };
      const items = (subs.items || []).slice(0, 500);
      if (!items.length) {
        return { status: 200, body: { ok: true, total: 0, sent: 0, failed: 0, message: "Nenhum dispositivo inscrito" } };
      }
      const webpush = getWebPush();
      const payload = JSON.stringify({ title, body: message, url: targetUrl });
      const results = await Promise.allSettled(
        items.map((sub) =>
          webpush.sendNotification(
            { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
            payload,
            { TTL: 3600 }
          )
        )
      );
      let sent = 0;
      let failed = 0;
      for (let i = 0; i < results.length; i++) {
        if (results[i].status === "fulfilled") {
          sent++;
        } else {
          failed++;
          const code = results[i].reason && results[i].reason.statusCode;
          if (code === 404 || code === 410) {
            await callRpc("mp_rpc_admin_push_remove", { p_token: adminToken, p_id: items[i].id });
          }
        }
      }
      await callRpc("mp_rpc_admin_push_log_add", {
        p_token: adminToken,
        p_title: title,
        p_body: message,
        p_url: targetUrl,
        p_total: items.length,
        p_sent: sent,
        p_failed: failed,
      });
      return { status: 200, body: { ok: true, total: items.length, sent, failed } };
    }
    // ---- Alertas, conciliação do cassino e auditoria ----
    if (apiSubpath === "/gateway/admin/alerts") {
      const r = await callRpc("mp_rpc_admin_alerts", { p_token: adminToken });
      return { status: r?.ok ? 200 : 401, body: r || { ok: false } };
    }
    if (apiSubpath === "/gateway/admin/casino/moves") {
      const r = await callRpc("mp_rpc_admin_casino_moves", {
        p_token: adminToken,
        p_user_id: Number(queryParams.get("userId") || 0) || null,
        p_transaction: Number(queryParams.get("transaction") || 0) || null,
        p_from: queryParams.get("from") || null,
        p_to: queryParams.get("to") || null,
        p_limit: Number(queryParams.get("limit") || 100),
        p_offset: Number(queryParams.get("offset") || 0),
      });
      return { status: r?.ok ? 200 : 401, body: r || { ok: false } };
    }
    if (apiSubpath === "/gateway/admin/audit") {
      const r = await callRpc("mp_rpc_admin_audit_list", {
        p_token: adminToken,
        p_limit: Number(queryParams.get("limit") || 100),
        p_offset: Number(queryParams.get("offset") || 0),
      });
      return { status: r?.ok ? 200 : 401, body: r || { ok: false } };
    }

    // ---- GGR, relatório financeiro e exportação ----
    if (apiSubpath === "/gateway/admin/ggr") {
      const r = await callRpc("mp_rpc_admin_ggr", {
        p_token: adminToken,
        p_from: queryParams.get("from") || null,
        p_to: queryParams.get("to") || null,
      });
      return { status: r?.ok ? 200 : 401, body: r || { ok: false } };
    }
    if (apiSubpath === "/gateway/admin/financial") {
      const r = await callRpc("mp_rpc_admin_financial", {
        p_token: adminToken,
        p_from: queryParams.get("from") || null,
        p_to: queryParams.get("to") || null,
      });
      return { status: r?.ok ? 200 : 401, body: r || { ok: false } };
    }
    if (apiSubpath === "/gateway/admin/export") {
      const type = String(queryParams.get("type") || "financial");
      const from = queryParams.get("from") || null;
      const to = queryParams.get("to") || null;
      const suffix = [from, to].filter(Boolean).join("_");
      let rows = [];
      let cols = [];
      if (type === "moves") {
        const r = await callRpc("mp_rpc_admin_casino_moves", { p_token: adminToken, p_from: from, p_to: to, p_limit: 500 });
        rows = r?.items || [];
        cols = ["created_at", "transaction", "user_id", "user_name", "kind", "transaction_type", "round", "amount_cents", "provider_id", "game_id", "balance_after_cents"];
      } else if (type === "tickets") {
        const r = await callRpc("mp_rpc_admin_tickets", { p_token: adminToken });
        rows = r?.items || [];
        cols = ["id", "ticketNumber", "userId", "userName", "modality", "status", "amountCents", "prizeCents", "createdAt"];
      } else if (type === "daily") {
        const r = await callRpc("mp_rpc_admin_financial", { p_token: adminToken, p_from: from, p_to: to });
        rows = r?.daily || [];
        cols = ["dia", "dep_cents", "wd_cents", "bet_cents", "prize_cents"];
      } else {
        const r = await callRpc("mp_rpc_admin_transactions", { p_token: adminToken });
        rows = r?.items || [];
        cols = ["id", "userId", "userName", "type", "name", "description", "amountCents", "balanceAfterCents", "status", "createdAt"];
      }
      const csv = toCsv(rows, cols);
      return {
        status: 200,
        body: {
          ok: true,
          filename: `${type}${suffix ? `-${suffix}` : ""}.csv`,
          csv,
          rows: rows.length,
        },
      };
    }

    // ---- Jogo do Bicho: liquidação e saúde ----
    if (apiSubpath === "/gateway/admin/bicho/payouts") {
      if (method === "POST") {
        const gameId = Number(body.gameId || 0);
        if (!gameId) return { status: 422, body: { ok: false, message: "gameId obrigatório" } };
        const current = await getBichoOverrides({ token: adminToken, force: true });
        const next = { ...current };
        if (body.reset) {
          delete next[String(gameId)];
        } else {
          next[String(gameId)] = sanitizeOverride(body);
        }
        const r = await callRpc("mp_rpc_admin_settings_update", {
          p_token: adminToken,
          p_key: "bicho_payouts",
          p_value: next,
        });
        if (!r?.ok) return { status: r?.status || 400, body: r || { ok: false } };
        bichoOverridesCache = { ts: 0, data: {} };
        return { status: 200, body: { ok: true, overrides: next } };
      }
      const seed = (await getCatalog("lotteries_popular")) || { games: [] };
      const overrides = await getBichoOverrides({ token: adminToken });
      return {
        status: 200,
        body: { ok: true, games: mergePayouts(seed.games || [], overrides), overrides },
      };
    }
    if (apiSubpath === "/gateway/admin/bicho") {
      const r = await callRpc("mp_rpc_admin_bicho", { p_token: adminToken, p_date: queryParams.get("date") || null });
      return { status: r?.ok ? 200 : 401, body: r || { ok: false } };
    }
    if (apiSubpath === "/gateway/admin/bicho/settle" && method === "POST") {
      const date = String(body.date || "").slice(0, 10) || null;
      const apply = body.apply !== false;
      try {
        const result = await runPopularSettlement({ apply, date });
        await callRpc("mp_rpc_admin_audit_add", {
          p_token: adminToken,
          p_action: apply ? "bicho.settle" : "bicho.simulate",
          p_target_type: "date",
          p_target_id: date,
          p_details: { settled: result.results?.length || 0, date: result.date },
        }).catch(() => {});
        return { status: 200, body: result };
      } catch (err) {
        return { status: 500, body: { ok: false, message: err?.message || String(err) } };
      }
    }

    // ---- Catálogo de jogos ----
    if (apiSubpath === "/gateway/admin/catalog") {
      const search = String(queryParams.get("search") || "").trim().toLowerCase();
      const disabled = await disabledGameIds();
      let games = [];
      let catalogError = null;
      try {
        games = (await listSysGames()) || [];
      } catch (err) {
        catalogError = err?.message || String(err);
      }
      const counts = {};
      for (const g of games) counts[g.provider || "?"] = (counts[g.provider || "?"] || 0) + 1;
      let list = games;
      if (search) {
        list = games.filter(
          (g) => String(g.name || "").toLowerCase().includes(search) || String(g.id) === search || String(g.provider || "").toLowerCase().includes(search)
        );
      }
      return {
        status: 200,
        body: {
          ok: true,
          total: games.length,
          catalogError,
          disabledCount: disabled.size,
          providers: Object.entries(counts)
            .sort((a, b) => b[1] - a[1])
            .map(([name, count]) => ({ name, count })),
          games: list.slice(0, 100).map((g) => ({
            id: g.id,
            name: g.name,
            provider: g.provider,
            image: g.image,
            disabled: disabled.has(String(g.id)),
          })),
        },
      };
    }
    if (apiSubpath === "/gateway/admin/catalog/toggle" && method === "POST") {
      const r = await callRpc("mp_rpc_admin_catalog_toggle", {
        p_token: adminToken,
        p_game_id: String(body.gameId || ""),
        p_disabled: Boolean(body.disabled),
        p_reason: body.reason || null,
      });
      disabledGamesCache = { ts: 0, ids: new Set() };
      return { status: r?.ok ? 200 : r?.status || 400, body: r || { ok: false } };
    }

    // ---- Limites e jogo responsável ----
    if (apiSubpath === "/gateway/admin/user/limits") {
      if (method === "POST") {
        const r = await callRpc("mp_rpc_admin_set_limits", {
          p_token: adminToken,
          p_user_id: Number(body.userId || 0),
          p_patch: body.patch || {},
        });
        return { status: r?.ok ? 200 : r?.status || 400, body: r || { ok: false } };
      }
      const r = await callRpc("mp_rpc_admin_user_limits", {
        p_token: adminToken,
        p_user_id: Number(queryParams.get("id") || 0),
      });
      return { status: r?.ok ? 200 : r?.status || 401, body: r || { ok: false } };
    }

    // ---- Segurança do admin ----
    if (apiSubpath === "/gateway/admin/security/password" && method === "POST") {
      const r = await callRpc("mp_rpc_admin_password_change", {
        p_token: adminToken,
        p_current: String(body.current || ""),
        p_new: String(body.newPassword || ""),
      });
      return { status: r?.ok ? 200 : r?.status || 400, body: r || { ok: false } };
    }
    if (apiSubpath === "/gateway/admin/security/sessions") {
      const r = await callRpc("mp_rpc_admin_sessions", { p_token: adminToken });
      return { status: r?.ok ? 200 : 401, body: r || { ok: false } };
    }
    if (apiSubpath === "/gateway/admin/security/revoke" && method === "POST") {
      const r = await callRpc("mp_rpc_admin_session_revoke", {
        p_token: adminToken,
        p_session: body.sessionToken || null,
        p_all: Boolean(body.all),
        p_keep_current: body.keepCurrent !== false,
      });
      return { status: r?.ok ? 200 : 401, body: r || { ok: false } };
    }
    if (apiSubpath === "/gateway/admin/security/totp") {
      if (method === "GET") {
        const r = await callRpc("mp_rpc_admin_totp", { p_token: adminToken, p_action: "status" });
        return { status: r?.ok ? 200 : 401, body: r || { ok: false } };
      }
      const action = String(body.action || "status");
      if (action === "start") {
        const secret = base32Encode(crypto.getRandomValues(new Uint8Array(20)));
        await callRpc("mp_rpc_admin_totp", { p_token: adminToken, p_action: "set", p_secret: secret, p_enabled: false });
        const sess = await callRpc("mp_rpc_admin_session", { p_token: adminToken });
        const label = `Banca Diamante:${sess?.email || "admin"}`;
        return {
          status: 200,
          body: {
            ok: true,
            secret,
            otpauth: `otpauth://totp/${encodeURIComponent(label)}?secret=${secret}&issuer=${encodeURIComponent("Banca Diamante")}&digits=6&period=30`,
          },
        };
      }
      if (action === "enable" || action === "disable") {
        const current = await callRpc("mp_rpc_admin_totp", { p_token: adminToken, p_action: "get" });
        if (!verifyTotp(current?.secret, body.code)) {
          return { status: 422, body: { ok: false, message: "Código inválido" } };
        }
        const r = await callRpc("mp_rpc_admin_totp", {
          p_token: adminToken,
          p_action: "set",
          p_secret: action === "enable" ? current.secret : null,
          p_enabled: action === "enable",
        });
        return { status: r?.ok ? 200 : 400, body: r || { ok: false } };
      }
      return { status: 422, body: { ok: false, message: "Ação inválida" } };
    }

    // ---- Promoções ----
    if (apiSubpath === "/gateway/admin/promotions") {
      if (method === "POST") {
        const r = await callRpc("mp_rpc_admin_promotion_create", { p_token: adminToken, p_payload: body });
        return { status: r?.ok ? 200 : r?.status || 400, body: r || { ok: false } };
      }
      const r = await callRpc("mp_rpc_admin_promotions", { p_token: adminToken });
      return { status: r?.ok ? 200 : 401, body: r || { ok: false } };
    }
    if (apiSubpath === "/gateway/admin/promotions/toggle" && method === "POST") {
      const r = await callRpc("mp_rpc_admin_promotion_toggle", {
        p_token: adminToken,
        p_id: Number(body.id || 0),
        p_active: Boolean(body.active),
      });
      return { status: r?.ok ? 200 : 400, body: r || { ok: false } };
    }

    // ---- Rifas ----
    if (apiSubpath === "/gateway/admin/raffles") {
      if (method === "POST") {
        const r = await callRpc("mp_rpc_admin_raffle_create", { p_token: adminToken, p_payload: body });
        return { status: r?.ok ? 200 : r?.status || 400, body: r || { ok: false } };
      }
      const r = await callRpc("mp_rpc_admin_raffles", { p_token: adminToken });
      return { status: r?.ok ? 200 : 401, body: r || { ok: false } };
    }
    if (apiSubpath === "/gateway/admin/raffles/update" && method === "POST") {
      const r = await callRpc("mp_rpc_admin_raffle_update", {
        p_token: adminToken,
        p_id: Number(body.id || 0),
        p_patch: body.patch || {},
      });
      return { status: r?.ok ? 200 : r?.status || 400, body: r || { ok: false } };
    }
    if (apiSubpath === "/gateway/admin/raffles/tickets") {
      const r = await callRpc("mp_rpc_admin_raffle_tickets", {
        p_token: adminToken,
        p_raffle_id: Number(queryParams.get("id") || 0),
      });
      return { status: r?.ok ? 200 : 401, body: r || { ok: false } };
    }
    if (apiSubpath === "/gateway/admin/raffles/draw" && method === "POST") {
      const r = await callRpc("mp_rpc_admin_raffle_draw", {
        p_token: adminToken,
        p_id: Number(body.id || 0),
        p_number: Number(body.number),
      });
      return { status: r?.ok ? 200 : r?.status || 400, body: r || { ok: false } };
    }

    // ---- Afiliados ----
    if (apiSubpath === "/gateway/admin/affiliates") {
      const r = await callRpc("mp_rpc_admin_affiliates", { p_token: adminToken });
      return { status: r?.ok ? 200 : 401, body: r || { ok: false } };
    }
    if (apiSubpath === "/gateway/admin/affiliates/pay" && method === "POST") {
      const r = await callRpc("mp_rpc_admin_affiliate_pay", {
        p_token: adminToken,
        p_user_id: Number(body.userId || 0),
        p_amount_cents: Number(body.amountCents || 0),
        p_reason: body.reason || null,
      });
      return { status: r?.ok ? 200 : r?.status || 400, body: r || { ok: false } };
    }

    // ---- Configurações ----
    if (apiSubpath === "/gateway/admin/settings") {
      if (method === "POST") {
        const r = await callRpc("mp_rpc_admin_settings_update", {
          p_token: adminToken,
          p_key: String(body.key || ""),
          p_value: body.value ?? {},
        });
        return { status: r?.ok ? 200 : 400, body: r || { ok: false } };
      }
      const r = await callRpc("mp_rpc_admin_settings", { p_token: adminToken });
      return { status: r?.ok ? 200 : 401, body: r || { ok: false } };
    }

    // ---- Betby: detalhes de rodada (suporte) ----
    if (apiSubpath === "/gateway/admin/betby/round") {
      const roundId = String(queryParams.get("roundId") || "").trim();
      if (!/^\d+$/.test(roundId)) return { status: 422, body: { ok: false, message: "roundId numérico obrigatório" } };
      const base = (process.env.SALSA_BASE_URL || "").replace(/\/+$/, "");
      const key = process.env.SALSA_KEY || "";
      if (!base || !key) {
        return { status: 503, body: { ok: false, message: "Betby não configurado (SALSA_BASE_URL/SALSA_KEY)" } };
      }
      const hash = createHash("sha256").update(roundId + key).digest("hex");
      try {
        const res = await fetch(`${base}/betby/api/round-info?roundId=${encodeURIComponent(roundId)}&hash=${hash}`, {
          signal: AbortSignal.timeout(15_000),
        });
        const text = await res.text();
        let data = null;
        try {
          data = text ? JSON.parse(text) : null;
        } catch {
          data = { raw: text.slice(0, 800) };
        }
        return { status: res.status, body: data };
      } catch (err) {
        return { status: 502, body: { ok: false, message: err?.message || String(err) } };
      }
    }

    return { status: 404, body: { ok: false, message: "Rota admin inexistente" } };
  }

  // ---- Esportes (Betby via Syssoft) ----
  if (apiSubpath === "/gateway/sports/preinit" && method === "POST") {
    const sess = token ? await callRpc("mp_rpc_session_user", { p_token: token }) : { ok: false };
    if (!sess?.ok) return { status: 401, body: { success: false, status: 401, message: "Não autenticado" } };
    if (!sysConfigured()) return { status: 503, body: { success: false, message: "Esportes indisponível" } };
    let gameId = null;
    try {
      gameId = await findSportsGameId();
    } catch {
      gameId = null;
    }
    if (!gameId) return { status: 503, body: { success: false, message: "Sportsbook não habilitado no momento" } };
    const u = sess.user || {};
    const ua = String(headers["user-agent"] || "");
    const ip = String(headers["x-forwarded-for"] || headers["x-real-ip"] || "127.0.0.1").split(",")[0].trim();
    try {
      const d = await openSysGameFull({
        gameId,
        userId: u.id,
        username: playerUsername(u),
        currency: "BRL",
        country: "BR",
        mobile: /mobile|android|iphone|ipad/i.test(ua),
        language: "pt-BR",
        userIp: ip,
        userAgent: ua || "BancaDiamante/1.0",
      });
      if (d?.sportsbook || d?.url) {
        return {
          status: 200,
          body: { success: true, url: d.url || null, renderer: d.renderer || null, sportsbook: d.sportsbook || null },
        };
      }
      return { status: 503, body: { success: false, message: "Esportes indisponível" } };
    } catch (err) {
      return {
        status: err?.status === 403 ? 403 : 502,
        body: { success: false, message: err?.message || "Falha ao abrir esportes" },
      };
    }
  }
  if (apiSubpath === "/gateway/sports/betby/guest") {
    if (!sysConfigured()) return { status: 503, body: { ok: false, message: "Esportes indisponível" } };
    const lang = String(queryParams.get("lang") || "pt-br").toLowerCase();
    try {
      const d = await getSysSportsbook(lang);
      return { status: 200, body: d || { ok: false } };
    } catch (err) {
      return {
        status: err?.status === 404 ? 503 : 502,
        body: { ok: false, message: err?.status === 404 ? "Sportsbook não habilitado no momento" : err?.message || "Falha no esportes" },
      };
    }
  }
  if (apiSubpath === "/gateway/sports/logout") {
    return { status: 200, body: { ok: true } };
  }

  // ---- Chat do jogador ----
  // ---- Cassino: wallet do operador (chamada pelo Aggregator) ----
  const casinoPath = apiSubpath.replace(/^\/gateway/, "");
  if (casinoPath.startsWith("/casino/wallet/")) {
    const apiKey = String(headers["x-api-key"] || "");
    // aceita a chave atual e, durante a rotação, a anterior
    const allowedKeys = [CASINO_WALLET_KEY, process.env.CASINO_WALLET_KEY_PREVIOUS].filter(Boolean);
    if (!apiKey || !allowedKeys.includes(apiKey)) {
      return { status: 401, body: { message: "Unauthorized" } };
    }
    if (casinoPath === "/casino/wallet/balance" && method === "GET") {
      const user = Number(queryParams.get("user"));
      if (!Number.isFinite(user) || user <= 0) {
        return { status: 422, body: { message: "Invalid user" } };
      }
      const r = await callRpc("mp_rpc_casino_balance", { p_user: user });
      if (!r?.ok) return { status: r?.status || 404, body: { message: "Player not found" } };
      return { status: 200, body: { balance: toUnits(r.balanceCents) } };
    }
    if ((casinoPath === "/casino/wallet/debit" || casinoPath === "/casino/wallet/credit") && method === "POST") {
      const isDebit = casinoPath.endsWith("/debit");
      const user = Number(body.user);
      const transaction = Number(body.transaction);
      const amountCents = toCents(body.amount);
      if (!Number.isFinite(user) || user <= 0 || !Number.isFinite(transaction) || !Number.isFinite(amountCents)) {
        return { status: 422, body: { message: "Invalid payload" } };
      }
      if (isDebit) {
        const restr = await userRestriction(user, "bet");
        if (restr?.blocked) return { status: 403, body: { message: restr.message || "Bet refused" } };
        const betLimit = await getUserBetLimitCents(user);
        if (betLimit && amountCents > betLimit) return { status: 403, body: { message: betLimitMessage(betLimit) } };
      }
      const r = await callRpc(isDebit ? "mp_rpc_casino_debit" : "mp_rpc_casino_credit", {
        p_user: user,
        p_amount_cents: amountCents,
        p_transaction: transaction,
        p_round: body.round != null ? String(body.round) : null,
        p_currency: body.currency ? String(body.currency) : null,
        p_game: body.game != null ? Number(body.game) : null,
        p_type: body.transaction_type != null ? Number(body.transaction_type) : isDebit ? 1 : 2,
        p_provider: body.provider != null ? Number(body.provider) : null,
        p_payload: body,
      });
      if (r?.ok) {
        return { status: 200, body: { balance: toUnits(r.balanceCents), transaction: String(transaction) } };
      }
      if (r?.status === 402) return { status: 402, body: { message: "Insufficient funds" } };
      if (r?.status === 404) return { status: 404, body: { message: "Player not found" } };
      return { status: r?.status || 500, body: { message: "Wallet error" } };
    }
    return { status: 404, body: { message: "Not Found" } };
  }

  // ---- Push notifications (jogador) ----
  if (apiSubpath === "/gateway/push/public-key") {
    return { status: 200, body: { ok: true, publicKey: VAPID_PUBLIC_KEY } };
  }
  if (apiSubpath === "/gateway/push/subscribe" && method === "POST") {
    if (!token) return { status: 401, body: { ok: false, message: "Não autenticado" } };
    const keys = body.keys || {};
    const r = await callRpc("mp_rpc_push_subscribe", {
      p_token: token,
      p_endpoint: String(body.endpoint || ""),
      p_p256dh: String(keys.p256dh || ""),
      p_auth: String(keys.auth || ""),
      p_ua: String(headers["user-agent"] || ""),
    });
    return { status: r?.ok ? 200 : r?.status || 400, body: r || { ok: false } };
  }
  if (apiSubpath === "/gateway/push/unsubscribe" && method === "POST") {
    if (!token) return { status: 401, body: { ok: false, message: "Não autenticado" } };
    const r = await callRpc("mp_rpc_push_unsubscribe", { p_token: token, p_endpoint: String(body.endpoint || "") });
    return { status: r?.ok ? 200 : 400, body: r || { ok: false } };
  }

  // ---- Prêmios (splash de vitória) ----
  if (apiSubpath === "/gateway/prizes/pending") {
    if (!token) return { status: 401, body: { ok: false, message: "Não autenticado" } };
    const r = await callRpc("mp_rpc_prize_pending", { p_token: token });
    return { status: r?.ok ? 200 : 401, body: r || { ok: false } };
  }
  if (apiSubpath === "/gateway/prizes/seen" && method === "POST") {
    if (!token) return { status: 401, body: { ok: false, message: "Não autenticado" } };
    const r = await callRpc("mp_rpc_prize_seen", { p_token: token, p_id: Number(body.id || 0) });
    return { status: r?.ok ? 200 : 400, body: r || { ok: false } };
  }

  // ---- Foto de perfil ----
  if (apiSubpath === "/gateway/user/avatar") {
    if (!token) return { status: 401, body: { ok: false, message: "Não autenticado" } };
    if (method === "GET") {
      const r = await callRpc("mp_rpc_avatar_get", { p_token: token });
      if (!r?.ok) return { status: r?.status || 401, body: r || { ok: false } };
      const ch = await callRpc("mp_rpc_chat_realtime_token", { p_token: token });
      const pub = getPublicSupabaseConfig();
      return {
        status: 200,
        body: {
          ...r,
          realtime: {
            url: pub.url,
            key: pub.key,
            topic: ch?.realtimeToken ? `chat-${ch.realtimeToken}` : null,
          },
        },
      };
    }
    if (method === "POST") {
      const up = await uploadChatMedia(body);
      if (!up.ok) return { status: up.status || 400, body: up };
      const r = await callRpc("mp_rpc_avatar_set", { p_token: token, p_url: up.url });
      if (!r?.ok) return { status: r?.status || 400, body: r || { ok: false } };
      const ch = await callRpc("mp_rpc_chat_realtime_token", { p_token: token });
      await broadcastChat(ch?.realtimeToken ? `chat-${ch.realtimeToken}` : null, {
        type: "avatar_updated",
        avatarUrl: up.url,
      }, "avatar_updated");
      return { status: 200, body: { ok: true, avatarUrl: up.url } };
    }
  }
  if (apiSubpath === "/gateway/banner") {
    const data = (await getCatalog("banners")) || { banners: [] };
    return { status: 200, body: data };
  }
  if (apiSubpath === "/gateway/promotions/active") {
    const data = (await getCatalog("promotions_active")) || { promotions: [] };
    return { status: 200, body: data };
  }
  if (apiSubpath === "/gateway/promotions/validate-code") {
    const code = String(body.code || queryParams.get("code") || "").toUpperCase();
    const data = (await getCatalog("promotions_active")) || { promotions: [] };
    const found = (data.promotions || []).find(
      (p) => p?.metadata?.promotionCode?.toUpperCase() === code
    );
    if (!found) {
      return { status: 404, body: { success: false, message: "Cupom inválido" } };
    }
    return { status: 200, body: { success: true, valid: true, promotion: found } };
  }
  if (apiSubpath === "/gateway/wallet/methods") {
    const data = (await getCatalog("wallet_methods")) || { code: "000", message: "", groups: [] };
    return { status: 200, body: data };
  }
  if (apiSubpath === "/gateway/murals") {
    return { status: 200, body: { murals: [] } };
  }
  if (apiSubpath === "/gateway/permission") {
    return { status: 200, body: { permissions: [] } };
  }
  if (apiSubpath === "/internal/promoter-phone") {
    return { status: 200, body: { phone: "+5571993138881" } };
  }
  if (apiSubpath === "/internal/notifications") {
    return { status: 200, body: { notifications: [] } };
  }
  if (apiSubpath === "/internal/get-instants") {
    return { status: 200, body: { data: [] } };
  }
  if (apiSubpath === "/internal/delayed-animals" && method === "POST") {
    try {
      const history = await getBichoHistory(10);
      const fed = await getFederal().catch(() => null);
      const withFed = fed
        ? [{ extractionTime: fed.iso, drawResults: fed.drawResults }, ...history]
        : history;
      const groups = computeDelayed(withFed, 10);
      return { status: 200, body: { extractionTitle: String(body.extractionTitle || ""), groups } };
    } catch {
      return { status: 200, body: { extractionTitle: String(body.extractionTitle || ""), groups: [] } };
    }
  }

  // ---- Lotteries & Casino Catalogs ----
  if (apiSubpath === "/gateway/lotteries/popular") {
    const data = (await getCatalog("lotteries_popular")) || { games: [] };
    return { status: 200, body: { ...data, games: await getPopularGamesMerged() } };
  }
  if (apiSubpath === "/gateway/lotteries/popular/extractions/list") {
    return { status: 200, body: await getPopularExtractions() };
  }
  if (apiSubpath === "/gateway/lotteries/popular/extractions/restrictions") {
    return { status: 200, body: { restrictions: [] } };
  }
  if (apiSubpath === "/gateway/lotteries/popular/suggestions") {
    return { status: 200, body: { suggestions: [] } };
  }
  if (apiSubpath === "/gateway/popular/valendo") {
    return { status: 200, body: { availableConversions: [] } };
  }
  if (apiSubpath === "/gateway/instant/config") {
    const games = await getPopularGamesMerged();
    const grupo = games.find((g) => Number(g.gameId) === 4);
    const band = (grupo?.prizes || []).find((p) => p.value === "1.5");
    return {
      status: 200,
      body: {
        ok: true,
        animals: ANIMALS.map((name, i) => ({
          group: i + 1,
          name,
          icon: `/mirror/image.boxnary.com/web/common/game/animals/images/${String(i + 1).padStart(2, "0")}.png`,
        })),
        multiplier: Number(band?.multiplier || grupo?.multiplier || 4),
        minBetCents: 100,
        maxBetCents: 50000,
      },
    };
  }
  if (apiSubpath === "/gateway/instant/play" && method === "POST") {
    const sess = token ? await callRpc("mp_rpc_session_user", { p_token: token }) : { ok: false };
    if (!sess?.ok) return { status: 401, body: { ok: false, message: "Faça login para jogar." } };
    const restr = await userRestriction(sess.user.id, "bet");
    if (restr?.blocked) return { status: 422, body: { ok: false, message: restr.message } };
    const animal = Number(body.animal);
    const amountCents = Number(body.amountCents);
    if (!Number.isInteger(animal) || animal < 1 || animal > 25) {
      return { status: 422, body: { ok: false, message: "Escolha um bicho." } };
    }
    if (!Number.isInteger(amountCents) || amountCents < 100 || amountCents > 50000) {
      return { status: 422, body: { ok: false, message: "Valor entre R$ 1,00 e R$ 500,00." } };
    }
    const instantLimit = await getUserBetLimitCents(sess.user.id);
    if (instantLimit && amountCents > instantLimit) {
      return { status: 422, body: { ok: false, message: betLimitMessage(instantLimit) } };
    }
    const guess = String(animal).padStart(2, "0");
    const purchase = await callRpc("mp_rpc_wallet_purchase", {
      p_token: token,
      p_amount_cents: amountCents,
      p_modality: "popular",
      p_game_type: "popular",
      p_payload: {
        type: "popular",
        instant: true,
        bets: [{ gameType: 4, prize: "1.5", numbers: [guess], value: String(amountCents), totalValue: String(amountCents) }],
        extractions: [{ date: new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10), description: "Instantâneo" }],
      },
    });
    if (!purchase?.ok) return { status: purchase?.status || 422, body: { ok: false, message: purchase?.message || "Não foi possível jogar." } };

    const draw = makeDraw(Math.random, 5);
    const games = {};
    for (const g of await getPopularGamesMerged()) games[Number(g.gameId)] = g;
    const prizes = draw.map((p, i) => ({ position: i + 1, number: p.number, group: p.group }));
    const settled = settleTicket({
      payload: { bets: [{ gameType: 4, prize: "1.5", numbers: [guess], value: String(amountCents) }] },
      prizes,
      games,
    });

    let ticketId = null;
    const detail = await callRpc("mp_rpc_ticket_detail", { p_token: token, p_ticket_id: null, p_ticket_number: purchase.ticketNumber }).catch(() => null);
    ticketId = detail?.ticket?.id ?? detail?.ticketId ?? null;
    if (ticketId) {
      const SETTLE_SECRET = process.env.SETTLE_SECRET || "c273020f5d3e9288bd24309c0fefedc29ce7343da65c498d";
      await callRpc("mp_rpc_settle_apply", {
        p_secret: SETTLE_SECRET,
        p_ticket_id: Number(ticketId),
        p_extraction_time: new Date().toISOString(),
        p_prize_cents: settled.prizeCents,
        p_details: { instant: true, guess, draw, details: settled.details },
      });
    }
    const after = await callRpc("mp_rpc_session_user", { p_token: token });
    const position = groupPosition(draw, animal);
    return {
      status: 200,
      body: {
        ok: true,
        ticketNumber: purchase.ticketNumber,
        draw,
        animal,
        animalName: ANIMALS[animal - 1],
        position,
        prizeCents: settled.prizeCents,
        balanceCents: after?.wallet?.balanceCents ?? purchase.balanceCents ?? null,
      },
    };
  }
  if (apiSubpath === "/gateway/lotteries/fazendinha") {
    return { status: 200, body: await getFazendinhaCatalog() };
  }
  if (apiSubpath === "/gateway/lotteries/fazendinha/reservednumbers") {
    const raffleId = Number(body.raffleId || queryParams.get("raffleId") || 0);
    if (!raffleId) return { status: 200, body: { reservedNumbers: [] } };
    try {
      const reserved = await callRpc("mp_rpc_raffle_reserved", { p_raffle_id: raffleId });
      return { status: 200, body: { reservedNumbers: Array.isArray(reserved) ? reserved : [] } };
    } catch {
      return { status: 200, body: { reservedNumbers: [] } };
    }
  }
  if (apiSubpath === "/gateway/caixa/results") {
    const date = queryParams.get("date") || null;
    try {
      const items = await getAllCaixaResults(date);
      return { status: 200, body: { ok: true, items } };
    } catch {
      return { status: 200, body: { ok: false, items: [] } };
    }
  }

  if (apiSubpath === "/gateway/lotteries/concursos/modalities") {
    const data = (await getCatalog("lotteries_concursos_modalities")) || { modalities: [] };
    const base = (data.modalities || [])[0] || {};
    const extra = CAIXA_MODALITIES.map((m) => ({
      ...base,
      id: m.id,
      name: m.name,
      isRoundBased: false,
    }));
    return {
      status: 200,
      body: { ...data, modalities: [...(data.modalities || []), ...extra] },
    };
  }
  if (apiSubpath === "/gateway/lotteries/concursos/dates") {
    return { status: 200, body: { dates: [] } };
  }
  if (apiSubpath === "/gateway/lotteries/latest-winners") {
    const data = (await getCatalog("lotteries_winners")) || { winners: [] };
    return { status: 200, body: shiftDateKeys(data, todayStr()) };
  }
  if (
    apiSubpath === "/gateway/lotteries/results/popular" ||
    apiSubpath === "/gateway/lotteries/results/popular-public"
  ) {
    const todayBr = new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10);
    const asked = String(body.date || "").slice(0, 10) || todayBr;
    if (asked === todayBr) {
      try {
        const settled = await Promise.allSettled(Object.keys(BANCAS).map((k) => getBancaDraws(k)));
        const draws = settled.flatMap((r) => (r.status === "fulfilled" ? r.value : []));
        const fed = await getFederal().catch(() => null);
        const all = (fed
          ? [...draws, { type: "popular", timestamp: fed.iso, extractionName: "FEDERAL", extractionTime: fed.iso, extractionCategory: "FEDERAL", raffleId: fed.numero, drawResults: fed.drawResults }]
          : draws
        ).sort((a, b) => new Date(b.extractionTime) - new Date(a.extractionTime));
        if (all.length) {
          return { status: 200, body: { type: "popular", results: [{ modalityId: 1, draws: all }] } };
        }
      } catch {
        // cai no catálogo estático
      }
    }
    const data = (await getCatalog("lotteries_results_popular")) || { type: "popular", results: [] };
    return { status: 200, body: shiftDateKeys(data, todayStr()) };
  }
  if (
    apiSubpath === "/gateway/lotteries/results" ||
    apiSubpath === "/gateway/lotteries/results-public"
  ) {
    const mod = caixaModality(body.modalityId);
    if (mod) {
      try {
        const data = await getCaixaResult(mod.slug, body.date);
        if (!data) return { status: 200, body: { results: [] } };
        return { status: 200, body: toAppResult(mod, data) };
      } catch {
        return { status: 200, body: { results: [] } };
      }
    }
    return { status: 200, body: { results: [] } };
  }
  if (apiSubpath === "/gateway/casino/games") {
    if (sysConfigured()) {
      try {
        const games = await listSysGames();
        if (games?.length) {
          const disabled = await disabledGameIds();
          return { status: 200, body: { games: games.filter((g) => !disabled.has(String(g.id))) } };
        }
      } catch {
        // catálogo local cobre a falha do Aggregator
      }
    }
    const data = (await getCatalog("casino_games")) || { games: [] };
    return { status: 200, body: data };
  }
  if (apiSubpath === "/gateway/casino/preinit" && method === "POST") {
    const sess = token ? await callRpc("mp_rpc_session_user", { p_token: token }) : { ok: false };
    if (!sess?.ok) return { status: 401, body: { success: false, status: 401, message: "Não autenticado" } };
    const gameId = Number(body.gameId || 0);
    if (!gameId) return { status: 422, body: { success: false, message: "gameId obrigatório" } };
    if (!sysConfigured()) return { status: 503, body: { success: false, message: "Cassino indisponível" } };
    const u = sess.user || {};
    const username =
      String(u.name || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-zA-Z0-9@._-]/g, "").slice(0, 30) ||
      `user${u.id}`;
    const ua = String(headers["user-agent"] || "");
    const ip = String(headers["x-forwarded-for"] || headers["x-real-ip"] || "127.0.0.1").split(",")[0].trim();
    try {
      const launchUrl = await openSysGame({
        gameId,
        userId: u.id,
        username,
        currency: "BRL",
        country: "BR",
        mobile: /mobile|android|iphone|ipad/i.test(ua),
        language: "pt-BR",
        userIp: ip,
        userAgent: ua || "BancaDiamante/1.0",
      });
      if (!launchUrl) return { status: 502, body: { success: false, message: "Provedor não retornou URL do jogo" } };
      return { status: 200, body: { success: true, launchUrl } };
    } catch (err) {
      return { status: err?.status === 403 ? 403 : 502, body: { success: false, message: err?.message || "Falha ao abrir o jogo" } };
    }
  }
  if (apiSubpath === "/gateway/casino/finalize" && method === "POST") {
    return { status: 200, body: { success: true } };
  }
  if (apiSubpath === "/gateway/casino/categories") {
    const data = (await getCatalog("casino_categories")) || { categories: [] };
    return { status: 200, body: data };
  }
  if (apiSubpath === "/gateway/casino/most-played" || apiSubpath === "/gateway/casino/most-won") {
    const data = (await getCatalog("casino_most_played")) || [];
    return { status: 200, body: data };
  }
  if (apiSubpath === "/gateway/casino/last-played" || apiSubpath === "/gateway/casino/ai-recommendation") {
    return { status: 200, body: [] };
  }
  // Histórico de jogos do cassino do jogador (aba Cassino em Minhas apostas).
  if (apiSubpath === "/gateway/casino/transactions/list" && method === "POST") {
    const sess = token ? await callRpc("mp_rpc_session_user", { p_token: token }) : { ok: false };
    if (!sess?.ok) return { status: 401, body: { transactions: [] } };
    const start = body.startDate ? String(body.startDate).slice(0, 10) : null;
    const end = body.endDate ? String(body.endDate).slice(0, 10) : null;
    const r = await callRpc("mp_rpc_casino_moves_user", { p_token: token, p_start: start, p_end: end });
    const items = Array.isArray(r?.items) ? r.items : [];
    const games = {};
    try {
      for (const g of (await listSysGames()) || []) games[String(g.id)] = g;
    } catch {
      const data = (await getCatalog("casino_games")) || { games: [] };
      for (const g of data.games || []) games[String(g.id ?? g.gameId)] = g;
    }
    const transactions = items.map((m) => {
      const g = games[String(m.gameId)] || {};
      const spins = Math.max(1, Number(m.spinsAmount) || 1);
      return {
        id: Number(m.moveId || 0),
        gameId: m.gameId,
        gameName: g.name || `Jogo ${m.gameId}`,
        imageUrl: g.image || null,
        provider: g.provider || "",
        dateTime: m.dateTime,
        spinsAmount: spins,
        spinsValue: Number(m.betCents || 0) / spins / 100,
        prize: Number(m.prizeCents || 0) / 100,
      };
    });
    return { status: 200, body: { transactions } };
  }

  // ---- Auth ----
  if (apiSubpath === "/gateway/user/register" && method === "POST") {
    const r = await callRpc("mp_rpc_register", { p_payload: body });
    if (!r.ok) {
      return { status: r.status || 422, body: { success: false, message: r.message } };
    }
    return {
      status: 200,
      setCookies: sessionCookieHeaders(r.token),
      body: { responseCode: "000", success: true, authUserId: r.userId, name: r.name },
    };
  }

  if (apiSubpath === "/gateway/auth/access" && method === "POST") {
    const r = await callRpc("mp_rpc_login", {
      p_username: String(body.username || ""),
      p_password: String(body.password || ""),
    });
    if (!r.ok) {
      return {
        status: 401,
        body: { success: false, status: 401, title: "Erro!", message: r.message },
      };
    }
    return {
      status: 200,
      setCookies: sessionCookieHeaders(r.token),
      body: { responseCode: "000", success: true, authUserId: r.userId, name: r.name },
    };
  }

  if (apiSubpath === "/gateway/auth/logout") {
    if (token) await callRpc("mp_rpc_logout", { p_token: token });
    return {
      status: 200,
      setCookies: sessionCookieHeaders(null),
      body: { responseCode: "000", success: true },
    };
  }

  if (apiSubpath === "/gateway/auth/refresh") {
    const sess = token ? await callRpc("mp_rpc_session_user", { p_token: token }) : { ok: false };
    if (!sess.ok) return { status: 401, body: { success: false } };
    return { status: 200, body: { responseCode: "000", success: true } };
  }

  // ---- Authenticated User & Profile ----
  if (apiSubpath === "/gateway/user" && method === "GET") {
    const sess = token ? await callRpc("mp_rpc_session_user", { p_token: token }) : { ok: false };
    if (!sess.ok) {
      return { status: 401, body: { success: false, status: 401, message: "Não autenticado" } };
    }
    const u = sess.user;
    return {
      status: 200,
      body: {
        responseCode: "000",
        message: "",
        name: u.name,
        areaCode: u.areaCode || "+55",
        data: u.data,
        extraData: { acceptTransfer: false },
        emailValidated: false,
        phoneValidated: false,
        registrationValidated: false,
        authUserId: u.id,
        enableMFA: false,
        completedRegister: true,
        locWebID: 69,
      },
    };
  }

  if (apiSubpath === "/gateway/user/details" && method === "GET") {
    const sess = token ? await callRpc("mp_rpc_session_user", { p_token: token }) : { ok: false };
    if (!sess.ok) {
      return { status: 401, body: { success: false, status: 401, message: "Não autenticado" } };
    }
    const u = sess.user;
    return {
      status: 200,
      body: {
        responseCode: "000",
        message: "",
        name: u.name,
        surname: u.surname || "",
        login: u.login,
        defaultEmail: u.defaultEmail || "",
        areaCode: u.areaCode || "+55",
        phone: u.phone || "",
        cpf: u.cpf || u.login,
        birthDate:
          typeof u.birthDate === "string" && u.birthDate ? u.birthDate : "2000/01/01",
        data: u.data,
        emailValidated: false,
        phoneValidated: false,
        registrationValidated: false,
        extraData: { utmParams: {}, referralType: "direct" },
        authUserId: u.id,
        completedRegister: true,
        locWebID: 69,
      },
    };
  }

  if (apiSubpath === "/gateway/user/update" && (method === "PUT" || method === "POST")) {
    const r = await callRpc("mp_rpc_update_user", { p_token: token, p_payload: body });
    return { status: r.ok ? 200 : r.status || 400, body: r };
  }

  if (apiSubpath === "/gateway/user/password/update" && method === "POST") {
    const r = await callRpc("mp_rpc_update_password", {
      p_token: token,
      p_current: String(body.currentPassword || ""),
      p_new: String(body.newPassword || ""),
    });
    return { status: r.ok ? 200 : r.status || 400, body: r };
  }

  // ---- Wallet ----
  if (apiSubpath === "/gateway/wallet/balance") {
    // rollover concluído? libera o bônus como saldo antes de responder
    if (token) await callRpc("mp_rpc_bonus_rollover", { p_token: token }).catch(() => {});
    const sess = token ? await callRpc("mp_rpc_session_user", { p_token: token }) : { ok: false };
    if (!sess.ok) return { status: 401, body: { success: false, status: 401 } };
    const w = sess.wallet;
    return {
      status: 200,
      body: {
        balance: moneyObj(w.balanceCents),
        serverTime: new Date().toISOString(),
        firstDeposit: w.firstDeposit,
        lastDepositValue: w.lastDepositCents,
      },
    };
  }

  if (apiSubpath === "/gateway/wallet/balance/bonus") {
    const sess = token ? await callRpc("mp_rpc_session_user", { p_token: token }) : { ok: false };
    if (!sess.ok) return { status: 401, body: { success: false, status: 401 } };
    return { status: 200, body: { bonus: moneyObj(sess.wallet.bonusCents) } };
  }

  if (apiSubpath === "/gateway/wallet/balance/detailed") {
    const sess = token ? await callRpc("mp_rpc_session_user", { p_token: token }) : { ok: false };
    if (!sess.ok) return { status: 401, body: { success: false, status: 401 } };
    const w = sess.wallet;
    const cashReais = Number(w.balanceCents || 0) / 100;
    const bonusReais = Number(w.bonusCents || 0) / 100;
    return {
      status: 200,
      body: {
        balance: {
          totalValue: cashReais + bonusReais,
          totalBonus: bonusReais,
          availableForWithdraw: cashReais,
          cash: cashReais,
          bonuses: w.bonuses,
        },
      },
    };
  }

  if (apiSubpath === "/gateway/wallet/balance/history") {
    const startDate = queryParams.get("startDate");
    const endDate = queryParams.get("endDate");
    const r = await callRpc("mp_rpc_wallet_history", {
      p_token: token,
      p_start: startDate ? `${startDate}T00:00:00Z` : null,
      p_end: endDate ? `${endDate}T23:59:59Z` : null,
    });
    if (!r.ok) return { status: r.status || 401, body: { success: false } };
    return {
      status: 200,
      body: {
        balance: {
          totalValue: moneyObj(r.balanceCents),
          availableForWithdraw: moneyObj(r.balanceCents),
        },
        bonuses: {
          CAS: { value: 0 },
          LOT: { value: 0 },
          ESP: { value: 0 },
          JB: { value: 0 },
          FZ: { value: 0 },
          LT: { value: 0 },
          JBI: { value: 0 },
        },
        history: (r.history || []).map((h) => ({
          id: h.id,
          type: h.type,
          category: h.type,
          name: h.name,
          description: h.description,
          status: h.status,
          createdAt: h.createdAt,
          amount: moneyObj(h.value ?? 0),
          balanceAfter: moneyObj(h.balanceAfter ?? 0),
        })),
      },
    };
  }

  if (apiSubpath === "/gateway/wallet/deposit" && method === "POST") {
    const amountCents = parseCentsValue(body.value);
    const sess = token ? await callRpc("mp_rpc_session_user", { p_token: token }) : { ok: false };
    if (!sess?.ok) {
      return { status: 401, body: { success: false, status: 401, message: "Não autenticado" } };
    }
    const restr = await userRestriction(sess.user.id, "deposit");
    if (restr?.blocked) {
      return { status: 422, body: { success: false, message: restr.message } };
    }
    if (isZettamxConfigured()) {
      const txId = zettamxTxId();
      let qr;
      try {
        qr = await getZettamxClient().createDynamicQr({
          amountCents,
          txId,
          description: sess.user?.name ? `Depósito ${sess.user.name}` : "Depósito PIX",
          payerName: sess.user?.name,
          payerTaxId: sess.user?.cpf,
        });
      } catch (err) {
        return { status: 502, body: { success: false, message: `Falha ao criar cobrança PIX: ${err?.message || err}` } };
      }
      const code = String(qr?.data?.qrCode || qr?.qrCode || "");
      if (!code) return { status: 502, body: { success: false, message: "Cobrança PIX sem QR code" } };
      const dep = await callRpc("mp_rpc_wallet_deposit", {
        p_token: token,
        p_amount_cents: amountCents,
        p_pix_code: code,
        p_promo: body.promotionCode || null,
      });
      if (!dep?.ok) {
        return { status: dep?.status || 400, body: { success: false, message: dep?.message || "Falha ao criar depósito" } };
      }
      try {
        await callRpc("mp_rpc_deposit_attach_provider", { p_deposit_id: dep.id, p_provider: "zettamx", p_txid: txId });
      } catch {
        return { status: 500, body: { success: false, message: "Falha ao vincular cobrança ao depósito" } };
      }
      return { status: 200, body: { id: dep.id, code, status: "pending" } };
    }
    return { status: 503, body: { success: false, message: "Pagamento PIX indisponível no momento." } };
  }

  if (apiSubpath === "/gateway/wallet/deposit/status") {
    const id = queryParams.get("idDeposito") || body.idDeposito;
    if (!id) return { status: 422, body: { success: false, message: "idDeposito obrigatório" } };
    const r = await callRpc("mp_rpc_wallet_deposit_status", {
      p_token: token,
      p_deposit_id: id,
    });
    if (!r.ok) return { status: r.status || 404, body: { success: false, message: r.message } };
    return { status: 200, body: r };
  }

  if (apiSubpath === "/gateway/wallet/deposit/confirm" && method === "POST") {
    const adminTok = cookies.mp_admin || "";
    const sess = adminTok ? await callRpc("mp_rpc_admin_session", { p_token: adminTok }) : null;
    if (!sess?.ok) {
      return {
        status: 403,
        body: { success: false, message: "Confirmação de depósito restrita ao administrador" },
      };
    }
    const id = body.idDeposito || body.id;
    const r = await callRpc("mp_rpc_admin_confirm_deposit", {
      p_token: adminTok,
      p_deposit_id: id,
    });
    if (r.ok) {
      await callRpc("mp_rpc_apply_deposit_promotion", { p_deposit_id: id }).catch(() => {});
    }
    return { status: r.ok ? 200 : r.status || 400, body: r };
  }

  if (apiSubpath === "/gateway/wallet/withdraw" && method === "POST") {
    const amountCents = parseCentsValue(body.value);
    // o app envia { value, key, keyType, paymentMethod }
    const pixKey = String(body.bankAccountPix || body.pixKey || body.key || "");
    const pixType = String(body.pixKeyType || body.keyType || "CPF");
    if (!pixKey.trim()) {
      return { status: 422, body: { success: false, message: "Informe a chave PIX para o saque." } };
    }
    const wsess = token ? await callRpc("mp_rpc_session_user", { p_token: token }) : { ok: false };
    if (wsess?.ok) {
      const restr = await userRestriction(wsess.user.id, "withdraw");
      if (restr?.blocked) return { status: 422, body: { success: false, message: restr.message } };
    }
    // se o rollover do bônus foi cumprido, converte antes de calcular o saldo
    if (token) await callRpc("mp_rpc_bonus_rollover", { p_token: token }).catch(() => {});
    const r = await callRpc("mp_rpc_wallet_withdraw", {
      p_token: token,
      p_amount_cents: amountCents,
      p_pix_key: pixKey,
      p_pix_type: pixType,
    });
    if (!r.ok) return { status: r.status || 422, body: { success: false, message: r.message } };
    // Até o limite: aprova e paga automaticamente (acima disso fica para o admin).
    if (Number(r.withdrawRequestId) && amountCents <= (await getAutoWithdrawLimitCents()) && isZettamxConfigured()) {
      const sysToken = await systemAdminToken();
      if (sysToken) {
        const auto = await handleSupabaseApi({
          method: "POST",
          apiSubpath: "/gateway/admin/withdrawals/decision",
          queryParams: new URLSearchParams(),
          headers: { ...headers, cookie: `mp_admin=${sysToken}` },
          bodyObj: { id: r.withdrawRequestId, decision: "approve" },
        });
        return { status: 200, body: { ...r, autoPayout: { status: auto.status, ...(auto.body || {}) } } };
      }
    }
    return { status: 200, body: r };
  }

  if (apiSubpath === "/gateway/wallet/withdraw/cancel" && method === "POST") {
    const wid = Number(body.withdrawRequestId);
    const r = await callRpc("mp_rpc_wallet_withdraw_cancel", {
      p_token: token,
      p_withdraw_id: wid,
    });
    return { status: r.ok ? 200 : r.status || 400, body: r };
  }

  if (apiSubpath === "/gateway/wallet/withdraw/history") {
    const r = await callRpc("mp_rpc_wallet_withdraw_history", { p_token: token });
    if (!r.ok) return { status: r.status || 401, body: { withdrawRequests: [] } };
    return { status: 200, body: { withdrawRequests: mapWithdrawHistory(r.withdrawRequests) } };
  }

  if (apiSubpath === "/gateway/wallet/purchase" && method === "POST") {
    let totalCents = parseCentsValue(body.totalValue ?? body.value ?? body.amount);
    if (!totalCents && Array.isArray(body.bets)) {
      totalCents = body.bets.reduce(
        (sum, b) => sum + parseCentsValue(b.totalValue ?? b.value ?? b.amount),
        0
      );
    }
    const psess = token ? await callRpc("mp_rpc_session_user", { p_token: token }) : { ok: false };
    if (psess?.ok) {
      const restr = await userRestriction(psess.user.id, "bet");
      if (restr?.blocked) return { status: 422, body: { success: false, message: restr.message } };
      const betLimit = await getUserBetLimitCents(psess.user.id);
      if (betLimit && totalCents > betLimit) return { status: 422, body: { success: false, message: betLimitMessage(betLimit) } };
    }
    // Rifa própria: reserva os números escolhidos e cria o bilhete da rifa.
    if (String(body.type) === "fazendinha" && body.rifaId && token) {
      try {
        const active = await callRpc("mp_rpc_raffles_active");
        const mine = Array.isArray(active) ? active.find((x) => String(x.id) === String(body.rifaId)) : null;
        if (mine) {
          const numbers = [
            ...new Set(
              (Array.isArray(body.bets) ? body.bets : [])
                .flatMap((b) => (Array.isArray(b.numbers) ? b.numbers : []))
                .map((n) => parseInt(String(n).replace(/\D/g, ""), 10))
                .filter((n) => Number.isFinite(n))
            ),
          ].sort((a, b) => a - b);
          // mantém o comprovante em ordem crescente, como o jogador vê na grade
          const sortedStrings = (arr) => (Array.isArray(arr) ? arr.map(String).sort((a, b) => Number(a) - Number(b)) : arr);
          const payload = {
            ...body,
            numbers,
            bets: (Array.isArray(body.bets) ? body.bets : []).map((b) => ({ ...b, numbers: sortedStrings(b.numbers) })),
          };
          const rr = await callRpc("mp_rpc_raffle_purchase", {
            p_token: token,
            p_raffle_id: mine.id,
            p_numbers: numbers,
            p_amount_cents: totalCents,
            p_payload: payload,
          });
          if (!rr?.ok) {
            return { status: rr?.status || 422, body: { success: false, message: rr?.message, ...rr } };
          }
          const gameDate = new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10);
          return {
            status: 200,
            body: {
              success: true,
              ...rr,
              ticketList: [{ ticketNumber: rr.ticketNumber, securityCode: rr.securityCode, gameDate, ticketId: rr.ticketId }],
            },
          };
        }
      } catch {
        // segue o fluxo genérico
      }
    }
    const r = await callRpc("mp_rpc_wallet_purchase", {
      p_token: token,
      p_amount_cents: totalCents,
      p_modality: String(body.type || body.modality || "popular"),
      p_game_type: String(body.type || "popular"),
      p_payload: body,
    });
    if (!r.ok) return { status: r.status || 422, body: { success: false, message: r.message } };
    const gameDate = new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10);
    const ticketList = r.ticketNumber
      ? [{ ticketNumber: r.ticketNumber, securityCode: r.securityCode, gameDate }]
      : [];
    return { status: 200, body: { success: true, ...r, ticketList } };
  }

  // ---- Tickets ----
  if (apiSubpath === "/gateway/tickets/list") {
    // O app manda códigos numéricos; o banco guarda nomes.
    const MODALITY_BY_CODE = { 1: "popular", 2: "fazendinha", 3: "concurso", 5: "bolao", 6: "bingo", 7: "casino" };
    const STATUS_BY_CODE = { 1: "lost", 2: "won", 3: "open" };
    const rawModality = body.modality;
    const modalityCode = Number(rawModality || 0);
    const modality =
      typeof rawModality === "string" && rawModality && !/^\d+$/.test(rawModality)
        ? rawModality
        : MODALITY_BY_CODE[modalityCode] ?? null;
    const rawStatus = body.status;
    const status =
      typeof rawStatus === "string" && rawStatus && !/^\d+$/.test(rawStatus)
        ? rawStatus
        : STATUS_BY_CODE[Number(rawStatus || 0)] ?? null;
    const r = await callRpc("mp_rpc_tickets_list", {
      p_token: token,
      p_modality: modality,
      p_status: status,
      p_start: body.startDate ? String(body.startDate).slice(0, 10) : null,
      p_end: body.endDate ? String(body.endDate).slice(0, 10) : null,
      p_page: Number(body.page || 1),
      p_sort: Number(body.sort || 1),
      p_instants_only: !!body.instantsOnly || modalityCode === 4,
    });
    if (!r.ok) return { status: r.status || 401, body: { list: [], hasMore: false } };
    const toIso = (v) => {
      if (!v) return null;
      const d = new Date(v);
      return Number.isNaN(d.getTime()) ? null : d.toISOString();
    };
    // Rótulos de exibição (o valor interno 'popular' continua nos filtros e na lógica).
    const STATUS_DISPLAY = { won: "Premiada", lost: "Não premiada", open: "A sortear", pending: "A sortear", cancelled: "Cancelada" };
    const raffleCache = new Map();
    const list = await Promise.all(
      (r.list || []).map(async (t) => {
        // rifas: registra os números comprados direto no cartão da aposta
        const raffleNumbers = Array.isArray(t.payload?.numbers)
          ? t.payload.numbers
          : (Array.isArray(t.payload?.bets) ? t.payload.bets : []).flatMap((b) => (Array.isArray(b.numbers) ? b.numbers : []));
        const baseTitle = t.title || displayModality(t.modality) || "Aposta";
        let effStatus = String(t.status || "open").toLowerCase();
        let effPrize = Number(t.prize ?? 0);
        let raffleDateIso = drawAtFor(t);
        if (t.modality === "fazendinha") {
          const info = await resolveRaffleInfo(t, raffleCache).catch(() => null);
          if (info) {
            const crossed = await crossRaffleStatus(t, info).catch(() => ({ status: effStatus, prizeCents: effPrize }));
            effStatus = crossed.status;
            effPrize = crossed.prizeCents;
            if (info.source === "house" && info.drawAt) raffleDateIso = info.drawAt;
          }
        }
        return {
          ...t,
          modality: displayModality(t.modality),
          status: STATUS_DISPLAY[effStatus] || t.status,
          title: t.modality === "fazendinha" && raffleNumbers.length ? `${baseTitle} · nº ${raffleNumbers.join(", ")}` : baseTitle,
          type: t.type || "ticket",
          gameType: t.gameType || "popular",
          number: t.ticketNumber,
          date: toIso(t.createdAt),
          raffleDate: toIso(raffleDateIso),
          value: moneyObj(t.value ?? 0),
          prize: moneyObj(effPrize),
        };
      })
    );
    return {
      status: 200,
      body: {
        list,
        filters: { statuses: [], modalities: [] },
        hasMore: Boolean(r.hasMore),
      },
    };
  }

  if ((apiSubpath === "/gateway/tickets/detail" || apiSubpath === "/gateway/tickets/detail/simple") && method === "POST") {
    if (!token) return { status: 401, body: { success: false } };
    const r = await callRpc("mp_rpc_ticket_detail", {
      p_token: token,
      p_ticket_number: body.ticketNumber ? String(body.ticketNumber) : null,
      p_security_code: body.securityCode ? String(body.securityCode) : null,
      p_ticket_id: body.ticketId ? Number(body.ticketId) : null,
    });
    if (!r?.ok) return { status: r?.status || 404, body: { success: false, message: r?.message || "Bilhete não encontrado" } };
    const t = r.ticket || {};
    const bets = Array.isArray(t.payload?.bets) ? t.payload.bets : [];
    const toIso = (v) => {
      if (!v) return v;
      const d = new Date(v);
      return Number.isNaN(d.getTime()) ? v : d.toISOString();
    };

    // Extração escolhida pelo jogador (banca + horário) e data real do sorteio.
    const payload = t.payload || {};
    const exList = Array.isArray(payload.extractions) ? payload.extractions : [];
    const ex = exList[0] || null;
    const exDate = ex?.date ? String(ex.date).slice(0, 10) : ex?.iso ? String(ex.iso).slice(0, 10) : null;
    const hora = /(\d{2}):(\d{2})/.exec(String(ex?.description || ex?.title || ""));
    const drawAtIso = exDate && hora
      ? new Date(`${exDate}T${hora[1]}:${hora[2]}:00-03:00`).toISOString()
      : null;
    const extractionLabel = (() => {
      if (!ex) return null;
      const desc = String(ex.description || ex.title || "").trim();
      if (!desc) return null;
      const m = /^(\d{2}:\d{2})\s*(.+)$/.exec(desc);
      return m ? `${m[2]} - ${m[1]}` : desc;
    })();

    // Rifa: informações conforme a rifa (título, prêmio, data real do sorteio)
    // e status cruzado com o sorteio dela — sem extração de bicho no comprovante.
    const isFaz = t.modality === "fazendinha" || t.gameType === "fazendinha";
    let raffleTitle = null;
    let rafflePrize = null;
    let raffleInfo = null;
    let effStatus = String(t.status || "open").toLowerCase();
    let effPrize = Number(t.prizeCents || 0);
    let raffleWinnerNumber = null;
    if (isFaz) {
      raffleInfo = await resolveRaffleInfo(t, null).catch(() => null);
      if (raffleInfo) {
        raffleTitle = raffleInfo.title;
        rafflePrize = raffleInfo.prizeDescription;
        const crossed = await crossRaffleStatus(t, raffleInfo).catch(() => ({ status: effStatus, prizeCents: effPrize, winnerNumber: null }));
        effStatus = crossed.status;
        effPrize = crossed.prizeCents;
        raffleWinnerNumber = crossed.winnerNumber;
      }
    }

    // Resultado oficial + prêmio de cada jogo conforme a tabela de pagamento.
    let results = null;
    let betDetails = null;
    let gamesMap = null;
    if (ex && !isFaz && t.status && t.status !== "open") {
      try {
        const banca = bancaKeyForExtraction(ex);
        const hoje = new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10);
        const draws = banca === "federal"
          ? await getFederal()
              .then((fed) =>
                fed && exDate && String(fed.iso).slice(0, 10) === exDate
                  ? [{ type: "popular", extractionName: "FEDERAL", extractionTime: fed.iso, drawResults: fed.drawResults }]
                  : []
              )
              .catch(() => [])
          : exDate && exDate < hoje
            ? await getBancaHistory(banca, Math.min(10, Math.max(1, Math.round((Date.parse(hoje) - Date.parse(exDate)) / 86400000) + 1))).catch(() => [])
            : await getBancaDraws(banca).catch(() => []);
        let draw = matchExtraction(ex, draws);
        if (!draw && !hora && exDate) {
          draw = draws.find((d) => String(d.extractionTime || "").slice(0, 10) === exDate) || null;
        }
        if (draw) {
          results = { type: t.modality || t.gameType || "popular", drawResults: draw.drawResults };
          gamesMap = {};
          for (const g of mergePayouts(getCatalogSeed()?.lotteries_popular?.games || [], await getBichoOverrides())) {
            gamesMap[Number(g.gameId)] = g;
          }
          betDetails = settleTicket({ payload, prizes: drawToPrizes(draw), games: gamesMap }).details;
          // se a tabela mudou desde a liquidação, a soma pode divergir do prêmio gravado:
          // nesse caso é melhor não afirmar prêmio por jogo do que mostrar valor errado.
          const somaDetalhes = betDetails.reduce((s, d) => s + (d.prizeCents || 0), 0);
          if (somaDetalhes !== Number(t.prizeCents || 0)) betDetails = null;
        }
      } catch {
        // o comprovante continua válido sem o resultado
      }
    }

    // Prêmio possível (bilhete em aberto do bicho): pela tabela vigente,
    // quanto o palpite paga se a faixa escolhida for sorteada.
    let potentialCents = 0;
    if (t.status === "open" && (t.modality === "popular" || t.gameType === "popular") && bets.length) {
      try {
        if (!gamesMap) {
          gamesMap = {};
          for (const g of mergePayouts(getCatalogSeed()?.lotteries_popular?.games || [], await getBichoOverrides())) {
            gamesMap[Number(g.gameId)] = g;
          }
        }
        for (const b of bets) {
          const game = gamesMap[Number(b.gameType ?? b.modalityId)];
          if (!game) continue;
          const guessList = Array.isArray(b.numbers) ? b.numbers : Array.isArray(b.guesses) ? b.guesses : [];
          const count = Math.max(1, guessList.length);
          const rawPerGuess = b.value ?? b.valuePerGuess ?? null;
          const perGuess = rawPerGuess != null && rawPerGuess !== ""
            ? Math.round(Number(typeof rawPerGuess === "object" ? rawPerGuess.value ?? rawPerGuess : rawPerGuess))
            : Math.floor(Number(b.totalValue ?? 0) / count);
          const parts = composedComponents(game, b.prize);
          if (parts && parts.length) {
            const stake = Math.floor(perGuess / parts.length);
            for (const part of parts) potentialCents += Math.floor(stake * prizeMultiplier(game, part)) * count;
          } else {
            potentialCents += Math.floor(perGuess * prizeMultiplier(game, b.prize)) * count;
          }
        }
      } catch {
        potentialCents = 0;
      }
    } else if (isFaz && effStatus === "open" && raffleInfo?.prizeCents > 0) {
      // rifa em aberto: prêmio possível é o prêmio da rifa
      potentialCents = raffleInfo.prizeCents;
    }

    // Sem o sorteio à mão: divide o prêmio total proporcional ao valor de cada aposta.
    const fallbackEarnedValue = (i) => {
      const prize = Number(effPrize || 0);
      if (!(prize > 0)) return null;
      if (bets.length <= 1) return moneyObj(prize);
      const total = bets.reduce((s, b) => s + Number(b.totalValue ?? b.value ?? 0), 0) || 1;
      const mine = Number(bets[i]?.totalValue ?? bets[i]?.value ?? 0);
      return moneyObj(Math.floor((prize * mine) / total));
    };

    const raffleDrawIso = isFaz && raffleInfo?.source === "house" && raffleInfo?.drawAt ? raffleInfo.drawAt : drawAtIso;
    const ticket = {
      id: t.id,
      type: t.modality || t.gameType || "popular",
      status: effStatus === "open" ? "pending" : effStatus || "pending",
      ticketNumber: t.ticketNumber,
      securityCode: t.securityCode,
      gameDate: t.gameDate,
      createdAt: toIso(t.createdAt),
      drawDate: toIso(raffleDrawIso || (t.gameDate ? `${String(t.gameDate).slice(0, 10)}T12:00:00.000Z` : t.createdAt)),
      raffleDate: toIso(raffleDrawIso || raffleDateFor(t)),
      lottery: isFaz ? null : extractionLabel,
      raffleTitle,
      rafflePrize,
      betsTotalValue: moneyObj(t.amountCents || 0),
      earnedTotalValue: moneyObj(effPrize || 0),
      potentialPrizeValue: potentialCents > 0 ? moneyObj(potentialCents) : null,
      canRepeat: false,
      casinoMetadata: null,
      bolaoV2: null,
      cancelledAt: null,
      results,
      isCancellable: effStatus === "open",
      cancellableUntil: null,
      betPlacedAt: toIso(t.createdAt),
      gamesPlayed: bets.map((b, i) => {
        const detail = betDetails ? betDetails[i] : null;
        const wonUnits = new Set((detail?.wins || []).flatMap((w) => String(w.guess || "").split(",")));
        if (isFaz && effStatus === "won" && raffleWinnerNumber != null) {
          for (const v of b.numbers || b.guesses || []) {
            const d = String(v).replace(/\D/g, "");
            if (Number(d) === Number(raffleWinnerNumber)) wonUnits.add(String(v));
          }
        }
        return {
          modalityId: b.gameType ?? b.modalityId ?? i,
          modalityName: isFaz && raffleTitle ? raffleTitle : displayModality(b.modalityName) || displayModality(t.modality) || "Aposta",
          title: isFaz && raffleTitle ? raffleTitle : displayModality(b.title || b.modalityName) || displayModality(t.modality) || "Aposta",
          prize: b.prize != null ? String(b.prize) : "",
          guessId: String(i),
          guesses: (b.numbers || b.guesses || []).map((v, gi) => {
            const digits = String(v);
            const guessId = `${i}-${gi}`;
            return {
              value: digits,
              guessId,
              isWon: wonUnits.has(digits),
              __serializable__: {
                obj: "LotteryGuessValue",
                args: [
                  {
                    value: digits,
                    guessId,
                    gameId: Number(b.gameType ?? b.modalityId ?? 1),
                    slotLength: 1,
                    minSlots: digits.length,
                    maxSlots: digits.length,
                  },
                ],
              },
            };
          }),
          totalValue: moneyObj(Number(b.totalValue ?? b.value ?? 0)),
          earnedValue: detail
            ? detail.prizeCents > 0
              ? moneyObj(detail.prizeCents)
              : null
            : fallbackEarnedValue(i),
          isGift: false,
          unitValue: moneyObj(Number(b.totalValue ?? b.value ?? 0)),
        };
      }),
    };
    if (apiSubpath.endsWith("/simple")) {
      const args = {
        type: ticket.type,
        status: ticket.status,
        ticketNumber: ticket.ticketNumber,
        securityCode: ticket.securityCode,
        gameDate: ticket.gameDate,
        betsTotalValue: 0,
        earnedTotalValue: 0,
        gamesPlayed: [],
      };
      return {
        status: 200,
        body: { ticket: { __serializable__: { obj: "Ticket", args: [args] }, ...ticket } },
      };
    }
    return { status: 200, body: { ticket } };
  }

  if (apiSubpath === "/gateway/user/ticket/cancel" && method === "POST") {
    const r = await callRpc("mp_rpc_ticket_cancel", {
      p_token: token,
      p_ticket_number: String(body.ticketNumber || ""),
      p_security_code: String(body.securityCode || ""),
    });
    return { status: r.ok ? 200 : r.status || 400, body: r };
  }

  // ---- Calculadora de prêmios ----
  if (apiSubpath === "/internal/calculator" && method === "POST") {
    const game = body.game && typeof body.game === "object" ? body.game : body;
    const type = String(game.type || "popular");
    const cents = Math.max(0, Math.round(Number(game.amount ?? 0) * 100));

    if (type === "concurso") {
      const mods = getCatalogSeed()?.lotteries_concursos_modalities?.modalities || [];
      const mod = mods.find((m) => String(m.id) === String(game.gameId));
      const prizes = [];
      if (mod) {
        for (const sf of mod.sizeFixedData || []) {
          for (const pa of sf.lstPagoQtdAcertos || []) {
            const acertos = Number(pa.qtdAcertos ?? pa.acertos ?? pa.qtd ?? 0);
            const valor = Number(pa.valorPago ?? pa.valor ?? pa.prizeCents ?? 0);
            if (acertos > 0 && valor > 0) prizes.push({ dozensAmount: acertos, paidValue: moneyObj(valor) });
          }
        }
      }
      return {
        status: 200,
        body: {
          calculation: {
            type: "concurso",
            gameId: mod?.id ?? game.gameId ?? null,
            gameName: mod?.name ?? game.gameName ?? "Loteria",
            amount: cents / 100,
            prizes,
          },
        },
      };
    }

    // Jogo do Bicho: usa a tabela de premiação vigente (com os ajustes do admin).
    const games = await getPopularGamesMerged();
    const g = games.find((x) => String(x.gameId) === String(game.gameId));
    if (!g) return { status: 404, body: { success: false, message: "Jogo não encontrado" } };

    const choose = (n, k) => {
      n = Number(n);
      k = Number(k);
      if (!Number.isFinite(n) || !Number.isFinite(k) || n < k || k <= 0) return 1;
      let r = 1;
      for (let i = 1; i <= k; i++) r = (r * (n - k + i)) / i;
      return Math.round(r);
    };
    // unidades por combinação: terno exige 3, duque/grupo combinado/passe exigem 2
    const need = Number(g.gameId) === 59 || Number(g.gameId) === 69 ? 3 : 2;
    const combos = game.isCombination
      ? Math.max(1, choose(Number(game.combinationDozens) || need, need))
      : 1;

    const tableMultiplier = (label) => {
      const found = (g.prizes || []).find((p) => p.value === label || p.label === label);
      return Number(found?.multiplier) || Number(g.multiplier) || 0;
    };
    const composed = (label) =>
      (g.composedPrizes || []).find((c) => c.value === label)?.prizes?.map((p) => p.value) || null;

    const paidFor = (label) => {
      const parts = composed(label);
      if (parts && parts.length) {
        const stake = Math.floor(cents / parts.length);
        return parts.reduce((sum, part) => sum + Math.floor((stake * tableMultiplier(part)) / combos), 0);
      }
      return Math.floor((cents * tableMultiplier(label)) / combos);
    };

    const prizes = [];
    for (const p of g.prizes || []) {
      prizes.push({ prize: { label: p.label, value: p.value }, paidValue: moneyObj(paidFor(p.value)) });
    }
    for (const c of g.composedPrizes || []) {
      if (prizes.some((p) => p.prize.value === c.value)) continue;
      prizes.push({ prize: { label: c.value, value: c.value }, paidValue: moneyObj(paidFor(c.value)) });
    }
    const baseMultiplier = Math.floor(tableMultiplier((g.prizes || [])[0]?.value) / combos);

    return {
      status: 200,
      body: {
        calculation: {
          type: "popular",
          gameId: g.gameId,
          gameName: g.name,
          amount: cents / 100,
          baseMultiplier,
          isInversion: !!game.isInversion,
          isCombination: !!game.isCombination,
          prizes,
        },
      },
    };
  }

  // ---- Preferences & Cart ----
  if (apiSubpath === "/internal/user/preferences" && method === "GET") {
    const r = await callRpc("mp_rpc_preferences_get", { p_token: token });
    const prefs = r.preferences || {};
    // apostas modelo antigas podem vir sem prize/guesses e quebram a tela do bicho
    prefs.popularBetModels = sanitizeBetModels(prefs.popularBetModels);
    const tours = prefs.tours || {};
    prefs.tours = {
      ...tours,
      entries: tours.entries || tours.progress || {},
      readOnly: !!tours.readOnly,
    };
    return { status: 200, body: prefs };
  }

  if (apiSubpath.startsWith("/internal/user/preferences/") && method === "PUT") {
    const sub = apiSubpath.slice("/internal/user/preferences/".length);
    const patch = {};
    if (sub === "popular/modalities") patch.popularModalities = body.values ?? body;
    else if (sub === "popular/prizes") patch.popularPrizes = body.values ?? body;
    else if (sub === "popular/extractions") patch.popularExtractions = body.values ?? body;
    else if (sub === "tours") patch.tours = { progress: body.progress ?? body };
    const r = await callRpc("mp_rpc_preferences_update", { p_token: token, p_patch: patch });
    return { status: r.ok ? 200 : 401, body: { ...(r.preferences || {}), success: !!r.ok } };
  }

  if (apiSubpath === "/internal/user/cart" || apiSubpath.startsWith("/internal/user/cart/")) {
    const getPrefs = async () => {
      const r = await callRpc("mp_rpc_preferences_get", { p_token: token });
      const prefs = (r && r.preferences) || {};
      prefs.popularBetModels = sanitizeBetModels(prefs.popularBetModels);
      return prefs;
    };
    if (method === "GET") {
      const prefs = await getPrefs();
      return {
        status: 200,
        body: {
          cart: prefs.cart || [],
          betModels: Array.isArray(prefs.popularBetModels) ? prefs.popularBetModels : [],
        },
      };
    }

    if (apiSubpath === "/internal/user/cart/bet-models") {
      const prefs = await getPrefs();
      let list = Array.isArray(prefs.popularBetModels) ? prefs.popularBetModels.slice() : [];
      let id = body.id;
      if (id === null || id === undefined || typeof id === "string") {
        id = list.reduce((max, m) => Math.max(max, Number(m.id) || 0), 0) + 1;
        list.push({
          id,
          name: String(body.name || "Aposta favorita " + id),
          bets: body.bets || [],
          createdAt: body.createdAt || new Date().toISOString(),
        });
      } else {
        list = list.map((m) =>
          Number(m.id) === Number(id)
            ? { ...m, name: body.name ?? m.name, bets: body.bets ?? m.bets }
            : m
        );
      }
      list = sanitizeBetModels(list);
      const r = await callRpc("mp_rpc_preferences_update", {
        p_token: token,
        p_patch: { popularBetModels: list },
      });
      return { status: r.ok ? 200 : 401, body: { success: !!r.ok, id } };
    }

    if (apiSubpath === "/internal/user/cart/bet-models/remove") {
      const prefs = await getPrefs();
      const list = (Array.isArray(prefs.popularBetModels) ? prefs.popularBetModels : []).filter(
        (m) => String(m.id) !== String(body.id)
      );
      const r = await callRpc("mp_rpc_preferences_update", {
        p_token: token,
        p_patch: { popularBetModels: list },
      });
      return { status: r.ok ? 200 : 401, body: { success: !!r.ok } };
    }

    const r = await callRpc("mp_rpc_preferences_update", {
      p_token: token,
      p_patch: { cart: body },
    });
    return { status: 200, body: { ...(r.preferences || {}), success: !!r.ok } };
  }

  // ---- Notifications & Affiliates ----
  if (apiSubpath === "/gateway/notifications/list") {
    const r = await callRpc("mp_rpc_notifications_list", { p_token: token });
    // O banco ainda guarda textos da marca antiga (A Nacional): rebranda na saída.
    const rebrand = (v) =>
      String(v ?? "")
        .replace(/à A Nacional/g, "ao Sistema Diamante")
        .replace(/A Nacional/g, "Sistema Diamante");
    const items = (r.items || []).map((it) => ({ ...it, title: rebrand(it.title), message: rebrand(it.message) }));
    return {
      status: 200,
      body: {
        success: true,
        message: `${r.totalRecords || 0} notificação(ões) encontrada(s)`,
        page: 1,
        pageSize: 20,
        totalRecords: r.totalRecords || 0,
        totalUnread: r.totalUnread || 0,
        items,
      },
    };
  }

  if (apiSubpath.startsWith("/gateway/notifications/")) {
    return { status: 200, body: { success: true } };
  }

  if (apiSubpath === "/gateway/affiliate/friends") {
    const r = await callRpc("mp_rpc_affiliate_friends", { p_token: token });
    return { status: 200, body: { friends: r.friends || [] } };
  }

  // Default clean JSON fallback for unimplemented secondary analytics/external embeds
  return {
    status: 200,
    body: { ok: true, success: true },
  };
}
