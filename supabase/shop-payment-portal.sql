begin;

alter table public.customers
  add column if not exists shop_id uuid references auth.users(id) on delete restrict;

alter table public.transactions
  add column if not exists shop_id uuid references auth.users(id) on delete restrict;

alter table public.reminders
  add column if not exists shop_id uuid references auth.users(id) on delete restrict;

create table if not exists public.shop_payment_settings (
  shop_id uuid primary key references auth.users(id) on delete cascade,
  shop_name text not null default 'Meri dukaan',
  bank_name text,
  bank_account_title text,
  bank_account_number text,
  easypaisa_account_title text,
  easypaisa_number text,
  updated_at timestamptz not null default now()
);

create table if not exists public.legacy_ledger_claim_codes (
  id boolean primary key default true check (id),
  claim_code text not null unique default
    (replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '')),
  claimed_at timestamptz,
  claimed_by uuid references auth.users(id)
);

insert into public.legacy_ledger_claim_codes (id)
select true
where exists (select 1 from public.customers where shop_id is null)
   or exists (select 1 from public.transactions where shop_id is null)
   or exists (select 1 from public.reminders where shop_id is null)
on conflict (id) do nothing;

create table if not exists public.payment_requests (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references auth.users(id) on delete restrict,
  customer_id text not null,
  token_hash text not null unique
    check (token_hash ~ '^[0-9a-f]{64}$'),
  status text not null default 'open'
    check (status in ('open', 'closed')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '30 days'),
  check (expires_at <= created_at + interval '31 days')
);

create table if not exists public.payment_proofs (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references auth.users(id) on delete restrict,
  customer_id text not null,
  payment_request_id uuid references public.payment_requests(id),
  amount numeric(14, 2) not null check (amount > 0),
  payment_method text not null
    check (payment_method in ('bank', 'easypaisa')),
  payment_reference text
    check (payment_reference is null or char_length(payment_reference) <= 100),
  storage_path text not null unique,
  source text not null check (source in ('customer_link', 'shopkeeper')),
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'rejected')),
  submitted_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by uuid references auth.users(id)
);

alter table public.customers enable row level security;
alter table public.transactions enable row level security;
alter table public.reminders enable row level security;
alter table public.shop_payment_settings enable row level security;
alter table public.legacy_ledger_claim_codes enable row level security;
alter table public.payment_requests enable row level security;
alter table public.payment_proofs enable row level security;

do $$
declare
  policy_row record;
begin
  for policy_row in
    select schemaname, tablename, policyname
    from pg_policies
    where schemaname = 'public'
      and tablename in ('customers', 'transactions', 'reminders')
  loop
    execute format(
      'drop policy %I on %I.%I',
      policy_row.policyname,
      policy_row.schemaname,
      policy_row.tablename
    );
  end loop;
end
$$;

drop policy if exists "shops can read their customers" on public.customers;
create policy "shops can read their customers"
  on public.customers for select to authenticated
  using (shop_id = auth.uid());

drop policy if exists "shops can add their customers" on public.customers;
create policy "shops can add their customers"
  on public.customers for insert to authenticated
  with check (shop_id = auth.uid());

drop policy if exists "shops can update their customers" on public.customers;
create policy "shops can update their customers"
  on public.customers for update to authenticated
  using (shop_id = auth.uid())
  with check (shop_id = auth.uid());

drop policy if exists "shops can read their transactions" on public.transactions;
create policy "shops can read their transactions"
  on public.transactions for select to authenticated
  using (shop_id = auth.uid());

drop policy if exists "shops can add their transactions" on public.transactions;
create policy "shops can add their transactions"
  on public.transactions for insert to authenticated
  with check (shop_id = auth.uid());

drop policy if exists "shops can add their reminders" on public.reminders;
create policy "shops can add their reminders"
  on public.reminders for insert to authenticated
  with check (shop_id = auth.uid());

drop policy if exists "shops can read their reminders" on public.reminders;
create policy "shops can read their reminders"
  on public.reminders for select to authenticated
  using (shop_id = auth.uid());

