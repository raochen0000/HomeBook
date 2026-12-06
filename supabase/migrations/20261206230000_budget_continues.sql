-- 月预算默认从生效月起沿用。已用仍按当月流水现算，剩余不滚入下月。
-- 已有记录视为从该月起沿用，直到同一家庭更晚的一条预算。

alter table public.budgets
  add column continues boolean not null default true,
  add column revision integer not null default 1 check (revision > 0);

comment on column public.budgets.continues is
  'true：从 period 起每个月沿用，直到更晚的预算。false：只作用于 period 当月。';
comment on column public.budgets.revision is
  '该预算行的保存版本，供并发保存比对。';
comment on column public.budgets.period is
  '生效月 YYYY-MM。是否向后沿用由 continues 决定，不是每月各存一条。';

create function private.effective_budget_id(p_family_id uuid, p_period text)
returns uuid
language sql
stable
security invoker
set search_path = ''
as $$
  select b.id
  from public.budgets b
  where b.family_id = p_family_id
    and b.period <= p_period
    and (b.continues or b.period = p_period)
  order by b.period desc
  limit 1
$$;

revoke all on function private.effective_budget_id(uuid, text) from public, anon;
grant execute on function private.effective_budget_id(uuid, text) to authenticated;

-- 分类出现在本月生效的预算上，或出现在本月之后的任意预算上。
-- 中间的「仅本月」不会截断更早的沿用额度。
create function private.category_has_current_or_future_budget(p_family_id uuid, p_category_id uuid)
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select exists (
    select 1
    from public.families f
    where f.id = p_family_id
      and (
        exists (
          select 1
          from public.budget_categories bc
          where bc.budget_id = private.effective_budget_id(
            p_family_id, to_char(now() at time zone f.timezone, 'YYYY-MM'))
            and bc.category_id = p_category_id
        )
        or exists (
          select 1
          from public.budgets b
          join public.budget_categories bc on bc.budget_id = b.id
          where b.family_id = p_family_id
            and bc.category_id = p_category_id
            and b.period > to_char(now() at time zone f.timezone, 'YYYY-MM')
        )
      )
  )
$$;

revoke all on function private.category_has_current_or_future_budget(uuid, uuid) from public, anon;
grant execute on function private.category_has_current_or_future_budget(uuid, uuid) to authenticated;

create or replace function private.validate_category_layout()
returns trigger language plpgsql set search_path = '' as $$
declare
  v_category public.categories;
  v_parent public.categories;
  v_old_parent uuid;
  v_has_history boolean;
begin
  if tg_op = 'DELETE' then
    if not exists (select 1 from public.families where id = old.family_id) then return old; end if;
    if old.is_group then raise exception '一级分类不能直接移除，请停用或隐藏'; end if;
    v_old_parent := old.parent_category_id;
    if exists (select 1 from public.budget_categories bc join public.budgets b on b.id = bc.budget_id
               where b.family_id = old.family_id and bc.category_id = v_old_parent)
       and not private.is_family_owner(old.family_id) then
      raise exception '涉及分类预算，请由户主调整分类';
    end if;
    return old;
  end if;

  if tg_op = 'UPDATE' and (new.family_id, new.category_id, new.is_group, new.legacy_entry)
     is distinct from (old.family_id, old.category_id, old.is_group, old.legacy_entry) then
    raise exception '分类层级标识不可修改';
  end if;

  select * into v_category from public.categories where id = new.category_id;
  if not found or (v_category.family_id is not null and v_category.family_id <> new.family_id)
     or v_category.status <> 'active' or v_category.name like '储蓄·%' then
    raise exception '分类不属于当前家庭或不可用';
  end if;

  if new.is_group then
    if not new.legacy_entry and (exists (select 1 from public.transactions t where t.family_id = new.family_id and t.category_id = new.category_id)
       or exists (select 1 from public.budget_categories bc join public.budgets b on b.id = bc.budget_id
                  where b.family_id = new.family_id and bc.category_id = new.category_id)) then
      raise exception '已有流水或预算的分类必须保留未细分入口';
    end if;
    if exists (select 1 from public.budget_categories bc join public.budgets b on b.id = bc.budget_id
               where b.family_id = new.family_id and bc.category_id = new.category_id)
       and not private.is_family_owner(new.family_id) then
      raise exception '已有分类预算，请由户主确认细分';
    end if;
    return new;
  end if;

  select c.* into v_parent
  from public.categories c join public.family_category_layout l
    on l.family_id = new.family_id and l.category_id = c.id and l.is_group
  where c.id = new.parent_category_id and c.status = 'active';
  if not found or v_parent.type <> v_category.type then
    raise exception '上级分类不可用或收支类型不一致';
  end if;
  if private.category_has_current_or_future_budget(new.family_id, new.category_id) then
    raise exception '该分类已有预算，请户主先调整预算后再归组';
  end if;

  if tg_op = 'UPDATE' then v_old_parent := old.parent_category_id; end if;
  select exists (select 1 from public.transactions t
                 where t.family_id = new.family_id and t.category_id = new.category_id and not t.is_deleted)
    into v_has_history;
  if v_has_history and not private.is_family_owner(new.family_id)
     and exists (select 1 from public.budget_categories bc join public.budgets b on b.id = bc.budget_id
                 where b.family_id = new.family_id
                   and bc.category_id in (new.parent_category_id, v_old_parent)) then
    raise exception '归组将影响预算，请由户主确认';
  end if;
  return new;
