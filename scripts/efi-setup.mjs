#!/usr/bin/env node
// Registers the Efí Pix webhook for the account key.
//
//   EFI_* env vars set, then:  node scripts/efi-setup.mjs
//
// The webhook URL must already point to this deployment, e.g.
//   EFI_WEBHOOK_URL="https://www.sistemadiamante.shop/api/webhooks/efi?hmac=<secret>&ignorar="
// The "ignorar=" keeps Efí from appending "/pix" to the path.
// On hosts that cannot validate Efí's client certificate (Vercel), set
// EFI_WEBHOOK_SKIP_MTLS=1 and rely on the HMAC + Efí IP allowlist.

import fs from "node:fs";
import path from "node:path";
import { createEfiClient, efiConfigFromEnv, isEfiConfigured } from "../lib/efi.mjs";

// Load .env when present (same simple parser as scripts/efi-check.mjs).
const envPath = path.resolve(import.meta.dirname, "..", ".env");
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
  }
}

const config = efiConfigFromEnv();

if (!isEfiConfigured()) {
  console.error("Faltam credenciais: EFI_CLIENT_ID, EFI_CLIENT_SECRET, certificado e EFI_PIX_KEY.");
  process.exit(1);
}
if (!config.webhookUrl) {
  console.error("Defina EFI_WEBHOOK_URL (com ?hmac=... para validação).");
  process.exit(1);
}

const efi = createEfiClient(config);
const result = await efi.configWebhook();
console.log(JSON.stringify(result, null, 2));
