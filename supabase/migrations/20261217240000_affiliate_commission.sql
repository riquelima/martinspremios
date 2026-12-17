-- Comissão de indicação automática: o convidante recebe commission_rate%
-- (padrão 1%) do GGR do indicado (apostas - prêmios), creditado na carteira
-- quando o bilhete do indicado é encerrado como ganho ou perdido.
-- GGR negativo (indicado ganhou mais do que apostou) não gera comissão.

alter table public.mp_users alter column commission_rate set default 1.00;
update public.mp_users set commission_rate = 1.00 where coalesce(commission_rate, 0) <> 1.00;

create or replace function public._mp_credit_affiliate_commission()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_inviter bigint;
  v_rate numeric;
  v_net bigint;
  v_commission bigint;
  v_bal bigint;
begin
  if tg_op <> 'UPDATE' then return new; end if;
  if coalesce(old.status, '') <> 'open' or new.status not in ('won', 'lost') then return new; end if;

  select invited_by, commission_rate into v_inviter, v_rate
  from public.mp_users where id = new.user_id;
  if v_inviter is null or coalesce(v_rate, 0) <= 0 then return new; end if;

  v_net := greatest(0, coalesce(new.amount_cents, 0) - coalesce(new.prize_cents, 0));
  v_commission := floor(v_net * v_rate / 100);
  if v_commission <= 0 then return new; end if;

  update public.mp_wallets set balance_cents = balance_cents + v_commission, updated_at = now()
   where user_id = v_inviter returning balance_cents into v_bal;
  if v_bal is null then return new; end if;

  insert into public.mp_transactions (user_id, type, name, description, amount_cents, balance_after_cents, status)
  values (v_inviter, 'commission', 'Comissão de indicação',
    v_rate || '% do GGR do indicado · bilhete ' || coalesce(new.ticket_number, new.id::text),
    v_commission, v_bal, 'completed');

  insert into public.mp_notifications (user_id, title, message)
  values (v_inviter, 'Você ganhou comissão!',
    'R$ ' || to_char(v_commission / 100.0, 'FM999990.00') || ' de comissão por indicação.');

  return new;
end;
$$;

drop trigger if exists trg_mp_affiliate_commission on public.mp_tickets;
create trigger trg_mp_affiliate_commission
after update of status on public.mp_tickets
for each row execute function public._mp_credit_affiliate_commission();
