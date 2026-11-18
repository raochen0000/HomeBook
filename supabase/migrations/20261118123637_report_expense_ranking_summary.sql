create or replace function public.get_report_expense_ranking_summary(
  p_family_id uuid,
  p_start date,
  p_end date,
  p_member_ids uuid[] default '{}'::uuid[],
  p_category_ids uuid[] default '{}'::uuid[]
) returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with scoped as materialized (
    select t.id, t.category_id, t.note, t.amount, t.occurred_at
    from public.families f
    join public.transactions t on t.family_id = f.id
    where f.id = p_family_id
      and p_start < p_end
      and t.is_deleted = false
      and t.type = 'expense'
      and t.source = 'normal'
      and t.occurred_at >= (p_start::timestamp at time zone f.timezone)
      and t.occurred_at < (p_end::timestamp at time zone f.timezone)
      and (cardinality(p_member_ids) = 0 or t.recorder_user_id = any(p_member_ids))
      and (cardinality(p_category_ids) = 0 or t.category_id = any(p_category_ids))
  ), top_expenses as materialized (
    select * from scoped
    order by amount desc, occurred_at desc, id desc
    limit 10
  ), remaining_groups as (
    select s.category_id, count(*) as count, sum(s.amount) as amount
    from scoped s
    where not exists (select 1 from top_expenses e where e.id = s.id)
    group by s.category_id
    having count(*) >= 2
    order by amount desc, s.category_id
    limit 3
  )
  select jsonb_build_object(
    'totalCount', (select count(*) from scoped),
    'totalAmount', (select coalesce(sum(amount), 0) from scoped),
    'top', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', id, 'categoryId', category_id, 'note', note, 'amount', amount, 'occurredAt', occurred_at
      ) order by amount desc, occurred_at desc, id desc)
      from top_expenses
    ), '[]'::jsonb),
    'groups', coalesce((
      select jsonb_agg(jsonb_build_object('categoryId', category_id, 'count', count, 'amount', amount)
        order by amount desc, category_id)
      from remaining_groups
    ), '[]'::jsonb)
  );
$$;

revoke all on function public.get_report_expense_ranking_summary(uuid, date, date, uuid[], uuid[])
  from public, anon;
grant execute on function public.get_report_expense_ranking_summary(uuid, date, date, uuid[], uuid[])
  to authenticated;
