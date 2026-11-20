-- EUR is not supported in the first release. Existing EUR test households must
-- be reviewed and changed by their owner before applying this constraint.
alter table public.families
  drop constraint families_currency_code_check,
  add constraint families_currency_code_check
    check (currency_code in ('CNY', 'USD', 'GBP', 'CAD', 'AUD', 'NZD', 'SGD', 'HKD', 'TWD', 'MYR'));

-- Existing household time zones and schedules are retained.
create or replace function private.prepare_recurring_schedule()
returns trigger language plpgsql security definer
set search_path = ''
as $$
declare
  v_today date;
  v_timezone text;
begin
  select timezone into strict v_timezone from public.families where id = new.family_id;
  v_today := (now() at time zone v_timezone)::date;
  if tg_op = 'INSERT' then
    if new.frequency in ('daily', 'yearly') then
      new.start_date := v_today + 1;
    end if;
    new.next_due_date := private.recurring_next_date(new.frequency, new.day_of_month, new.month_of_year, new.start_date);
  elsif new.frequency is distinct from old.frequency
     or new.day_of_month is distinct from old.day_of_month
     or new.month_of_year is distinct from old.month_of_year
     or new.start_date is distinct from old.start_date then
    if new.frequency = 'daily' and old.frequency is distinct from 'daily' then
      new.start_date := v_today + 1;
    elsif new.frequency = 'yearly' and (old.frequency is distinct from 'yearly'
       or new.day_of_month is distinct from old.day_of_month
       or new.month_of_year is distinct from old.month_of_year) then
      new.start_date := v_today + 1;
    end if;
    new.next_due_date := private.recurring_next_date(new.frequency, new.day_of_month, new.month_of_year, new.start_date);
  end if;
  return new;
end;
$$;
revoke all on function private.prepare_recurring_schedule() from public, anon, authenticated;

create or replace function private.generate_due_recurring_transactions(
  p_family_id uuid, p_now timestamptz
) returns integer
language plpgsql security definer
set search_path = ''
as $$
declare
  v_rule record;
  v_due date;
  v_period text;
  v_run_id uuid;
  v_txn_id uuid;
  v_count integer := 0;
  v_processed integer := 0;
  v_count_before integer;
  v_processed_before integer;
begin
  for v_rule in
    select r.*, f.timezone as family_timezone
    from public.recurring_transactions r
    join public.families f on f.id = r.family_id
    where r.enabled and r.next_due_date <= (p_now at time zone 'UTC')::date + 2
      and (r.end_date is null or r.next_due_date <= r.end_date)
      and (p_family_id is null or r.family_id = p_family_id)
      and (r.next_due_date::timestamp + r.scheduled_minute * interval '1 minute') at time zone f.timezone <= p_now
    order by r.next_due_date, r.scheduled_minute, r.id
    limit 1000
    for update of r skip locked
  loop
    v_count_before := v_count;
    v_processed_before := v_processed;
    begin
      v_due := v_rule.next_due_date;
      while (v_due::timestamp + v_rule.scheduled_minute * interval '1 minute') at time zone v_rule.family_timezone <= p_now
        and (v_rule.end_date is null or v_due <= v_rule.end_date)
        and v_processed < 1000 loop
        v_period := case v_rule.frequency
          when 'daily' then 'day:' || to_char(v_due, 'YYYY-MM-DD')
          when 'yearly' then 'year:' || to_char(v_due, 'YYYY')
          else to_char(v_due, 'YYYY-MM')
        end;
        v_run_id := null;
        insert into public.recurring_runs (rule_id, period_key, scheduled_date)
        values (v_rule.id, v_period, v_due)
        on conflict do nothing
        returning id into v_run_id;
        if v_run_id is not null then
          insert into public.transactions
            (family_id, type, amount, category_id, note, occurred_at, recorder_user_id, source)
          values (v_rule.family_id, v_rule.type, v_rule.amount, v_rule.category_id, v_rule.note,
            (v_due::timestamp + v_rule.scheduled_minute * interval '1 minute') at time zone v_rule.family_timezone,
            v_rule.recorder_user_id, 'normal')
          returning id into v_txn_id;
          update public.recurring_runs set transaction_id = v_txn_id where id = v_run_id;
          v_count := v_count + 1;
        end if;
        v_processed := v_processed + 1;
        v_due := private.recurring_next_date(v_rule.frequency, v_rule.day_of_month, v_rule.month_of_year, v_due + 1);
      end loop;
      update public.recurring_transactions set next_due_date = v_due where id = v_rule.id;
    exception when others then
      -- Roll back this rule only; another rule must not prevent other entries.
      v_count := v_count_before;
      v_processed := v_processed_before;
      raise warning 'Recurring rule % failed (SQLSTATE %)', v_rule.id, SQLSTATE;
    end;
    exit when v_processed >= 1000;
  end loop;
  return v_count;
end;
$$;
revoke all on function private.generate_due_recurring_transactions(uuid, timestamptz) from public, anon, authenticated;

