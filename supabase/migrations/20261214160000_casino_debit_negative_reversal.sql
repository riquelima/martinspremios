-- Betby/Syssoft: a reversao de um resultado liquidado chega como /debit com
-- transaction_type 3 e DEVE ser aplicada mesmo que o saldo fique negativo.
-- Ref.: https://develop-api.syssoft1.com/docs/integration/es/sportsbook#wallet-movements
--
-- Aplicar somente depois de conferir com a definicao viva:
--   select pg_get_functiondef('public.mp_rpc_casino_debit(bigint,bigint,bigint,text,text,bigint,int,bigint,jsonb)'::regprocedure);
-- Idempotencia continua pela coluna unica mp_casino_moves.transaction.

create or replace function public.mp_rpc_casino_debit(p_user bigint, p_amount_cents bigint, p_transaction bigint, p_round text default null, p_currency text default null, p_game bigint default null, p_type int default 1, p_provider bigint default null, p_payload jsonb default null)
returns jsonb language plpgsql security definer set search_path to 'public'
as $fn$
declare v_bal bigint; v_new bigint; v_move bigint;
begin
  select id into v_move from public.mp_casino_moves where transaction = p_transaction;
  if v_move is not null then
    select balance_cents into v_bal from public.mp_wallets where user_id = p_user;
    return jsonb_build_object('ok', true, 'duplicate', true, 'balanceCents', coalesce(v_bal, 0));
  end if;

  select balance_cents into v_bal from public.mp_wallets where user_id = p_user for update;
  if v_bal is null then return jsonb_build_object('ok', false, 'status', 404); end if;
  if p_amount_cents is null or p_amount_cents < 0 then return jsonb_build_object('ok', false, 'status', 422); end if;

  -- 402 apenas para aposta (tipo 1) ou outros debitos comuns.
  -- A reversao (tipo 3) e aplicada mesmo deixando o saldo negativo.
  if v_bal < p_amount_cents and coalesce(p_type, 1) <> 3 then
    return jsonb_build_object('ok', false, 'status', 402, 'balanceCents', v_bal);
  end if;

  v_new := v_bal - p_amount_cents;

  begin
    insert into public.mp_casino_moves (transaction, user_id, kind, transaction_type, round, amount_cents, currency, game_id, provider_id, balance_after_cents, payload)
    values (p_transaction, p_user, 'debit', p_type, p_round, p_amount_cents, p_currency, p_game, p_provider, v_new, p_payload);
  exception when unique_violation then
    select balance_cents into v_bal from public.mp_wallets where user_id = p_user;
    return jsonb_build_object('ok', true, 'duplicate', true, 'balanceCents', coalesce(v_bal, 0));
  end;

  update public.mp_wallets set balance_cents = v_new, updated_at = now() where user_id = p_user;

  insert into public.mp_transactions (user_id, type, name, description, amount_cents, balance_after_cents, status)
  values (p_user, case when p_type = 3 then 'casino_rollback' else 'casino_bet' end,
          case when p_type = 3 then 'Estorno cassino' else 'Aposta cassino' end,
          'Cassino · rodada ' || coalesce(p_round, p_transaction::text),
          -p_amount_cents, v_new, 'completed');

  return jsonb_build_object('ok', true, 'balanceCents', v_new);
end;
$fn$;
