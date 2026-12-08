begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(9);

insert into auth.users (id, email, raw_user_meta_data) values
  ('54000000-0000-0000-0000-000000000001', 'detail-sort-owner@example.invalid', '{}'),
  ('54000000-0000-0000-0000-000000000002', 'detail-sort-outsider@example.invalid', '{}');
insert into public.families (id, name, owner_user_id, timezone) values
  ('54100000-0000-0000-0000-000000000001', 'Detail sort', '54000000-0000-0000-0000-000000000001', 'Asia/Shanghai'),
  ('54100000-0000-0000-0000-000000000002', 'Other detail family', '54000000-0000-0000-0000-000000000002', 'Asia/Shanghai');
insert into public.memberships (family_id, user_id, role) values
  ('54100000-0000-0000-0000-000000000001', '54000000-0000-0000-0000-000000000001', 'owner'),
  ('54100000-0000-0000-0000-000000000002', '54000000-0000-0000-0000-000000000002', 'owner');
insert into public.categories (id, family_id, name, icon, type, is_system, color_key) values
  ('54200000-0000-0000-0000-000000000001', '54100000-0000-0000-0000-000000000001', '排序正餐', 'fork.knife', 'expense', false, 'food'),
  ('54200000-0000-0000-0000-000000000002', '54100000-0000-0000-0000-000000000001', '排序交通', 'car.fill', 'expense', false, 'transit');

-- Same-amount rows share a timestamp so the cursor must keep time and id as tie breakers.
insert into public.transactions (id, family_id, type, amount, category_id, recorder_user_id, occurred_at, source, is_deleted) values
  ('54300000-0000-0000-0000-000000000001', '54100000-0000-0000-0000-000000000001', 'expense', 1000, '54200000-0000-0000-0000-000000000001', '54000000-0000-0000-0000-000000000001', '2026-11-20 02:00:00+00', 'normal', false),
  ('54300000-0000-0000-0000-000000000002', '54100000-0000-0000-0000-000000000001', 'expense', 3000, '54200000-0000-0000-0000-000000000001', '54000000-0000-0000-0000-000000000001', '2026-11-10 02:00:00+00', 'normal', false),
  ('54300000-0000-0000-0000-000000000003', '54100000-0000-0000-0000-000000000001', 'expense', 3000, '54200000-0000-0000-0000-000000000001', '54000000-0000-0000-0000-000000000001', '2026-11-18 02:00:00+00', 'normal', false),
  ('54300000-0000-0000-0000-000000000004', '54100000-0000-0000-0000-000000000001', 'expense', 3000, '54200000-0000-0000-0000-000000000001', '54000000-0000-0000-0000-000000000001', '2026-11-18 02:00:00+00', 'normal', false),
  ('54300000-0000-0000-0000-000000000005', '54100000-0000-0000-0000-000000000001', 'expense', 9000, '54200000-0000-0000-0000-000000000001', '54000000-0000-0000-0000-000000000001', '2026-11-19 02:00:00+00', 'normal', true),
  ('54300000-0000-0000-0000-000000000006', '54100000-0000-0000-0000-000000000001', 'expense', 9000, '54200000-0000-0000-0000-000000000001', '54000000-0000-0000-0000-000000000001', '2026-11-19 02:00:00+00', 'savings_deposit', false),
  ('54300000-0000-0000-0000-000000000007', '54100000-0000-0000-0000-000000000001', 'expense', 9000, '54200000-0000-0000-0000-000000000002', '54000000-0000-0000-0000-000000000001', '2026-11-19 02:00:00+00', 'normal', false),
  ('54300000-0000-0000-0000-000000000008', '54100000-0000-0000-0000-000000000001', 'expense', 9000, '54200000-0000-0000-0000-000000000001', '54000000-0000-0000-0000-000000000001', '2026-11-30 16:00:00+00', 'normal', false);

select ok(not has_function_privilege('anon',
  'public.get_report_category_detail_v2(date,date,date,uuid[],uuid[],text,timestamptz,uuid,integer,text,bigint)', 'EXECUTE'),
  'Anonymous users cannot sort category details');

set local role authenticated;
select set_config('request.jwt.claim.sub', '54000000-0000-0000-0000-000000000001', true);

