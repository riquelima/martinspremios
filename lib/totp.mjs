// TOTP (RFC 6238) para o 2FA do painel administrativo.
import { createHmac } from "node:crypto";

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function base32Encode(buf) {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(str) {
  const clean = String(str || "").toUpperCase().replace(/[^A-Z2-7]/g, "");
  let bits = 0;
  let value = 0;
  const out = [];
  for (const ch of clean) {
    value = (value << 5) | BASE32.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export function totpCode(secret, { offset = 0, atMs = Date.now(), step = 30, digits = 6 } = {}) {
  const counter = Math.floor(atMs / 1000 / step) + offset;
  const buf = Buffer.alloc(8);
  buf.writeUInt32BE(Math.floor(counter / 2 ** 32), 0);
  buf.writeUInt32BE(counter % 2 ** 32, 4);
  const hmac = createHmac("sha1", base32Decode(secret)).update(buf).digest();
  const o = hmac[hmac.length - 1] & 0xf;
  const code =
    (((hmac[o] & 0x7f) << 24) | (hmac[o + 1] << 16) | (hmac[o + 2] << 8) | hmac[o + 3]) % 10 ** digits;
  return String(code).padStart(digits, "0");
}

// Aceita o código da janela atual e das vizinhas (±30s) para tolerar atraso do relógio.
export function verifyTotp(secret, code, opts = {}) {
  const c = String(code || "").replace(/\D/g, "");
  if (!secret || c.length !== 6) return false;
  return [-1, 0, 1].some((offset) => totpCode(secret, { ...opts, offset }) === c);
}
