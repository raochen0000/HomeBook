begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(8);
insert into auth.users (id,email,raw_user_meta_data) values ('30000000-0000-0000-0000-000000000001','timezone-test@example.invalid','{}');
insert into public.families (id,name,owner_user_id,timezone) values
 ('30000000-0000-0000-0000-000000000002','New York','30000000-0000-0000-0000-000000000001','America/New_York'),
 ('30000000-0000-0000-0000-000000000003','Shanghai','30000000-0000-0000-0000-000000000001','Asia/Shanghai');
insert into public.categories (id,family_id,name,type) values
 ('30000000-0000-0000-0000-000000000004','30000000-0000-0000-0000-000000000002','Test','expense'),
 ('30000000-0000-0000-0000-000000000005','30000000-0000-0000-0000-000000000003','Test','expense');
insert into public.recurring_transactions (id,family_id,type,amount,category_id,recorder_user_id,created_by,day_of_month,frequency,start_date,scheduled_minute) values
 ('30000000-0000-0000-0000-000000000006','30000000-0000-0000-0000-000000000002','expense',100,'30000000-0000-0000-0000-000000000004','30000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000001',2,'monthly','2025-11-01',90),
 ('30000000-0000-0000-0000-000000000007','30000000-0000-0000-0000-000000000003','expense',100,'30000000-0000-0000-0000-000000000005','30000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000001',2,'monthly','2025-11-01',90);
select is(private.generate_due_recurring_transactions(null,'2025-11-01 17:30+00'),1,'Shanghai posts at its own 01:30');
select is(private.generate_due_recurring_transactions(null,'2025-11-02 05:30+00'),0,'New York repeated 01:30 does not post in first occurrence');
select is(private.generate_due_recurring_transactions(null,'2025-11-02 06:29+00'),0,'New York does not post before resolved instant');
select is(private.generate_due_recurring_transactions(null,'2025-11-02 06:30+00'),1,'New York posts at second 01:30');
select is(private.generate_due_recurring_transactions(null,'2025-11-02 06:31+00'),0,'Retry does not duplicate');
select is((select occurred_at from public.transactions where family_id='30000000-0000-0000-0000-000000000002'), '2025-11-02 06:30+00'::timestamptz,'New York occurrence records the correct instant');
select is((select occurred_at from public.transactions where family_id='30000000-0000-0000-0000-000000000003'), '2025-11-01 17:30+00'::timestamptz,'Shanghai occurrence records the correct instant');
select is(('2025-03-09 02:30'::timestamp at time zone 'America/New_York') at time zone 'America/New_York', '2025-03-09 03:30'::timestamp,'Spring gap advances to 03:30');
select * from finish();
rollback;