end;
$$;

create or replace function public.get_category_move_impact(
  p_family_id uuid, p_category_id uuid, p_parent_id uuid, p_period text
) returns jsonb language plpgsql security invoker stable set search_path = '' as $$
declare
  v_family public.families;
  v_source uuid;
  v_target uuid := coalesce(p_parent_id, p_category_id);
  v_start timestamptz;
  v_end timestamptz;
  v_category_used bigint;
  v_source_used bigint;
  v_target_used bigint;
  v_source_budget bigint;
  v_target_budget bigint;
  v_has_own_budget boolean;
  v_has_affected_budget boolean;
  v_budget_id uuid;
begin
  if not private.is_family_member(p_family_id) then raise exception '无家庭权限' using errcode = '42501'; end if;
  if p_period !~ '^\d{4}-(0[1-9]|1[0-2])$' then raise exception '账期格式无效'; end if;
  select * into v_family from public.families where id = p_family_id;
  if not exists (select 1 from public.categories where id = p_category_id and (family_id is null or family_id = p_family_id)) then
    raise exception '分类不属于当前家庭';
  end if;
  if p_parent_id is not null and not exists (
    select 1 from public.family_category_layout where family_id = p_family_id and category_id = p_parent_id and is_group
  ) then raise exception '一级分类不存在'; end if;
  select coalesce((select parent_category_id from public.family_category_layout
                   where family_id = p_family_id and category_id = p_category_id), p_category_id) into v_source;
  v_start := (p_period || '-01 00:00:00')::timestamp at time zone v_family.timezone;
  v_end := ((p_period || '-01')::date + interval '1 month')::timestamp at time zone v_family.timezone;
  select coalesce(sum(t.amount) filter (where t.category_id = p_category_id), 0),
         coalesce(sum(t.amount) filter (where coalesce(l.parent_category_id, t.category_id) = v_source), 0),
         coalesce(sum(t.amount) filter (where coalesce(l.parent_category_id, t.category_id) = v_target), 0)
    into v_category_used, v_source_used, v_target_used
  from public.transactions t
  left join public.family_category_layout l on l.family_id = t.family_id and l.category_id = t.category_id
  where t.family_id = p_family_id and not t.is_deleted and t.type = 'expense' and t.source = 'normal'
    and t.occurred_at >= v_start and t.occurred_at < v_end;
  v_budget_id := private.effective_budget_id(p_family_id, p_period);
  select max(bc.amount) filter (where bc.category_id = v_source),
         max(bc.amount) filter (where bc.category_id = v_target)
    into v_source_budget, v_target_budget
  from public.budget_categories bc
  where bc.budget_id = v_budget_id;
  select private.category_has_current_or_future_budget(p_family_id, p_category_id) into v_has_own_budget;
  select exists (select 1 from public.budget_categories bc join public.budgets b on b.id = bc.budget_id
                 where b.family_id = p_family_id and bc.category_id in (v_source, v_target))
    into v_has_affected_budget;
  return jsonb_build_object('sourceId', v_source, 'targetId', v_target, 'categoryUsed', v_category_used,
    'sourceUsed', v_source_used, 'targetUsed', v_target_used, 'sourceBudget', v_source_budget,
    'targetBudget', v_target_budget, 'hasOwnBudget', v_has_own_budget, 'hasAffectedBudget', v_has_affected_budget);
end;
$$;