drop policy if exists "shops can read their payment settings" on public.shop_payment_settings;
create policy "shops can read their payment settings"
  on public.shop_payment_settings for select to authenticated
  using (shop_id = auth.uid());

drop policy if exists "shops can create their payment settings" on public.shop_payment_settings;
create policy "shops can create their payment settings"
  on public.shop_payment_settings for insert to authenticated
  with check (shop_id = auth.uid());

drop policy if exists "shops can update their payment settings" on public.shop_payment_settings;
create policy "shops can update their payment settings"
  on public.shop_payment_settings for update to authenticated
  using (shop_id = auth.uid())
  with check (shop_id = auth.uid());

drop policy if exists "shops can read their payment requests" on public.payment_requests;
create policy "shops can read their payment requests"
  on public.payment_requests for select to authenticated
  using (shop_id = auth.uid());

drop policy if exists "shops can create payment requests" on public.payment_requests;
create policy "shops can create payment requests"
  on public.payment_requests for insert to authenticated
  with check (
    shop_id = auth.uid()
    and exists (
      select 1 from public.customers c
      where c.id::text = customer_id
        and c.shop_id = auth.uid()
    )
  );

drop policy if exists "shops can update their payment requests" on public.payment_requests;
create policy "shops can update their payment requests"
  on public.payment_requests for update to authenticated
  using (shop_id = auth.uid())
  with check (shop_id = auth.uid());

drop policy if exists "shops can read their payment proofs" on public.payment_proofs;
create policy "shops can read their payment proofs"
  on public.payment_proofs for select to authenticated
  using (shop_id = auth.uid());

drop policy if exists "shops can upload received proof records" on public.payment_proofs;
create policy "shops can upload received proof records"
  on public.payment_proofs for insert to authenticated
  with check (
    shop_id = auth.uid()
    and source = 'shopkeeper'
    and status = 'pending'
    and split_part(storage_path, '/', 1) = auth.uid()::text
    and exists (
      select 1 from public.customers c
      where c.id::text = customer_id
        and c.shop_id = auth.uid()
    )
  );

drop policy if exists "shops can review their payment proofs" on public.payment_proofs;
create policy "shops can review their payment proofs"
  on public.payment_proofs for update to authenticated
  using (shop_id = auth.uid() and status = 'pending')
  with check (
    shop_id = auth.uid()
    and status in ('approved', 'rejected')
  );

revoke all on public.customers, public.transactions, public.reminders
  from anon;
grant select, insert, update on public.customers to authenticated;
grant select, insert on public.transactions to authenticated;
grant select, insert on public.reminders to authenticated;

revoke all on public.shop_payment_settings, public.payment_requests, public.payment_proofs
  from anon;
grant select, insert, update on public.shop_payment_settings to authenticated;
grant select, insert, update on public.payment_requests to authenticated;
grant select, insert, update on public.payment_proofs to authenticated;
revoke all on public.legacy_ledger_claim_codes from anon, authenticated;

revoke all on public.customer_balances, public.customer_trust,
  public.customer_phone_trust from anon, authenticated;

create or replace view public.shop_customer_balances
with (security_invoker = true)
as
select
  c.id,
  c.name,
  c.phone,
  c.credit_limit,
  coalesce(sum(
    case
      when t.type = 'udhaar' then t.amount
      when t.type = 'payment' then -t.amount
      else 0
    end
  ), 0) as balance,
  max(t.created_at) as last_activity,
  c.shop_id
from public.customers c
left join public.transactions t
  on t.customer_id = c.id
 and t.shop_id = c.shop_id
group by c.id, c.name, c.phone, c.credit_limit, c.shop_id;

grant select on public.shop_customer_balances to authenticated;

create or replace view public.customer_phone_trust
with (security_invoker = false)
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

