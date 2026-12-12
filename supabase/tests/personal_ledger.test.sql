-- Run in an isolated database after migrations, as the local database owner.
begin;
select '1..1';

insert into auth.users (id, email) values
  ('b8ea0000-0000-4000-8000-000000000001', 'ledger-owner@example.test'),
  ('b8ea0000-0000-4000-8000-000000000002', 'ledger-other@example.test');
insert into public.profiles (id, nickname)
select id, 'Ledger test' from auth.users where email in ('ledger-owner@example.test', 'ledger-other@example.test')
on conflict (id) do nothing;

set local role authenticated;
select set_config('request.jwt.claim.sub', 'b8ea0000-0000-4000-8000-000000000001', true);
select public.import_personal_ledger(
  'b8ea0000-0000-4000-8000-000000000001', 'd12a0000-0000-4000-8000-000000000001', 'USD', 'UTC', false,
  '[{"id":"e12a0000-0000-4000-8000-000000000001","type":"expense","amount":375,"category_id":"food","occurred_at":"2026-12-10T12:00:00Z","created_at":"2026-12-10T12:00:00Z"}]'
);
select public.import_personal_ledger(
  'b8ea0000-0000-4000-8000-000000000001', 'd12a0000-0000-4000-8000-000000000001', 'USD', 'UTC', false,
  '[{"id":"e12a0000-0000-4000-8000-000000000001","type":"expense","amount":375,"category_id":"food","occurred_at":"2026-12-10T12:00:00Z","created_at":"2026-12-10T12:00:00Z"}]'
);

do $$
begin
  if (select count(*) from public.personal_transactions) <> 1 then raise exception 'Import was duplicated'; end if;
  if (select amount from public.personal_transactions) <> 375 then raise exception 'Amount changed'; end if;
  begin
    perform public.import_personal_ledger(
      'b8ea0000-0000-4000-8000-000000000001', 'd12a0000-0000-4000-8000-000000000002',
      'CNY', 'UTC', true, '[]');
    raise exception 'Different currency was accepted';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.import_personal_ledger(
      'b8ea0000-0000-4000-8000-000000000001', 'd12a0000-0000-4000-8000-000000000003',
      'USD', 'UTC', true,
      '[{"id":"e12a0000-0000-4000-8000-000000000002","type":"income","amount":100,"category_id":"food","occurred_at":"2026-12-10T12:00:00Z","created_at":"2026-12-10T12:00:00Z"}]');
    raise exception 'Invalid row was accepted';
  exception when check_violation then null;
  end;
  begin
    perform public.import_personal_ledger(
      'b8ea0000-0000-4000-8000-000000000001', 'd12a0000-0000-4000-8000-000000000004',
      'USD', 'UTC', false, '[]');
    raise exception 'A first upload silently merged into an existing ledger';
  exception when invalid_parameter_value then
    if sqlerrm <> 'PERSONAL_LEDGER_MERGE_REQUIRED' then raise; end if;
  end;
  if (select count(*) from public.personal_ledger_imports) <> 1 then raise exception 'Failed import left a receipt'; end if;
end;
$$;

select set_config('request.jwt.claim.sub', 'b8ea0000-0000-4000-8000-000000000002', true);
do $$
begin
  if exists (select 1 from public.personal_ledgers)
     or exists (select 1 from public.personal_transactions)
     or exists (select 1 from public.personal_ledger_imports)
  then raise exception 'Other account can see private data'; end if;
  update public.personal_transactions set note = 'Wrong account';
  if found then raise exception 'Other account can update private data'; end if;
  begin
    perform public.import_personal_ledger(
      'b8ea0000-0000-4000-8000-000000000001', 'd12a0000-0000-4000-8000-000000000003', 'USD', 'UTC', false, '[]');
    raise exception 'Account spoofing was accepted';
  exception when insufficient_privilege then null;
  end;
end;
$$;

reset role;
set local role anon;
do $$
begin
  begin
    perform 1 from public.personal_transactions;
    raise exception 'Anonymous read was accepted';
  exception when insufficient_privilege then null;
  end;
end;
$$;
reset role;

update public.profiles set status = 'deactivated' where id = 'b8ea0000-0000-4000-8000-000000000001';
do $$
begin
  if exists (select 1 from public.personal_ledgers where user_id = 'b8ea0000-0000-4000-8000-000000000001')
     or exists (select 1 from public.personal_transactions where user_id = 'b8ea0000-0000-4000-8000-000000000001')
     or exists (select 1 from public.personal_ledger_imports where user_id = 'b8ea0000-0000-4000-8000-000000000001')
  then raise exception 'Account deactivation left personal data'; end if;
end;
$$;

select 'ok 1 - Personal ledger imports, ownership, and retirement';
rollback;
