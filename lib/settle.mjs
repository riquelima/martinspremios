// Motor de liquidação das apostas populares contra o resultado do Jogo do Bicho.
// Regras: melhor faixa da tabela do catálogo que casar, comparação por
// grupo/milhar/centena/dezena (com invertidas), prêmios por palpite somados
// (cada palpite vale o seu valuePerGuess), multiplicador da tabela,
// arredondado para baixo no centavo, liquidado uma única vez por extração.
//
// Modalidades de vários números (Duque/Terno e combinados): todos os números
// do palpite precisam aparecer na faixa de prêmios escolhida, em posições
// distintas, em qualquer ordem. Nos combinados o frontend pode enviar os
// palpites já expandidos (um por combinação) ou um palpite único com vários
// números; neste caso as combinações são geradas aqui e o valor é rateado.
//
// Prêmios compostos da tabela (ex.: "1 e 1/5", "1 ao 10" de Duque/Terno) são
// apostas divididas entre as faixas componentes, como o frontend faz ao
// montar o carrinho: metade do valor em cada faixa, cada uma pagando a sua.

const SIMPLE = {
  4: "group", // Grupo
  1: "milhar",
  19: "milharInverted",
  2: "centena",
  29: "centenaInverted",
  3: "dezena",
  39: "dezenaInverted",
  12: "milharTiet", // Milhar Centena (dividendos do catálogo; milhar decide)
  129: "milharTietInverted",
};

// kind -> { unit: "group"|"dezena", need: n, combinado?: bool, ordem?: "adjacent"|"orderedRange"|"adjacentSingle" }
const MULTI = {
  7: { unit: "dezena", need: 2 }, // Duque de Dezena
  8: { unit: "group", need: 2 }, // Duque de Grupo
  6: { unit: "group", need: 3 }, // Terno de Grupo
  5: { unit: "dezena", need: 3 }, // Terno de Dezena
  79: { unit: "dezena", need: 2, combinado: true }, // Duque de Dezena Combinado
  89: { unit: "group", need: 2, combinado: true }, // Duque de Grupo Combinado
  59: { unit: "dezena", need: 3, combinado: true }, // Terno de Dezena Combinado
  69: { unit: "group", need: 3, combinado: true }, // Terno de Grupo Combinado
  49: { unit: "group", need: 2, ordem: "grupoCombinado" }, // Grupo Combinado
  813: { unit: "group", need: 2, ordem: "adjacentOrdered" }, // Passe Seco
  83: { unit: "group", need: 2, ordem: "adjacentAny" }, // Passe Virado
};

const PALPITAO_ID = 606;

function pad2(v) {
  return String(v ?? "").replace(/\D/g, "").padStart(2, "0").slice(-2);
}

// "15" -> [1,5]; "10" -> [10]; "123" -> [1,2,3] (busca crescente, como o frontend)
function parseSingleValues(s) {
  const digits = String(s || "").replace(/\D/g, "");
  if (!digits) return null;
  const rec = (pos, prev, acc) => {
    if (pos === digits.length) return acc.length ? acc : null;
    for (let len = 1; pos + len <= digits.length; len++) {
      const v = Number(digits.slice(pos, pos + len));
      if (v > prev && v >= 1 && v <= 10) {
        const hit = rec(pos + len, v, [...acc, v]);
        if (hit) return hit;
      }
    }
    return null;
  };
  return rec(0, 0, []);
}

// Converte o rótulo/código salvo no bilhete para o valor da tabela ("1 ao 5"->"1.5", "1/5"->"1.5", "1 e 1/5"->"1.15")
export function normalizePrizeValue(game, label) {
  const s = String(label ?? "").trim();
  if (!s) return null;
  const prizes = Array.isArray(game?.prizes) ? game.prizes : [];
  const exact = prizes.find((p) => p.value === s || p.label === s);
  if (exact) return exact.value;
  if (/1\s*e\s*1\s*\/\s*5/i.test(s) || s === "1.15") return "1.15";
  let m = /^(\d+)\s*(?:ao|\/)\s*(\d+)$/i.exec(s);
  if (m) return `${Number(m[1])}.${Number(m[2])}`;
  if (/^\d+(?:\.\d+)?$/.test(s)) return s;
  return s;
}

