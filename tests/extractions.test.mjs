import assert from "node:assert/strict";
import test from "node:test";
import { buildExtractions, buildTodayExtractions } from "../lib/extractions.mjs";

const byDate = {
  "2026-12-04": [
    { id: 92, title: "19:20 SP", visualTime: "19:20", blockingTime: "19:15", date: "2026-12-04", blockingDateTime: "2026-12-04T22:15:00.000Z" },
    { id: 52, title: "18:00 PT RJ", visualTime: "18:00", blockingTime: "18:15", date: "2026-12-04", blockingDateTime: "2026-12-04T21:15:00.000Z" },
  ],
  "2026-12-05": [
    { id: 1, title: "08:20 SP", visualTime: "08:20", blockingTime: "08:15", date: "2026-12-05" },
    { id: 2, title: "11:00 PT RJ", visualTime: "11:00", blockingTime: "10:55", date: "2026-12-05" },
    { id: 3, title: "21:00 PT RJ", visualTime: "21:00", blockingTime: "20:55", date: "2026-12-05" },
  ],
};

test("usa o dia mais completo como grade de hoje", () => {
  const out = buildTodayExtractions(byDate, "2026-12-16");
  assert.deepEqual(Object.keys(out), ["2026-12-16"]);
  assert.equal(out["2026-12-16"].length, 3);
  assert.deepEqual(out["2026-12-16"].map((x) => x.title), ["08:20 SP", "11:00 PT RJ", "21:00 PT RJ"]);
});

test("recalcula data e bloqueio para hoje em Brasília (UTC-3)", () => {
  const out = buildTodayExtractions(byDate, "2026-12-16")["2026-12-16"];
  assert.ok(out.every((x) => x.date === "2026-12-16"));
  const pt = out.find((x) => x.title === "21:00 PT RJ");
  assert.equal(pt.blockingDateTime, "2026-12-16T23:55:00.000Z"); // 20:55 BRT
  const sp = out.find((x) => x.title === "08:20 SP");
  assert.equal(sp.blockingDateTime, "2026-12-16T11:15:00.000Z"); // 08:15 BRT
});

test("filtra apenas Bahia (e Federal quando pedido)", () => {
  const catalogo = {
    "2026-12-05": [
      { id: 1, title: "10:00 PT BA", visualTime: "10:00", categoryName: "BAHIA", isFederal: false },
      { id: 2, title: "09:00 PT RJ", visualTime: "09:00", categoryName: "RIO", isFederal: false },
      { id: 3, title: "19:00 FEDERAL", visualTime: "19:00", categoryName: "FEDERAL", isFederal: true },
    ],
  };
  const so = buildTodayExtractions(catalogo, "2026-12-16", { categories: ["BAHIA"] });
  assert.deepEqual(so["2026-12-16"].map((x) => x.title), ["10:00 PT BA"]);
  const comFederal = buildTodayExtractions(catalogo, "2026-12-16", { categories: ["BAHIA"], keepFederal: true });
  assert.deepEqual(comFederal["2026-12-16"].map((x) => x.title), ["10:00 PT BA", "19:00 FEDERAL"]);
});

test("gera hoje + 7 dias com bloqueios recalculados", () => {
  const out = buildExtractions(byDate, "2026-12-16", { days: 8 });
  const dias = Object.keys(out);
  assert.equal(dias.length, 8);
  assert.equal(dias[0], "2026-12-16");
  assert.equal(dias[7], "2026-12-23");
  assert.ok(out["2026-12-23"].every((x) => x.date === "2026-12-23"));
  const pt = out["2026-12-17"].find((x) => x.title === "21:00 PT RJ");
  assert.equal(pt.blockingDateTime, "2026-12-17T23:55:00.000Z");
});

test("catálogo vazio devolve vazio", () => {
  assert.deepEqual(buildTodayExtractions({}, "2026-12-16"), {});
  assert.deepEqual(buildTodayExtractions(null, "2026-12-16"), {});
});
