-- mp_rpc_raffle_public passa a devolver também o prêmio (prizeCents),
-- usado no "prêmio possível" do comprovante da rifa.

CREATE OR REPLACE FUNCTION public.mp_rpc_raffle_public(p_raffle_id bigint)
 RETURNS jsonb
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select jsonb_build_object(
    'ok', true,
    'id', r.id,
    'title', r.title,
    'prizeDescription', r.prize_description,
    'prizeCents', r.prize_cents,
    'drawAt', r.draw_at,
    'status', r.status,
    'winnerNumber', r.winner_number
  )
  from public.mp_raffles r
  where r.id = p_raffle_id;
$function$;