// "1 ao 5" -> [1,5]; "1.5" -> [1,5]; "1" -> [1,1]; "1 e 1/5"/"1.15" -> null (composto)
export function parsePrizeRange(label) {
  const raw = normalizePrizeValue(null, label);
  if (!raw || raw === "1.15") return null;
  const dotted = /^(\d+)\.(\d+)$/.exec(raw);
  if (dotted) {
    const a = Number(dotted[1]);
    const b = Number(dotted[2]);
    return a && b && a <= b ? [a, b] : null;
  }
  const singles = parseSingleValues(raw);
  if (!singles) return null;
  return [singles[0], singles[singles.length - 1]];
}

// Posições de prêmio da faixa: [1..5], [3], [1,5]...
export function prizePositions(game, label) {
  const raw = normalizePrizeValue(game, label);
  if (!raw || raw === "1.15") return null;
  const dotted = /^(\d+)\.(\d+)$/.exec(raw);
  if (dotted) {
    const a = Number(dotted[1]);
    const b = Number(dotted[2]);
    if (!a || !b || a > b) return null;
    return Array.from({ length: b - a + 1 }, (_, i) => a + i);
  }
  return parseSingleValues(raw);
}

export function prizeMultiplier(game, label) {
  const prizes = Array.isArray(game?.prizes) ? game?.prizes : [];
  const raw = normalizePrizeValue(game, label);
  const exact = prizes.find((p) => p.value === label || p.label === label || p.value === raw);
  if (exact && Number(exact.multiplier) > 0) return Number(exact.multiplier);
  // Faixa "single" permitida pelo app (ex.: só o 1º prêmio): usa a faixa "n ao n" da tabela.
  const singles = raw && !String(raw).includes(".") ? parseSingleValues(raw) : null;
  if (singles && singles.length === 1) {
    const range = prizes.find((p) => p.value === `${singles[0]}.${singles[0]}`);
    if (range && Number(range.multiplier) > 0) return Number(range.multiplier);
  }
  return Number(game?.multiplier) || 0;
}

// Faixas componentes de um prêmio composto da tabela, ou null.
export function composedComponents(game, label) {
  const raw = normalizePrizeValue(game, label);
  const composed = (Array.isArray(game?.composedPrizes) ? game.composedPrizes : []).find(
    (c) => c.value === raw
  );
  if (!composed?.prizes?.length) return null;
  return composed.prizes.map((p) => p.value);
}

function sliceNumber(prizeNumber, kind) {
  const n = String(prizeNumber || "").replace(/\D/g, "");
  if (kind === "milhar" || kind === "milharInverted" || kind === "milharTiet" || kind === "milharTietInverted")
    return n.padStart(4, "0").slice(-4);
  if (kind === "centena" || kind === "centenaInverted") return n.slice(-3);
  if (kind === "dezena" || kind === "dezenaInverted") return n.slice(-2);
  return n;
}

function sameDigits(a, b, inverted) {
  if (a === b) return true;
  if (!inverted) return false;
  return a.split("").sort().join("") === b.split("").sort().join("");
}

function prizeUnit(prize, unit) {
  if (unit === "group") return pad2(prize.group);
  return String(prize.number || "").replace(/\D/g, "").padStart(4, "0").slice(-2);
}

// Fatia um palpite em unidades de 2 dígitos ("0918" -> ["09","18"]).
function chunkUnits(guess, unitSize = 2) {
  if (Array.isArray(guess)) {
    return guess.map((u) => String(u ?? "").replace(/\D/g, "").padStart(unitSize, "0").slice(-unitSize));
  }
  const digits = String(guess ?? "").replace(/\D/g, "");
  const out = [];
  for (let i = 0; i < digits.length; i += unitSize) out.push(digits.slice(i, i + unitSize));
  return out;
}

