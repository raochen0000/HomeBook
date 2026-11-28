-- Run against a local Supabase database after applying migrations: supabase test db.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(11);

insert into auth.users (id, email, raw_user_meta_data) values
 ('81000000-0000-0000-0000-000000000001', 'income-owner@example.invalid', '{}'),
 ('81000000-0000-0000-0000-000000000002', 'income-member@example.invalid', '{}'),
 ('81000000-0000-0000-0000-000000000003', 'income-other@example.invalid', '{}');
insert into public.families (id, name, owner_user_id, timezone) values
 ('82000000-0000-0000-0000-000000000001', 'Income test', '81000000-0000-0000-0000-000000000001', 'Asia/Shanghai'),
 ('82000000-0000-0000-0000-000000000002', 'Other family', '81000000-0000-0000-0000-000000000003', 'Asia/Shanghai');
insert into public.memberships (family_id, user_id, role) values
 ('82000000-0000-0000-0000-000000000001', '81000000-0000-0000-0000-000000000001', 'owner'),
 ('82000000-0000-0000-0000-000000000001', '81000000-0000-0000-0000-000000000002', 'member'),
 ('82000000-0000-0000-0000-000000000002', '81000000-0000-0000-0000-000000000003', 'owner');
insert into public.categories (id, family_id, name, type, is_system) values
 ('83000000-0000-0000-0000-000000000001', '82000000-0000-0000-0000-000000000001', '测试收入', 'income', false),
 ('83000000-0000-0000-0000-000000000002', '82000000-0000-0000-0000-000000000002', '其他收入测试', 'income', false),
 ('83000000-0000-0000-0000-000000000003', '82000000-0000-0000-0000-000000000001', '测试支出', 'expense', false);

set local role authenticated;
select set_config('request.jwt.claim.sub', '81000000-0000-0000-0000-000000000002', true);
select lives_ok($$select public.save_family_income_target('82000000-0000-0000-0000-000000000001', 'month', '2026-01-01', 10000, null, null, true)$$, 'member can create a target');
select is((select count(*) from public.family_income_targets), 1::bigint, 'member reads their target');
select throws_ok($$select public.save_family_income_target('82000000-0000-0000-0000-000000000001', 'month', '2026-01-01', 20000, null, null, true)$$, '40001', '收入目标已更新，请刷新后重试', 'stale target cannot overwrite');
select lives_ok($$select public.save_family_income_target('82000000-0000-0000-0000-000000000001', 'month', '2026-02-01', 15000, '2026-01-01', 1, false)$$, 'one-month override compares inherited revision');
select lives_ok($$insert into public.family_income_category_types (family_id, category_id, income_type)
 values ('82000000-0000-0000-0000-000000000001', '83000000-0000-0000-0000-000000000001', 'passive')$$, 'member can classify their category');
select throws_ok($$insert into public.family_income_category_types (family_id, category_id, income_type)
 values ('82000000-0000-0000-0000-000000000001', '83000000-0000-0000-0000-000000000002', 'active')$$, '42501', null, 'another family category is rejected');
select throws_ok($$insert into public.family_income_category_types (family_id, category_id, income_type)
 values ('82000000-0000-0000-0000-000000000001', '83000000-0000-0000-0000-000000000003', 'active')$$, '42501', null, 'expense category is rejected');
select set_config('request.jwt.claim.sub', '81000000-0000-0000-0000-000000000003', true);
select is((select count(*) from public.family_income_targets), 0::bigint, 'other family cannot read target');
select is((select count(*) from public.family_income_category_types), 0::bigint, 'other family cannot read types');
select throws_ok($$select public.save_family_income_target('82000000-0000-0000-0000-000000000001', 'year', '2026-01-01', 10000, null, null, false)$$, '42501', '无家庭权限', 'other family cannot write target');
reset role;
update public.memberships set status = 'left' where user_id = '81000000-0000-0000-0000-000000000002';
set local role authenticated;
select set_config('request.jwt.claim.sub', '81000000-0000-0000-0000-000000000002', true);
select is((select count(*) from public.family_income_category_types), 0::bigint, 'departed member cannot read types');
select * from finish();
rollback;
