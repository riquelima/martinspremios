#!/usr/bin/env node
// Liquida as apostas populares abertas contra o resultado da PARATODOS Bahia.
// Uso: node scripts/settle-popular.mjs [--apply] [--date=AAAA-MM-DD]
import { runPopularSettlement } from "../lib/supabase-backend.mjs";

const apply = process.argv.includes("--apply");
const dateArg = (process.argv.find((a) => a.startsWith("--date=")) || "").split("=")[1];

const brl = (cents) => (Number(cents || 0) / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

const r = await runPopularSettlement({ apply, date: dateArg || null });
console.log(`Data ${r.date} · ${r.draws} extração(ões) ao vivo · modo ${apply ? "APLICAR" : "simulação"}`);
if (!r.results.length) console.log("Nenhum bilhete aberto para liquidar.");
let total = 0;
for (const x of r.results) {
  if (x.skipped) {
    console.log(`#${x.ticketId} ${x.ticketNumber} → ${x.reason}`);
    continue;
  }
  total += x.prizeCents;
  console.log(`#${x.ticketId} ${x.ticketNumber} · ${x.extraction} · ${x.draw} ${new Date(x.extractionTime).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })} → ${brl(x.prizeCents)}`);
  if (x.applied) console.log("   ", JSON.stringify(x.applied));
}
console.log(`Total ${apply ? "creditado" : "estimado"}: ${brl(total)}`);
