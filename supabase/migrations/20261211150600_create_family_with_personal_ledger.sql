-- One receipt per successful request. Families own the copies; personal rows are untouched.
create table private.family_creation_imports (
  user_id uuid not null references public.profiles(id) on delete cascade,
  request_id uuid not null,
  family_id uuid not null unique references public.families(id) on delete cascade,
  primary key (user_id, request_id)
);
revoke all on table private.family_creation_imports from public, anon, authenticated;

create function private.create_family_with_personal_ledger(
  p_name text,
  p_expected_user uuid,
  p_request_id uuid,
  p_currency_code text,
  p_timezone text,
  p_from_cloud boolean,
  p_rows jsonb
)
returns public.families
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid := (select auth.uid());
  new_family public.families;
  row_count_expected integer;
  row_count_inserted integer;
begin
  if actor is null or actor is distinct from p_expected_user
     or not exists (select 1 from public.profiles where id = actor and status = 'active') then
    raise exception 'PERSONAL_ACCOUNT_CHANGED' using errcode = '42501';
  end if;
  if p_request_id is null then
    raise exception 'INVALID_PERSONAL_IMPORT' using errcode = '22023';
  end if;

  -- Serialize concurrent import attempts for this actor without affecting other accounts.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(actor::text, 627491));
  select f.* into new_family
    from private.family_creation_imports r
    join public.families f on f.id = r.family_id
    where r.user_id = actor and r.request_id = p_request_id;
  if found then
    if new_family.status <> 'active' or not exists (
      select 1 from public.memberships
      where family_id = new_family.id and user_id = actor and status = 'active'
    ) then
      raise exception 'PERSONAL_IMPORT_FAMILY_UNAVAILABLE' using errcode = '42501';
    end if;
    return new_family;
  end if;

  if p_from_cloud is null or jsonb_typeof(p_rows) is distinct from 'array'
     or p_currency_code is null
     or not exists (select 1 from pg_catalog.pg_timezone_names where name = p_timezone) then
    raise exception 'INVALID_PERSONAL_IMPORT' using errcode = '22023';
  end if;
  row_count_expected := jsonb_array_length(p_rows);
  if row_count_expected = 0 or row_count_expected <> (
    select count(distinct item.id) from jsonb_to_recordset(p_rows) as item(id uuid)
  ) then
    raise exception 'INVALID_PERSONAL_IMPORT' using errcode = '22023';
  end if;
  if p_from_cloud and not exists (
    select 1 from public.personal_ledgers
    where user_id = actor and currency_code = p_currency_code and timezone = p_timezone
  ) then
    raise exception 'PERSONAL_IMPORT_SOURCE_CHANGED' using errcode = '22023';
  end if;

  -- The existing creation RPC checks membership and the table enforces a single active membership.
  new_family := public.create_family_with_currency(p_name, p_timezone, p_currency_code);

  with supplied as (
    select * from jsonb_to_recordset(p_rows) as item(
      id uuid, updated_at timestamptz, type text, amount bigint,
      category_id text, note text, occurred_at timestamptz
    )
  ), entries as (
    select type, amount, category_id, note, occurred_at
      from supplied where not p_from_cloud
    union all
    select t.type, t.amount, t.category_id, t.note, t.occurred_at
      from supplied s
      join public.personal_transactions t
        on t.user_id = actor and t.id = s.id and t.updated_at = s.updated_at and not t.is_deleted
      where p_from_cloud
  ), category_names(code, name) as (
    values ('otherExpense', '其他支出'), ('food', '餐饮'), ('transit', '交通'), ('shopping', '购物'),
      ('home', '居家'), ('entertainment', '娱乐'), ('medical', '医疗'), ('education', '教育'),
      ('social', '人情'), ('otherIncome', '其他收入'), ('salary', '工资'), ('bonus', '奖金'), ('investment', '理财')
  )
  insert into public.transactions (family_id, type, amount, category_id, note, occurred_at, recorder_user_id)
    select new_family.id, e.type, e.amount, c.id, e.note, e.occurred_at, actor
      from entries e
      join category_names m on m.code = e.category_id
      join public.categories c on c.name = m.name and c.type = e.type
        and c.family_id is null and c.is_system and c.status = 'active'
      where e.amount between 1 and 9007199254740991 and e.occurred_at is not null
        and pg_catalog.isfinite(e.occurred_at) and (e.note is null or char_length(e.note) <= 2000);

  get diagnostics row_count_inserted = row_count;
  if row_count_inserted <> row_count_expected then
    -- Either the reviewed cloud snapshot changed or the supplied rows are invalid.
    -- Raising rolls back the household, membership and every imported row together.
    raise exception 'PERSONAL_IMPORT_ROWS_CHANGED_OR_INVALID' using errcode = '22023';
  end if;

  insert into private.family_creation_imports(user_id, request_id, family_id)
    values (actor, p_request_id, new_family.id);
  return new_family;
end;
$$;

revoke all on function private.create_family_with_personal_ledger(text, uuid, uuid, text, text, boolean, jsonb)
  from public, anon, authenticated;
grant execute on function private.create_family_with_personal_ledger(text, uuid, uuid, text, text, boolean, jsonb)
  to authenticated;

create function public.create_family_with_personal_ledger(
  p_name text,
  p_expected_user uuid,
  p_request_id uuid,
  p_currency_code text,
  p_timezone text,
  p_from_cloud boolean,
  p_rows jsonb
)
returns public.families
language sql
security invoker
set search_path = ''
as $$
  select private.create_family_with_personal_ledger(
    p_name, p_expected_user, p_request_id, p_currency_code, p_timezone, p_from_cloud, p_rows
  );
$$;

revoke all on function public.create_family_with_personal_ledger(text, uuid, uuid, text, text, boolean, jsonb)
  from public, anon, authenticated;
grant execute on function public.create_family_with_personal_ledger(text, uuid, uuid, text, text, boolean, jsonb)
  to authenticated;
