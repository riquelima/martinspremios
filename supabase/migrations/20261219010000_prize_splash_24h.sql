-- Splash do ganhador: o aviso do prêmio fica disponível por 24 horas (antes 7 dias).

CREATE OR REPLACE FUNCTION public.mp_rpc_prize_pending(p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_uid bigint; v_prize jsonb;
begin
  v_uid := public._mp_resolve_user_id(p_token);
  if v_uid is null then return jsonb_build_object('ok', false, 'status', 401); end if;
  select jsonb_build_object('id', s.id, 'ticketNumber', t.ticket_number, 'prizeCents', s.prize_cents, 'createdAt', s.created_at,
                            'title', s.details->>'raffleTitle',
                            'prizeDescription', s.details->>'rafflePrize')
    into v_prize
  from public.mp_settlements s
  join public.mp_tickets t on t.id = s.ticket_id
  where t.user_id = v_uid
    and s.prize_cents > 0
    and s.created_at > now() - interval '24 hours'
    and not exists (
      select 1 from public.mp_withdrawals w
      where w.user_id = v_uid and w.created_at > s.created_at
    )
  order by s.id desc limit 1;
  return jsonb_build_object('ok', true, 'prize', v_prize);
end;
$function$;
