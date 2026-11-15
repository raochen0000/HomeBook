-- Additive endpoint: the existing monthly summary remains available to older clients.
create or replace function public.get_monthly_summary_story(p_period text)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_family public.families;
  v_start timestamptz;
  v_end timestamptz;
  v_prev_start timestamptz;
  v_prev_end timestamptz;
  v_previous_compare_end timestamptz;
  v_day_cap integer;
begin
  if (select auth.uid()) is null then
    raise exception '未认证' using errcode = '28000';
  end if;
  if p_period is null or p_period !~ '^\d{4}-(0[1-9]|1[0-2])$' then
    raise exception '账期格式必须为 YYYY-MM' using errcode = '22007';
  end if;
  select f.* into v_family
  from public.families f
  join public.memberships m on m.family_id = f.id
  where m.user_id = (select auth.uid()) and m.status = 'active'
  limit 1;
  if not found then return null; end if;

  v_start := (p_period || '-01 00:00:00')::timestamp at time zone v_family.timezone;
  v_end := ((p_period || '-01')::date + interval '1 month')::timestamp at time zone v_family.timezone;
  v_prev_start := ((p_period || '-01')::date - interval '1 month')::timestamp at time zone v_family.timezone;
  v_prev_end := v_start;
  v_day_cap := extract(day from (now() at time zone v_family.timezone))::integer;
  v_previous_compare_end := case
    when p_period = to_char(now() at time zone v_family.timezone, 'YYYY-MM')
      then least(v_prev_end, (((p_period || '-01')::date - interval '1 month' + v_day_cap * interval '1 day')::timestamp at time zone v_family.timezone))
    else v_prev_end
  end;

  return (
    with scoped as materialized (
      select t.id, t.amount, t.type, t.source, t.category_id, t.recorder_user_id, t.occurred_at,
             coalesce(l.parent_category_id, t.category_id) as group_category_id
      from public.transactions t
      left join public.family_category_layout l on l.family_id = t.family_id and l.category_id = t.category_id
      where t.family_id = v_family.id and not t.is_deleted
        and t.occurred_at >= v_prev_start and t.occurred_at < v_end
    ),
    current_rows as materialized (select * from scoped where occurred_at >= v_start),
    previous_rows as materialized (select * from scoped where occurred_at < v_previous_compare_end),
    categories as (
      select group_category_id as category_id,
        sum(amount) filter (where occurred_at >= v_start)::bigint as current_amount,
        sum(amount) filter (where occurred_at < v_start)::bigint as previous_amount
      from (select * from current_rows union all select * from previous_rows) r
      where type = 'expense' and source = 'normal'
      group by group_category_id
    ),
    ranked_categories as (
      select * from categories where coalesce(current_amount, 0) > 0
      order by current_amount desc, category_id limit 3
    ),
    growth as (
      select * from categories where coalesce(current_amount, 0) > coalesce(previous_amount, 0)
      order by coalesce(current_amount, 0) - coalesce(previous_amount, 0) desc, category_id limit 1
    ),
    expenses as (
      select * from current_rows where type = 'expense' and source = 'normal'
      order by amount desc, occurred_at desc, id desc limit 3
    )
    select jsonb_build_object(
      'previousCount', (select count(*) from previous_rows),
      'participantCount', (select count(distinct recorder_user_id) from current_rows),
      'categories', coalesce((select jsonb_agg(jsonb_build_object(
        'categoryId', category_id, 'amount', current_amount, 'previousAmount', coalesce(previous_amount, 0)
      ) order by current_amount desc, category_id) from ranked_categories), '[]'::jsonb),
      'growth', (select jsonb_build_object('categoryId', category_id, 'amount', current_amount,
        'previousAmount', coalesce(previous_amount, 0)) from growth),
      'expenses', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'categoryId', category_id,
        'amount', amount, 'occurredAt', occurred_at) order by amount desc, occurred_at desc, id desc)
        from expenses), '[]'::jsonb)
    )
  );
end;
$$;

revoke all on function public.get_monthly_summary_story(text) from public, anon;
grant execute on function public.get_monthly_summary_story(text) to authenticated;
