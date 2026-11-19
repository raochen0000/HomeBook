-- One shared currency per household. Existing households keep the previous CNY display.
alter table public.families
  add column currency_code text not null default 'CNY'
  check (currency_code in ('CNY', 'USD', 'GBP', 'EUR', 'CAD', 'AUD', 'NZD', 'SGD', 'HKD', 'TWD', 'MYR'));

-- Keep the old two-argument RPC for installed clients. The new RPC sets the
-- creator's device currency in the same transaction as family creation.
create function public.create_family_with_currency(p_name text, p_timezone text, p_currency_code text)
returns public.families
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_family public.families;
begin
  v_family := public.create_family(p_name, p_timezone);
  update public.families set currency_code = p_currency_code
    where id = v_family.id returning * into v_family;
  if not found then
    raise exception 'Unable to set household currency' using errcode = '42501';
  end if;
  return v_family;
end;
$$;
revoke all on function public.create_family_with_currency(text, text, text) from public, anon;
grant execute on function public.create_family_with_currency(text, text, text) to authenticated;

-- A monetary draft carries the currency that the user saw. Locking the family
-- row makes the comparison atomic with a concurrent currency update. Requests
-- without a header remain compatible only with legacy CNY households.
create function private.guard_family_currency()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_family_id uuid;
  v_current text;
  v_expected text;
begin
  -- Background jobs and administrative migrations have no user session.
  if (select auth.uid()) is null then return new; end if;

  if tg_table_name = 'budget_categories' then
    select family_id into v_family_id from public.budgets where id = new.budget_id;
  elsif tg_table_name = 'savings_entries' then
    select family_id into v_family_id from public.savings_goals where id = new.goal_id;
  else
    v_family_id := new.family_id;
  end if;

  select currency_code into v_current from public.families
    where id = v_family_id for share;
  if v_current is null then
    raise exception 'Household currency is unavailable' using errcode = '23503';
  end if;
  v_expected := coalesce(nullif(current_setting('request.headers', true), ''), '{}')::jsonb
    ->> 'x-homebook-currency';
  if v_expected is distinct from v_current and not (v_expected is null and v_current = 'CNY') then
    raise exception 'HOUSEHOLD_CURRENCY_CHANGED' using errcode = '40001';
  end if;
  return new;
end;
$$;
revoke all on function private.guard_family_currency() from public, anon, authenticated;

create trigger guard_currency_transactions
  before insert or update of amount on public.transactions
  for each row execute function private.guard_family_currency();
create trigger guard_currency_budgets
  before insert or update of total_amount on public.budgets
  for each row execute function private.guard_family_currency();
create trigger guard_currency_budget_categories
  before insert or update of amount on public.budget_categories
  for each row execute function private.guard_family_currency();
create trigger guard_currency_savings_goals
  before insert or update of target_amount, saved_amount on public.savings_goals
  for each row execute function private.guard_family_currency();
create trigger guard_currency_savings_entries
  before insert or update of amount on public.savings_entries
  for each row execute function private.guard_family_currency();
create trigger guard_currency_recurring
  before insert or update of amount on public.recurring_transactions
  for each row execute function private.guard_family_currency();
