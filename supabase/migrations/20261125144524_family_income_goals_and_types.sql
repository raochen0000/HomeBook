-- Household income targets and explicit, family-specific income category types.
-- Targets are effective from a calendar month or apply to a single calendar year.
create table public.family_income_targets (
  family_id uuid not null references public.families(id) on delete cascade,
  period_type text not null check (period_type in ('month', 'year')),
  period_start date not null,
  continues boolean not null default false,
  amount bigint not null check (amount >= 0 and amount <= 9007199254740991),
  revision integer not null default 1 check (revision > 0),
  updated_at timestamptz not null default now(),
  primary key (family_id, period_type, period_start),
  check (extract(day from period_start) = 1),
  check (period_type <> 'year' or (extract(month from period_start) = 1 and not continues))
);

alter table public.family_income_targets enable row level security;
create policy family_income_targets_select on public.family_income_targets for select to authenticated
  using (private.is_family_member(family_id));
create policy family_income_targets_insert on public.family_income_targets for insert to authenticated
  with check (private.is_family_member(family_id));
create policy family_income_targets_update on public.family_income_targets for update to authenticated
  using (private.is_family_member(family_id)) with check (private.is_family_member(family_id));
grant select, insert, update on public.family_income_targets to authenticated;

create table public.family_income_category_types (
  family_id uuid not null references public.families(id) on delete cascade,
  category_id uuid not null references public.categories(id) on delete cascade,
  income_type text not null check (income_type in ('active', 'passive', 'unclassified')),
  updated_at timestamptz not null default now(),
  primary key (family_id, category_id)
);
alter table public.family_income_category_types enable row level security;
create policy family_income_category_types_select on public.family_income_category_types for select to authenticated
  using (private.is_family_member(family_id));
create policy family_income_category_types_insert on public.family_income_category_types for insert to authenticated
  with check (private.is_family_member(family_id) and exists (
    select 1 from public.categories c where c.id = family_income_category_types.category_id and c.type = 'income'
      and (c.family_id is null or c.family_id = family_income_category_types.family_id) and c.name <> '储蓄·目标取出'
  ));
create policy family_income_category_types_update on public.family_income_category_types for update to authenticated
  using (private.is_family_member(family_id)) with check (private.is_family_member(family_id) and exists (
    select 1 from public.categories c where c.id = family_income_category_types.category_id and c.type = 'income'
      and (c.family_id is null or c.family_id = family_income_category_types.family_id) and c.name <> '储蓄·目标取出'
  ));
grant select, insert, update on public.family_income_category_types to authenticated;

create trigger family_revision_income_targets after insert or update or delete on public.family_income_targets
  for each row execute function private.tg_touch_family_revision_from_family_id();
create trigger family_revision_income_category_types after insert or update or delete on public.family_income_category_types
  for each row execute function private.tg_touch_family_revision_from_family_id();

-- Compare the effective record, including a value inherited from an earlier month.
create function public.save_family_income_target(
  p_family_id uuid, p_period_type text, p_period_start date, p_amount bigint,
  p_expected_start date, p_expected_revision integer, p_continues boolean
) returns public.family_income_targets language plpgsql security invoker set search_path = '' as $$
declare
  v_current public.family_income_targets;
  v_result public.family_income_targets;
begin
  if not private.is_family_member(p_family_id) then raise exception '无家庭权限' using errcode = '42501'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_family_id::text || ':income-target', 0));
  select * into v_current from public.family_income_targets
    where family_id = p_family_id and period_type = p_period_type
      and ((p_period_type = 'month' and period_start <= p_period_start and (continues or period_start = p_period_start))
        or (p_period_type = 'year' and period_start = p_period_start))
    order by period_start desc limit 1;
  if v_current.period_start is distinct from p_expected_start or v_current.revision is distinct from p_expected_revision then
    raise exception '收入目标已更新，请刷新后重试' using errcode = '40001';
  end if;
  insert into public.family_income_targets (family_id, period_type, period_start, amount, continues)
    values (p_family_id, p_period_type, p_period_start, p_amount, p_continues)
    on conflict (family_id, period_type, period_start) do update
      set amount = excluded.amount, continues = excluded.continues, revision = public.family_income_targets.revision + 1, updated_at = now()
    returning * into v_result;
  return v_result;
end;
$$;
revoke all on function public.save_family_income_target(uuid, text, date, bigint, date, integer, boolean) from public, anon;
grant execute on function public.save_family_income_target(uuid, text, date, bigint, date, integer, boolean) to authenticated;

-- Keep category details and the family-specific classification in one transaction.
create function public.save_income_category(
  p_family_id uuid, p_category_id uuid, p_name text, p_icon text, p_color_key text,
  p_parent_category_id uuid, p_is_group boolean, p_income_type text
) returns public.categories language plpgsql security invoker set search_path = '' as $$
declare v_category public.categories;
begin
  if not private.is_family_member(p_family_id) then raise exception '无家庭权限' using errcode = '42501'; end if;
  if p_income_type not in ('active', 'passive', 'unclassified') then raise exception '收入类型无效'; end if;
  if p_category_id is null then
    select * into v_category from public.create_hierarchical_category(
      p_family_id, p_name, p_icon, 'income', p_color_key, p_parent_category_id, p_is_group
    );
  else
    update public.categories set name = btrim(p_name), icon = p_icon
      where id = p_category_id and family_id = p_family_id and type = 'income' and not is_system
      returning * into v_category;
    if not found then raise exception '分类不可编辑' using errcode = '42501'; end if;
  end if;
  insert into public.family_income_category_types (family_id, category_id, income_type)
    values (p_family_id, v_category.id, p_income_type)
    on conflict (family_id, category_id) do update set income_type = excluded.income_type, updated_at = now();
  return v_category;
end;
$$;
revoke all on function public.save_income_category(uuid, uuid, text, text, text, uuid, boolean, text) from public, anon;
grant execute on function public.save_income_category(uuid, uuid, text, text, text, uuid, boolean, text) to authenticated;
