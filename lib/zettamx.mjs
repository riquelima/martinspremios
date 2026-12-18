// Cliente da API de pagamentos da Zetta Mx (PIX): token OAuth, QR dinâmico
// de cobrança, saque por chave PIX, consultas e saldo da conta.
// Base: https://api.zettamx.com/api (produção) / https://api-stg.zettamx.com/api (homologação).

export const ZETTAMX_PROD_BASE = "https://api.zettamx.com/api";
export const ZETTAMX_HOMOLOG_BASE = "https://api-stg.zettamx.com/api";

export function zettamxConfigFromEnv(env = process.env) {
  return {
    baseUrl: String(env.ZETTA_BASE_URL || ZETTAMX_PROD_BASE).replace(/\/+$/, ""),
    clientId: String(env.ZETTA_CLIENT_ID || ""),
    clientSecret: String(env.ZETTA_CLIENT_SECRET || ""),
  };
}

export function isZettamxConfigured(env = process.env) {
  const cfg = zettamxConfigFromEnv(env);
  return Boolean(cfg.clientId && cfg.clientSecret);
}

// txId da API: 25-36 caracteres, só maiúsculas e números.
export function zettamxTxId(prefix = "MP", now = Date.now(), rand = Math.random) {
  const sufixo = String(Math.floor(rand() * 1e10)).padStart(10, "0");
  return `${prefix}${now}${sufixo}`.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 36);
}

export function createZettamxClient(cfg, options = {}) {
  const fetchImpl = options.fetch || fetch;
  let tokenCache = { token: null, expiresAt: 0 };

  async function request(path, { method = "GET", body = null, auth = true } = {}) {
    const headers = {};
    if (auth) {
      const token = await getToken();
      headers.Authorization = `Bearer ${token}`;
    }
    if (body != null) headers["Content-Type"] = "application/json";
    const res = await fetchImpl(`${cfg.baseUrl}${path}`, {
      method,
      headers,
      body: body != null ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(20_000),
    });
    let data = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    if (!res.ok || (data && data.success === false)) {
      const campos = (data?.invalidFields || []).map((f) => `${f.field}: ${f.messages}`).join("; ");
      const err = new Error(data?.message || campos || `Zetta API ${res.status}`);
      err.status = res.status;
      err.payload = data;
      throw err;
    }
    return data;
  }

  async function getToken() {
    if (tokenCache.token && Date.now() < tokenCache.expiresAt - 60_000) return tokenCache.token;
    const res = await fetchImpl(`${cfg.baseUrl}/auth/oauth/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: cfg.clientId,
        client_secret: cfg.clientSecret,
        grant_type: "client_credentials",
      }).toString(),
      signal: AbortSignal.timeout(15_000),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.access_token) {
      const err = new Error(data?.message || `Falha na autenticação Zetta (${res.status})`);
      err.status = res.status;
      err.payload = data;
      throw err;
    }
    tokenCache = {
      token: data.access_token,
      expiresAt: Date.now() + Number(data.expires_in || 3600) * 1000,
    };
    return tokenCache.token;
  }

  return {
    getToken,
    // Cobrança PIX dinâmica. amountCents em centavos.
    createDynamicQr({ amountCents, txId, expiration = 3600, description, payerName, payerTaxId } = {}) {
      const body = { amount: Math.round(Number(amountCents) || 0), expiration, txId };
      if (description) body.description = description;
      if (payerName || payerTaxId) {
        body.payerInfo = {};
        if (payerName) body.payerInfo.name = payerName;
        if (payerTaxId) body.payerInfo.document = String(payerTaxId).replace(/\D/g, "");
      }
      return request("/pix/qrcode/dynamic", { method: "POST", body });
    },
    // Envio de PIX por chave. amountCents em centavos.
    withdrawDirect({ amountCents, txId, pixKey }) {
      return request("/pix/withdraw/direct", {
        method: "POST",
        body: { amount: Math.round(Number(amountCents) || 0), txId, pixKey: String(pixKey || "") },
      });
    },
    getCashin(identifier) {
      return request(`/pix/cashin/transactions/${encodeURIComponent(identifier)}`);
    },
    getCashout(identifier) {
      return request(`/pix/cashout/transactions/${encodeURIComponent(identifier)}`);
    },
    getBalance() {
      return request("/v2/balances/account");
    },
  };
}
