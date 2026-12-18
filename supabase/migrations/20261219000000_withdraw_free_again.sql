-- Reverte a exigência de jogar antes de sacar: o saldo da carteira fica
-- disponível para saque (o bônus continua separado em bonus_cents e só vira
-- saldo após o rollover). A operação passa a ser controlada pelo suporte.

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
