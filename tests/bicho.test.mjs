import assert from "node:assert/strict";
import test from "node:test";
import { bancaKeyForExtraction, parseBanca } from "../lib/bicho.mjs";

const html = `
<div class="titulo">PT-RIO, RJ, 21:20, CORUJA - Resultado do dia 16/12/2026 (Quarta-feira)</div>
<table>
  <tr><td>1º</td><td>3757</td><td>15</td><td>Jacaré</td></tr>
  <tr><td>2º</td><td>4029</td><td>08</td><td>Camelo</td></tr>
  <tr><td>3º</td><td>6755</td><td>14</td><td>Gato</td></tr>
  <tr><td>4º</td><td>0623</td><td>06</td><td>Cabra</td></tr>
  <tr><td>5º</td><td>5760</td><td>15</td><td>Jacaré</td></tr>
</table>
<p>Resultado da PT-RIO, das 21:20 do dia 16/12/2026</p>
<div class="titulo">PT-RIO, RJ, 18:00, PT - Resultado do dia 16/12/2026 (Quarta-feira)</div>
<table>
  <tr><td>1º</td><td>1269</td><td>18</td><td>Porco</td></tr>
  <tr><td>2º</td><td>6909</td><td>03</td><td>Burro</td></tr>
</table>
<p>Resultado da PT-RIO, das 18:00 do dia 16/12/2026</p>
`;

test("parseBanca lê horários e prêmios de qualquer banca", () => {
  const draws = parseBanca(html, { name: "PT-RIO", category: "RIO" });
  assert.equal(draws.length, 2);
  const primeiro = draws.find((d) => d.raffleId === 2120);
  assert.ok(primeiro, "extração das 21:20");
  assert.equal(primeiro.extractionName, "PT-RIO");
  assert.equal(primeiro.extractionCategory, "RIO");
  assert.equal(primeiro.drawResults.length, 5);
  assert.deepEqual(primeiro.drawResults[0], { prizePosition: "1º", resultNumber: "3757", groupNumber: "15", groupName: "Jacaré" });
  // horário de Brasília convertido para UTC
  assert.equal(primeiro.extractionTime, new Date("2026-12-16T21:20:00-03:00").toISOString());
});

test("cada extração aponta para a banca certa", () => {
  const casos = [
    [{ title: "18:00 PT RJ", categoryName: "RIO" }, "rio"],
    [{ title: "10:00 PT BA", categoryName: "BAHIA" }, "bahia"],
    [{ title: "21:00 MALUCA BA" }, "maluca"],
    [{ title: "19:20 SP", categoryName: "SÃO PAULO" }, "sp"],
    [{ title: "08:00 Nacional" }, "nacional"],
    [{ title: "07:20 Look Goiás" }, "look"],
    [{ title: "10:35 LOTECE-CE" }, "lotece"],
    [{ title: "10:40 LOTEP PB" }, "lotep"],
    [{ title: "22:00 Federal", isFederal: true }, "federal"],
    [{ title: "extração sem nome" }, "bahia"],
  ];
  for (const [extraction, esperado] of casos) {
    assert.equal(bancaKeyForExtraction(extraction), esperado, JSON.stringify(extraction));
  }
});
