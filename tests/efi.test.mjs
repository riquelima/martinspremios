import assert from "node:assert/strict";
import test from "node:test";
import {
  amountToCents,
  centsToAmount,
  createEfiClient,
  depositIdFromPayoutId,
  payoutIdForDeposit,
  payoutSplit,
} from "../lib/efi.mjs";
import {
  extractPixEvents,
  handleEfiWebhook,
  startEfiDeposit,
  verifyWebhookSecret,
} from "../lib/efi-deposits.mjs";
import { handleSupabaseApi } from "../lib/supabase-backend.mjs";

const DEPOSIT_ID = "11111111-2222-4333-8444-555555555555";

function jsonResponse(status, payload) {
  return { status, body: JSON.stringify(payload) };
}

function fakeTransport(routes) {
  const calls = [];
  const transport = async (method, path, headers, body) => {
    calls.push({ method, path, headers, body: body ? JSON.parse(body) : undefined });
    const key = `${method} ${path}`;
    const route = routes[key] || routes[`${method} ${path.split("?")[0]}`];
    if (!route) return jsonResponse(404, { mensagem: `no route ${key}` });
    return typeof route === "function" ? route(calls, headers, body) : route;
  };
  transport.calls = calls;
  return transport;
}

const baseConfig = {
  clientId: "id",
  clientSecret: "secret",
  sandbox: true,
  pfxBase64: "",
  passphrase: "",
  certPem: "cert",
  keyPem: "key",
  pixKey: "pix-key",
  payoutKey: "destination-key",
  payoutCpf: "",
  feePercent: 2,
  webhookUrl: "",
  webhookHmac: "",
  webhookSkipMtls: false,
};

test("money helpers convert cents and decimal amounts", () => {
  assert.equal(centsToAmount(1000), "10.00");
  assert.equal(centsToAmount(5), "0.05");
  assert.equal(amountToCents("10.00"), 1000);
  assert.equal(amountToCents("10,01"), 1001);
  assert.equal(amountToCents("1.234,56"), 123456);
  assert.equal(amountToCents(12.5), 1250);
  assert.equal(amountToCents("abc"), 0);
});

test("payoutSplit keeps the provider fee", () => {
  assert.deepEqual(payoutSplit(10000, 2), { feeCents: 200, payoutCents: 9800 });
  assert.deepEqual(payoutSplit(1050, 2), { feeCents: 21, payoutCents: 1029 });
  assert.deepEqual(payoutSplit(1, 2), { feeCents: 0, payoutCents: 1 });
  assert.deepEqual(payoutSplit(100, 0), { feeCents: 0, payoutCents: 100 });
});

test("payout id is stable and maps back to the deposit id", () => {
  const idEnvio = payoutIdForDeposit(DEPOSIT_ID);
  assert.equal(idEnvio, "11111111222243338444555555555555");
  assert.equal(depositIdFromPayoutId(idEnvio), DEPOSIT_ID);
  assert.equal(depositIdFromPayoutId("not-a-deposit"), null);
});

test("webhook secret comparison is exact", () => {
  assert.equal(verifyWebhookSecret("abc", "abc"), true);
  assert.equal(verifyWebhookSecret("abc", "abd"), false);
  assert.equal(verifyWebhookSecret("", "abc"), false);
  assert.equal(verifyWebhookSecret("abc", ""), false);
});

test("extractPixEvents reads Efí callback items", () => {
  const events = extractPixEvents({
    pix: [{ txid: "t1", endToEndId: "E1", valor: "10.00" }, { idEnvio: "x" }],
  });
  assert.deepEqual(events, [
    { txid: "t1", endToEndId: "E1", valorCents: 1000, idEnvio: "" },
    { txid: "", endToEndId: "", valorCents: 0, idEnvio: "x" },
  ]);
  assert.deepEqual(extractPixEvents({}), []);
});

test("Efí client caches the OAuth token and retries once on 401", async () => {
  let tokenCalls = 0;
  let chargeCalls = 0;
  const transport = fakeTransport({
    "POST /oauth/token": () => {
      tokenCalls += 1;
      return jsonResponse(200, { access_token: `tok${tokenCalls}`, expires_in: 3600 });
    },
    "POST /v2/cob": () => jsonResponse(201, { txid: "abc", pixCopiaECola: "CODE" }),
    "GET /v2/cob/abc": () => {
      chargeCalls += 1;
      if (chargeCalls === 1) return jsonResponse(401, { mensagem: "expirado" });
      return jsonResponse(200, { txid: "abc", status: "ATIVA" });
    },
  });
  const efi = createEfiClient(baseConfig, { transport });

  const charge = await efi.createImmediateCharge({ amountCents: 1000, description: "Depósito" });
  assert.equal(charge.txid, "abc");
  assert.equal(tokenCalls, 1);

  const detail = await efi.getCharge("abc");
  assert.equal(detail.status, "ATIVA");
  assert.equal(tokenCalls, 2, "401 forces a new token");
  assert.equal(chargeCalls, 2, "request is retried once");

  const createCall = transport.calls.find((c) => c.path === "/v2/cob");
  assert.deepEqual(createCall.body, {
    calendario: { expiracao: 3600 },
    valor: { original: "10.00" },
    chave: "pix-key",
    solicitacaoPagador: "Depósito",
  });
});

