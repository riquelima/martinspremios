-- Liquidação do bicho: candidatos são os bilhetes abertos cuja extração já
-- venceu (data da extração <= p_date), não os criados em p_date. Aposta feita
-- na véspera para sorteio do dia seguinte era perdida para sempre pela regra
-- antiga (filtro por created_at::date = p_date).

CREATE OR REPLACE FUNCTION public.mp_rpc_settle_candidates(p_secret text, p_date date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_secret text;
begin
  select value into v_secret from public.mp_server_secrets where key = 'settle_secret';
  if v_secret is null or p_secret is distinct from v_secret then
    return jsonb_build_object('ok', false, 'status', 403);
  end if;
  return jsonb_build_object('ok', true, 'items', coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', t.id, 'userId', t.user_id, 'ticketNumber', t.ticket_number,
      'status', t.status, 'amountCents', t.amount_cents, 'payload', t.payload, 'createdAt', t.created_at
    ) order by t.id)
    from (
      select *
      from public.mp_tickets t
      where t.status = 'open'
        and coalesce(t.modality, 'popular') = 'popular'
        and coalesce(t.payload->>'instant', 'false') <> 'true'
        and (
          exists (
            select 1
            from jsonb_array_elements(coalesce(t.payload->'extractions', '[]'::jsonb)) e
            where e->>'date' ~ '^\d{4}-\d{2}-\d{2}$'
              and (e->>'date')::date <= p_date
              and (e->>'date')::date >= p_date - 10
          )
          or (
            coalesce(jsonb_array_length(coalesce(t.payload->'extractions', '[]'::jsonb)), 0) = 0
            and (t.created_at at time zone 'America/Sao_Paulo')::date = p_date
          )
        )
      order by t.id
      limit 500
    ) t
  ), '[]'::jsonb));
end;
$function$;
