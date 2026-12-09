#!/usr/bin/env node
// Liquida as apostas populares abertas contra o resultado da PARATODOS Bahia.
// Uso: node scripts/settle-popular.mjs [--apply] [--date=AAAA-MM-DD]
import fs from "node:fs";
import path from "node:path";
import { callRpc } from "../lib/supabase-backend.mjs";
import { getBichoDraws } from "../lib/bicho.mjs";
import { drawToPrizes, matchExtraction, settleTicket } from "../lib/settle.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const SETTLE_SECRET = process.env.SETTLE_SECRET || "c273020f5d3e9288bd24309c0fefedc29ce7343da65c498d";
const apply = process.argv.includes("--apply");
const dateArg = (process.argv.find((a) => a.startsWith("--date=")) || "").split("=")[1];
const todayBr = new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10);
const date = dateArg || todayBr;

const seed = JSON.parse(fs.readFileSync(path.join(ROOT, "lib", "catalog-seed.json"), "utf8"));
const games = {};
for (const g of seed?.lotteries_popular?.games || []) games[Number(g.gameId)] = g;

const brl = (cents) => (Number(cents || 0) / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

const draws = await getBichoDraws();
console.log(`Data ${date} · ${draws.length} extração(ões) ao vivo · modo ${apply ? "APLICAR" : "simulação"}`);

const candidates = await callRpc("mp_rpc_settle_candidates", { p_secret: SETTLE_SECRET, p_date: date });
if (!candidates?.ok) throw new Error("Falha ao listar bilhetes abertos");
if (!candidates.items.length) {
  console.log("Nenhum bilhete aberto para liquidar.");
  process.exit(0);
}

let totalPrize = 0;
for (const t of candidates.items) {
  const extractions = t.payload?.extractions || [];
  let draw = null;
  let extraction = null;
  for (const e of extractions) {
    const hit = matchExtraction(e, draws);
    if (hit) {
      draw = hit;
      extraction = e;
      break;
    }
  }
  if (!draw) {
    console.log(`#${t.id} ${t.ticketNumber} → sem extração correspondente ainda`);
    continue;
  }
  const prizes = drawToPrizes(draw);
  const { prizeCents, details } = settleTicket({ payload: t.payload, prizes, games });
  totalPrize += prizeCents;
  console.log(`#${t.id} ${t.ticketNumber} · ${extraction.description} · ${draw.extractionName} ${new Date(draw.extractionTime).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })} → ${brl(prizeCents)}`);
  if (apply) {
    const r = await callRpc("mp_rpc_settle_apply", {
      p_secret: SETTLE_SECRET,
      p_ticket_id: t.id,
      p_extraction_time: draw.extractionTime,
      p_prize_cents: prizeCents,
      p_details: { details, prizes },
    });
    console.log("   ", JSON.stringify(r));
  }
}
console.log(`Total ${apply ? "creditado" : "estimado"}: ${brl(totalPrize)}`);