test("Efí client surfaces API errors", async () => {
  const transport = fakeTransport({
    "POST /oauth/token": jsonResponse(200, { access_token: "tok", expires_in: 3600 }),
    "POST /v2/cob": jsonResponse(400, { mensagem: "chave Pix inválida" }),
  });
  const efi = createEfiClient(baseConfig, { transport });
  await assert.rejects(
    () => efi.createImmediateCharge({ amountCents: 100 }),
    /chave Pix inválida/
  );
});

test("Efí client sends payout to the destination key", async () => {
  const transport = fakeTransport({
    "POST /oauth/token": jsonResponse(200, { access_token: "tok", expires_in: 3600 }),
    "PUT /v3/gn/pix/abc123": jsonResponse(200, { status: "EM_PROCESSAMENTO", id: "po1" }),
  });
  const efi = createEfiClient(baseConfig, { transport });
  const res = await efi.sendPix({ idEnvio: "abc123", amountCents: 9800, pixKey: "dest", cpf: "12345678909" });
  assert.equal(res.status, "EM_PROCESSAMENTO");
  const call = transport.calls.find((c) => c.path === "/v3/gn/pix/abc123");
  assert.deepEqual(call.body, {
    valor: "98.00",
    pagador: { chave: "pix-key" },
    favorecido: { chave: "dest", cpf: "12345678909" },
  });
});

test("startEfiDeposit creates the charge, the deposit and the provider link", async () => {
  const rpcCalls = [];
  const callRpc = async (fn, params) => {
    rpcCalls.push({ fn, params });
    if (fn === "mp_rpc_wallet_deposit") return { ok: true, id: DEPOSIT_ID, code: "CODE", status: "pending" };
    if (fn === "mp_rpc_deposit_attach_provider") return { ok: true };
    return { ok: false };
  };
  const efi = {
    createImmediateCharge: async () => ({ txid: "tx1", pixCopiaECola: "CODE" }),
  };
  const res = await startEfiDeposit({
    efi,
    callRpc,
    token: "session",
    amountCents: 1000,
    promotionCode: "PROMO",
    user: { name: "Ana", cpf: "12345678909" },
  });
  assert.deepEqual(res, { ok: true, id: DEPOSIT_ID, code: "CODE", status: "pending", txid: "tx1" });
  assert.equal(rpcCalls[0].fn, "mp_rpc_wallet_deposit");
  assert.equal(rpcCalls[1].fn, "mp_rpc_deposit_attach_provider");
  assert.equal(rpcCalls[1].params.p_txid, "tx1");
});

test("startEfiDeposit reports charge and link failures", async () => {
  const failingEfi = {
    createImmediateCharge: async () => {
      throw new Error("fora do ar");
    },
  };
  const r1 = await startEfiDeposit({ efi: failingEfi, callRpc: async () => ({}), token: "t", amountCents: 100 });
  assert.equal(r1.ok, false);
  assert.equal(r1.status, 502);

  const efi = { createImmediateCharge: async () => ({ txid: "tx1", pixCopiaECola: "CODE" }) };
  const callRpc = async (fn) =>
    fn === "mp_rpc_wallet_deposit" ? { ok: true, id: DEPOSIT_ID } : { ok: false, message: "sem permissão" };
  const r2 = await startEfiDeposit({ efi, callRpc, token: "t", amountCents: 100 });
  assert.equal(r2.ok, false);
  assert.equal(r2.message, "sem permissão");
});

