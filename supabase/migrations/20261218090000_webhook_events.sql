-- Eventos de webhook recebidos de provedores de pagamento (ex.: Zetta Mx).
-- Guarda payload e cabeçalhos para inspeção e para a integração ser feita
-- a partir do formato real, sem adivinhar.

create table if not exists public.mp_webhook_events (
  id bigserial primary key,
  provider text not null,
  headers jsonb,
  payload jsonb,
  created_at timestamp with time zone not null default now()
);

create or replace function public.mp_rpc_webhook_event(p_provider text, p_headers jsonb, p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  insert into public.mp_webhook_events (provider, headers, payload)
  values (coalesce(nullif(p_provider, ''), 'desconhecido'), p_headers, p_payload);
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.mp_rpc_admin_webhook_events(p_token text, p_limit integer default 50)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare v_admin bigint; v_items jsonb;
begin
  v_admin := public._mp_admin_from_token(p_token);
  if v_admin is null then return jsonb_build_object('ok', false, 'status', 401); end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'provider', provider, 'headers', headers, 'payload', payload, 'createdAt', created_at) order by id desc), '[]'::jsonb)
    into v_items
  from (
    select * from public.mp_webhook_events order by id desc limit least(greatest(coalesce(p_limit, 50), 1), 200)
  ) q;
  return jsonb_build_object('ok', true, 'items', v_items);
end;
$$;
