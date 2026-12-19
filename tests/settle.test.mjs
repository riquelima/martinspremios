import assert from "node:assert/strict";
import test from "node:test";
import { drawToPrizes, matchExtraction, parsePrizeRange, settleGuess, settleTicket } from "../lib/settle.mjs";

const grupo = { gameId: 4, multiplier: 20, prizes: [{ label: "1 ao 5", value: "1.5", multiplier: 4 }, { label: "1 ao 1", value: "1.1", multiplier: 20 }] };
const milhar = { gameId: 1, multiplier: 8000, prizes: [{ label: "1 ao 1", value: "1.1", multiplier: 8000 }, { label: "1 ao 5", value: "1.5", multiplier: 1600 }] };
const centena = { gameId: 2, multiplier: 820, prizes: [{ label: "1 ao 1", multiplier: 820 }, { label: "1 ao 5", multiplier: 164 }] };
const dezena = { gameId: 3, multiplier: 82, prizes: [{ label: "1 ao 1", multiplier: 82 }, { label: "1 ao 5", multiplier: 16 }] };
const milharInv = { gameId: 19, multiplier: 8000, prizes: [{ label: "1 ao 1", multiplier: 8000 }] };

const prizes = [
  { position: 1, number: "1269", group: "18" },
  { position: 2, number: "6909", group: "03" },
  { position: 3, number: "8780", group: "20" },
  { position: 4, number: "2254", group: "14" },
  { position: 5, number: "8611", group: "03" },
];

test("parsePrizeRange", () => {
  assert.deepEqual(parsePrizeRange("1 ao 5"), [1, 5]);
  assert.deepEqual(parsePrizeRange("10 ao 10"), [10, 10]);
  assert.equal(parsePrizeRange("1 e 1/5"), null);
  assert.deepEqual(parsePrizeRange("1.5"), [1, 5]);
  assert.deepEqual(parsePrizeRange("2.10"), [2, 10]);
  assert.equal(parsePrizeRange("1.15"), null);
  assert.deepEqual(parsePrizeRange("1"), [1, 1]);
  assert.deepEqual(parsePrizeRange("10"), [10, 10]);
});

const prizes10 = [
  { position: 1, number: "1269", group: "18" },
  { position: 2, number: "6909", group: "03" },
  { position: 3, number: "8780", group: "20" },
  { position: 4, number: "2254", group: "14" },
  { position: 5, number: "8611", group: "03" },
  { position: 6, number: "1009", group: "03" },
  { position: 7, number: "2318", group: "05" },
  { position: 8, number: "4418", group: "05" },
  { position: 9, number: "1191", group: "23" },
  { position: 10, number: "8823", group: "06" },
];

const duqueDezena = { gameId: 7, multiplier: 300, prizes: [{ label: "1 ao 5", value: "1.5", multiplier: 300 }, { label: "6 ao 10", value: "6.10", multiplier: 300 }] };
const ternoGrupo = { gameId: 6, multiplier: 200, prizes: [{ label: "1 ao 5", value: "1.5", multiplier: 200 }, { label: "6 ao 10", value: "6.10", multiplier: 200 }] };
const duqueGrupo = { gameId: 8, multiplier: 20, prizes: [{ label: "1 ao 5", value: "1.5", multiplier: 20 }, { label: "6 ao 10", value: "6.10", multiplier: 20 }] };
const palpitão = { gameId: 606, multiplier: 800, prizes: [{ label: "1/5", value: "1.5", multiplier: 800 }] };
const passeSeco = { gameId: 813, multiplier: 90, prizes: [{ label: "1 ao 5", value: "1.5", multiplier: 90 }] };
const passeVirado = { gameId: 83, multiplier: 45, prizes: [{ label: "1 ao 5", value: "1.5", multiplier: 45 }] };
const milharCentena = { gameId: 12, multiplier: 4400, prizes: [{ label: "1 ao 1", value: "1.1", multiplier: 4400 }, { label: "1 ao 5", value: "1.5", multiplier: 880 }] };
const grupoCombinado = { gameId: 49, multiplier: 300, prizes: [{ label: "1 ao 5", value: "1.5", multiplier: 60 }, { label: "1", value: "1", multiplier: 300 }] };

