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
