-- Splash do ganhador da rifa: o sorteio grava no settlement o título e a
-- descrição do prêmio sorteados (congelados na hora do sorteio) e o
-- prize_pending devolve os dois para o splash exibir sempre o que foi sorteado.

CREATE OR REPLACE FUNCTION public.mp_rpc_admin_raffle_draw(p_token text, p_id bigint, p_number integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_admin bigint; v_r public.mp_raffles%rowtype; v_t public.mp_raffle_tickets%rowtype; v_bal bigint;
begin
  v_admin := public._mp_admin_from_token(p_token);
  if v_admin is null then return jsonb_build_object('ok', false, 'status', 401); end if;
  select * into v_r from public.mp_raffles where id = p_id for update;
  if v_r.id is null then return jsonb_build_object('ok', false, 'status', 404); end if;
  if v_r.status = 'drawn' then return jsonb_build_object('ok', false, 'status', 409, 'message', 'Rifa já sorteada'); end if;
  if p_number is null or p_number < 0 or p_number >= v_r.total_numbers then
    return jsonb_build_object('ok', false, 'status', 422, 'message', 'Número inválido');
  end if;

  select * into v_t from public.mp_raffle_tickets where raffle_id = p_id and number = p_number;
  if v_t.id is not null then
    update public.mp_raffle_tickets set status = 'won', prize_cents = v_r.prize_cents where id = v_t.id;
    update public.mp_raffle_tickets set status = 'lost' where raffle_id = p_id and id <> v_t.id and status = 'active';
    update public.mp_tickets set status = 'lost' where status = 'open'
      and id in (select distinct ticket_id from public.mp_raffle_tickets where raffle_id = p_id and ticket_id is not null)
      and id <> v_t.ticket_id;
    update public.mp_tickets set status = 'won', prize_cents = v_r.prize_cents where id = v_t.ticket_id;
    if v_r.prize_cents > 0 then
      update public.mp_wallets set balance_cents = balance_cents + v_r.prize_cents, updated_at = now()
       where user_id = v_t.user_id returning balance_cents into v_bal;
      insert into public.mp_transactions (user_id, type, name, description, amount_cents, balance_after_cents, status)
      values (v_t.user_id, 'prize', 'Prêmio de rifa', 'Rifa ' || v_r.title || ' · número ' || p_number, v_r.prize_cents, coalesce(v_bal,0), 'completed');
      insert into public.mp_notifications (user_id, title, message) values (v_t.user_id, 'Você ganhou na rifa!', 'Número ' || p_number || ' · ' || v_r.title);
      if v_t.ticket_id is not null and not exists (select 1 from public.mp_settlements where ticket_id = v_t.ticket_id) then
        insert into public.mp_settlements (ticket_id, extraction_time, prize_cents, details)
        values (v_t.ticket_id, now(), v_r.prize_cents,
          jsonb_build_object('raffle', true, 'raffleTitle', v_r.title, 'rafflePrize', v_r.prize_description, 'number', p_number));
      end if;
    end if;
  else
    update public.mp_raffle_tickets set status = 'lost' where raffle_id = p_id and status = 'active';
    update public.mp_tickets set status = 'lost' where status = 'open'
      and id in (select distinct ticket_id from public.mp_raffle_tickets where raffle_id = p_id and ticket_id is not null);
  end if;

  update public.mp_raffles set status = 'drawn', winner_number = p_number, winner_user_id = v_t.user_id, updated_at = now() where id = p_id;
  insert into public.mp_admin_audit (admin_id, action, target_type, target_id, details)
  values (v_admin, 'raffle.draw', 'raffle', p_id::text, jsonb_build_object('number', p_number, 'user', v_t.user_id, 'prizeCents', v_r.prize_cents));
  return jsonb_build_object('ok', true, 'number', p_number, 'winnerUserId', v_t.user_id, 'prizeCents', case when v_t.id is null then 0 else v_r.prize_cents end);
end;
$function$;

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
    and s.created_at > now() - interval '7 days'
    and not exists (
      select 1 from public.mp_withdrawals w
      where w.user_id = v_uid and w.created_at > s.created_at
    )
  order by s.id desc limit 1;
  return jsonb_build_object('ok', true, 'prize', v_prize);
end;
$function$;
