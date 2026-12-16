// Efí (Gerencianet) API Pix client.
//
// Every request uses mTLS with the certificate generated in the Efí account
// (P12/PFX or PEM cert+key). Credentials and the certificate are read from
// environment variables and never from source code.
//
// Env:
//   EFI_CLIENT_ID, EFI_CLIENT_SECRET      application credentials
//   EFI_ENV                              "homolog" (default) or "production"
//   EFI_CERT_P12_BASE64                   certificate .p12 in base64
//   EFI_CERT_PASSPHRASE                  p12 passphrase (usually empty)
//   EFI_CERT_PEM, EFI_KEY_PEM             alternative: PEM certificate + key
//   EFI_PIX_KEY                          the account Pix key (chave)
//   EFI_PAYOUT_KEY                       destination key for the automatic repasse
//   EFI_PAYOUT_CPF                       optional holder document of the destination
//   EFI_FEE_PERCENT                     provider fee kept on the repasse (default 2)
//   EFI_WEBHOOK_URL, EFI_WEBHOOK_HMAC     webhook registration and shared secret
//   EFI_WEBHOOK_SKIP_MTLS                 "1" when the webhook host cannot do mTLS

import https from "node:https";

export const EFI_HOMOLOG_BASE = "https://pix-h.api.efipay.com.br";
export const EFI_PRODUCTION_BASE = "https://pix.api.efipay.com.br";

export function centsToAmount(cents) {
  const n = Math.max(0, Math.round(Number(cents) || 0));
  return `${Math.floor(n / 100)}.${String(n % 100).padStart(2, "0")}`;
}

export function amountToCents(value) {
  if (typeof value === "number" && Number.isFinite(value)) return Math.round(value * 100);
  if (typeof value !== "string") return 0;
  const raw = value.trim();
  if (!raw) return 0;
  let normalized = raw;
  if (raw.includes(",") && raw.includes(".")) {
    normalized = raw.replace(/\./g, "").replace(",", ".");
  } else if (raw.includes(",")) {
    normalized = raw.replace(",", ".");
  }
  const num = Number(normalized.replace(/[^\d.-]/g, ""));
  return Number.isFinite(num) ? Math.round(num * 100) : 0;
}

// Provider fee is kept out of the repasse: 2% of R$ 100,00 -> R$ 98,00 sent.
export function payoutSplit(amountCents, feePercent = 2) {
  const amount = Math.max(0, Math.round(Number(amountCents) || 0));
  const pct = Math.min(100, Math.max(0, Number(feePercent) || 0));
  const feeCents = Math.round((amount * pct) / 100);
  return { feeCents, payoutCents: Math.max(0, amount - feeCents) };
}

// idEnvio is unique per payout and must stay stable across retries
// (the Efí endpoint is idempotent by this identifier).
export function payoutIdForDeposit(depositId) {
  return String(depositId || "").replace(/-/g, "").slice(0, 35);
}

