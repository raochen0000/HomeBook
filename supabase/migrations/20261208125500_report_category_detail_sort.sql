-- 分类明细流水可按时间或金额降序分页。金额相同时再按发生时间、流水 ID 降序。
-- 新参数放在末尾并带默认值，原有按位置调用仍按时间排序。

drop function public.get_report_category_detail_v2(date, date, date, uuid[], uuid[], text, timestamptz, uuid, integer);

create function public.get_report_category_detail_v2(
  p_start date,
  p_end date,
  p_history_start date,
  p_category_ids uuid[],
  p_member_ids uuid[],
  p_type text,
  p_cursor_occurred_at timestamptz default null,
  p_cursor_id uuid default null,
  p_page_size integer default 50,
  p_sort text default 'time',
  p_cursor_amount bigint default null)
returns jsonb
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
  v_history_start timestamptz;
  v_page_size integer := least(greatest(p_page_size, 1), 100);
  v_result jsonb;
begin
  if v_uid is null then raise exception '未认证' using errcode = '28000'; end if;
  if p_start >= p_end or p_history_start > p_start or cardinality(p_category_ids) = 0
     or p_type not in ('expense', 'income') or p_sort not in ('time', 'amount')
     or (
       p_sort = 'amount' and (
         (p_cursor_amount is null) <> (p_cursor_occurred_at is null)
         or (p_cursor_occurred_at is null) <> (p_cursor_id is null)
       )
     ) then
    raise exception '分类明细参数无效' using errcode = '22007';
  end if;
  select f.* into v_family from public.families f join public.memberships m on m.family_id = f.id
  where m.user_id = v_uid and m.status = 'active' limit 1;
  if not found then return '{}'::jsonb; end if;
  v_start := p_start::timestamp at time zone v_family.timezone;
  v_end := p_end::timestamp at time zone v_family.timezone;
  v_history_start := p_history_start::timestamp at time zone v_family.timezone;

  with current_rows as materialized (
      select * from public.transactions t
      where t.family_id = v_family.id and t.is_deleted = false and t.type = p_type and t.source = 'normal'
        and (cardinality(p_member_ids) = 0 or t.recorder_user_id = any(p_member_ids))
        and t.category_id = any(p_category_ids) and t.occurred_at >= v_start and t.occurred_at < v_end
    ),
    history_rows as materialized (
      select * from public.transactions t
      where t.family_id = v_family.id and t.is_deleted = false and t.type = p_type and t.source = 'normal'
        and (cardinality(p_member_ids) = 0 or t.recorder_user_id = any(p_member_ids))
        and t.category_id = any(p_category_ids) and t.occurred_at >= v_history_start and t.occurred_at < v_end
    ),
    page as (
      select id, note, amount, occurred_at from current_rows
      where case
        when p_sort = 'amount' then
          p_cursor_amount is null
          or (amount, occurred_at, id) < (p_cursor_amount, p_cursor_occurred_at, p_cursor_id)
        else
          p_cursor_occurred_at is null
          or (occurred_at, id) < (p_cursor_occurred_at, p_cursor_id)
      end
      order by
        case when p_sort = 'amount' then amount end desc,
        occurred_at desc,
        id desc
      limit v_page_size
    ),
    note_groups as (
      select jsonb_agg(jsonb_build_object('name', name, 'amount', amount, 'count', count) order by amount desc, count desc, name)
      from (
        select left(coalesce(nullif(btrim(note), ''), '未填写'), 12) as name, sum(amount)::bigint as amount, count(*)::bigint as count
        from current_rows group by left(coalesce(nullif(btrim(note), ''), '未填写'), 12)
        order by sum(amount) desc, count(*) desc, left(coalesce(nullif(btrim(note), ''), '未填写'), 12) limit 5
      ) grouped
    ),
    daily as (
      select jsonb_agg(jsonb_build_object('date', day, 'amount', amount) order by day)
      from (
        select (occurred_at at time zone v_family.timezone)::date::text as day, sum(amount)::bigint as amount
        from history_rows group by (occurred_at at time zone v_family.timezone)::date
      ) grouped
    )
  select jsonb_build_object(
      'count', (select count(*) from current_rows),
      'amount', (select coalesce(sum(amount), 0) from current_rows),
      'notes', coalesce((select * from note_groups), '[]'::jsonb),
      'days', coalesce((select * from daily), '[]'::jsonb),
      'rows', coalesce(
        (
          select jsonb_agg(
            row_value order by
              case when p_sort = 'amount' then amount end desc,
              occurred_at desc,
              id desc
          )
          from (
            select
              jsonb_build_object('id', id, 'note', note, 'amount', amount, 'occurredAt', occurred_at) as row_value,
              amount,
              occurred_at,
              id
            from page
          ) page_rows
        ),
        '[]'::jsonb
      )
    )
  into v_result;
  return v_result;
end;
$$;

revoke all on function public.get_report_category_detail_v2(date, date, date, uuid[], uuid[], text, timestamptz, uuid, integer, text, bigint) from public, anon;
grant execute on function public.get_report_category_detail_v2(date, date, date, uuid[], uuid[], text, timestamptz, uuid, integer, text, bigint) to authenticated;