select is(
  (select coalesce(array_agg(item->>'id' order by ordinality), '{}'::text[])
   from jsonb_array_elements(public.get_report_category_detail_v2(
     '2026-11-01', '2026-12-01', '2026-10-01',
     array['54200000-0000-0000-0000-000000000001'::uuid], '{}'::uuid[], 'expense')->'rows') with ordinality as rows(item, ordinality)),
  array[
    '54300000-0000-0000-0000-000000000001',
    '54300000-0000-0000-0000-000000000004',
    '54300000-0000-0000-0000-000000000003',
    '54300000-0000-0000-0000-000000000002'
  ]::text[],
  'The default order is time, then id, both descending');

select is(
  (public.get_report_category_detail_v2(
    '2026-11-01', '2026-12-01', '2026-10-01',
    array['54200000-0000-0000-0000-000000000001'::uuid], '{}'::uuid[], 'expense')->>'count')::int,
  4,
  'Deleted, savings, other-category and out-of-range rows stay out of the total');

select is(
  (select coalesce(array_agg(item->>'id' order by ordinality), '{}'::text[])
   from jsonb_array_elements(public.get_report_category_detail_v2(
     '2026-11-01', '2026-12-01', '2026-10-01',
     array['54200000-0000-0000-0000-000000000001'::uuid], '{}'::uuid[], 'expense',
     null, null, 50, 'amount')->'rows') with ordinality as rows(item, ordinality)),
  array[
    '54300000-0000-0000-0000-000000000004',
    '54300000-0000-0000-0000-000000000003',
    '54300000-0000-0000-0000-000000000002',
    '54300000-0000-0000-0000-000000000001'
  ]::text[],
  'Amount order uses time and id as descending tie breakers');

select is(
  (select coalesce(array_agg(item->>'id' order by ordinality), '{}'::text[])
   from jsonb_array_elements(public.get_report_category_detail_v2(
     '2026-11-01', '2026-12-01', '2026-10-01',
     array['54200000-0000-0000-0000-000000000001'::uuid], '{}'::uuid[], 'expense',
     '2026-11-18 02:00:00+00', '54300000-0000-0000-0000-000000000004'::uuid, 2, 'time')->'rows') with ordinality as rows(item, ordinality)),
  array[
    '54300000-0000-0000-0000-000000000003',
    '54300000-0000-0000-0000-000000000002'
  ]::text[],
  'The time cursor continues after the same timestamp');

select is(
  (select coalesce(array_agg(item->>'id' order by ordinality), '{}'::text[])
   from jsonb_array_elements(public.get_report_category_detail_v2(
     '2026-11-01', '2026-12-01', '2026-10-01',
     array['54200000-0000-0000-0000-000000000001'::uuid], '{}'::uuid[], 'expense',
     '2026-11-18 02:00:00+00', '54300000-0000-0000-0000-000000000003'::uuid, 2, 'amount', 3000)->'rows') with ordinality as rows(item, ordinality)),
  array[
    '54300000-0000-0000-0000-000000000002',
    '54300000-0000-0000-0000-000000000001'
  ]::text[],
  'The amount cursor continues through equal amounts');

select throws_ok(
  $$select public.get_report_category_detail_v2('2026-11-01', '2026-12-01', '2026-10-01',
    array['54200000-0000-0000-0000-000000000001'::uuid], '{}'::uuid[], 'expense', null, null, 50, 'name')$$,
  '22007', '分类明细参数无效', 'An unknown sort is rejected');

select throws_ok(
  $$select public.get_report_category_detail_v2('2026-11-01', '2026-12-01', '2026-10-01',
    array['54200000-0000-0000-0000-000000000001'::uuid], '{}'::uuid[], 'expense',
    '2026-11-18 02:00:00+00', '54300000-0000-0000-0000-000000000003'::uuid, 50, 'amount', null)$$,
  '22007', '分类明细参数无效', 'An amount cursor must include the amount');

select set_config('request.jwt.claim.sub', '54000000-0000-0000-0000-000000000002', true);
select is(
  (public.get_report_category_detail_v2(
    '2026-11-01', '2026-12-01', '2026-10-01',
    array['54200000-0000-0000-0000-000000000001'::uuid], '{}'::uuid[], 'expense', null, null, 50, 'amount')->>'count')::int,
  0,
  'Another family cannot read the sorted rows');

select * from finish();
rollback;
