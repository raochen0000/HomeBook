-- 新成员加入只通知当时已在家的人，加入者本人不收到；失败回滚；再次加入会再发一次。
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(15);

insert into auth.users (id, email, raw_user_meta_data) values
  ('91000000-0000-0000-0000-000000000001', 'join-owner-a@example.invalid', '{}'),
  ('91000000-0000-0000-0000-000000000002', 'join-member-a@example.invalid', '{}'),
  ('91000000-0000-0000-0000-000000000003', 'join-new@example.invalid', '{}'),
  ('91000000-0000-0000-0000-000000000004', 'join-owner-b@example.invalid', '{}'),
  ('91000000-0000-0000-0000-000000000005', 'join-blank@example.invalid', '{}');

update public.profiles set nickname = '户主甲' where id = '91000000-0000-0000-0000-000000000001';
update public.profiles set nickname = '成员乙' where id = '91000000-0000-0000-0000-000000000002';
update public.profiles set nickname = '小陈' where id = '91000000-0000-0000-0000-000000000003';
update public.profiles set nickname = '户主丁' where id = '91000000-0000-0000-0000-000000000004';
update public.profiles set nickname = '   ' where id = '91000000-0000-0000-0000-000000000005';

insert into public.families (id, name, owner_user_id, timezone, member_count) values
  ('92000000-0000-0000-0000-000000000001', '张家', '91000000-0000-0000-0000-000000000001', 'Asia/Shanghai', 2),
  ('92000000-0000-0000-0000-000000000002', '李家', '91000000-0000-0000-0000-000000000004', 'Asia/Shanghai', 1);

insert into public.memberships (family_id, user_id, role) values
  ('92000000-0000-0000-0000-000000000001', '91000000-0000-0000-0000-000000000001', 'owner'),
  ('92000000-0000-0000-0000-000000000001', '91000000-0000-0000-0000-000000000002', 'member'),
  ('92000000-0000-0000-0000-000000000002', '91000000-0000-0000-0000-000000000004', 'owner');

insert into public.invitations (family_id, code, expires_at, status) values
  ('92000000-0000-0000-0000-000000000001', 'HK7M2P', now() + interval '24 hours', 'valid'),
  ('92000000-0000-0000-0000-000000000002', 'Q4R8TN', now() + interval '24 hours', 'valid');

set local role authenticated;
select set_config('request.jwt.claim.sub', '91000000-0000-0000-0000-000000000003', true);
select throws_ok(
  $$select public.join_family_by_code('ZZZZZZ')$$,
  'P0001',
  '邀请码无效',
  'an invalid code does not join'
);
reset role;
select is(
  (select count(*)::integer from public.notifications where type = 'member_joined'),
  0,
  'a failed join writes no member notification'
);

set local role authenticated;
select lives_ok(
  $$select public.join_family_by_code('HK7M2P')$$,
  'a new member can join with a valid code'
);
reset role;

select results_eq(
  $$select user_id::text
      from public.notifications
     where type = 'member_joined'
       and payload->>'family_id' = '92000000-0000-0000-0000-000000000001'
     order by user_id$$,
  $$values
      ('91000000-0000-0000-0000-000000000001'::text),
      ('91000000-0000-0000-0000-000000000002'::text)$$,
  'only people already in the family are notified'
);
select is(
  (select count(*)::integer from public.notifications
    where user_id = '91000000-0000-0000-0000-000000000003' and type = 'member_joined'),
  0,
  'the person who just joined is not notified'
);
select is(
  (select payload from public.notifications
    where user_id = '91000000-0000-0000-0000-000000000001' and type = 'member_joined'),
  jsonb_build_object(
    'family_id', '92000000-0000-0000-0000-000000000001',
    'family_name', '张家',
    'member_user_id', '91000000-0000-0000-0000-000000000003',
    'member_name', '小陈'
  ),
  'the notice carries the family and the new member name'
);
select is(
  (select channel from public.notifications
    where user_id = '91000000-0000-0000-0000-000000000001' and type = 'member_joined'),
  'in_app',
  'the notice is an in-app message'
);
select is(
  (select member_count from public.families where id = '92000000-0000-0000-0000-000000000001'),
  3,
  'joining still increments the family member count'
);

set local role authenticated;
select lives_ok($$select public.leave_family()$$, 'the new member can leave');
select lives_ok($$select public.join_family_by_code('HK7M2P')$$, 'the same person can join again');
reset role;
select is(
  (select count(*)::integer from public.notifications
    where user_id = '91000000-0000-0000-0000-000000000001' and type = 'member_joined'),
  2,
  'joining again notifies the existing members once more'
);
select is(
  (select count(*)::integer from public.notifications
    where user_id = '91000000-0000-0000-0000-000000000003' and type = 'member_joined'),
  0,
  'rejoining still does not notify the person who joined'
);

set local role authenticated;
select set_config('request.jwt.claim.sub', '91000000-0000-0000-0000-000000000005', true);
select lives_ok($$select public.join_family_by_code('Q4R8TN')$$, 'a member without a nickname can join');
reset role;
select is(
  (select payload ? 'member_name' from public.notifications
    where user_id = '91000000-0000-0000-0000-000000000004' and type = 'member_joined'),
  false,
  'a blank nickname is left out of the payload'
);
select is(
  (select count(*)::integer from public.notifications
    where user_id = '91000000-0000-0000-0000-000000000005' and type = 'member_joined'),
  0,
  'the member without a nickname is not notified about their own join'
);

select * from finish();
rollback;
