-- Efí Pix deposits: provider link, webhook confirmation and automatic payout.
-- Additive only: no data is changed or removed.
--
-- The new RPCs are granted to service_role only. They move money, so they
-- must never be callable with the public anon key.

alter table public.mp_deposits
  add column if not exists provider text,
  add column if not exists provider_txid text,
  add column if not exists paid_at timestamptz,
  add column if not exists payout_status text,
  add column if not exists payout_ref text,
  add column if not exists payout_error text;

create unique index if not exists mp_deposits_provider_txid_uidx
  on public.mp_deposits (provider_txid)
  where provider_txid is not null;

-- Called by the backend right after creating the Efí charge.
create or replace function public.mp_rpc_deposit_attach_provider(
  p_deposit_id uuid,
  p_provider text,
  p_txid text
) returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  update public.mp_deposits
     set provider = p_provider,
         provider_txid = p_txid
   where id = p_deposit_id
     and status = 'pending';

  if not found then
    return jsonb_build_object('ok', false, 'status', 404, 'message', 'Depósito pendente não encontrado');
  end if;

  return jsonb_build_object('ok', true);
end;
$$;

-- Called by the Efí webhook after the charge was re-read from the Efí API.
-- Idempotent: a deposit already paid is returned as-is, never credited twice.
create or replace function public.mp_rpc_confirm_deposit_by_txid(
  p_txid text,
  p_paid_cents bigint default null
) returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_dep public.mp_deposits%rowtype;
  v_bal bigint;
begin
  select * into v_dep
    from public.mp_deposits
   where provider_txid = p_txid
   for update;

  if v_dep.id is null then
    return jsonb_build_object('ok', false, 'status', 404, 'message', 'Cobrança não encontrada');
  end if;

  if v_dep.status = 'paid' then
    select balance_cents into v_bal from public.mp_wallets where user_id = v_dep.user_id;
    return jsonb_build_object(
      'ok', true,
      'already', true,
      'depositId', v_dep.id,
      'userId', v_dep.user_id,
      'amountCents', v_dep.amount_cents,
      'payoutStatus', v_dep.payout_status,
      'balanceCents', v_bal
    );
  end if;

  if v_dep.status = 'cancelled' then
    return jsonb_build_object('ok', false, 'status', 422, 'message', 'Depósito cancelado');
  end if;

  if p_paid_cents is not null and p_paid_cents < v_dep.amount_cents then
    return jsonb_build_object('ok', false, 'status', 422, 'message', 'Valor pago menor que o esperado');
  end if;

  update public.mp_deposits
     set status = 'paid', paid_at = now()
   where id = v_dep.id;

  update public.mp_wallets
     set balance_cents = balance_cents + v_dep.amount_cents,
         first_deposit = true,
         last_deposit_cents = v_dep.amount_cents,
         updated_at = now()
   where user_id = v_dep.user_id
   returning balance_cents into v_bal;

  if v_bal is null then
    insert into public.mp_wallets (user_id, balance_cents, first_deposit, last_deposit_cents)
    values (v_dep.user_id, v_dep.amount_cents, true, v_dep.amount_cents)
    returning balance_cents into v_bal;
  end if;

  insert into public.mp_transactions
    (user_id, type, name, description, amount_cents, balance_after_cents, status, metadata)
  values
    (v_dep.user_id, 'deposit', 'Depósito PIX', 'Depósito PIX confirmado (Efí)',
     v_dep.amount_cents, v_bal, 'completed',
     jsonb_build_object('provider', 'efi', 'txid', p_txid));

  return jsonb_build_object(
    'ok', true,
    'depositId', v_dep.id,
    'userId', v_dep.user_id,
    'amountCents', v_dep.amount_cents,
    'balanceCents', v_bal
  );
end;
$$;

-- Payout bookkeeping (request sent, status from Efí, failure reasons).
create or replace function public.mp_rpc_deposit_set_payout(
  p_deposit_id uuid,
  p_status text,
  p_ref text default null,
  p_error text default null
) returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  update public.mp_deposits
     set payout_status = p_status,
         payout_ref = coalesce(p_ref, payout_ref),
         payout_error = p_error
   where id = p_deposit_id;

  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.mp_rpc_deposit_attach_provider(uuid, text, text) from public, anon, authenticated;
revoke all on function public.mp_rpc_confirm_deposit_by_txid(text, bigint) from public, anon, authenticated;
revoke all on function public.mp_rpc_deposit_set_payout(uuid, text, text, text) from public, anon, authenticated;

grant execute on function public.mp_rpc_deposit_attach_provider(uuid, text, text) to service_role;
grant execute on function public.mp_rpc_confirm_deposit_by_txid(text, bigint) to service_role;
grant execute on function public.mp_rpc_deposit_set_payout(uuid, text, text, text) to service_role;
