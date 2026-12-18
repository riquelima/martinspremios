-- Regras de saque e bônus:
-- 1) Só dá para sacar o que já foi jogado depois do último depósito:
--    enquanto o total apostado não cobre o total depositado, o saque fica
--    limitado a (apostado - já sacado). Depois de jogar tudo, libera o saldo.
-- 2) Bônus de 10% no primeiro depósito DO DIA (teto de R$ 100 de bônus),
--    não mais no primeiro depósito da conta.

CREATE OR REPLACE FUNCTION public.mp_rpc_withdrawable(p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid bigint;
  v_bal bigint;
  v_played bigint;
  v_deposited bigint;
  v_withdrawn bigint;
  v_ok_livre boolean;
  v_allowance bigint;
begin
  v_uid := public._mp_resolve_user_id(p_token);
  if v_uid is null then return jsonb_build_object('ok', false, 'status', 401); end if;

  select coalesce(balance_cents, 0) into v_bal from public.mp_wallets where user_id = v_uid;
  select coalesce(sum(-amount_cents), 0) into v_played
    from public.mp_transactions where user_id = v_uid and type in ('bet', 'casino_bet');
  select coalesce(sum(amount_cents), 0) into v_deposited
    from public.mp_deposits where user_id = v_uid and status = 'paid';
  select coalesce(sum(amount_cents), 0) into v_withdrawn
    from public.mp_withdrawals where user_id = v_uid and status not in ('rejected', 'cancelled');

  v_ok_livre := v_played >= v_deposited;
  v_allowance := greatest(0, v_played - v_withdrawn);
  if v_ok_livre then v_allowance := v_bal; else v_allowance := least(v_bal, v_allowance); end if;

  return jsonb_build_object(
    'ok', true,
    'withdrawableCents', greatest(0, v_allowance),
    'balanceCents', v_bal,
    'playedCents', v_played,
    'depositedCents', v_deposited,
    'withdrawnCents', v_withdrawn,
    'fullyPlayed', v_ok_livre
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.mp_rpc_wallet_withdraw(p_token text, p_amount_cents bigint, p_pix_key text, p_pix_type text DEFAULT 'CPF'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
DECLARE
  v_uid BIGINT;
  v_bal BIGINT;
  v_new_bal BIGINT;
  v_wid BIGINT;
  v_av record;
BEGIN
  v_uid := public._mp_resolve_user_id(p_token);
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'status', 401, 'message', 'Não autenticado');
  END IF;

  IF p_amount_cents IS NULL OR p_amount_cents < 100 THEN
    RETURN jsonb_build_object('ok', false, 'status', 422, 'message', 'Valor mínimo de saque é R$ 1,00');
  END IF;

  SELECT balance_cents INTO v_bal FROM public.mp_wallets WHERE user_id = v_uid FOR UPDATE;
  IF v_bal < p_amount_cents THEN
    RETURN jsonb_build_object('ok', false, 'status', 422, 'message', 'Saldo insuficiente para saque.');
  END IF;

  -- precisa ter jogado o que depositou (liberado conforme o jogo)
  SELECT * INTO v_av FROM jsonb_to_record(public.mp_rpc_withdrawable(p_token))
    AS x("withdrawableCents" bigint, "balanceCents" bigint, "playedCents" bigint, "depositedCents" bigint, "withdrawnCents" bigint, "fullyPlayed" boolean);
  IF p_amount_cents > coalesce(v_av."withdrawableCents", 0) THEN
    RETURN jsonb_build_object(
      'ok', false, 'status', 422,
      'message', 'Você ainda não jogou o suficiente para sacar esse valor. Jogue mais ' ||
        to_char(greatest(0, coalesce(v_av."depositedCents",0) - coalesce(v_av."playedCents",0)) / 100.0, 'FM999990.00') || ' para liberar.',
      'withdrawableCents', coalesce(v_av."withdrawableCents", 0)
    );
  END IF;

  UPDATE public.mp_wallets
  SET balance_cents = balance_cents - p_amount_cents,
      updated_at = now()
  WHERE user_id = v_uid
  RETURNING balance_cents INTO v_new_bal;

  INSERT INTO public.mp_withdrawals (user_id, amount_cents, pix_key, pix_key_type, status)
  VALUES (v_uid, p_amount_cents, p_pix_key, coalesce(nullif(p_pix_type, ''), 'CPF'), 'pending')
  RETURNING id INTO v_wid;

  INSERT INTO public.mp_transactions (user_id, type, name, description, amount_cents, balance_after_cents, status)
  VALUES (v_uid, 'withdraw', 'Solicitação de saque', 'Saque PIX solicitado', -p_amount_cents, v_new_bal, 'pending');

  RETURN jsonb_build_object('ok', true, 'withdrawRequestId', v_wid, 'balanceCents', v_new_bal);
END;
$function$;

CREATE OR REPLACE FUNCTION public.mp_rpc_confirm_deposit_by_txid(p_txid text, p_paid_cents bigint DEFAULT NULL::bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_dep public.mp_deposits%rowtype;
  v_bal bigint;
  v_bonus bigint := 0;
  v_ja_depositou_hoje boolean;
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

  -- primeiro depósito DO DIA (dia de Brasília) ganha 10% de bônus, teto R$ 100
  select exists (
    select 1 from public.mp_deposits d
     where d.user_id = v_dep.user_id and d.status = 'paid' and d.id <> v_dep.id
       and d.paid_at >= date_trunc('day', now() - interval '3 hours') + interval '3 hours'
  ) into v_ja_depositou_hoje;
  if not coalesce(v_ja_depositou_hoje, false) then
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
      (v_dep.user_id, 'bonus', 'Bônus de boas-vindas', '10% do primeiro depósito do dia (máx. R$ 100) · rollover 2x',
       v_bonus, v_bal, 'completed', jsonb_build_object('rolloverRequired', v_bonus * 2));
  end if;

  return jsonb_build_object(
    'ok', true, 'depositId', v_dep.id, 'userId', v_dep.user_id,
    'amountCents', v_dep.amount_cents, 'bonusCents', v_bonus, 'balanceCents', v_bal
  );
end;
$function$;
