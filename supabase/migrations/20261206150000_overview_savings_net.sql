-- 概览收入不含目标取出；概览支出 = 日常消费 + 本期存入 − 本期取出。
-- 结余仍等于收入减支出，与资金进出后的家庭结余一致。
-- 预算已用、消费分类继续只统计 source = normal。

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
    on b.family_id = v_family.id
   and b.period = p_period;
end;
$$;

comment on function public.get_home_dashboard(text) is
  '当前活动家庭指定账期的首页概览。收入不含目标取出，支出含存入减取出的净额；预算已用仅统计普通支出。';

create or replace function public.get_monthly_summary(p_period text)
returns table (
  earliest_period text,
  transaction_count bigint,
  income_amount bigint,
  expense_amount bigint,
  consumption_expense_amount bigint,
  previous_income_amount bigint,
  previous_expense_amount bigint,
  max_expense_id uuid,
  max_expense_amount bigint,
  max_expense_category_id uuid,
  max_expense_occurred_at timestamptz,
  top_category_id uuid,
  top_category_amount bigint,
  top_recorder_user_id uuid,
  top_recorder_count bigint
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
  v_prev_start timestamptz;
  v_prev_end timestamptz;
  v_previous_compare_end timestamptz;
  v_day_cap integer;
begin
  if v_uid is null then
    raise exception '未认证' using errcode = '28000';
  end if;
  if p_period !~ '^\d{4}-(0[1-9]|1[0-2])$' then
    raise exception '账期格式必须为 YYYY-MM' using errcode = '22007';
  end if;

  select f.* into v_family
  from public.families f
  join public.memberships m on m.family_id = f.id
  where m.user_id = v_uid and m.status = 'active'
  limit 1;
  if not found then return; end if;

  v_start := (p_period || '-01 00:00:00')::timestamp at time zone v_family.timezone;
  v_end := ((p_period || '-01')::date + interval '1 month')::timestamp at time zone v_family.timezone;
  v_prev_start := ((p_period || '-01')::date - interval '1 month')::timestamp at time zone v_family.timezone;
  v_prev_end := v_start;
  v_day_cap := extract(day from (now() at time zone v_family.timezone))::integer;
  v_previous_compare_end := case
    when p_period = to_char(now() at time zone v_family.timezone, 'YYYY-MM')
      then least(v_prev_end, v_prev_start + v_day_cap * interval '1 day')
    else v_prev_end
  end;

  return query
  with scoped as materialized (
    select t.*
    from public.transactions t
    where t.family_id = v_family.id
      and t.is_deleted = false
      and t.occurred_at >= v_prev_start
      and t.occurred_at < v_end
  ),
  current_period as materialized (
    select * from scoped where occurred_at >= v_start
  ),
  previous_period as materialized (
    select * from scoped where occurred_at < v_previous_compare_end
  ),
  earliest as (
    select to_char(min(t.occurred_at at time zone v_family.timezone), 'YYYY-MM') as period
    from public.transactions t
    where t.family_id = v_family.id and t.is_deleted = false
  ),
  totals as (
    select
      count(*)::bigint as transaction_count,
      coalesce(sum(amount) filter (where type = 'income' and source = 'normal'), 0)::bigint as income_amount,
      (
        coalesce(sum(amount) filter (where type = 'expense' and source = 'normal'), 0)
        + coalesce(sum(amount) filter (where type = 'expense' and source = 'savings_deposit'), 0)
        - coalesce(sum(amount) filter (where type = 'income' and source = 'savings_withdraw'), 0)
      )::bigint as expense_amount,
      coalesce(sum(amount) filter (where type = 'expense' and source = 'normal'), 0)::bigint as consumption_expense_amount
    from current_period
  ),
  previous_totals as (
    select
      coalesce(sum(amount) filter (where type = 'income' and source = 'normal'), 0)::bigint as income_amount,
      (
        coalesce(sum(amount) filter (where type = 'expense' and source = 'normal'), 0)
        + coalesce(sum(amount) filter (where type = 'expense' and source = 'savings_deposit'), 0)
        - coalesce(sum(amount) filter (where type = 'income' and source = 'savings_withdraw'), 0)
      )::bigint as expense_amount
    from previous_period
  ),
  max_expense as (
    select id, amount, category_id, occurred_at
    from current_period
    where type = 'expense' and source = 'normal'
    order by amount desc, occurred_at desc, id desc
    limit 1
  ),
  top_category as (
    select coalesce(l.parent_category_id, c.category_id) as category_id, sum(c.amount)::bigint as amount
    from current_period c
    left join public.family_category_layout l on l.family_id = v_family.id and l.category_id = c.category_id
    where c.type = 'expense' and c.source = 'normal'
    group by coalesce(l.parent_category_id, c.category_id)
    order by sum(c.amount) desc, category_id
    limit 1
  ),
  top_recorder as (
    select recorder_user_id, count(*)::bigint as count
    from current_period
    group by recorder_user_id
    order by count(*) desc, recorder_user_id
    limit 1
  )
  select
    earliest.period,
    totals.transaction_count,
    totals.income_amount,
    totals.expense_amount,
    totals.consumption_expense_amount,
    previous_totals.income_amount,
    previous_totals.expense_amount,
    max_expense.id,
    max_expense.amount,
    max_expense.category_id,
    max_expense.occurred_at,
    top_category.category_id,
    top_category.amount,
    top_recorder.recorder_user_id,
    top_recorder.count
  from totals
  cross join previous_totals
  cross join earliest
  left join max_expense on true
  left join top_category on true
  left join top_recorder on true;
end;
$$;

comment on function public.get_monthly_summary(text) is
  '月度总结概览。收入不含目标取出，支出含存入减取出的净额；消费分类与最大单笔仍只统计普通支出。';
