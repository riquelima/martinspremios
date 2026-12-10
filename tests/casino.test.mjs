import assert from "node:assert/strict";
import test from "node:test";
import { toCents, toUnits } from "../lib/casino.mjs";

test("toCents converte unidades da moeda em centavos", () => {
  assert.equal(toCents(10), 1000);
  assert.equal(toCents(25.5), 2550);
  assert.equal(toCents(0.25), 25);
  assert.equal(toCents("1.99"), 199);
  assert.equal(toCents(0), 0);
});

test("toCents recusa valores inválidos", () => {
  assert.ok(Number.isNaN(toCents("abc")));
  assert.ok(Number.isNaN(toCents(undefined)));
});

test("toUnits converte centavos em unidades", () => {
  assert.equal(toUnits(2550), 25.5);
  assert.equal(toUnits(0), 0);
  assert.equal(toUnits(null), 0);
});