create or replace function private.evaluate_budget_alert(p_family_id uuid, p_period text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_budget public.budgets;
  v_timezone text;
  v_used bigint;
  v_threshold text;
  v_text text;
begin
  select b.*
    into v_budget
    from public.budgets b
   where b.id = private.effective_budget_id(p_family_id, p_period);
  if not found then
    return;
  end if;
  if not v_budget.alert_enabled then
    return;
  end if;

  select f.timezone
    into v_timezone
    from public.families f
   where f.id = p_family_id;

  select coalesce(sum(t.amount), 0)
    into v_used
    from public.transactions t
   where t.family_id = p_family_id
     and t.is_deleted = false
     and t.type = 'expense'
     and t.source = 'normal'
     and to_char(t.occurred_at at time zone v_timezone, 'YYYY-MM') = p_period;

  if v_used > v_budget.total_amount then
    v_threshold := '100';
    v_text := '本月总预算已超支，请留意后续开支';
  elsif v_used >= ceil(v_budget.total_amount * 0.8) then
    v_threshold := '80';
    v_text := '本月总预算已用至 80%，请留意后续开支';
  else
    return;
  end if;

  if private.claim_notification_event(p_family_id, 'budget:' || p_period || ':' || v_threshold) then
    perform private.enqueue_family_notification(
      p_family_id,
      'budget_alert',
      jsonb_build_object(
        'family_id', p_family_id,
        'period', p_period,
        'level', case when v_threshold = '100' then 'danger' else 'warning' end,
        'text', v_text
      )
    );
  end if;
end;
$$;

create or replace function public.get_home_dashboard(p_period text)
returns table (
  family_id uuid,
  is_owner boolean,
  budget_total_amount bigint,
  income_amount bigint,
  expense_amount bigint,
  balance_amount bigint,
  transaction_count bigint,
  budget_used_amount bigint
)
language plpgsql
security invoker
stable
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_family public.families;
  v_start timestamptz;
  v_end timestamptz;
begin
  if v_uid is null then
    raise exception '未认证' using errcode = '28000';
  end if;

  if p_period !~ '^\d{4}-(0[1-9]|1[0-2])$' then
    raise exception '账期格式必须为 YYYY-MM' using errcode = '22007';
  end if;

  select f.*
  into v_family
  from public.families f
  join public.memberships m on m.family_id = f.id
  where m.user_id = v_uid
    and m.status = 'active'
  limit 1;

  if not found then
    return;
  end if;

  v_start := (p_period || '-01 00:00:00')::timestamp at time zone v_family.timezone;
  v_end := ((p_period || '-01')::date + interval '1 month')::timestamp at time zone v_family.timezone;

  return query
  with transaction_totals as (
    select
      coalesce(sum(t.amount) filter (where t.type = 'income' and t.source = 'normal'), 0)::bigint as income_amount,
      (
        coalesce(sum(t.amount) filter (where t.type = 'expense' and t.source = 'normal'), 0)
        + coalesce(sum(t.amount) filter (where t.type = 'expense' and t.source = 'savings_deposit'), 0)
        - coalesce(sum(t.amount) filter (where t.type = 'income' and t.source = 'savings_withdraw'), 0)
      )::bigint as expense_amount,
      count(*)::bigint as transaction_count,
      coalesce(sum(t.amount) filter (where t.type = 'expense' and t.source = 'normal'), 0)::bigint as budget_used_amount
    from public.transactions t
    where t.family_id = v_family.id
      and t.is_deleted = false
      and t.occurred_at >= v_start
      and t.occurred_at < v_end
  )
  select
    v_family.id,
    v_family.owner_user_id = v_uid,
    b.total_amount,
    totals.income_amount,
    totals.expense_amount,
    (totals.income_amount - totals.expense_amount)::bigint,
    totals.transaction_count,
    totals.budget_used_amount
  from transaction_totals totals
  left join public.budgets b
    on b.id = private.effective_budget_id(v_family.id, p_period);
end;
$$;

comment on function public.get_home_dashboard(text) is
  '当前活动家庭指定账期的首页概览。预算总额取该月生效的额度；预算已用仅统计普通支出。';

drop function public.save_family_budget(uuid, text, bigint, boolean, jsonb);

create function public.save_family_budget(
  p_family_id uuid,
  p_period text,
  p_total_amount bigint,
  p_alert_enabled boolean,
  p_categories jsonb,
  p_continues boolean default null,
  p_expected_period text default null,
  p_expected_revision integer default null
) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_budget_id uuid;
  v_effective_id uuid;
  v_effective_period text;
  v_effective_revision integer;
  v_existing public.budgets;
  v_anchor text;
  v_copy_id uuid;
  v_write_continues boolean;
begin
  if (select auth.uid()) is null or not private.is_family_owner(p_family_id) then
    raise exception '仅户主可设置预算' using errcode = '42501';
  end if;
  if p_period !~ '^\d{4}-(0[1-9]|1[0-2])$' or p_total_amount <= 0
     or jsonb_typeof(p_categories) <> 'array' then raise exception '预算参数无效'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_family_id::text, 831726));
  perform 1 from public.families where id = p_family_id for update;
  if exists (
    select 1 from jsonb_to_recordset(p_categories) as item(category_id uuid, amount bigint)
    left join public.categories c on c.id = item.category_id
    left join public.family_category_layout l on l.family_id = p_family_id and l.category_id = c.id
    where c.id is null or (c.family_id is not null and c.family_id <> p_family_id)
      or c.type <> 'expense' or c.status <> 'active' or c.name like '储蓄·%'
      or item.amount is null or item.amount <= 0 or l.parent_category_id is not null
  ) then raise exception '预算只能设置给有效的一级支出分类'; end if;

  v_effective_id := private.effective_budget_id(p_family_id, p_period);
  if v_effective_id is null then
    v_effective_period := null;
    v_effective_revision := null;
  else
    select b.period, b.revision into v_effective_period, v_effective_revision
    from public.budgets b where b.id = v_effective_id;
  end if;
  if p_expected_revision is not null then
    if p_expected_revision = 0 then
      if v_effective_id is not null then
        raise exception '预算已更新，请刷新后重试' using errcode = '40001';
      end if;
    elsif v_effective_period is distinct from p_expected_period
       or v_effective_revision is distinct from p_expected_revision then
      raise exception '预算已更新，请刷新后重试' using errcode = '40001';
    end if;
  end if;

  -- 旧客户端不传 p_continues：只改这一月的金额，不删除以后的月份，也不改变沿用标记。
  if p_continues is null then
    select b.continues into v_write_continues
    from public.budgets b
    where b.family_id = p_family_id and b.period = p_period;
    if not found then
      v_write_continues := true;
    end if;
  else
    v_write_continues := p_continues;
    -- 把“仅本月”写到原本向后沿用的同一行之前，先把旧额度锚到后面第一个空月。
    if not p_continues then
    select * into v_existing from public.budgets
      where family_id = p_family_id and period = p_period;
    if found and v_existing.continues then
      select to_char(pg_catalog.min(series.month_start), 'YYYY-MM') into v_anchor
      from pg_catalog.generate_series(
        ((p_period || '-01')::date + interval '1 month')::timestamp,
        coalesce(
          (
            select (later.period || '-01')::date - interval '1 month'
            from public.budgets later
            where later.family_id = p_family_id and later.period > p_period and later.continues
            order by later.period
            limit 1
          ),
          (p_period || '-01')::date + interval '120 months'
        )::timestamp,
        interval '1 month'
      ) as series(month_start)
      where not exists (
        select 1 from public.budgets taken
        where taken.family_id = p_family_id and taken.period = to_char(series.month_start, 'YYYY-MM')
      );
      if v_anchor is not null then
        insert into public.budgets (family_id, period, total_amount, alert_enabled, continues)
          values (p_family_id, v_anchor, v_existing.total_amount, v_existing.alert_enabled, true)
          returning id into v_copy_id;
        insert into public.budget_categories (budget_id, category_id, amount)
          select v_copy_id, category_id, amount
          from public.budget_categories where budget_id = v_existing.id;
      end if;
    end if;
    else
      delete from public.budgets where family_id = p_family_id and period > p_period;
    end if;
  end if;

  insert into public.budgets (family_id, period, total_amount, alert_enabled, continues)
    values (p_family_id, p_period, p_total_amount, p_alert_enabled, v_write_continues)
    on conflict (family_id, period) do update
      set total_amount = excluded.total_amount,
          alert_enabled = excluded.alert_enabled,
          continues = excluded.continues,
          revision = public.budgets.revision + 1
    returning id into v_budget_id;
  delete from public.budget_categories where budget_id = v_budget_id;
  insert into public.budget_categories (budget_id, category_id, amount)
    select v_budget_id, category_id, amount
    from jsonb_to_recordset(p_categories) as item(category_id uuid, amount bigint);
end;
$$;

revoke all on function public.save_family_budget(uuid, text, bigint, boolean, jsonb, boolean, text, integer) from public, anon;
grant execute on function public.save_family_budget(uuid, text, bigint, boolean, jsonb, boolean, text, integer) to authenticated;
