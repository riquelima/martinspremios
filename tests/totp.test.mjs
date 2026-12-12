import assert from "node:assert/strict";
import test from "node:test";
import { base32Decode, base32Encode, totpCode, verifyTotp } from "../lib/totp.mjs";

// Segredo dos vetores da RFC 6238 (SHA1): ASCII "12345678901234567890".
const RFC_SECRET = base32Encode(Buffer.from("12345678901234567890", "ascii"));

test("base32 codifica e decodifica de volta", () => {
  const raw = Buffer.from("hello world", "utf8");
  assert.deepEqual(base32Decode(base32Encode(raw)), raw);
  assert.equal(base32Decode("JBSWY3DP").toString(), "Hello");
});

test("TOTP confere com os vetores da RFC 6238 (SHA1, 8 dígitos)", () => {
  const vectors = [
    [59, "94287082"],
    [1111111109, "07081804"],
    [1111111111, "14050471"],
    [1234567890, "89005924"],
    [2000000000, "69279037"],
    [20000000000, "65353130"],
  ];
  for (const [seconds, expected] of vectors) {
    assert.equal(totpCode(RFC_SECRET, { atMs: seconds * 1000, digits: 8 }), expected, `t=${seconds}`);
  }
});

test("verifyTotp aceita a janela atual e as vizinhas, recusa o resto", () => {
  const now = 1700000000000;
  const code = totpCode(RFC_SECRET, { atMs: now });
  assert.equal(verifyTotp(RFC_SECRET, code, { atMs: now }), true);
  assert.equal(verifyTotp(RFC_SECRET, code, { atMs: now + 30000 }), true);
  assert.equal(verifyTotp(RFC_SECRET, code, { atMs: now + 5 * 30000 }), false);
  assert.equal(verifyTotp(RFC_SECRET, "12345", { atMs: now }), false);
  assert.equal(verifyTotp("", code, { atMs: now }), false);
});
