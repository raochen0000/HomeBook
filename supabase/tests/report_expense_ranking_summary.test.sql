begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(3);

insert into auth.users (id, email, raw_user_meta_data) values
  ('53000000-0000-0000-0000-000000000001', 'ranking-owner@example.invalid', '{}'),
  ('53000000-0000-0000-0000-000000000002', 'ranking-member@example.invalid', '{}'),
  ('53000000-0000-0000-0000-000000000003', 'ranking-outsider@example.invalid', '{}');
insert into public.families (id, name, owner_user_id, timezone) values
  ('53100000-0000-0000-0000-000000000001', 'Ranking test', '53000000-0000-0000-0000-000000000001', 'Asia/Shanghai'),
  ('53100000-0000-0000-0000-000000000002', 'Other ranking family', '53000000-0000-0000-0000-000000000003', 'Asia/Shanghai');
insert into public.memberships (family_id, user_id, role) values
  ('53100000-0000-0000-0000-000000000001', '53000000-0000-0000-0000-000000000001', 'owner'),
  ('53100000-0000-0000-0000-000000000001', '53000000-0000-0000-0000-000000000002', 'member'),
  ('53100000-0000-0000-0000-000000000002', '53000000-0000-0000-0000-000000000003', 'owner');
insert into public.categories (id, family_id, name, icon, type, is_system, color_key) values
  ('53200000-0000-0000-0000-000000000001', '53100000-0000-0000-0000-000000000001', '排行午餐', 'fork.knife', 'expense', false, 'food'),
  ('53200000-0000-0000-0000-000000000002', '53100000-0000-0000-0000-000000000001', '排行停车', 'car.fill', 'expense', false, 'transit'),
  ('53200000-0000-0000-0000-000000000003', '53100000-0000-0000-0000-000000000001', '排行居家', 'house.fill', 'expense', false, 'home');

-- Eleven entries tie on amount and timestamp, including the first instant of the family month.
insert into public.transactions (id, family_id, type, amount, category_id, recorder_user_id, occurred_at)
select ('53300000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid,
  '53100000-0000-0000-0000-000000000001', 'expense', 1000,
  '53200000-0000-0000-0000-000000000001', '53000000-0000-0000-0000-000000000001', '2026-10-31 16:00Z'
from generate_series(1, 11) n;
insert into public.transactions (family_id, type, amount, category_id, recorder_user_id, occurred_at, is_deleted) values
  ('53100000-0000-0000-0000-000000000001', 'expense', 100, '53200000-0000-0000-0000-000000000001', '53000000-0000-0000-0000-000000000001', '2026-11-15 04:00Z', false),
  ('53100000-0000-0000-0000-000000000001', 'expense', 200, '53200000-0000-0000-0000-000000000001', '53000000-0000-0000-0000-000000000001', '2026-11-15 04:00Z', false),
  ('53100000-0000-0000-0000-000000000001', 'expense', 150, '53200000-0000-0000-0000-000000000002', '53000000-0000-0000-0000-000000000002', '2026-11-16 04:00Z', false),
  ('53100000-0000-0000-0000-000000000001', 'expense', 100, '53200000-0000-0000-0000-000000000002', '53000000-0000-0000-0000-000000000002', '2026-11-16 04:00Z', false),
  ('53100000-0000-0000-0000-000000000001', 'expense', 300, '53200000-0000-0000-0000-000000000003', '53000000-0000-0000-0000-000000000002', '2026-11-16 04:00Z', false),
  ('53100000-0000-0000-0000-000000000001', 'expense', 9999, '53200000-0000-0000-0000-000000000003', '53000000-0000-0000-0000-000000000001', '2026-11-30 16:00Z', false),
  ('53100000-0000-0000-0000-000000000001', 'expense', 9999, '53200000-0000-0000-0000-000000000003', '53000000-0000-0000-0000-000000000001', '2026-11-16 04:00Z', true);

select ok(not has_function_privilege('anon',
  'public.get_report_expense_ranking_summary(uuid,date,date,uuid[],uuid[])', 'EXECUTE'), 'Anonymous users cannot run the summary');

set local role authenticated;
select set_config('request.jwt.claim.sub', '53000000-0000-0000-0000-000000000002', true);
select lives_ok($test$do $$
declare
  result jsonb := public.get_report_expense_ranking_summary('53100000-0000-0000-0000-000000000001', '2026-11-01', '2026-12-01');
  filtered jsonb := public.get_report_expense_ranking_summary('53100000-0000-0000-0000-000000000001', '2026-11-01', '2026-12-01',
    array['53000000-0000-0000-0000-000000000002'::uuid], array['53200000-0000-0000-0000-000000000002'::uuid]);
begin
  if (result->>'totalCount')::int is distinct from 16 or (result->>'totalAmount')::int is distinct from 11850 then
    raise exception 'Unexpected total or family month boundaries: %', result;
  end if;
  if jsonb_array_length(result->'top') is distinct from 10
    or result->'top'->9->>'id' is distinct from '53300000-0000-0000-0000-000000000002' then
    raise exception 'Incorrect top ten or tie order: %', result->'top';
  end if;
  if result->'groups' is distinct from '[
      {"categoryId":"53200000-0000-0000-0000-000000000001","count":3,"amount":1300},
      {"categoryId":"53200000-0000-0000-0000-000000000002","count":2,"amount":250}
    ]'::jsonb then
    raise exception 'Unexpected remaining groups: %', result->'groups';
  end if;
  if (filtered->>'totalCount')::int is distinct from 2 or (filtered->>'totalAmount')::int is distinct from 250
    or filtered->'groups' is distinct from '[]'::jsonb then
    raise exception 'Incorrect member and category intersection: %', filtered;
  end if;
end $$;$test$, 'Member sees the matching total, stable top ten and groups of remaining expenses');

select set_config('request.jwt.claim.sub', '53000000-0000-0000-0000-000000000003', true);
select is(public.get_report_expense_ranking_summary('53100000-0000-0000-0000-000000000001', '2026-11-01', '2026-12-01'),
  '{"totalCount":0,"totalAmount":0,"top":[],"groups":[]}'::jsonb, 'Another family cannot read any part of the summary');

select * from finish();
rollback;
