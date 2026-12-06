// Deposit flow on top of the Efí Pix API.
//
// 1. The customer opens a deposit: we create a Pix charge at Efí, insert the
//    pending deposit in Supabase and link the Efí txid to it.
// 2. Efí calls our webhook when the Pix is paid. We never trust the callback
//    body alone: the charge is re-read from the Efí API before crediting.
// 3. After the deposit is credited, the provider fee (default 2%) is kept and
//    the rest is automatically sent to the configured destination key.

import crypto from "node:crypto";
import {
  amountToCents,
  depositIdFromPayoutId,
  payoutIdForDeposit,
  payoutSplit,
} from "./efi.mjs";

export function verifyWebhookSecret(received, expected) {
  if (!expected) return false;
  const a = Buffer.from(String(received || ""));
  const b = Buffer.from(String(expected));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function extractPixEvents(body) {
  const items = Array.isArray(body?.pix) ? body.pix : [];
  return items.map((item) => ({
    txid: item?.txid ? String(item.txid) : "",
    endToEndId: item?.endToEndId ? String(item.endToEndId) : "",
    valorCents: amountToCents(item?.valor),
    idEnvio: item?.idEnvio ? String(item.idEnvio) : "",
  }));
}

function paidPixOf(charge, endToEndId) {
  const list = Array.isArray(charge?.pix) ? charge.pix : [];
  if (!list.length) return null;
  if (endToEndId) {
    const hit = list.find((p) => String(p?.endToEndId || "") === endToEndId);
    if (hit) return hit;
  }
  return list[0];
}

export async function startEfiDeposit({
  efi,
  callRpc,
  token,
  amountCents,
  promotionCode,
  user,
}) {
  let charge;
  try {
    charge = await efi.createImmediateCharge({
      amountCents,
      description: user?.name ? `Depósito ${user.name}` : "Depósito PIX",
      debtor: user?.cpf ? { cpf: String(user.cpf).replace(/\D/g, ""), name: user.name } : undefined,
    });
  } catch (err) {
    return { ok: false, status: 502, message: `Falha ao criar cobrança PIX: ${err?.message || err}` };
  }

  const txid = String(charge?.txid || "");
  if (!txid) return { ok: false, status: 502, message: "Cobrança PIX sem txid" };

  let pixCode = charge?.pixCopiaECola ? String(charge.pixCopiaECola) : "";
  if (!pixCode) {
    try {
      const detail = await efi.getCharge(txid);
      pixCode = String(detail?.pixCopiaECola || "");
    } catch {
      pixCode = "";
    }
  }

  const dep = await callRpc("mp_rpc_wallet_deposit", {
    p_token: token,
    p_amount_cents: amountCents,
    p_pix_code: pixCode,
    p_promo: promotionCode || null,
  });
  if (!dep?.ok) {
    return { ok: false, status: dep?.status || 400, message: dep?.message || "Falha ao criar depósito" };
  }

  const attach = await callRpc("mp_rpc_deposit_attach_provider", {
    p_deposit_id: dep.id,
    p_provider: "efi",
    p_txid: txid,
  });
  if (!attach?.ok) {
    return { ok: false, status: 500, message: attach?.message || "Falha ao vincular cobrança ao depósito" };
  }

  return { ok: true, id: dep.id, code: pixCode, status: "pending", txid };
}

export async function handleEfiWebhook({
  body,
  efi,
  callRpc,
  destinationKey,
  destinationCpf,
  feePercent = 2,
}) {
  const events = extractPixEvents(body);
  const processed = [];

  for (const event of events) {
    if (event.txid) {
      let charge;
      try {
        charge = await efi.getCharge(event.txid);
      } catch (err) {
        processed.push({ txid: event.txid, ok: false, error: "charge_lookup_failed" });
        continue;
      }

      const paidPix = paidPixOf(charge, event.endToEndId);
      const status = String(charge?.status || "").toUpperCase();
      if (status !== "CONCLUIDA" && !paidPix) {
        processed.push({ txid: event.txid, ok: false, error: "not_paid" });
        continue;
      }

      const paidCents = paidPix ? amountToCents(paidPix.valor) : event.valorCents;
      const conf = await callRpc("mp_rpc_confirm_deposit_by_txid", {
        p_txid: event.txid,
        p_paid_cents: paidCents > 0 ? paidCents : null,
      });
      if (!conf?.ok) {
        const rejected = Number(conf?.status) === 422;
        processed.push({
          txid: event.txid,
          ok: false,
          error: rejected ? "confirm_rejected" : "confirm_failed",
        });
        continue;
      }

      const item = { txid: event.txid, ok: true, depositId: conf.depositId, credited: !conf.already };
      if (conf.already) item.already = true;

      const alreadyPaidOut = conf.payoutStatus && conf.payoutStatus !== "failed";
      if (!conf.already && !alreadyPaidOut && conf.depositId && destinationKey) {
        const { payoutCents } = payoutSplit(conf.amountCents, feePercent);
        const idEnvio = payoutIdForDeposit(conf.depositId);
        if (payoutCents < 1) {
          item.payout = { ok: false, error: "payout_too_small" };
        } else {
          try {
            const payout = await efi.sendPix({
              idEnvio,
              amountCents: payoutCents,
              pixKey: destinationKey,
              cpf: destinationCpf,
            });
            const status = String(payout?.status || "requested");
            await callRpc("mp_rpc_deposit_set_payout", {
              p_deposit_id: conf.depositId,
              p_status: status,
              p_ref: String(payout?.endToEndId || idEnvio),
              p_error: null,
            });
            item.payout = { ok: true, idEnvio, status };
          } catch (err) {
            await callRpc("mp_rpc_deposit_set_payout", {
              p_deposit_id: conf.depositId,
              p_status: "failed",
              p_ref: idEnvio,
              p_error: String(err?.message || err).slice(0, 500),
            });
            item.payout = { ok: false, error: "payout_failed" };
          }
        }
      }

      processed.push(item);
      continue;
    }

    if (event.idEnvio) {
      const depositId = depositIdFromPayoutId(event.idEnvio);
      if (!depositId) {
        processed.push({ idEnvio: event.idEnvio, ok: false, error: "unknown_payout_id" });
        continue;
      }
      try {
        const sent = await efi.getSentPix(event.idEnvio);
        const status = String(sent?.status || "unknown");
        await callRpc("mp_rpc_deposit_set_payout", {
          p_deposit_id: depositId,
          p_status: status,
          p_ref: String(sent?.endToEndId || event.idEnvio),
          p_error: status === "REJEITADO" ? String(sent?.motivo || sent?.descricao || "rejected") : null,
        });
        processed.push({ idEnvio: event.idEnvio, ok: true, status });
      } catch (err) {
        processed.push({ idEnvio: event.idEnvio, ok: false, error: "payout_lookup_failed" });
      }
    }
  }

  const retry = processed.some(
    (p) => !p.ok && ["charge_lookup_failed", "confirm_failed"].includes(p.error)
  );
  return { ok: true, retry, processed };
}