function combinations(items, k) {
  if (k <= 0 || items.length < k) return [];
  if (k === items.length) return [items.slice()];
  const [first, ...rest] = items;
  const withFirst = combinations(rest, k - 1).map((c) => [first, ...c]);
  return [...withFirst, ...combinations(rest, k)];
}

// Casa cada unidade escolhida com uma posição distinta da faixa.
function matchAllUnits(units, candidates, unit) {
  const used = new Set();
  const matched = [];
  for (const u of units) {
    const hit = candidates.find(
      (p) => !used.has(p.position) && prizeUnit(p, unit) === u
    );
    if (!hit) return null;
    used.add(hit.position);
    matched.push(hit);
  }
  return matched;
}

function adjacentHit(units, candidates, unit, ordered) {
  for (let i = 0; i + 1 < candidates.length; i++) {
    const a = candidates[i];
    const b = candidates[i + 1];
    if (b.position !== a.position + 1) continue;
    const ga = prizeUnit(a, unit);
    const gb = prizeUnit(b, unit);
    if (ordered ? ga === units[0] && gb === units[1] : gb === units[0] && ga === units[1]) {
      return b;
    }
    if (!ordered && ga === units[0] && gb === units[1]) return b;
  }
  return null;
}

/**
 * Retorna { won, multiplier, position, reason } para um palpite.
 * prizes: [{ position: 1, number: "1269", group: "18" }]
 */
