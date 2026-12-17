-- Lista de bilhetes: aceita ordenação (1 = mais recentes, 2 = mais antigos),
-- filtro de instantâneos e informa hasMore para a paginação infinita do app.

drop function if exists public.mp_rpc_tickets_list(text, text, text, date, date, integer);

CREATE OR REPLACE FUNCTION public.mp_rpc_tickets_list(
  p_token text,
  p_modality text DEFAULT NULL::text,
  p_status text DEFAULT NULL::text,
  p_start date DEFAULT NULL::date,
  p_end date DEFAULT NULL::date,
  p_page integer DEFAULT 1,
  p_sort integer DEFAULT 1,
  p_instants_only boolean DEFAULT false
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
DECLARE
  v_uid BIGINT;
  v_items JSONB;
  v_has_more BOOLEAN;
BEGIN
  v_uid := public._mp_resolve_user_id(p_token);
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'status', 401);
  END IF;

  WITH base AS (
    SELECT t.*
    FROM public.mp_tickets t
    WHERE t.user_id = v_uid
      AND (p_modality IS NULL OR p_modality = '' OR t.modality = p_modality)
      AND (p_status IS NULL OR p_status = '' OR t.status = p_status)
      AND (p_start IS NULL OR t.game_date >= p_start)
      AND (p_end IS NULL OR t.game_date <= p_end)
      AND (NOT p_instants_only OR coalesce(t.payload->>'instant', 'false') = 'true')
  ),
  ordered AS (
    SELECT *, row_number() OVER (
      ORDER BY (CASE WHEN p_sort = 2 THEN created_at END) ASC NULLS LAST, created_at DESC, id DESC
    ) AS rn
    FROM base
  ),
  page AS (
    SELECT * FROM ordered
    WHERE rn > GREATEST(0, coalesce(p_page, 1) - 1) * 20
    ORDER BY rn
    LIMIT 21
  )
  SELECT
    coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'id', id,
        'ticketNumber', ticket_number,
        'securityCode', security_code,
        'modality', modality,
        'gameType', game_type,
        'gameDate', game_date,
        'value', amount_cents,
        'prize', prize_cents,
        'status', status,
        'payload', payload,
        'createdAt', created_at
      ) ORDER BY rn)
      FROM (SELECT * FROM page ORDER BY rn LIMIT 20) x
    ), '[]'::jsonb),
    (SELECT count(*) FROM page) > 20
  INTO v_items, v_has_more;

  RETURN jsonb_build_object('ok', true, 'list', v_items, 'hasMore', coalesce(v_has_more, false));
END;
$function$;
