begin;

alter table public.customers
  add column if not exists history_retained_until timestamptz;

alter table public.transactions
  add column if not exists created_at timestamptz not null default now(),
  add column if not exists due_at date,
  add column if not exists payment_method text not null default 'cash',
  add column if not exists payment_reference text,
  add column if not exists history_retained_until timestamptz not null
    default (now() + interval '6 months');

update public.transactions
set created_at = now()
where created_at is null;

alter table public.transactions
  alter column created_at set default now(),
  alter column created_at set not null,
  alter column payment_method set default 'cash',
  alter column payment_method set not null,
  alter column history_retained_until
    set default (now() + interval '6 months'),
  alter column history_retained_until set not null;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.transactions'::regclass
      and conname = 'transactions_payment_method_check'
  ) then
    alter table public.transactions
      add constraint transactions_payment_method_check
      check (payment_method in ('cash', 'bank', 'easypaisa'));
  end if;

  if not exists (
    select 1
    from pg_constraint
    where conrelid = 'public.transactions'::regclass
      and conname = 'transactions_payment_reference_length_check'
  ) then
    alter table public.transactions
      add constraint transactions_payment_reference_length_check
      check (payment_reference is null or char_length(payment_reference) <= 100);
  end if;
end
$$;

create or replace function public.retain_customer_history_after_settlement()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  current_balance numeric;
  retention_deadline timestamptz := now() + interval '6 months';
begin
  select coalesce(sum(
    case
      when type = 'udhaar' then amount
      when type = 'payment' then -amount
      else 0
    end
  ), 0)
  into current_balance
  from public.transactions
  where customer_id = new.customer_id;

  if current_balance <= 0 then
    update public.customers
    set history_retained_until = greatest(
      coalesce(history_retained_until, retention_deadline),
      retention_deadline
    )
    where id = new.customer_id;

    update public.transactions
    set history_retained_until = greatest(
      history_retained_until,
      retention_deadline
    )
    where customer_id = new.customer_id;
  end if;

  return new;
end
$$;

drop trigger if exists transactions_retain_settled_history
  on public.transactions;
create trigger transactions_retain_settled_history
after insert on public.transactions
for each row
execute function public.retain_customer_history_after_settlement();

create or replace function public.prevent_customer_history_deletion()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  current_balance numeric;
begin
  select coalesce(sum(
    case
      when type = 'udhaar' then amount
      when type = 'payment' then -amount
      else 0
    end
  ), 0)
  into current_balance
  from public.transactions
  where customer_id = old.customer_id;

  if current_balance > 0 then
    raise exception 'History for a customer with an outstanding balance cannot be deleted';
  end if;

  if old.history_retained_until > now() then
    raise exception 'Customer history must be retained until %', old.history_retained_until;
  end if;

  return old;
end
$$;

drop trigger if exists transactions_prevent_history_deletion
  on public.transactions;
create trigger transactions_prevent_history_deletion
before delete on public.transactions
for each row
execute function public.prevent_customer_history_deletion();

create or replace function public.prevent_customer_deletion_during_retention()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if old.history_retained_until > now() then
    raise exception 'Customer history must be retained until %', old.history_retained_until;
  end if;

  return old;
end
$$;

drop trigger if exists customers_prevent_deletion_during_retention
  on public.customers;
create trigger customers_prevent_deletion_during_retention
before delete on public.customers
for each row
execute function public.prevent_customer_deletion_during_retention();

with customer_totals as (
  select
    customer_id,
    count(*) as transaction_count,
    coalesce(sum(
      case
        when type = 'udhaar' then amount
        when type = 'payment' then -amount
        else 0
      end
    ), 0) as balance
  from public.transactions
  group by customer_id
)
update public.customers as c
set history_retained_until = greatest(
  coalesce(c.history_retained_until, now()),
  now() + interval '6 months'
)
from customer_totals as totals
where c.id = totals.customer_id
  and totals.transaction_count > 0
  and totals.balance <= 0;

update public.transactions as t
set history_retained_until = greatest(
  t.history_retained_until,
  c.history_retained_until
)
from public.customers as c
where c.id = t.customer_id
  and c.history_retained_until > now();

create or replace view public.customer_phone_trust
with (security_invoker = true)
as
with normalized_customers as (
  select
    id,
    case
      when phone_digits like '0092%' then substring(phone_digits from 3)
      when phone_digits like '0%' then '92' || substring(phone_digits from 2)
      else phone_digits
    end as phone
  from (
    select
      id,
      regexp_replace(coalesce(phone, ''), '\D', '', 'g') as phone_digits
    from public.customers
  ) as cleaned
),
matured_loans as (
  select
    loan.id,
    loan.customer_id,
    loan.amount,
    loan.due_at,
    loan.created_at,
    coalesce((
      select sum(payment.amount)
      from public.transactions as payment
      where payment.customer_id = loan.customer_id
        and payment.type = 'payment'
        and payment.created_at >= loan.created_at
        and (payment.created_at at time zone 'Asia/Karachi')::date <= loan.due_at
    ), 0) as paid_by_due
  from public.transactions as loan
  where loan.type = 'udhaar'
    and loan.due_at is not null
    and loan.due_at <= (now() at time zone 'Asia/Karachi')::date
),
loan_positions as (
  select
    id,
    customer_id,
    amount,
    paid_by_due,
    coalesce(
      sum(amount) over (
        partition by customer_id
        order by due_at, created_at, id
        rows between unbounded preceding and 1 preceding
      ),
      0
    ) as prior_due
  from matured_loans
),
customer_scores as (
  select
    positions.customer_id,
    sum(least(
      positions.amount,
      greatest(positions.paid_by_due - positions.prior_due, 0)
    )) as on_time_amount,
    sum(positions.amount) as due_amount
  from loan_positions as positions
  group by positions.customer_id
)
select
  customers.phone,
  round(
    sum(scores.on_time_amount)::numeric
      / nullif(sum(scores.due_amount)::numeric, 0) * 100
  )::integer as trust_score,
  count(distinct customers.id)::integer as profile_count
from normalized_customers as customers
join customer_scores as scores on scores.customer_id = customers.id
where customers.phone ~ '^923[0-9]{9}$'
group by customers.phone;

grant select on public.customer_phone_trust to authenticated;

notify pgrst, 'reload schema';

commit;
