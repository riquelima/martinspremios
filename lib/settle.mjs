// Motor de liquidação das apostas populares contra o resultado do Jogo do Bicho.
// Regras confirmadas: melhor faixa da tabela do jogo que casar, comparação por
// grupo/milhar/centena/dezena (com invertidas), prêmio = valor x multiplicador,
// arredondado para baixo no centavo e liquidado uma única vez por extração.

const SUPPORTED = {
  4: "group", // Grupo
  813: "group", // Passe Seco
  83: "group", // Passe Virado
  1: "milhar",
  19: "milharInverted",
  2: "centena",
  29: "centenaInverted",
  3: "dezena",
  39: "dezenaInverted",
};

function pad2(v) {
  return String(v ?? "").replace(/\D/g, "").padStart(2, "0").slice(-2);
}

// "1 ao 5" -> [1,5]; "1 e 1/5" -> [1,5]; "1/5" -> [1,5]
export function parsePrizeRange(label) {
  const s = String(label ?? "").trim();
  if (!s) return null;
  // "1 e 1/5" (valor 1.15) tem premiação própria ainda não definida pelo operador.
  if (/1\s*e\s*1\s*\/\s*5/i.test(s) || s === "1.15") return null;
  let m = /^(\d+)\.(\d+)$/.exec(s);
  if (m) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    return a && b && a <= b ? [a, b] : null;
  }
  m = /(\d+)\s*(?:ao|e|\/)\s*(\d+)/i.exec(s);
  if (!m) return null;
  const a = Number(m[1]);
  const b = Number(m[2]);
  if (!a || !b || a > b) return null;
  return [a, b];
}

export function prizeMultiplier(game, label) {
  const prizes = Array.isArray(game?.prizes) ? game.prizes : [];
  const exact = prizes.find((p) => p.value === label || p.label === label);
  if (exact && Number(exact.multiplier) > 0) return Number(exact.multiplier);
  return Number(game?.multiplier) || 0;
}

function sliceNumber(prizeNumber, kind) {
  const n = String(prizeNumber || "").replace(/\D/g, "");
  if (kind === "milhar" || kind === "milharInverted") return n.padStart(4, "0").slice(-4);
  if (kind === "centena" || kind === "centenaInverted") return n.padStart(4, "0").slice(-3);
  if (kind === "dezena" || kind === "dezenaInverted") return n.padStart(4, "0").slice(-2);
  return n;
}

function sameDigits(a, b, inverted) {
  if (a === b) return true;
  if (!inverted) return false;
  return a.split("").sort().join("") === b.split("").sort().join("");
}

/**
 * Retorna { won, multiplier, position, reason } para um palpite.
 * prizes: [{ position: 1, number: "1269", group: "18" }]
 */
export function settleGuess({ game, guess, prizeLabel, prizes }) {
  const kind = SUPPORTED[Number(game?.gameId)];
  const range = parsePrizeRange(prizeLabel) || [1, 10];
  const multiplier = prizeMultiplier(game, prizeLabel);
  const base = { won: false, multiplier: 0, position: null };

  if (!kind || !multiplier) {
    return { ...base, reason: kind ? "multiplicador ausente" : "jogo não suportado" };
  }

  const inRange = (p) => prizes.filter((x) => x.position >= range[0] && x.position <= range[1]);
  const candidates = inRange();

  for (const p of candidates) {
    if (kind === "group") {
      if (pad2(guess) === pad2(p.group)) {
        return { won: true, multiplier, position: p.position };
      }
      continue;
    }
    const inverted = kind.endsWith("Inverted");
    const target = sliceNumber(p.number, kind);
    const mine = String(guess || "").replace(/\D/g, "").padStart(target.length, "0").slice(-target.length);
    if (sameDigits(mine, target, inverted)) {
      return { won: true, multiplier, position: p.position };
    }
  }
  return { ...base, reason: "não premiado" };
}

/**
 * Liquida um bilhete inteiro. games: mapa gameId -> jogo do catálogo.
 * Retorna { prizeCents, details: [...] }.
 */
export function settleTicket({ payload, prizes, games }) {
  const bets = Array.isArray(payload?.bets) ? payload.bets : [];
  let prizeCents = 0;
  const details = [];
  for (const b of bets) {
    const game = games?.[b.gameType];
    const value = Math.round(Number(b.value ?? b.totalValue ?? 0));
    const numbers = Array.isArray(b.numbers) ? b.numbers : [];
    let best = null;
    for (const g of numbers) {
      const r = settleGuess({ game, guess: g, prizeLabel: b.prize, prizes });
      if (r.won && (!best || r.multiplier > best.multiplier)) best = r;
    }
    if (best) {
      const winCents = Math.floor(value * best.multiplier);
      prizeCents += winCents;
      details.push({ gameId: b.gameType, guess: numbers.join(","), position: best.position, multiplier: best.multiplier, valueCents: value, prizeCents: winCents });
    } else {
      details.push({ gameId: b.gameType, guess: numbers.join(","), lost: true });
    }
  }
  return { prizeCents, details };
}

// "10:00 PT BA" + data -> encontra a extração ao vivo correspondente (sorteio ~20 min depois).
export function matchExtraction(extraction, draws) {
  const time = /(\d{2}):(\d{2})/.exec(String(extraction?.description || ""));
  if (!time) return null;
  const betMinutes = Number(time[1]) * 60 + Number(time[2]);
  const sameDay = (draws || []).filter((d) => String(d.extractionTime || "").slice(0, 10) === String(extraction.date || "").slice(0, 10));
  let best = null;
  for (const d of sameDay) {
    const t = new Date(d.extractionTime);
    const drawMinutes = t.getUTCHours() * 60 + t.getUTCMinutes() - 180; // BRT = UTC-3
    const drawLocal = drawMinutes % 1440;
    const delta = drawLocal - betMinutes;
    if (delta >= 0 && delta <= 45 && (!best || delta < best.delta)) best = { draw: d, delta };
  }
  return best ? best.draw : null;
}

export function drawToPrizes(draw) {
  return (draw?.drawResults || []).map((r, i) => ({
    position: i + 1,
    number: r.resultNumber,
    group: r.groupNumber,
  }));
}