create or replace function public.lookup_shop_customer_phone_trust()
returns table(phone text, trust_score integer, profile_count integer)
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  with own_phones as (
    select case
      when digits like '0092%' then substring(digits from 3)
      when digits like '0%' then '92' || substring(digits from 2)
      else digits
    end as phone
    from (
      select distinct regexp_replace(coalesce(own_customer.phone, ''), '\D', '', 'g') as digits
      from public.customers as own_customer
      where own_customer.shop_id = auth.uid()
    ) as cleaned
  )
  select trust.phone, trust.trust_score, trust.profile_count
  from public.customer_phone_trust as trust
  join own_phones on own_phones.phone = trust.phone
  where trust.phone ~ '^923[0-9]{9}$'
  group by trust.phone, trust.trust_score, trust.profile_count
$$;

create or replace function public.legacy_ledger_claim_status()
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (
    select 1
    from public.legacy_ledger_claim_codes
    where claimed_at is null
  )
$$;

create or replace function public.claim_legacy_ledger(p_claim_code text)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  claimed_code text;
begin
  if auth.uid() is null or nullif(auth.jwt() ->> 'email', '') is null then
    raise exception 'Sign in with an email and password account before claiming the legacy ledger';
  end if;

  update public.legacy_ledger_claim_codes
  set claimed_at = now(), claimed_by = auth.uid()
  where id = true
    and claim_code = p_claim_code
    and claimed_at is null
  returning claim_code into claimed_code;

  if claimed_code is null then
    raise exception 'Claim code is invalid or has already been used';
  end if;

  update public.customers
  set shop_id = auth.uid()
  where shop_id is null;

  update public.transactions
  set shop_id = auth.uid()
  where shop_id is null;

  update public.reminders
  set shop_id = auth.uid()
  where shop_id is null;

  insert into public.shop_payment_settings (shop_id)
  values (auth.uid())
  on conflict (shop_id) do nothing;

  return true;
end
$$;

create or replace function public.enforce_transaction_shop()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  customer_shop_id uuid;
begin
  select shop_id into customer_shop_id
  from public.customers
  where id = new.customer_id;

  if customer_shop_id is null or customer_shop_id <> new.shop_id then
    raise exception 'Transaction customer must belong to the same shop';
  end if;

  return new;
end
$$;

drop trigger if exists transactions_enforce_shop on public.transactions;
create trigger transactions_enforce_shop
before insert on public.transactions
for each row
execute function public.enforce_transaction_shop();

create or replace function public.enforce_reminder_shop()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  customer_shop_id uuid;
begin
  select shop_id into customer_shop_id
  from public.customers
  where id = new.customer_id;

  if customer_shop_id is null or customer_shop_id <> new.shop_id then
    raise exception 'Reminder customer must belong to the same shop';
  end if;

  return new;
end
$$;

drop trigger if exists reminders_enforce_shop on public.reminders;
create trigger reminders_enforce_shop
before insert on public.reminders
for each row
execute function public.enforce_reminder_shop();

create or replace function public.lookup_public_payment_request(p_token_hash text)
returns table(
  shop_name text,
  customer_name text,
  amount_due numeric,
  bank_name text,
  bank_account_title text,
  bank_account_number text,
  easypaisa_account_title text,
  easypaisa_number text
)
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select
    settings.shop_name,
    customer.name,
    coalesce(sum(
      case
        when tx.type = 'udhaar' then tx.amount
        when tx.type = 'payment' then -tx.amount
        else 0
      end
    ), 0) as amount_due,
    settings.bank_name,
    settings.bank_account_title,
    settings.bank_account_number,
    settings.easypaisa_account_title,
    settings.easypaisa_number
  from public.payment_requests as request
  join public.customers as customer
    on customer.id::text = request.customer_id
   and customer.shop_id = request.shop_id
  join public.shop_payment_settings as settings
    on settings.shop_id = request.shop_id
  left join public.transactions as tx
    on tx.customer_id = customer.id
   and tx.shop_id = request.shop_id
  where request.token_hash = p_token_hash
    and request.status = 'open'
    and request.expires_at > now()
    and p_token_hash ~ '^[0-9a-f]{64}$'
  group by
    settings.shop_name,
    customer.name,
    settings.bank_name,
    settings.bank_account_title,
    settings.bank_account_number,
    settings.easypaisa_account_title,
    settings.easypaisa_number
  having coalesce(sum(
    case
      when tx.type = 'udhaar' then tx.amount
      when tx.type = 'payment' then -tx.amount
      else 0
    end
  ), 0) > 0
