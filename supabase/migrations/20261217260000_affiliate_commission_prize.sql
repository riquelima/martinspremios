-- Comissão de indicação sobre o PRÊMIO do indicado: quando o bilhete do
-- indicado é encerrado como ganho, o convidante recebe commission_rate%
-- (padrão 1%) do valor do prêmio. Bilhete perdido não gera comissão.

create or replace function public._mp_credit_affiliate_commission()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_inviter bigint;
  v_rate numeric;
  v_commission bigint;
  v_bal bigint;
begin
  if tg_op <> 'UPDATE' then return new; end if;
  if coalesce(old.status, '') <> 'open' or new.status <> 'won' then return new; end if;

  select invited_by, commission_rate into v_inviter, v_rate
  from public.mp_users where id = new.user_id;
  if v_inviter is null or coalesce(v_rate, 0) <= 0 then return new; end if;

  v_commission := floor(coalesce(new.prize_cents, 0) * v_rate / 100);
  if v_commission <= 0 then return new; end if;

  update public.mp_wallets set balance_cents = balance_cents + v_commission, updated_at = now()
   where user_id = v_inviter returning balance_cents into v_bal;
  if v_bal is null then return new; end if;

  insert into public.mp_transactions (user_id, type, name, description, amount_cents, balance_after_cents, status)
  values (v_inviter, 'commission', 'Comissão de indicação',
    v_rate || '% do prêmio do indicado · bilhete ' || coalesce(new.ticket_number, new.id::text),
    v_commission, v_bal, 'completed');

  insert into public.mp_notifications (user_id, title, message)
  values (v_inviter, 'Você ganhou comissão!',
    'R$ ' || to_char(v_commission / 100.0, 'FM999990.00') || ' de comissão por indicação.');

  return new;
end;
$$;