export function settleGuess({ game, guess, prizeLabel, prizes }) {
  const gameId = Number(game?.gameId);
  const base = { won: false, multiplier: 0, position: null };

  if (composedComponents(game, prizeLabel)) {
    return { ...base, reason: "prêmio composto (liquidado por partes no bilhete)" };
  }
  const positions = prizePositions(game, prizeLabel) || [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].slice(0, 10);
  const known = SIMPLE[gameId] || MULTI[gameId] || gameId === PALPITAO_ID;
  if (!known) return { ...base, reason: "jogo não suportado" };
  const multiplier = prizeMultiplier(game, prizeLabel);
  if (!multiplier) return { ...base, reason: "multiplicador ausente" };

  const wanted = new Set(positions);
  const candidates = (prizes || [])
    .filter((x) => wanted.has(x.position))
    .sort((a, b) => a.position - b.position);

  // Palpitão: as dezenas sorteadas na faixa precisam estar entre as dezenas escolhidas.
  if (gameId === PALPITAO_ID) {
    let units = chunkUnits(guess);
    units = units.map((u) => u.padStart(2, "0"));
    // Palpite como lista de unidades numéricas curtas
    if (Array.isArray(guess)) units = chunkUnits(guess);
    if (!units.length || !candidates.length) return { ...base, reason: "não premiado" };
    const set = new Set(units);
    const won = candidates.every((p) => set.has(prizeUnit(p, "dezena")));
    return won
      ? { won: true, multiplier, position: candidates[0].position }
      : { ...base, reason: "não premiado" };
  }

  const multi = MULTI[gameId];
  if (multi) {
    let units = Array.isArray(guess)
      ? chunkUnits(guess)
      : chunkUnits(String(guess ?? "").replace(/\D/g, "").padStart(multi.need * 2, "0"));
    if (multi.ordem === "adjacentOrdered" || multi.ordem === "adjacentAny") {
      if (units.length !== 2) return { ...base, reason: "não premiado" };
      const hit = adjacentHit(units, candidates, multi.unit, multi.ordem === "adjacentOrdered");
      return hit
        ? { won: true, multiplier, position: hit.position }
        : { ...base, reason: "não premiado" };
    }
    if (multi.ordem === "grupoCombinado") {
      if (units.length !== 2) return { ...base, reason: "não premiado" };
      const isSingle = positions.length === 1 && !String(normalizePrizeValue(game, prizeLabel) || "").includes(".");
      if (isSingle) {
        const start = positions[0];
        const a = (prizes || []).find((p) => p.position === start);
        const b = (prizes || []).find((p) => p.position === start + 1);
        const won =
          a && b && prizeUnit(a, multi.unit) === units[0] && prizeUnit(b, multi.unit) === units[1];
        return won
          ? { won: true, multiplier, position: start }
          : { ...base, reason: "não premiado" };
      }
      const firstA = candidates.find((p) => prizeUnit(p, multi.unit) === units[0]);
      const thenB = firstA
        ? candidates.find((p) => p.position > firstA.position && prizeUnit(p, multi.unit) === units[1])
        : null;
      return thenB
        ? { won: true, multiplier, position: thenB.position }
        : { ...base, reason: "não premiado" };
    }
    // Duque/Terno (e combinados): todas as unidades na faixa, em qualquer ordem.
    // Palpite com mais unidades que o mínimo (combinado não expandido): vence se alguma combinação vencer.
    const combos =
      units.length > multi.need ? combinations(units, multi.need) : [units];
    for (const combo of combos) {
      if (combo.length < multi.need) continue;
      const matched = matchAllUnits(combo, candidates, multi.unit);
      if (matched) {
        const lastPos = Math.max(...matched.map((p) => p.position));
        return { won: true, multiplier, position: lastPos };
      }
    }
    return { ...base, reason: "não premiado" };
  }

  const kind = SIMPLE[gameId];
  if (!kind) return { ...base, reason: "jogo não suportado" };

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

function guessUnitsOf(gameId, guess) {
  const multi = MULTI[gameId];
  if (gameId === PALPITAO_ID) return chunkUnits(guess).map((u) => u.padStart(2, "0"));
  if (!multi) return null;
  if (Array.isArray(guess)) return chunkUnits(guess);
  const digits = String(guess ?? "").replace(/\D/g, "");
  const padded = digits.length < multi.need * 2 ? digits.padStart(multi.need * 2, "0") : digits;
  return chunkUnits(padded);
}

// Normaliza a lista de palpites de uma aposta para strings de palpite.
// Jogos de vários números também podem vir como lista de unidades (["09","18"]).
function normalizeGuesses(gameId, numbers) {
  const list = Array.isArray(numbers) ? numbers : [numbers];
  const multi = MULTI[gameId];
  const isMulti = Boolean(multi) || gameId === PALPITAO_ID;
  if (!isMulti || !list.length) return list.map((g) => (Array.isArray(g) ? g.join("") : g));
  const allShort =
    list.length > 1 &&
    list.every((g) => !Array.isArray(g) && String(g).replace(/\D/g, "").length <= 2);
  const allArrays = list.every((g) => Array.isArray(g));
  if (allShort || allArrays) {
    const joined = list.map((g) => (Array.isArray(g) ? g.join("") : String(g).replace(/\D/g, "").padStart(2, "0"))).join("");
    return [joined];
  }
  return list.map((g) => (Array.isArray(g) ? g.join("") : g));
}

/**
 * Liquida um bilhete inteiro. games: mapa gameId -> jogo do catálogo.
 * Retorna { prizeCents, details: [...] }. Cada palpite premiado paga
 * valuePerGuess x multiplicador da tabela; palpites vencedores somam.
 */
export function settleTicket({ payload, prizes, games }) {
  const bets = Array.isArray(payload?.bets) ? payload.bets : [];
  let prizeCents = 0;
  const details = [];

  for (const b of bets) {
    const gameId = Number(b.gameType ?? b.gameId);
    const game = games?.[b.gameType] || games?.[b.gameId];
    const numbers = Array.isArray(b.numbers) ? b.numbers : [];
    const guesses = normalizeGuesses(gameId, numbers);

    const rawPerGuess = b.value ?? b.valuePerGuess ?? null;
    let perGuessCents;
    if (rawPerGuess != null && rawPerGuess !== "") {
      perGuessCents = Math.round(
        Number(typeof rawPerGuess === "object" ? rawPerGuess.value ?? rawPerGuess : rawPerGuess)
      );
    } else if (b.totalValue != null) {
      const total = Math.round(
        Number(typeof b.totalValue === "object" ? b.totalValue.value ?? b.totalValue : b.totalValue)
      );
      perGuessCents = Math.floor(total / Math.max(1, guesses.length));
    } else {
      perGuessCents = 0;
    }
    if (!Number.isFinite(perGuessCents) || perGuessCents < 0) perGuessCents = 0;

    let betPrize = 0;
    let firstWin = null;
    const wins = [];

    const evaluate = (prizeLabel, stakeCents) => {
      const multi = MULTI[gameId];
      for (const guess of guesses) {
        const units = guessUnitsOf(gameId, guess);
        // Combinado não expandido: palpite único com mais unidades que a combinação.
        if (multi?.combinado && units && units.length > multi.need) {
          const combos = combinations(units, multi.need);
          const stakePerCombo = Math.floor(stakeCents / Math.max(1, combos.length));
          for (const combo of combos) {
            const r = settleGuess({ game, guess: combo.join(""), prizeLabel, prizes });
            if (r.won) {
              const winCents = Math.floor(stakePerCombo * r.multiplier);
              betPrize += winCents;
              wins.push({ guess: combo.join(","), position: r.position, multiplier: r.multiplier, prizeCents: winCents });
              if (!firstWin) firstWin = r;
            }
          }
          continue;
        }
        const r = settleGuess({ game, guess, prizeLabel, prizes });
        if (r.won) {
          const winCents = Math.floor(stakeCents * r.multiplier);
          betPrize += winCents;
          wins.push({ guess: String(guess), position: r.position, multiplier: r.multiplier, prizeCents: winCents });
          if (!firstWin) firstWin = r;
        }
      }
    };

    const components = composedComponents(game, b.prize);
    if (components) {
      // Prêmio composto: valor dividido entre as faixas componentes, cada uma pagando a sua tabela.
      const stakePerComponent = Math.floor(perGuessCents / components.length);
      for (const component of components) evaluate(component, stakePerComponent);
    } else {
      evaluate(b.prize, perGuessCents);
    }

    prizeCents += betPrize;
    if (betPrize > 0) {
      details.push({
        gameId,
        guess: numbers.join(","),
        position: firstWin?.position ?? null,
        multiplier: firstWin?.multiplier ?? 0,
        valueCents: perGuessCents,
        prizeCents: betPrize,
        wins,
      });
    } else {
      details.push({ gameId, guess: numbers.join(","), lost: true });
    }
  }
  return { prizeCents, details };
}

// "10:00 PT BA" + data -> encontra a extração ao vivo correspondente (sorteio ~20 min depois).
export function matchExtraction(extraction, draws) {
  const time = /(\d{2}):(\d{2})/.exec(String(extraction?.description || ""));
  if (!time) return null;
  const betMinutes = Number(time[1]) * 60 + Number(time[2]);
  // "mesmo dia" é o dia em Brasília: sorteio das 21:20 BRT sai como 00:20 UTC do dia seguinte
  const sameDay = (draws || []).filter((d) => {
    const t = new Date(d.extractionTime || "");
    if (Number.isNaN(t.getTime())) return false;
    return new Date(t.getTime() - 3 * 3600 * 1000).toISOString().slice(0, 10) === String(extraction.date || "").slice(0, 10);
  });
  let best = null;
  for (const d of sameDay) {
    const t = new Date(d.extractionTime);
    const drawMinutes = t.getUTCHours() * 60 + t.getUTCMinutes() - 180; // BRT = UTC-3
    const drawLocal = ((drawMinutes % 1440) + 1440) % 1440;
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