$$;

create or replace function public.can_upload_customer_payment_proof(object_name text)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (
    select 1
    from public.payment_requests as request
    where request.token_hash = split_part(object_name, '/', 1)
      and request.status = 'open'
      and request.expires_at > now()
      and split_part(object_name, '/', 2) <> ''
      and split_part(object_name, '/', 3) = ''
  )
$$;

create or replace function public.submit_public_payment_proof(
  p_token_hash text,
  p_amount numeric,
  p_payment_method text,
  p_storage_path text,
  p_payment_reference text default null
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  request_row public.payment_requests%rowtype;
  customer_row public.customers%rowtype;
  current_balance numeric;
  proof_id uuid;
begin
  if p_token_hash !~ '^[0-9a-f]{64}$'
    or p_payment_method not in ('bank', 'easypaisa')
    or p_amount is null
    or p_amount <= 0
    or char_length(coalesce(p_payment_reference, '')) > 100
    or split_part(p_storage_path, '/', 1) <> p_token_hash
    or split_part(p_storage_path, '/', 2) = ''
    or split_part(p_storage_path, '/', 3) <> '' then
    raise exception 'Invalid proof submission';
  end if;

  select * into request_row
  from public.payment_requests
  where token_hash = p_token_hash
    and status = 'open'
    and expires_at > now()
  for update;

  if not found then
    raise exception 'Payment link is invalid or has expired';
  end if;

  select * into customer_row
  from public.customers
  where id::text = request_row.customer_id
    and shop_id = request_row.shop_id
  for update;

  if not found then
    raise exception 'Customer record was not found';
  end if;

  if not exists (
    select 1 from storage.objects
    where bucket_id = 'payment-proofs'
      and name = p_storage_path
  ) then
    raise exception 'Upload the payment slip before submitting it';
  end if;

  select coalesce(sum(
    case
      when type = 'udhaar' then amount
      when type = 'payment' then -amount
      else 0
    end
  ), 0)
  into current_balance
  from public.transactions
  where customer_id = customer_row.id
    and shop_id = request_row.shop_id;

  if p_amount > current_balance then
    raise exception 'Submitted payment is higher than the outstanding balance';
  end if;

  insert into public.payment_proofs (
    shop_id,
    customer_id,
    payment_request_id,
    amount,
    payment_method,
    payment_reference,
    storage_path,
    source
  )
  values (
    request_row.shop_id,
    request_row.customer_id,
    request_row.id,
    p_amount,
    p_payment_method,
    nullif(trim(p_payment_reference), ''),
    p_storage_path,
    'customer_link'
  )
  returning id into proof_id;

  return proof_id;
end
$$;

create or replace function public.review_payment_proof()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  customer_row public.customers%rowtype;
  current_balance numeric;
begin
  if old.status <> 'pending'
    or new.status not in ('approved', 'rejected')
    or new.id is distinct from old.id
    or new.shop_id is distinct from old.shop_id
    or new.customer_id is distinct from old.customer_id
    or new.payment_request_id is distinct from old.payment_request_id
    or new.amount is distinct from old.amount
    or new.payment_method is distinct from old.payment_method
    or new.payment_reference is distinct from old.payment_reference
    or new.storage_path is distinct from old.storage_path
    or new.source is distinct from old.source
    or new.submitted_at is distinct from old.submitted_at then
    raise exception 'Only a pending proof can be reviewed; proof details cannot be changed';
  end if;

  new.reviewed_at := now();
  new.reviewed_by := auth.uid();

  if new.status = 'approved' then
    select * into customer_row
    from public.customers
    where id::text = new.customer_id
      and shop_id = new.shop_id
    for update;

    if not found then
      raise exception 'Customer record was not found';
    end if;

    select coalesce(sum(
      case
        when type = 'udhaar' then amount
        when type = 'payment' then -amount
        else 0
      end
    ), 0)
    into current_balance
    from public.transactions
    where customer_id = customer_row.id
      and shop_id = new.shop_id;

    if new.amount > current_balance then
      raise exception 'Proof amount is now higher than the outstanding balance';
    end if;

    insert into public.transactions (
      customer_id,
      shop_id,
      type,
      amount,
      items,
      transcript,
      payment_method,
      payment_reference
    )
    values (
      customer_row.id,
      new.shop_id,
      'payment',
      new.amount,
      null,
      'Verified payment proof',
      new.payment_method,
      coalesce(new.payment_reference, 'Slip ' || left(new.id::text, 8))
    );
  end if;

  return new;
end
$$;

drop trigger if exists payment_proofs_review_trigger on public.payment_proofs;
create trigger payment_proofs_review_trigger
before update of status on public.payment_proofs
for each row
execute function public.review_payment_proof();

insert into storage.buckets (
  id,
  name,
  public,
  file_size_limit,
  allowed_mime_types
)
values (
  'payment-proofs',
  'payment-proofs',
  false,
  5242880,
  array['image/jpeg', 'image/png', 'application/pdf']
)
on conflict (id) do update
set public = false,
    file_size_limit = 5242880,
    allowed_mime_types = array['image/jpeg', 'image/png', 'application/pdf'];

drop policy if exists "shops upload their own proof files" on storage.objects;
create policy "shops upload their own proof files"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'payment-proofs'
    and split_part(name, '/', 1) = auth.uid()::text
    and split_part(name, '/', 2) <> ''
    and split_part(name, '/', 3) = ''
  );

