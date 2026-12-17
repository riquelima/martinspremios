-- Histórico do cassino do jogador: agrupa mp_casino_moves por rodada,
-- somando apostas (débito) e prêmios (crédito) para a tela de apostas.

CREATE OR REPLACE FUNCTION public.mp_rpc_casino_moves_user(
  p_token text,
  p_start date DEFAULT NULL::date,
  p_end date DEFAULT NULL::date
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid BIGINT;
  v_items JSONB;
BEGIN
  v_uid := public._mp_resolve_user_id(p_token);
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'status', 401);
  END IF;

  SELECT coalesce(jsonb_agg(obj ORDER BY ts DESC), '[]'::jsonb)
  INTO v_items
  FROM (
    SELECT jsonb_build_object(
      'moveId', min(id),
      'round', round,
      'gameId', game_id,
      'providerId', provider_id,
      'spinsAmount', count(*) FILTER (WHERE kind = 'debit'),
      'betCents', coalesce(sum(amount_cents) FILTER (WHERE kind = 'debit'), 0),
      'prizeCents', coalesce(sum(amount_cents) FILTER (WHERE kind = 'credit'), 0),
      'dateTime', min(created_at)
    ) AS obj,
    min(created_at) AS ts
    FROM public.mp_casino_moves
    WHERE user_id = v_uid
      AND (p_start IS NULL OR created_at >= p_start::timestamptz)
      AND (p_end IS NULL OR created_at < (p_end + 1)::timestamptz)
    GROUP BY round, game_id, provider_id
    ORDER BY ts DESC
    LIMIT 200
  ) q;

  RETURN jsonb_build_object('ok', true, 'items', v_items);
END;
$function$;
