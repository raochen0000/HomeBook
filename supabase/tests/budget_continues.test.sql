-- Run against a local Supabase database after migrations: supabase test db.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(20);

insert into auth.users (id, email, raw_user_meta_data) values
  ('33100000-0000-0000-0000-000000000001', 'budget-owner@example.invalid', '{}');
insert into public.families (id, name, owner_user_id, timezone) values
  ('33100000-0000-0000-0000-000000000002', 'Budget continues', '33100000-0000-0000-0000-000000000001', 'Asia/Shanghai');
insert into public.memberships (family_id, user_id, role) values
  ('33100000-0000-0000-0000-000000000002', '33100000-0000-0000-0000-000000000001', 'owner');
insert into public.budgets (id, family_id, period, total_amount, alert_enabled) values
  ('33100000-0000-0000-0000-000000000003', '33100000-0000-0000-0000-000000000002', '2026-01', 800000, true);

select ok(private.effective_budget_id('33100000-0000-0000-0000-000000000002', '2025-12') is null,
  'Months before the first budget stay empty');
select is(private.effective_budget_id('33100000-0000-0000-0000-000000000002', '2026-07'),
  '33100000-0000-0000-0000-000000000003'::uuid, 'A later month uses the continuing plan');

set local role authenticated;
select set_config('request.jwt.claim.sub', '33100000-0000-0000-0000-000000000001', true);
select lives_ok($$select public.save_family_budget(
  '33100000-0000-0000-0000-000000000002', '2026-08', 1200000, true, '[]', false, '2026-01', 1)$$,
  'Owner can save one month without replacing the earlier plan');
reset role;

select is((select total_amount from public.budgets where family_id = '33100000-0000-0000-0000-000000000002'
  and id = private.effective_budget_id('33100000-0000-0000-0000-000000000002', '2026-08')),
  1200000::bigint, 'August uses its own amount');
select is((select total_amount from public.budgets where id = private.effective_budget_id(
  '33100000-0000-0000-0000-000000000002', '2026-09')),
  800000::bigint, 'September returns to the earlier monthly amount');

insert into public.budgets (family_id, period, total_amount, alert_enabled, continues) values
  ('33100000-0000-0000-0000-000000000002', '2026-11', 500000, true, true);

set local role authenticated;
select set_config('request.jwt.claim.sub', '33100000-0000-0000-0000-000000000001', true);
select lives_ok($$select public.save_family_budget(
  '33100000-0000-0000-0000-000000000002', '2026-10', 900000, true, '[]', true, '2026-01', 1)$$,
  'Repeating from October replaces later plans');
reset role;

select is((select count(*) from public.budgets where family_id = '33100000-0000-0000-0000-000000000002' and period = '2026-11'),
  0::bigint, 'The later November plan is removed');
select is((select total_amount from public.budgets where id = private.effective_budget_id(
  '33100000-0000-0000-0000-000000000002', '2026-09')),
  800000::bigint, 'September still uses the January plan');
select is((select total_amount from public.budgets where id = private.effective_budget_id(
  '33100000-0000-0000-0000-000000000002', '2026-11')),
  900000::bigint, 'November uses the October plan');

set local role authenticated;
select set_config('request.jwt.claim.sub', '33100000-0000-0000-0000-000000000001', true);
select throws_ok($$select public.save_family_budget(
  '33100000-0000-0000-0000-000000000002', '2026-10', 1000000, true, '[]', true, '2026-01', 1)$$,
  '40001', '预算已更新，请刷新后重试', 'A stale revision does not overwrite the plan');
select lives_ok($$select public.save_family_budget(
  '33100000-0000-0000-0000-000000000002', '2026-10', 700000, true, '[]', false, '2026-10', 1)$$,
  'Changing a repeating month into one month keeps the old amount afterward');
reset role;

select is((select total_amount from public.budgets
  where family_id = '33100000-0000-0000-0000-000000000002' and period = '2026-10'),
  700000::bigint, 'October becomes the one-month amount');
