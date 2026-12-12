-- Run only in an isolated test database after applying migrations.
begin;
select '1..1';

insert into auth.users (id, email) values
  ('b8eb0000-0000-4000-8000-000000000001', 'family-import-owner@example.test'),
  ('b8eb0000-0000-4000-8000-000000000002', 'family-import-member@example.test'),
  ('b8eb0000-0000-4000-8000-000000000003', 'family-import-cloud@example.test'),
  ('b8eb0000-0000-4000-8000-000000000004', 'family-import-skip@example.test');
insert into public.profiles (id, nickname)
select id, 'Import test' from auth.users where email like 'family-import-%@example.test'
on conflict (id) do nothing;

set local role authenticated;
select set_config('request.jwt.claim.sub', 'b8eb0000-0000-4000-8000-000000000001', true);
select set_config('request.headers', '{"x-homebook-currency":"USD"}', true);

do $$
declare
  actor uuid := auth.uid();
  request_id uuid := 'd12b0000-0000-4000-8000-000000000001';
  family public.families;
  rows jsonb := '[
    {"id":"e12b0000-0000-4000-8000-000000000001","type":"expense","amount":375,"category_id":"food","note":"lunch","occurred_at":"2026-12-10T12:00:00Z"},
    {"id":"e12b0000-0000-4000-8000-000000000002","type":"income","amount":41000,"category_id":"salary","occurred_at":"2026-12-10T15:00:00Z"}
  ]';
begin
  begin
    perform public.create_family_with_personal_ledger(
      'Rejected', actor, request_id, 'USD', 'Asia/Shanghai', false, rows || '[
        {"id":"e12b0000-0000-4000-8000-000000000003","type":"income","amount":1,"category_id":"food","occurred_at":"2026-12-10T15:00:00Z"}
      ]'::jsonb
    );
    raise exception 'Wrong category type was accepted';
  exception when invalid_parameter_value then
    if sqlerrm <> 'PERSONAL_IMPORT_ROWS_CHANGED_OR_INVALID' then raise; end if;
  end;
  if exists (select 1 from public.memberships where user_id = actor and status = 'active') then
    raise exception 'Failed import left an active membership';
  end if;
  if (select current_family_id from public.profiles where id = actor) is not null then
    raise exception 'Failed import changed active family';
  end if;

  family := public.create_family_with_personal_ledger(
    'Imported household', actor, request_id, 'USD', 'Asia/Shanghai', false, rows
  );
  if family.currency_code <> 'USD' or family.timezone <> 'Asia/Shanghai' then
    raise exception 'The family did not inherit ledger settings';
  end if;
  if (select count(*) from public.transactions t where t.family_id = family.id) <> 2 then
    raise exception 'Unexpected imported row count';
  end if;
  if not exists (
    select 1 from public.transactions t join public.categories c on c.id = t.category_id
    where t.family_id = family.id and t.amount = 375 and t.note = 'lunch'
      and t.recorder_user_id = actor and t.source = 'normal'
      and t.occurred_at = '2026-12-10T12:00:00Z'::timestamptz and c.name = '餐饮'
  ) then
    raise exception 'Imported values or categories changed';
  end if;
  if (public.create_family_with_personal_ledger(
    'Imported household', actor, request_id, 'USD', 'Asia/Shanghai', false, rows
  )).id is distinct from family.id then
    raise exception 'A repeated request did not return the original family';
  end if;
  if (select count(*) from public.transactions t where t.family_id = family.id) <> 2 then
    raise exception 'A repeated request duplicated transactions';
  end if;
  begin
    perform public.create_family_with_personal_ledger(
      'Second household', actor, gen_random_uuid(), 'USD', 'Asia/Shanghai', false, rows
    );
    raise exception 'Existing member was allowed to create a second family';
  exception when raise_exception then
    if sqlerrm <> '当前用户已属于某个家庭' then raise; end if;
  end;
end;
$$;

select set_config('request.jwt.claim.sub', 'b8eb0000-0000-4000-8000-000000000002', true);
do $$
begin
  begin
    perform public.create_family_with_personal_ledger(
      'Wrong account', 'b8eb0000-0000-4000-8000-000000000001', 'd12b0000-0000-4000-8000-000000000001',
      'USD', 'Asia/Shanghai', false, '[]'
    );
    raise exception 'Another account could access an import receipt';
  exception when insufficient_privilege then null;
  end;
  if exists (select 1 from public.transactions) then raise exception 'Another family can see imported rows'; end if;