test("webhook credits once and pays out 98% of a paid charge", async () => {
  const rpcCalls = [];
  let confirmed = false;
  const callRpc = async (fn, params) => {
    rpcCalls.push({ fn, params });
    if (fn === "mp_rpc_confirm_deposit_by_txid") {
      if (confirmed) return { ok: true, already: true, depositId: DEPOSIT_ID, amountCents: 1000, payoutStatus: null };
      confirmed = true;
      return { ok: true, depositId: DEPOSIT_ID, amountCents: 1000 };
    }
    if (fn === "mp_rpc_deposit_set_payout") return { ok: true };
    return { ok: false };
  };
  const payouts = [];
  const efi = {
    getCharge: async () => ({
      status: "CONCLUIDA",
      pix: [{ endToEndId: "E1", valor: "10.00" }],
    }),
    sendPix: async (args) => {
      payouts.push(args);
      return { status: "EM_PROCESSAMENTO", id: "po1" };
    },
    getSentPix: async () => ({ status: "PROCESSADO" }),
  };
  const body = { pix: [{ txid: "tx1", endToEndId: "E1", valor: "10.00" }] };

  const r1 = await handleEfiWebhook({ body, efi, callRpc, destinationKey: "dest", feePercent: 2 });
  assert.equal(r1.retry, false);
  assert.equal(r1.processed[0].credited, true);
  assert.equal(payouts.length, 1);
  assert.equal(payouts[0].amountCents, 980);
  assert.equal(payouts[0].pixKey, "dest");

  const r2 = await handleEfiWebhook({ body, efi, callRpc, destinationKey: "dest", feePercent: 2 });
  assert.equal(r2.processed[0].already, true);
  assert.equal(payouts.length, 1, "no double payout");

  const payoutUpdate = rpcCalls.find((c) => c.fn === "mp_rpc_deposit_set_payout");
  assert.equal(payoutUpdate.params.p_deposit_id, DEPOSIT_ID);
  assert.equal(payoutUpdate.params.p_status, "EM_PROCESSAMENTO");
});

test("webhook does not trust an unpaid charge", async () => {
  const callRpc = async () => {
    throw new Error("must not be called");
  };
  const efi = { getCharge: async () => ({ status: "ATIVA" }) };
  const r = await handleEfiWebhook({
    body: { pix: [{ txid: "tx1", valor: "10.00" }] },
    efi,
    callRpc,
    destinationKey: "dest",
  });
  assert.equal(r.processed[0].ok, false);
  assert.equal(r.processed[0].error, "not_paid");
  assert.equal(r.retry, false);
});

test("webhook asks for retry when the charge cannot be verified", async () => {
  const efi = {
    getCharge: async () => {
      throw new Error("timeout");
    },
  };
  const r = await handleEfiWebhook({
    body: { pix: [{ txid: "tx1" }] },
    efi,
    callRpc: async () => ({}),
    destinationKey: "dest",
  });
  assert.equal(r.processed[0].error, "charge_lookup_failed");
  assert.equal(r.retry, true);
});

test("webhook records payout failure without losing the credit", async () => {
  const rpcCalls = [];
  const callRpc = async (fn, params) => {
    rpcCalls.push({ fn, params });
    if (fn === "mp_rpc_confirm_deposit_by_txid") return { ok: true, depositId: DEPOSIT_ID, amountCents: 1000 };
    return { ok: true };
  };
  const efi = {
    getCharge: async () => ({ status: "CONCLUIDA", pix: [{ endToEndId: "E1", valor: "10.00" }] }),
    sendPix: async () => {
      throw new Error("saldo insuficiente");
    },
  };
  const r = await handleEfiWebhook({
    body: { pix: [{ txid: "tx1", endToEndId: "E1" }] },
    efi,
    callRpc,
    destinationKey: "dest",
  });
  assert.equal(r.processed[0].credited, true);
  assert.equal(r.processed[0].payout.ok, false);
  const update = rpcCalls.find((c) => c.fn === "mp_rpc_deposit_set_payout");
  assert.equal(update.params.p_status, "failed");
  assert.match(update.params.p_error, /saldo insuficiente/);
});

test("webhook updates payout status from an idEnvio notification", async () => {
  const rpcCalls = [];
  const callRpc = async (fn, params) => {
    rpcCalls.push({ fn, params });
    return { ok: true };
  };
  const efi = { getSentPix: async () => ({ status: "PROCESSADO", endToEndId: "E2E" }) };
  const r = await handleEfiWebhook({
    body: { pix: [{ idEnvio: payoutIdForDeposit(DEPOSIT_ID) }] },
    efi,
    callRpc,
    destinationKey: "dest",
  });
  assert.equal(r.processed[0].status, "PROCESSADO");
  assert.equal(rpcCalls[0].params.p_deposit_id, DEPOSIT_ID);
  assert.equal(rpcCalls[0].params.p_ref, "E2E");
});

test("the /api/webhooks/efi route rejects callbacks without the shared secret", async () => {
  const r = await handleSupabaseApi({
    method: "POST",
    apiSubpath: "/webhooks/efi",
    queryParams: new URLSearchParams(""),
    headers: {},
    bodyObj: { pix: [] },
  });
  assert.equal(r.status, 401);
});
