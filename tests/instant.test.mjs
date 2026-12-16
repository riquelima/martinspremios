import assert from "node:assert/strict";
import test from "node:test";
import { ANIMALS, animalOfGroup, groupOfDezena, groupPosition, makeDraw } from "../lib/instant.mjs";

test("grupo da dezena segue a regra clássica do bicho", () => {
  assert.equal(groupOfDezena(1), 1);
  assert.equal(groupOfDezena(4), 1);
  assert.equal(groupOfDezena(5), 2);
  assert.equal(groupOfDezena(69), 18); // Porco
  assert.equal(groupOfDezena(97), 25); // Vaca
  assert.equal(groupOfDezena(0), 25); // 00 também é Vaca
  assert.equal(animalOfGroup(18), "Porco");
  assert.equal(animalOfGroup(26), null);
  assert.equal(ANIMALS.length, 25);
});

test("sorteio gera prêmios válidos e determinístico com rand fixo", () => {
  const draw = makeDraw(() => 0.5, 5);
  assert.equal(draw.length, 5);
  for (const p of draw) {
    assert.match(p.number, /^\d{4}$/);
    assert.match(p.group, /^\d{2}$/);
    assert.ok(Number(p.group) >= 1 && Number(p.group) <= 25);
  }
  assert.equal(draw[0].number, "5000");
  assert.equal(draw[0].group, "25"); // dezena 00 → Vaca
});

test("posição do grupo no sorteio", () => {
  const draw = [
    { number: "1269", group: "18" },
    { number: "6909", group: "03" },
    { number: "8780", group: "20" },
  ];
  assert.equal(groupPosition(draw, 18), 1);
  assert.equal(groupPosition(draw, 3), 2);
  assert.equal(groupPosition(draw, 25), null);
});