select is((select total_amount from public.budgets
  where family_id = '33100000-0000-0000-0000-000000000002' and period = '2026-11'),
  900000::bigint, 'November keeps the previous monthly amount');

insert into public.budgets (family_id, period, total_amount, alert_enabled, continues) values
  ('33100000-0000-0000-0000-000000000002', '2024-01', 100000, true, true),
  ('33100000-0000-0000-0000-000000000002', '2024-06', 200000, true, true);
set local role authenticated;
select set_config('request.jwt.claim.sub', '33100000-0000-0000-0000-000000000001', true);
select lives_ok($$select public.save_family_budget(
  '33100000-0000-0000-0000-000000000002', '2024-01', 150000, true, '[]')$$,
  'A legacy save updates one month without removing later months');
reset role;
select is((select total_amount from public.budgets
  where family_id = '33100000-0000-0000-0000-000000000002' and period = '2024-01'),
  150000::bigint, 'Legacy save writes the requested amount');
select is((select continues from public.budgets
  where family_id = '33100000-0000-0000-0000-000000000002' and period = '2024-01'),
  true, 'Legacy save keeps the existing repeat flag');
select is((select count(*) from public.budgets
  where family_id = '33100000-0000-0000-0000-000000000002' and period = '2024-06'),
  1::bigint, 'Legacy save leaves the later month in place');

insert into auth.users (id, email, raw_user_meta_data) values
  ('33100000-0000-0000-0000-000000000020', 'budget-category@example.invalid', '{}');
insert into public.families (id, name, owner_user_id, timezone) values
  ('33100000-0000-0000-0000-000000000021', 'Budget category', '33100000-0000-0000-0000-000000000020', 'Asia/Shanghai');
insert into public.memberships (family_id, user_id, role) values
  ('33100000-0000-0000-0000-000000000021', '33100000-0000-0000-0000-000000000020', 'owner');
insert into public.categories (id, family_id, name, icon, type, is_system, color_key) values
  ('33100000-0000-0000-0000-000000000022', '33100000-0000-0000-0000-000000000021', '预算沿用分类', 'fork.knife', 'expense', false, 'food');
insert into public.budgets (id, family_id, period, total_amount, alert_enabled, continues) values
  ('33100000-0000-0000-0000-000000000023', '33100000-0000-0000-0000-000000000021', '2020-01', 800000, true, true),
  ('33100000-0000-0000-0000-000000000024', '33100000-0000-0000-0000-000000000021', '2020-06', 100000, true, false);
insert into public.budget_categories (budget_id, category_id, amount) values
  ('33100000-0000-0000-0000-000000000023', '33100000-0000-0000-0000-000000000022', 200000);
select is(private.category_has_current_or_future_budget(
  '33100000-0000-0000-0000-000000000021', '33100000-0000-0000-0000-000000000022'),
  true, 'A past one-month budget does not end an earlier repeating category budget');

insert into public.budgets (id, family_id, period, total_amount, alert_enabled, continues) values
  ('33100000-0000-0000-0000-000000000025', '33100000-0000-0000-0000-000000000021', '2020-08', 100000, true, true);
select is(private.category_has_current_or_future_budget(
  '33100000-0000-0000-0000-000000000021', '33100000-0000-0000-0000-000000000022'),
  false, 'A later repeating plan without the category replaces the earlier one');

insert into public.budgets (id, family_id, period, total_amount, alert_enabled, continues) values
  ('33100000-0000-0000-0000-000000000026', '33100000-0000-0000-0000-000000000021', '2099-01', 100000, true, false);
insert into public.budget_categories (budget_id, category_id, amount) values
  ('33100000-0000-0000-0000-000000000026', '33100000-0000-0000-0000-000000000022', 200000);
select is(private.category_has_current_or_future_budget(
  '33100000-0000-0000-0000-000000000021', '33100000-0000-0000-0000-000000000022'),
  true, 'A future month with the category still blocks regrouping');

select * from finish();
rollback;
