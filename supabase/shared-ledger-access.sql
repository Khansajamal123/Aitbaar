begin;

grant usage on schema public to authenticated;

grant select, insert, update on table public.customers to authenticated;
grant select, insert on table public.transactions to authenticated;
grant insert on table public.reminders to authenticated;
grant select on table public.customer_balances, public.customer_trust to authenticated;

alter table public.customers enable row level security;
alter table public.transactions enable row level security;
alter table public.reminders enable row level security;

drop policy if exists "shared ledger customers select" on public.customers;
create policy "shared ledger customers select"
  on public.customers for select to authenticated using (true);

drop policy if exists "shared ledger customers insert" on public.customers;
create policy "shared ledger customers insert"
  on public.customers for insert to authenticated with check (true);

drop policy if exists "shared ledger customers update" on public.customers;
create policy "shared ledger customers update"
  on public.customers for update to authenticated using (true) with check (true);

drop policy if exists "shared ledger transactions insert" on public.transactions;
create policy "shared ledger transactions insert"
  on public.transactions for insert to authenticated with check (true);

drop policy if exists "shared ledger transactions select" on public.transactions;
create policy "shared ledger transactions select"
  on public.transactions for select to authenticated using (true);

drop policy if exists "shared ledger reminders insert" on public.reminders;
create policy "shared ledger reminders insert"
  on public.reminders for insert to authenticated with check (true);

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

commit;
