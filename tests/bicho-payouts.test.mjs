import assert from "node:assert/strict";
import test from "node:test";
import { mergePayouts, sanitizeOverride } from "../lib/bicho-payouts.mjs";

const games = [
  {
    gameId: 4,
    name: "Grupo",
    multiplier: 20,
    prizes: [
      { label: "1 ao 1", value: "1.1", multiplier: 20 },
      { label: "1 ao 5", value: "1.5", multiplier: 4 },
    ],
  },
  { gameId: 1, name: "Milhar", multiplier: 8000, prizes: [] },
];

test("sem ajustes mantém o catálogo original", () => {
  assert.deepEqual(mergePayouts(games, {}), games);
  assert.deepEqual(mergePayouts(games, null)[0], games[0]);
});

test("aplica multiplicador base e por faixa", () => {
  const out = mergePayouts(games, { 4: { multiplier: 30, prizes: { "1.5": 8 } } });
  assert.equal(out[0].multiplier, 30);
  assert.equal(out[0].prizes[0].multiplier, 20); // faixa não alterada
  assert.equal(out[0].prizes[1].multiplier, 8);
  assert.equal(out[1].multiplier, 8000); // outro jogo intacto
});

test("ignora valores inválidos", () => {
  const out = mergePayouts(games, { 4: { multiplier: 0, prizes: { "1.5": -3 } } });
  assert.equal(out[0].multiplier, 20);
  assert.equal(out[0].prizes[1].multiplier, 4);
});

test("sanitizeOverride descarta lixo", () => {
  assert.deepEqual(sanitizeOverride({ multiplier: "25", prizes: { "1.1": "30", x: "abc", y: 0 } }), {
    multiplier: 25,
    prizes: { "1.1": 30 },
  });
  assert.deepEqual(sanitizeOverride({}), {});
});