end;
$$;

reset role;
insert into public.invitations (family_id, code, expires_at)
select id, 'J7NH4Q', now() + interval '1 day'
from public.families where owner_user_id = 'b8eb0000-0000-4000-8000-000000000001';
set local role authenticated;
select public.import_personal_ledger(
  'b8eb0000-0000-4000-8000-000000000002', 'd12b0000-0000-4000-8000-000000000002', 'CNY', 'UTC', false,
  '[{"id":"e12b0000-0000-4000-8000-000000000005","type":"expense","amount":200,"category_id":"food","occurred_at":"2026-12-10T15:00:00Z","created_at":"2026-12-10T15:00:00Z"}]'
);
select public.join_family_by_code('J7NH4Q');
do $$
begin
  if (select count(*) from public.personal_transactions where amount = 200) <> 1 then
    raise exception 'Joining changed the private ledger';
  end if;
  if (select count(*) from public.transactions) <> 2
     or exists (select 1 from public.transactions where recorder_user_id = auth.uid()) then
    raise exception 'Joining imported personal transactions';
  end if;
end;
$$;

select set_config('request.jwt.claim.sub', 'b8eb0000-0000-4000-8000-000000000003', true);
select set_config('request.headers', '{"x-homebook-currency":"GBP"}', true);
select public.import_personal_ledger(
  'b8eb0000-0000-4000-8000-000000000003', 'd12b0000-0000-4000-8000-000000000003', 'GBP', 'Europe/London', false,
  '[{"id":"e12b0000-0000-4000-8000-000000000004","type":"income","amount":2300,"category_id":"bonus","note":"from cloud","occurred_at":"2026-12-10T15:00:00Z","created_at":"2026-12-10T15:00:00Z"}]'
);
do $$
declare
  actor uuid := auth.uid();
  request_id uuid := gen_random_uuid();
  snapshot jsonb;
  family public.families;
begin
  begin
    perform public.create_family_with_personal_ledger(
      'Stale cloud', actor, request_id, 'GBP', 'Europe/London', true,
      '[{"id":"e12b0000-0000-4000-8000-000000000004","updated_at":"2020-01-01T00:00:00Z"}]'
    );
    raise exception 'A stale cloud snapshot was accepted';
  exception when invalid_parameter_value then
    if sqlerrm <> 'PERSONAL_IMPORT_ROWS_CHANGED_OR_INVALID' then raise; end if;
  end;
  select jsonb_agg(jsonb_build_object('id', id, 'updated_at', updated_at, 'amount', 1))
    into snapshot from public.personal_transactions;
  family := public.create_family_with_personal_ledger(
    'Cloud household', actor, request_id, 'GBP', 'Europe/London', true, snapshot
  );
  if not exists (
    select 1 from public.transactions t where t.family_id = family.id and t.amount = 2300 and t.note = 'from cloud'
  ) then
    raise exception 'Cloud import did not use the reviewed source row';
  end if;
  if (select count(*) from public.personal_transactions where amount = 2300 and not is_deleted) <> 1 then
    raise exception 'Cloud import changed the private ledger';
  end if;
end;
$$;

select set_config('request.jwt.claim.sub', 'b8eb0000-0000-4000-8000-000000000004', true);
select public.import_personal_ledger(
  'b8eb0000-0000-4000-8000-000000000004', 'd12b0000-0000-4000-8000-000000000004', 'GBP', 'Europe/London', false,
  '[{"id":"e12b0000-0000-4000-8000-000000000006","type":"income","amount":300,"category_id":"bonus","occurred_at":"2026-12-10T15:00:00Z","created_at":"2026-12-10T15:00:00Z"}]'
);
select public.create_family_with_currency('Create only', 'UTC', 'USD');
do $$
begin
  if exists (select 1 from public.transactions)
     or (select count(*) from public.personal_transactions where amount = 300) <> 1 then
    raise exception 'Creating without import touched ledger entries';
  end if;
end;
$$;

reset role;
set local role anon;
do $$
begin
  begin
    perform public.create_family_with_personal_ledger(
      'Anonymous', gen_random_uuid(), gen_random_uuid(), 'CNY', 'UTC', false, '[]'
    );
    raise exception 'Anonymous caller was allowed to import';
  exception when insufficient_privilege then null;
  end;
end;
$$;

select 'ok 1 - New family import uses the selected source, validates membership and is atomic';
rollback;