test("duque de dezena: as duas dezenas na faixa (qualquer ordem)", () => {
  assert.equal(settleGuess({ game: duqueDezena, guess: "0969", prizeLabel: "1.5", prizes: prizes10 }).won, true);
  assert.equal(settleGuess({ game: duqueDezena, guess: "0969", prizeLabel: "1.5", prizes: prizes10 }).multiplier, 300);
  assert.equal(settleGuess({ game: duqueDezena, guess: "0900", prizeLabel: "1.5", prizes: prizes10 }).won, false);
  // 69 está fora da faixa 6-10, então não paga nessa faixa
  assert.equal(settleGuess({ game: duqueDezena, guess: "0969", prizeLabel: "6.10", prizes: prizes10 }).won, false);
});

test("terno de grupo: os três grupos na faixa", () => {
  assert.equal(settleGuess({ game: ternoGrupo, guess: "180320", prizeLabel: "1 ao 5", prizes: prizes10 }).won, true);
  assert.equal(settleGuess({ game: ternoGrupo, guess: "18032014", prizeLabel: "1 ao 5", prizes: prizes10 }).won, true);
  assert.equal(settleGuess({ game: ternoGrupo, guess: "180325", prizeLabel: "1 ao 5", prizes: prizes10 }).won, false);
});

test("duque de grupo: os dois grupos na faixa", () => {
  assert.equal(settleGuess({ game: duqueGrupo, guess: "0318", prizeLabel: "1.5", prizes: prizes10 }).won, true);
  assert.equal(settleGuess({ game: duqueGrupo, guess: "0314", prizeLabel: "1.5", prizes: prizes10 }).won, true);
  assert.equal(settleGuess({ game: duqueGrupo, guess: "0323", prizeLabel: "1.5", prizes: prizes10 }).won, false);
});

test("milhar centena paga a tabela do jogo quando a milhar acerta", () => {
  const r = settleGuess({ game: milharCentena, guess: "1269", prizeLabel: "1.1", prizes: prizes10 });
  assert.equal(r.won, true);
  assert.equal(r.multiplier, 4400);
  assert.equal(settleGuess({ game: milharCentena, guess: "9999", prizeLabel: "1.1", prizes: prizes10 }).won, false);
});

test("palpitão: todas as dezenas sorteadas na faixa estão no palpite", () => {
  const guess = "6909801161110918234491" + "00010203040506070809" + "10";
  // dezenas sorteadas 1-5: 69,09,80,54,11
  const todas = ["69", "09", "80", "54", "11", "00", "01", "02", "03", "04", "05", "06", "07", "08", "10", "12", "13", "14", "15", "16"].join("");
  assert.equal(settleGuess({ game: palpitão, guess: todas, prizeLabel: "1/5", prizes: prizes10 }).won, true);
  const faltaUma = ["69", "09", "80", "54", "00", "01", "02", "03", "04", "05", "06", "07", "08", "10", "12", "13", "14", "15", "16", "17"].join("");
  assert.equal(settleGuess({ game: palpitão, guess: faltaUma, prizeLabel: "1/5", prizes: prizes10 }).won, false);
  assert.ok(guess.length >= 40);
});

test("passe seco: grupos consecutivos na ordem escolhida", () => {
  // posições 1-2: grupos 18,03
  assert.equal(settleGuess({ game: passeSeco, guess: "1803", prizeLabel: "1 ao 5", prizes: prizes10 }).won, true);
  assert.equal(settleGuess({ game: passeSeco, guess: "0318", prizeLabel: "1 ao 5", prizes: prizes10 }).won, false);
  // 18 (pos1) e 20 (pos3) não são consecutivos
  assert.equal(settleGuess({ game: passeSeco, guess: "1820", prizeLabel: "1 ao 5", prizes: prizes10 }).won, false);
});

test("passe virado: grupos consecutivos em qualquer ordem", () => {
  assert.equal(settleGuess({ game: passeVirado, guess: "0318", prizeLabel: "1 ao 5", prizes: prizes10 }).won, true);
  assert.equal(settleGuess({ game: passeVirado, guess: "1820", prizeLabel: "1 ao 5", prizes: prizes10 }).won, false);
});