drop policy if exists "customers upload proof through payment link" on storage.objects;
create policy "customers upload proof through payment link"
  on storage.objects for insert to anon, authenticated
  with check (
    bucket_id = 'payment-proofs'
    and public.can_upload_customer_payment_proof(name)
  );

drop policy if exists "shops read their proof files" on storage.objects;
create policy "shops read their proof files"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'payment-proofs'
    and exists (
      select 1
      from public.payment_proofs proof
      where proof.storage_path = name
        and proof.shop_id = auth.uid()
    )
  );

drop policy if exists "shops delete their proof files" on storage.objects;
create policy "shops delete their proof files"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'payment-proofs'
    and split_part(name, '/', 1) = auth.uid()::text
  );

drop policy if exists "customers clean up unsubmitted proof files" on storage.objects;
create policy "customers clean up unsubmitted proof files"
  on storage.objects for delete to anon, authenticated
  using (
    bucket_id = 'payment-proofs'
    and public.can_upload_customer_payment_proof(name)
  );

revoke all on public.customer_phone_trust from anon, authenticated;
revoke all on function public.lookup_shop_customer_phone_trust()
  from public, anon, authenticated;
grant execute on function public.lookup_shop_customer_phone_trust()
  to authenticated;

revoke all on function public.legacy_ledger_claim_status()
  from public, anon, authenticated;
grant execute on function public.legacy_ledger_claim_status()
  to authenticated;

revoke all on function public.claim_legacy_ledger(text)
  from public, anon, authenticated;
grant execute on function public.claim_legacy_ledger(text)
  to authenticated;

revoke all on function public.lookup_public_payment_request(text)
  from public, authenticated;
grant execute on function public.lookup_public_payment_request(text)
  to anon, authenticated;

revoke all on function public.can_upload_customer_payment_proof(text)
  from public;
grant execute on function public.can_upload_customer_payment_proof(text)
  to anon, authenticated;

revoke all on function public.submit_public_payment_proof(text, numeric, text, text, text)
  from public, authenticated;
grant execute on function public.submit_public_payment_proof(text, numeric, text, text, text)
  to anon, authenticated;

do $$
declare
  sequence_name text;
begin
  foreach sequence_name in array array[
    pg_get_serial_sequence('public.customers', 'id'),
    pg_get_serial_sequence('public.transactions', 'id'),
    pg_get_serial_sequence('public.reminders', 'id')
  ]
  loop
    if sequence_name is not null then
      execute format('grant usage, select on sequence %s to authenticated', sequence_name);
    end if;
  end loop;
end
$$;

notify pgrst, 'reload schema';

commit;