export function depositIdFromPayoutId(idEnvio) {
  const hex = String(idEnvio || "").replace(/-/g, "");
  if (!/^[0-9a-f]{32}$/i.test(hex)) return null;
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function efiConfigFromEnv(env = process.env) {
  return {
    clientId: env.EFI_CLIENT_ID || "",
    clientSecret: env.EFI_CLIENT_SECRET || "",
    sandbox: String(env.EFI_ENV || "homolog").toLowerCase() !== "production",
    pfxBase64: env.EFI_CERT_P12_BASE64 || "",
    passphrase: env.EFI_CERT_PASSPHRASE || "",
    certPem: env.EFI_CERT_PEM || "",
    keyPem: env.EFI_KEY_PEM || "",
    pixKey: env.EFI_PIX_KEY || "",
    payoutKey: env.EFI_PAYOUT_KEY || "",
    payoutCpf: env.EFI_PAYOUT_CPF || "",
    feePercent: env.EFI_FEE_PERCENT !== undefined ? Number(env.EFI_FEE_PERCENT) : 2,
    webhookUrl: env.EFI_WEBHOOK_URL || "",
    webhookHmac: env.EFI_WEBHOOK_HMAC || "",
    webhookSkipMtls: env.EFI_WEBHOOK_SKIP_MTLS === "1",
  };
}

export function isEfiConfigured(env = process.env) {
  const cfg = efiConfigFromEnv(env);
  const hasCert = Boolean(cfg.pfxBase64 || (cfg.certPem && cfg.keyPem));
  return Boolean(cfg.clientId && cfg.clientSecret && hasCert && cfg.pixKey);
}

function tlsOptions(config) {
  if (config.pfxBase64) {
    return {
      pfx: Buffer.from(config.pfxBase64, "base64"),
      passphrase: config.passphrase || "",
    };
  }
  return { cert: config.certPem, key: config.keyPem };
}

function defaultTransport(config) {
  return (method, path, headers, body) =>
    new Promise((resolve, reject) => {
      const req = https.request(
        {
          method,
          hostname: new URL(
            config.sandbox ? EFI_HOMOLOG_BASE : EFI_PRODUCTION_BASE
          ).hostname,
          port: 443,
          path,
          headers: {
            ...headers,
            ...(body !== undefined
              ? { "Content-Length": Buffer.byteLength(body) }
              : {}),
          },
          ...tlsOptions(config),
          timeout: 30_000,
        },
        (res) => {
          const chunks = [];
          res.on("data", (chunk) => chunks.push(chunk));
          res.on("end", () =>
            resolve({
              status: res.statusCode,
              body: Buffer.concat(chunks).toString("utf8"),
            })
          );
        }
      );
      req.on("timeout", () => req.destroy(new Error("Efí request timeout")));
      req.on("error", reject);
      if (body !== undefined) req.write(body);
      req.end();
    });
}

export function createEfiClient(config, options = {}) {
  const transport = options.transport || defaultTransport(config);
  const now = options.now || Date.now;
  let tokenCache = { token: null, expiresAt: 0 };

  async function token(force = false) {
    if (!force && tokenCache.token && now() < tokenCache.expiresAt - 60_000) {
      return tokenCache.token;
    }
    const basic = Buffer.from(`${config.clientId}:${config.clientSecret}`).toString("base64");
    const res = await transport(
      "POST",
      "/oauth/token",
      {
        Authorization: `Basic ${basic}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      JSON.stringify({ grant_type: "client_credentials" })
    );
    let parsed = null;
    try {
      parsed = JSON.parse(res.body || "null");
    } catch {
      parsed = null;
    }
    if (res.status < 200 || res.status >= 300 || !parsed?.access_token) {
      throw new Error(`Efí oauth falhou (${res.status})`);
    }
    tokenCache = {
      token: parsed.access_token,
      expiresAt: now() + (Number(parsed.expires_in) || 3600) * 1000,
    };
    return tokenCache.token;
  }

  async function request(method, path, body, extraHeaders = {}) {
    const send = async (forceToken) => {
      const headers = {
        Accept: "application/json",
        ...extraHeaders,
        Authorization: `Bearer ${await token(forceToken)}`,
      };
      let payload;
      if (body !== undefined) {
        headers["Content-Type"] = "application/json";
        payload = JSON.stringify(body);
      }
      return transport(method, path, headers, payload);
    };

    let res = await send(false);
    if (res.status === 401) {
      tokenCache = { token: null, expiresAt: 0 };
      res = await send(true);
    }
    let parsed = null;
    try {
      parsed = res.body ? JSON.parse(res.body) : null;
    } catch {
      parsed = null;
    }
    if (res.status < 200 || res.status >= 300) {
      const base =
        parsed?.mensagem ||
        parsed?.message ||
        parsed?.error_description ||
        parsed?.error ||
        res.body ||
        `HTTP ${res.status}`;
      // a Efí detalha o campo inválido em "erros"
      const details = Array.isArray(parsed?.erros)
        ? parsed.erros
            .map((e) => [e?.campo, e?.mensagem].filter(Boolean).join(": "))
            .filter(Boolean)
            .join("; ")
        : "";
      const msg = details ? `${base} (${details})` : base;
      const err = new Error(`Efí ${method} ${path} falhou (${res.status}): ${msg}`);
      err.status = res.status;
      err.payload = parsed;
      throw err;
    }
    return parsed;
  }

  return {
    config,

    // POST /v2/cob - immediate charge, txid generated by Efí.
    async createImmediateCharge({ amountCents, description, expirationSeconds = 3600, debtor }) {
      const body = {
        calendario: { expiracao: Math.max(60, Number(expirationSeconds) || 3600) },
        valor: { original: centsToAmount(amountCents) },
        chave: config.pixKey,
      };
      if (description) body.solicitacaoPagador = String(description).slice(0, 140);
      if (debtor?.cpf && debtor?.name) body.devedor = { cpf: debtor.cpf, nome: debtor.name };
      return request("POST", "/v2/cob", body);
    },

    // GET /v2/cob/:txid - source of truth for the payment status.
    async getCharge(txid) {
      return request("GET", `/v2/cob/${encodeURIComponent(txid)}`);
    },

    // PUT /v2/webhook/:chave
    async configWebhook({ url = config.webhookUrl, chave = config.pixKey, skipMtls = config.webhookSkipMtls } = {}) {
      return request(
        "PUT",
        `/v2/webhook/${encodeURIComponent(chave)}`,
        { webhookUrl: url },
        { "x-skip-mtls-checking": skipMtls ? "true" : "false" }
      );
    },

    async getWebhook({ chave = config.pixKey } = {}) {
      return request("GET", `/v2/webhook/${encodeURIComponent(chave)}`);
    },

    // PUT /v3/gn/pix/:idEnvio - sends Pix to any key.
    async sendPix({ idEnvio, amountCents, pixKey, cpf }) {
      const body = {
        valor: centsToAmount(amountCents),
        pagador: { chave: config.pixKey },
        favorecido: {
          chave: pixKey,
          ...(cpf ? { cpf } : {}),
        },
      };
      return request("PUT", `/v3/gn/pix/${encodeURIComponent(idEnvio)}`, body);
    },

    // GET /v2/gn/pix/enviados/id-envio/:idEnvio
    async getSentPix(idEnvio) {
      return request("GET", `/v2/gn/pix/enviados/id-envio/${encodeURIComponent(idEnvio)}`);
    },

    // GET /v2/gn/saldo/ (Efí exclusive endpoint, scope gn.balance.read)
    async balance() {
      return request("GET", "/v2/gn/saldo/");
    },
  };
}