test("grupo combinado: ambos na faixa na ordem; single cobra par consecutivo", () => {
  assert.equal(settleGuess({ game: grupoCombinado, guess: "1803", prizeLabel: "1.5", prizes: prizes10 }).won, true);
  assert.equal(settleGuess({ game: grupoCombinado, guess: "0318", prizeLabel: "1.5", prizes: prizes10 }).won, false);
  assert.equal(settleGuess({ game: grupoCombinado, guess: "1803", prizeLabel: "1", prizes: prizes10 }).won, true);
  assert.equal(settleGuess({ game: grupoCombinado, guess: "0318", prizeLabel: "1", prizes: prizes10 }).won, false);
});

test("settleTicket: vários palpites vencedores somam (valor por palpite)", () => {
  const games = { 4: grupo };
  const payload = { bets: [{ gameType: 4, prize: "1 ao 5", numbers: ["18", "03"], value: "100", totalValue: "200" }] };
  const r = settleTicket({ payload, prizes: prizes10, games });
  assert.equal(r.prizeCents, 100 * 4 + 100 * 4);
});

test("settleTicket: combinado não expandido rateia o valor entre as combinações", () => {
  const duqueDezenaCombinado = { gameId: 79, multiplier: 300, prizes: [{ label: "1 ao 5", value: "1.5", multiplier: 300 }, { label: "6 ao 10", value: "6.10", multiplier: 300 }] };
  const games = { 79: duqueDezenaCombinado };
  // palpite único com 3 dezenas -> 3 combinações, valor por palpite R$3,00 rateado: R$1,00 por combinação
  const payload = { bets: [{ gameType: 79, prize: "1.5", numbers: ["690980"], value: "300", totalValue: "300" }] };
  const r = settleTicket({ payload, prizes: prizes10, games });
  // 69, 09 e 80 saíram no top-5: as 3 combinações vencem, R$1,00 cada
  assert.equal(r.prizeCents, 100 * 300 * 3);
});

test("settleTicket: combinado já expandido paga cada combinação vencedora", () => {
  const duqueDezenaCombinado = { gameId: 79, multiplier: 300, prizes: [{ label: "1 ao 5", value: "1.5", multiplier: 300 }] };
  const games = { 79: duqueDezenaCombinado };
  const payload = { bets: [{ gameType: 79, prize: "1.5", numbers: ["6909", "6980", "0980"], value: "100", totalValue: "300" }] };
  const r = settleTicket({ payload, prizes: prizes10, games });
  assert.equal(r.prizeCents, 100 * 300 * 3);
});

test("settleTicket: prêmio composto 1 e 1/5 divide o valor entre as faixas", () => {
  const milharComposto = {
    gameId: 1,
    multiplier: 8000,
    prizes: [
      { label: "1 ao 1", value: "1.1", multiplier: 8000 },
      { label: "1 ao 5", value: "1.5", multiplier: 1600 },
      { label: "1 e 1/5", value: "1.15", multiplier: 533, hideMultiplier: true },
    ],
    composedPrizes: [{ value: "1.15", prizes: [{ value: "1" }, { value: "1.5" }] }],
  };
  const games = { 1: milharComposto };
  const hit1 = settleTicket({ payload: { bets: [{ gameType: 1, prize: "1.15", numbers: ["1269"], value: "100" }] }, prizes: prizes10, games });
  assert.equal(hit1.prizeCents, 50 * 8000 + 50 * 1600);
  const hit3 = settleTicket({ payload: { bets: [{ gameType: 1, prize: "1 e 1/5", numbers: ["8780"], value: "100" }] }, prizes: prizes10, games });
  assert.equal(hit3.prizeCents, 50 * 1600);
});

test("settleTicket: duque aceita números como lista de unidades", () => {
  const games = { 7: duqueDezena };
  const payload = { bets: [{ gameType: 7, prize: "1.5", numbers: ["69", "09"], value: "100" }] };
  const r = settleTicket({ payload, prizes: prizes10, games });
  assert.equal(r.prizeCents, 100 * 300);
});

test("aceita o código da faixa salvo no bilhete (1.1)", () => {
  const r = settleGuess({ game: milhar, guess: "1269", prizeLabel: "1.1", prizes });
  assert.equal(r.won, true);
  assert.equal(r.multiplier, 8000);
});

test("grupo paga quando o animal está na faixa", () => {
  const r = settleGuess({ game: grupo, guess: "18", prizeLabel: "1 ao 5", prizes });
  assert.equal(r.won, true);
  assert.equal(r.position, 1);
  assert.equal(r.multiplier, 4);
});

