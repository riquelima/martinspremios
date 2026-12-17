-- Dados públicos de uma rifa (usado no comprovante do bilhete para mostrar
-- o que está sendo rifado). Não expõe nada sensível.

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
    'drawAt', r.draw_at,
    'status', r.status,
    'winnerNumber', r.winner_number
  )
  from public.mp_raffles r
  where r.id = p_raffle_id;
$function$;
