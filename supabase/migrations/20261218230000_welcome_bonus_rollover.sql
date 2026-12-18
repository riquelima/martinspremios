-- Bônus de boas-vindas: 10% no primeiro depósito, limitado a R$ 100,00,
-- creditado como bônus (não sacável) com rollover de 2x.
-- Quando o jogador aposta 2x o valor do bônus, ele vira saldo real.

CREATE OR REPLACE FUNCTION public.mp_rpc_confirm_deposit_by_txid(p_txid text, p_paid_cents bigint DEFAULT NULL::bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_dep public.mp_deposits%rowtype;
  v_bal bigint;
  v_first boolean;
  v_bonus bigint := 0;
begin
  select * into v_dep from public.mp_deposits where provider_txid = p_txid for update;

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

  select coalesce(first_deposit, false) into v_first from public.mp_wallets where user_id = v_dep.user_id;
  -- 10% de bônus no primeiro depósito, limitado a R$ 100,00
  if not coalesce(v_first, false) then
    v_bonus := least(v_dep.amount_cents / 10, 10000);
  end if;

  update public.mp_deposits set status = 'paid', paid_at = now() where id = v_dep.id;

  update public.mp_wallets
     set balance_cents = balance_cents + v_dep.amount_cents,
         bonus_cents = coalesce(bonus_cents, 0) + v_bonus,
         first_deposit = true,
         last_deposit_cents = v_dep.amount_cents,
         updated_at = now()
   where user_id = v_dep.user_id
   returning balance_cents into v_bal;

  if v_bal is null then
    insert into public.mp_wallets (user_id, balance_cents, bonus_cents, first_deposit, last_deposit_cents)
    values (v_dep.user_id, v_dep.amount_cents, v_bonus, true, v_dep.amount_cents)
    returning balance_cents into v_bal;
  end if;

  insert into public.mp_transactions
    (user_id, type, name, description, amount_cents, balance_after_cents, status, metadata)
  values
    (v_dep.user_id, 'deposit', 'Depósito PIX', 'Depósito PIX confirmado (' || coalesce(v_dep.provider, 'pix') || ')',
     v_dep.amount_cents, v_bal, 'completed', jsonb_build_object('provider', coalesce(v_dep.provider, 'pix'), 'txid', p_txid));

  if v_bonus > 0 then
    insert into public.mp_transactions
      (user_id, type, name, description, amount_cents, balance_after_cents, status, metadata)
    values
      (v_dep.user_id, 'bonus', 'Bônus de boas-vindas', '10% do primeiro depósito (máx. R$ 100) · rollover 2x',
       v_bonus, v_bal, 'completed', jsonb_build_object('rolloverRequired', v_bonus * 2));
  end if;

  return jsonb_build_object(
    'ok', true, 'depositId', v_dep.id, 'userId', v_dep.user_id,
    'amountCents', v_dep.amount_cents, 'bonusCents', v_bonus, 'balanceCents', v_bal
  );
end;
$function$;

-- Converte bônus em saldo quando o rollover (2x o bônus) foi cumprido.
CREATE OR REPLACE FUNCTION public.mp_rpc_bonus_rollover(p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid bigint;
  v_bonus bigint;
  v_tx public.mp_transactions%rowtype;
  v_req bigint;
  v_wagered bigint;
  v_bal bigint;
begin
  v_uid := public._mp_resolve_user_id(p_token);
  if v_uid is null then return jsonb_build_object('ok', false, 'status', 401); end if;

  select coalesce(bonus_cents, 0) into v_bonus from public.mp_wallets where user_id = v_uid for update;
  if coalesce(v_bonus, 0) <= 0 then
    return jsonb_build_object('ok', true, 'convertedCents', 0, 'bonusCents', 0);
  end if;

  select * into v_tx from public.mp_transactions
   where user_id = v_uid and type = 'bonus'
     and coalesce((metadata->>'rolloverRequired')::bigint, 0) > 0
   order by id desc limit 1;
  if v_tx.id is null then
    return jsonb_build_object('ok', true, 'convertedCents', 0, 'bonusCents', v_bonus);
  end if;

  v_req := (v_tx.metadata->>'rolloverRequired')::bigint;
  select coalesce(-sum(amount_cents), 0) into v_wagered
    from public.mp_transactions
   where user_id = v_uid and type in ('bet', 'casino_bet') and created_at > v_tx.created_at;

  if v_wagered < v_req then
    return jsonb_build_object('ok', true, 'convertedCents', 0, 'bonusCents', v_bonus,
      'requiredCents', v_req, 'wageredCents', least(v_wagered, v_req));
  end if;

  update public.mp_wallets
     set balance_cents = balance_cents + v_bonus, bonus_cents = 0, updated_at = now()
   where user_id = v_uid
   returning balance_cents into v_bal;

  insert into public.mp_transactions
    (user_id, type, name, description, amount_cents, balance_after_cents, status, metadata)
  values
    (v_uid, 'bonus_converted', 'Bônus liberado', 'Rollover concluído: bônus virou saldo',
     v_bonus, v_bal, 'completed', jsonb_build_object('rolloverRequired', v_req, 'wageredCents', v_wagered));

  return jsonb_build_object('ok', true, 'convertedCents', v_bonus, 'bonusCents', 0, 'balanceCents', v_bal);
end;
$function$;