test("grupo no 1º prêmio usa a faixa 1 ao 1", () => {
  const r = settleGuess({ game: grupo, guess: "18", prizeLabel: "1 ao 1", prizes });
  assert.equal(r.won, true);
  assert.equal(r.multiplier, 20);
});

test("grupo fora da faixa não paga", () => {
  const r = settleGuess({ game: grupo, guess: "18", prizeLabel: "2 ao 2", prizes });
  assert.equal(r.won, false);
});

test("milhar exato no 1º prêmio", () => {
  const r = settleGuess({ game: milhar, guess: "1269", prizeLabel: "1 ao 1", prizes });
  assert.equal(r.won, true);
  assert.equal(r.multiplier, 8000);
});

test("milhar que só aparece no 5º prêmio paga a faixa menor", () => {
  const r = settleGuess({ game: milhar, guess: "8611", prizeLabel: "1 ao 5", prizes });
  assert.equal(r.won, true);
  assert.equal(r.position, 5);
  assert.equal(r.multiplier, 1600);
});

test("centena usa os três últimos dígitos", () => {
  const r = settleGuess({ game: centena, guess: "269", prizeLabel: "1 ao 1", prizes });
  assert.equal(r.won, true);
  assert.equal(r.multiplier, 820);
});

test("dezena usa os dois últimos dígitos", () => {
  const r = settleGuess({ game: dezena, guess: "09", prizeLabel: "1 ao 5", prizes });
  assert.equal(r.won, true);
  assert.equal(r.position, 2);
});

test("milhar invertida aceita permutação", () => {
  const r = settleGuess({ game: milharInv, guess: "9621", prizeLabel: "1 ao 1", prizes });
  assert.equal(r.won, true);
});

test("número errado não paga", () => {
  const r = settleGuess({ game: milhar, guess: "0001", prizeLabel: "1 ao 5", prizes });
  assert.equal(r.won, false);
});

test("jogo não suportado é ignorado", () => {
  const r = settleGuess({ game: { gameId: 999 }, guess: "1", prizeLabel: "1 ao 5", prizes });
  assert.equal(r.won, false);
  assert.match(r.reason, /não suportado/);
});

test("settleTicket soma os prêmios do bilhete", () => {
  const games = { 1: milhar, 4: grupo };
  const payload = {
    bets: [
      { gameType: 1, prize: "1 ao 1", numbers: ["1269"], value: "100" },
      { gameType: 4, prize: "1 ao 5", numbers: ["18"], value: "100" },
      { gameType: 1, prize: "1 ao 1", numbers: ["0001"], value: "100" },
    ],
  };
  const r = settleTicket({ payload, prizes, games });
  assert.equal(r.prizeCents, 100 * 8000 + 100 * 4);
  assert.equal(r.details.length, 3);
  assert.equal(r.details[2].lost, true);
});

test("drawToPrizes converte a extração", () => {
  const draw = { drawResults: [{ resultNumber: "1269", groupNumber: "18" }] };
  assert.deepEqual(drawToPrizes(draw), [{ position: 1, number: "1269", group: "18" }]);
});

test("matchExtraction acha o sorteio da mesma data até 45 min depois", () => {
  const draws = [
    { extractionTime: "2026-12-09T13:20:00.000Z", extractionName: "PARATODOS" },
    { extractionTime: "2026-12-09T15:20:00.000Z", extractionName: "PARATODOS" },
  ];
  const hit = matchExtraction({ date: "2026-12-09", description: "10:00 PT BA" }, draws);
  assert.equal(hit.extractionTime, "2026-12-09T13:20:00.000Z");
  const miss = matchExtraction({ date: "2026-12-10", description: "10:00 PT BA" }, draws);
  assert.equal(miss, null);
});

test("matchExtraction acha sorteio noturno (21:20 BRT = 00:20 UTC do dia seguinte)", () => {
  const draws = [{ extractionTime: "2026-12-19T00:20:00.000Z", extractionName: "PARATODOS" }];
  const hit = matchExtraction({ date: "2026-12-18", description: "21:00 PT BA" }, draws);
  assert.equal(hit?.extractionTime, "2026-12-19T00:20:00.000Z");
  const miss = matchExtraction({ date: "2026-12-19", description: "21:00 PT BA" }, draws);
  assert.equal(miss, null);
});
