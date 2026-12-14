import assert from "node:assert/strict";
import test from "node:test";
import { mapWithdrawHistory } from "../lib/withdraw.mjs";

test("mapeia o histórico de saques para o formato do app", () => {
  const [item] = mapWithdrawHistory([
    { id: 7, value: 1234, pixKey: "x", status: "pending", createdAt: "2026-12-14T10:00:00Z" },
  ]);
  assert.equal(item.id, 7);
  assert.equal(item.amount, 1234);
  assert.equal(item.requestDate, "2026-12-14T10:00:00Z");
  assert.equal(item.statusId, 1);
  assert.equal(item.statusName, "Pendente");
  assert.equal(item.authorizationCode, "7");
  assert.equal(item.pixKey, "x");
});

test("mapeia status pagos, recusados e cancelados", () => {
  const items = mapWithdrawHistory([
    { id: 1, value: 100, status: "paid" },
    { id: 2, value: 100, status: "rejected" },
    { id: 3, value: 100, status: "cancelled" },
  ]);
  assert.deepEqual(items.map((i) => i.statusId), [2, 3, 3]);
  assert.deepEqual(items.map((i) => i.statusName), ["Pago", "Recusado", "Cancelado"]);
});

test("aceita item já no formato do app e lista vazia", () => {
  const [item] = mapWithdrawHistory([
    { id: 9, amount: 500, requestDate: "2026-01-01", statusId: 2, statusName: "Pago", authorizationCode: "AB12" },
  ]);
  assert.equal(item.amount, 500);
  assert.equal(item.statusId, 2);
  assert.equal(item.authorizationCode, "AB12");
  assert.deepEqual(mapWithdrawHistory(null), []);
});
