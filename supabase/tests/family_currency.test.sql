-- Run against a local Supabase database after migrations: supabase test db.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(23);

insert into auth.users (id, email, raw_user_meta_data) values
  ('31000000-0000-0000-0000-000000000001', 'currency-owner@example.invalid', '{}'),
  ('31000000-0000-0000-0000-000000000002', 'currency-member@example.invalid', '{}'),
  ('31000000-0000-0000-0000-000000000003', 'currency-outsider@example.invalid', '{}'),
  ('31000000-0000-0000-0000-000000000004', 'currency-new@example.invalid', '{}');
insert into public.families (id, name, owner_user_id, timezone) values
  ('32000000-0000-0000-0000-000000000001', 'Currency test', '31000000-0000-0000-0000-000000000001', 'Asia/Shanghai'),
  ('32000000-0000-0000-0000-000000000002', 'Other family', '31000000-0000-0000-0000-000000000003', 'Asia/Shanghai');
insert into public.memberships (family_id, user_id, role) values
  ('32000000-0000-0000-0000-000000000001', '31000000-0000-0000-0000-000000000001', 'owner'),
  ('32000000-0000-0000-0000-000000000001', '31000000-0000-0000-0000-000000000002', 'member'),
  ('32000000-0000-0000-0000-000000000002', '31000000-0000-0000-0000-000000000003', 'owner');
insert into public.categories (id, family_id, name, type)
values ('33000000-0000-0000-0000-000000000001', '32000000-0000-0000-0000-000000000001', 'Currency test', 'expense');

set local role authenticated;
select set_config('request.jwt.claim.sub', '31000000-0000-0000-0000-000000000002', true);
select set_config('request.headers', '{}', true);
select is((select currency_code from public.families where id = '32000000-0000-0000-0000-000000000001'),
  'CNY', 'Existing family defaults to CNY and members can read it');
select lives_ok($$insert into public.transactions (id, family_id, type, amount, category_id, recorder_user_id)
  values ('34000000-0000-0000-0000-000000000001', '32000000-0000-0000-0000-000000000001', 'expense', 12345,
  '33000000-0000-0000-0000-000000000001', '31000000-0000-0000-0000-000000000002')$$,
  'Legacy clients can still write to CNY families');
select is((with changed as (update public.families set currency_code = 'USD'
  where id = '32000000-0000-0000-0000-000000000001' returning id) select count(*)::integer from changed),
  0, 'Members cannot change the household currency');

select set_config('request.jwt.claim.sub', '31000000-0000-0000-0000-000000000003', true);
select is((select count(*)::integer from public.families where id = '32000000-0000-0000-0000-000000000001'),
  0, 'Non-members cannot see the household currency');
select is((with changed as (update public.families set currency_code = 'GBP'
  where id = '32000000-0000-0000-0000-000000000001' returning id) select count(*)::integer from changed),
  0, 'Non-members cannot change the household currency');

select set_config('request.jwt.claim.sub', '31000000-0000-0000-0000-000000000001', true);
select lives_ok($$update public.families set currency_code = 'USD'
  where id = '32000000-0000-0000-0000-000000000001'$$, 'Owner can change currency');
select is((select amount from public.transactions where id = '34000000-0000-0000-0000-000000000001'),
  12345::bigint, 'Switching currency never changes the stored amount');
select throws_ok($$update public.families set currency_code = 'JPY'
  where id = '32000000-0000-0000-0000-000000000001'$$, '23514',
  'new row for relation "families" violates check constraint "families_currency_code_check"',
  'Unsupported currency is rejected');

select throws_ok($$update public.families set currency_code = 'EUR'
  where id = '32000000-0000-0000-0000-000000000001'$$, '23514',
  'new row for relation "families" violates check constraint "families_currency_code_check"',
  'Euro is rejected');

select set_config('request.jwt.claim.sub', '31000000-0000-0000-0000-000000000002', true);
select is((select currency_code from public.families where id = '32000000-0000-0000-0000-000000000001'),
  'USD', 'Members see the changed family currency');
select throws_ok($$insert into public.transactions (family_id, type, amount, category_id, recorder_user_id)
  values ('32000000-0000-0000-0000-000000000001', 'expense', 200,
  '33000000-0000-0000-0000-000000000001', '31000000-0000-0000-0000-000000000002')$$,
  '40001', 'HOUSEHOLD_CURRENCY_CHANGED', 'Legacy writes cannot silently enter a non-CNY family');
select set_config('request.headers', '{"x-homebook-currency":"CNY"}', true);
select throws_ok($$insert into public.transactions (family_id, type, amount, category_id, recorder_user_id)
  values ('32000000-0000-0000-0000-000000000001', 'expense', 200,
  '33000000-0000-0000-0000-000000000001', '31000000-0000-0000-0000-000000000002')$$,
  '40001', 'HOUSEHOLD_CURRENCY_CHANGED', 'A draft in the old currency is rejected');
select throws_ok($$insert into public.savings_goals (family_id, name, target_amount)
  values ('32000000-0000-0000-0000-000000000001', 'Stale savings', 10000)$$,
  '40001', 'HOUSEHOLD_CURRENCY_CHANGED', 'Stale savings amounts are rejected');
select set_config('request.headers', '{"x-homebook-currency":"USD"}', true);
select lives_ok($$insert into public.transactions (family_id, type, amount, category_id, recorder_user_id)
  values ('32000000-0000-0000-0000-000000000001', 'expense', 200,
  '33000000-0000-0000-0000-000000000001', '31000000-0000-0000-0000-000000000002')$$,
  'A draft in the current currency is accepted');
select lives_ok($$insert into public.savings_goals (family_id, name, target_amount)
  values ('32000000-0000-0000-0000-000000000001', 'Currency savings', 10000)$$,
  'Savings use the same currency guard');

select set_config('request.jwt.claim.sub', '31000000-0000-0000-0000-000000000001', true);
select set_config('request.headers', '{"x-homebook-currency":"CNY"}', true);
select throws_ok($$select public.save_family_budget('32000000-0000-0000-0000-000000000001',
  '2026-11', 10000, true, '[]')$$, '40001', 'HOUSEHOLD_CURRENCY_CHANGED',
  'A budget with a stale currency is rejected atomically');
select set_config('request.headers', '{"x-homebook-currency":"USD"}', true);
select lives_ok($$select public.save_family_budget('32000000-0000-0000-0000-000000000001',
  '2026-11', 10000, true, '[]')$$, 'A budget with the current currency is saved');
select lives_ok($$select public.transfer_ownership('31000000-0000-0000-0000-000000000002')$$,
  'The owner can transfer ownership');
select is((with changed as (update public.families set currency_code = 'GBP'
  where id = '32000000-0000-0000-0000-000000000001' returning id) select count(*)::integer from changed),
  0, 'The previous owner can no longer change the currency');
select set_config('request.jwt.claim.sub', '31000000-0000-0000-0000-000000000002', true);
select lives_ok($$update public.families set currency_code = 'GBP'
  where id = '32000000-0000-0000-0000-000000000001'$$, 'The new owner can change the currency');
select is((select currency_code from public.families where id = '32000000-0000-0000-0000-000000000001'),
  'GBP', 'The transferred household uses the new owner’s currency');

select set_config('request.jwt.claim.sub', '31000000-0000-0000-0000-000000000004', true);
select lives_ok($$select public.create_family_with_currency('New family', 'Europe/London', 'GBP')$$,
  'A new household can initialize its currency');
select is((select currency_code from public.families where owner_user_id = '31000000-0000-0000-0000-000000000004'),
  'GBP', 'New family stores the requested currency');

select * from finish();
rollback;
