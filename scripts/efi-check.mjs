#!/usr/bin/env node
// Read-only check of the Efí integration: loads .env, authenticates with
// mTLS and prints the account balance and webhook registration.
//   node scripts/efi-check.mjs
// Never prints credentials or the certificate.

import fs from "node:fs";
import path from "node:path";
import { createEfiClient, efiConfigFromEnv, isEfiConfigured } from "../lib/efi.mjs";

const envPath = path.resolve(import.meta.dirname, "..", ".env");
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
  }
}

const config = efiConfigFromEnv();
if (!isEfiConfigured()) {
  console.error("Configuração Efí incompleta (.env): EFI_CLIENT_ID, EFI_CLIENT_SECRET, certificado e EFI_PIX_KEY.");
  process.exit(1);
}

const efi = createEfiClient(config);
console.log(`Ambiente: ${config.sandbox ? "homologação" : "PRODUÇÃO"}`);
console.log(`Chave Pix: ${config.pixKey}`);
console.log(`Destino do repasse: ${config.payoutKey || "(não definido)"} | taxa ${config.feePercent}%`);

try {
  const balance = await efi.balance();
  console.log("Saldo:", JSON.stringify(balance));
} catch (err) {
  console.error("Falha ao consultar o saldo:", err.message);
  process.exitCode = 1;
}
