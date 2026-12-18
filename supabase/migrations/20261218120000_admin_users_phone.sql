-- Lista de usuários do admin passa a devolver telefone (e DDD), usados na
-- exportação CSV de leads.

CREATE OR REPLACE FUNCTION public.mp_rpc_admin_users(p_token text, p_search text DEFAULT ''::text, p_limit integer DEFAULT 50, p_offset integer DEFAULT 0)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_admin bigint;
  v_items jsonb;
  v_total bigint;
begin
  v_admin := public._mp_admin_from_token(p_token);
  if v_admin is null then return jsonb_build_object('ok', false, 'status', 401); end if;
  select count(*) into v_total
  from public.mp_users u
  where coalesce(p_search, '') = ''
     or u.name ilike '%' || p_search || '%'
     or u.cpf like '%' || p_search || '%'
     or coalesce(u.email, '') ilike '%' || p_search || '%'
     or coalesce(u.login, '') ilike '%' || p_search || '%';
  select coalesce(jsonb_agg(x order by (x->>'id')::bigint desc), '[]'::jsonb) into v_items
  from (
    select jsonb_build_object(
      'id', u.id, 'name', u.name, 'surname', u.surname, 'email', u.email,
      'cpf', u.cpf, 'login', u.login, 'createdAt', u.created_at,
      'phone', u.phone, 'areaCode', u.area_code,
      'balanceCents', coalesce(w.balance_cents, 0),
      'firstDeposit', coalesce(w.first_deposit, false),
      'tickets', (select count(*) from public.mp_tickets t where t.user_id = u.id)
    ) as x
    from public.mp_users u
    left join public.mp_wallets w on w.user_id = u.id
    where coalesce(p_search, '') = ''
       or u.name ilike '%' || p_search || '%'
       or u.cpf like '%' || p_search || '%'
       or coalesce(u.email, '') ilike '%' || p_search || '%'
       or coalesce(u.login, '') ilike '%' || p_search || '%'
    order by u.id desc
    limit greatest(1, least(coalesce(p_limit, 50), 200)) offset greatest(0, coalesce(p_offset, 0))
  ) s;
  return jsonb_build_object('ok', true, 'total', v_total, 'items', v_items);
end;
$function$;
