-- Rifa expõe o metadata (tipo de número: Dezena/Centena/Milhar/Grupo) para o app.

CREATE OR REPLACE FUNCTION public.mp_rpc_raffles_active()
 RETURNS jsonb
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', r.id, 'title', r.title, 'prizeDescription', r.prize_description, 'prizeCents', r.prize_cents,
    'priceCents', r.price_cents, 'totalNumbers', r.total_numbers, 'drawAt', r.draw_at, 'image', r.image,
    'metadata', r.metadata,
    'sold', (select count(*) from public.mp_raffle_tickets t where t.raffle_id = r.id)
  ) order by r.id), '[]'::jsonb)
  from public.mp_raffles r
  where r.status = 'active' and (r.draw_at is null or r.draw_at > now());
$function$;
