import assert from "node:assert/strict";
import test from "node:test";
import {
  createZettamxClient,
  isZettamxConfigured,
  zettamxConfigFromEnv,
  zettamxTxId,
} from "../lib/zettamx.mjs";

function fakeFetch(responses) {
  const calls = [];
  const fn = async (url, options = {}) => {
    calls.push({ url: String(url), options });
    const next = responses.shift();
    if (!next) throw new Error("sem resposta simulada");
    return {
      ok: next.ok !== false,
      status: next.status || 200,
      json: async () => next.body,
    };
  };
  fn.calls = calls;
  return fn;
}

test("config lê do ambiente com base de produção por padrão", () => {
  const cfg = zettamxConfigFromEnv({ ZETTA_CLIENT_ID: "id", ZETTA_CLIENT_SECRET: "secret" });
  assert.equal(cfg.baseUrl, "https://api.zettamx.com/api");
  assert.equal(cfg.clientId, "id");
  assert.equal(isZettamxConfigured({ ZETTA_CLIENT_ID: "id", ZETTA_CLIENT_SECRET: "s" }), true);
  assert.equal(isZettamxConfigured({}), false);
  assert.equal(zettamxConfigFromEnv({ ZETTA_BASE_URL: "https://api-stg.zettamx.com/api/" }).baseUrl, "https://api-stg.zettamx.com/api");
});

test("txId tem 25-36 caracteres maiúsculos e alfanuméricos", () => {
  const id = zettamxTxId("WD", 1797605020000, () => 0.42);
  assert.match(id, /^[A-Z0-9]{25,36}$/);
  assert.ok(id.startsWith("WD1797605020000"));
});

test("token é cacheado e enviado como Bearer", async () => {
  const fetchImpl = fakeFetch([
    { body: { access_token: "tok1", expires_in: 3600 } },
    { body: { code: 200, success: true, data: { availableBalance: 100 } } },
    { body: { code: 200, success: true, data: { availableBalance: 100 } } },
  ]);
  const client = createZettamxClient({ baseUrl: "https://api.zettamx.com/api", clientId: "id", clientSecret: "sec" }, { fetch: fetchImpl });
  await client.getBalance();
  await client.getBalance();
  const chamadasToken = fetchImpl.calls.filter((c) => c.url.endsWith("/auth/oauth/token"));
  assert.equal(chamadasToken.length, 1);
  assert.equal(fetchImpl.calls[1].options.headers.Authorization, "Bearer tok1");
});

test("QR dinâmico envia valor em centavos e txId", async () => {
  const fetchImpl = fakeFetch([
    { body: { access_token: "tok" } },
    { body: { code: 201, success: true, data: { qrCode: "000201...", txId: "MP123" } } },
  ]);
  const client = createZettamxClient({ baseUrl: "https://api.zettamx.com/api", clientId: "id", clientSecret: "s" }, { fetch: fetchImpl });
  const r = await client.createDynamicQr({ amountCents: 1050, txId: "MP123", payerName: "Fulano", payerTaxId: "123.456.789-00" });
  assert.equal(r.data.qrCode, "000201...");
  const body = JSON.parse(fetchImpl.calls[1].options.body);
  assert.equal(body.amount, 1050);
  assert.equal(body.txId, "MP123");
  assert.equal(body.payerInfo.document, "12345678900");
});

test("erro da API vira exceção com a mensagem", async () => {
  const fetchImpl = fakeFetch([
    { body: { access_token: "tok" } },
    { status: 400, ok: false, body: { success: false, message: "There are invalid fields in request", invalidFields: [{ field: "amount", messages: "amount must be at least 100 cents" }] } },
  ]);
  const client = createZettamxClient({ baseUrl: "https://api.zettamx.com/api", clientId: "id", clientSecret: "s" }, { fetch: fetchImpl });
  await assert.rejects(() => client.withdrawDirect({ amountCents: 1, txId: "X", pixKey: "k" }), /invalid fields/);
});
