-- Personal ledgers belong to an account independently of its family membership.
create table public.personal_ledgers (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  currency_code text not null check (currency_code in ('CNY','USD','GBP','CAD','AUD','NZD','SGD','HKD','TWD','MYR')),
  timezone text not null
);

create table public.personal_transactions (
  user_id uuid not null references public.personal_ledgers(user_id) on delete cascade,
  id uuid not null,
  type text not null check (type in ('income', 'expense')),
  amount bigint not null check (amount between 1 and 9007199254740991),
  category_id text not null,
  note text check (char_length(note) <= 2000),
  occurred_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  is_deleted boolean not null default false,
  primary key (user_id, id),
  check (
    (type = 'expense' and category_id in ('otherExpense','food','transit','shopping','home','entertainment','medical','education','social'))
    or (type = 'income' and category_id in ('otherIncome','salary','bonus','investment'))
  )
);

create index personal_transactions_visible_by_id
  on public.personal_transactions (user_id, id) where not is_deleted;

create table public.personal_ledger_imports (
  user_id uuid not null references public.personal_ledgers(user_id) on delete cascade,
  id uuid not null,
  primary key (user_id, id)
);

alter table public.personal_ledgers enable row level security;
alter table public.personal_transactions enable row level security;
alter table public.personal_ledger_imports enable row level security;

revoke all on public.personal_ledgers, public.personal_transactions, public.personal_ledger_imports from public, anon, authenticated;
grant select, insert on public.personal_ledgers, public.personal_ledger_imports to authenticated;
grant select, insert on public.personal_transactions to authenticated;
grant update (type, amount, category_id, note, occurred_at, is_deleted) on public.personal_transactions to authenticated;

create policy personal_ledgers_select on public.personal_ledgers for select to authenticated
  using (user_id = (select auth.uid()) and exists (select 1 from public.profiles where id = user_id and status = 'active'));
create policy personal_ledgers_insert on public.personal_ledgers for insert to authenticated
  with check (user_id = (select auth.uid()) and exists (select 1 from public.profiles where id = user_id and status = 'active'));
create policy personal_transactions_select on public.personal_transactions for select to authenticated
  using (user_id in (select user_id from public.personal_ledgers where user_id = (select auth.uid())));
create policy personal_transactions_insert on public.personal_transactions for insert to authenticated
  with check (user_id in (select user_id from public.personal_ledgers where user_id = (select auth.uid())));
create policy personal_transactions_update on public.personal_transactions for update to authenticated
  using (not is_deleted and user_id in (select user_id from public.personal_ledgers where user_id = (select auth.uid())))
  with check (user_id in (select user_id from public.personal_ledgers where user_id = (select auth.uid())));
create policy personal_imports_select on public.personal_ledger_imports for select to authenticated
  using (user_id in (select user_id from public.personal_ledgers where user_id = (select auth.uid())));
create policy personal_imports_insert on public.personal_ledger_imports for insert to authenticated
  with check (user_id in (select user_id from public.personal_ledgers where user_id = (select auth.uid())));

create function public.validate_personal_ledger()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  -- Serialize ledger creation with profile deactivation and reject stale session writes.
  perform 1 from public.profiles where id = new.user_id and status = 'active' for update;
  if not found then raise exception 'PERSONAL_ACCOUNT_UNAVAILABLE' using errcode = '42501'; end if;
  if not exists (select 1 from pg_catalog.pg_timezone_names where name = new.timezone) then
    raise exception 'PERSONAL_INVALID_TIMEZONE' using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke all on function public.validate_personal_ledger() from public, anon, authenticated;
create trigger validate_personal_ledger before insert on public.personal_ledgers
  for each row execute function public.validate_personal_ledger();

create function public.retire_personal_ledger()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  delete from public.personal_ledgers where user_id = new.id;
  return new;
end;
$$;
revoke all on function public.retire_personal_ledger() from public, anon, authenticated;
create trigger retire_personal_ledger after update of status on public.profiles
  for each row when (old.status is distinct from new.status and new.status = 'deactivated')
  execute function public.retire_personal_ledger();

create function public.touch_personal_transaction()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := clock_timestamp();
  return new;
end;
$$;
create trigger touch_personal_transaction before update on public.personal_transactions
  for each row execute function public.touch_personal_transaction();

create function public.import_personal_ledger(
  p_expected_user uuid,
  p_import_id uuid,
  p_currency_code text,
  p_timezone text,
  p_merge_existing boolean,
  p_rows jsonb
)
returns void language plpgsql security invoker set search_path = '' as $$
declare
  account_id uuid := (select auth.uid());
  book public.personal_ledgers;
  ledger_created boolean;
begin
  if account_id is null or account_id is distinct from p_expected_user then
    raise exception 'PERSONAL_ACCOUNT_CHANGED' using errcode = '42501';
  end if;
  insert into public.personal_ledgers(user_id, currency_code, timezone)
    values (account_id, p_currency_code, p_timezone)
    on conflict (user_id) do nothing;
  ledger_created := found;

  if exists (select 1 from public.personal_ledger_imports where user_id = account_id and id = p_import_id) then
    return;
  end if;
  if not ledger_created and p_merge_existing is not true then
    raise exception 'PERSONAL_LEDGER_MERGE_REQUIRED' using errcode = '22023';
  end if;

  select * into strict book from public.personal_ledgers where user_id = account_id;
  if book.currency_code is distinct from p_currency_code or book.timezone is distinct from p_timezone then
    raise exception 'PERSONAL_LEDGER_MISMATCH' using errcode = '22023';
  end if;

  -- The receipt and rows become visible together. Retrying the same request is safe.
  insert into public.personal_ledger_imports(user_id, id) values (account_id, p_import_id)
    on conflict (user_id, id) do nothing;
  if not found then return; end if;

  insert into public.personal_transactions(user_id, id, type, amount, category_id, note, occurred_at, created_at)
    select account_id, item.id, item.type, item.amount, item.category_id, item.note, item.occurred_at, item.created_at
    from jsonb_to_recordset(p_rows) as item(
      id uuid, type text, amount bigint, category_id text, note text, occurred_at timestamptz, created_at timestamptz
    )
    on conflict (user_id, id) do nothing;
end;
$$;
revoke all on function public.import_personal_ledger(uuid, uuid, text, text, boolean, jsonb) from public, anon;
grant execute on function public.import_personal_ledger(uuid, uuid, text, text, boolean, jsonb) to authenticated;
