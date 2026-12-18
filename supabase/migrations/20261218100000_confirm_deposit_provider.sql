-- Confirmação de depósito usa o provedor real do depósito (antes fixava Efí).

CREATE OR REPLACE FUNCTION public.mp_rpc_confirm_deposit_by_txid(p_txid text, p_paid_cents bigint DEFAULT NULL::bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
      'ok', true, 'already', true, 'depositId', v_dep.id, 'userId', v_dep.user_id,
      'amountCents', v_dep.amount_cents, 'payoutStatus', v_dep.payout_status, 'balanceCents', v_bal
    );
  end if;

  if v_dep.status = 'cancelled' then
    return jsonb_build_object('ok', false, 'status', 422, 'message', 'Depósito cancelado');
  end if;

  if p_paid_cents is not null and p_paid_cents < v_dep.amount_cents then
    return jsonb_build_object('ok', false, 'status', 422, 'message', 'Valor pago menor que o esperado');
  end if;

  update public.mp_deposits set status = 'paid', paid_at = now() where id = v_dep.id;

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
    (v_dep.user_id, 'deposit', 'Depósito PIX', 'Depósito PIX confirmado (' || coalesce(v_dep.provider, 'pix') || ')',
     v_dep.amount_cents, v_bal, 'completed', jsonb_build_object('provider', coalesce(v_dep.provider, 'pix'), 'txid', p_txid));

  return jsonb_build_object(
    'ok', true, 'depositId', v_dep.id, 'userId', v_dep.user_id,
    'amountCents', v_dep.amount_cents, 'balanceCents', v_bal
  );
end;
$function$;
