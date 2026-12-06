-- 预算预警不再把中文句子写入 payload。通知中心和系统推送都按 level 选择文案。

create or replace function private.evaluate_budget_alert(p_family_id uuid, p_period text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_budget public.budgets;
  v_timezone text;
  v_used bigint;
  v_threshold text;
begin
  select b.*
    into v_budget
    from public.budgets b
   where b.id = private.effective_budget_id(p_family_id, p_period);
  if not found then
    return;
  end if;
  if not v_budget.alert_enabled then
    return;
  end if;

  select f.timezone
    into v_timezone
    from public.families f
   where f.id = p_family_id;

  select coalesce(sum(t.amount), 0)
    into v_used
    from public.transactions t
   where t.family_id = p_family_id
     and t.is_deleted = false
     and t.type = 'expense'
     and t.source = 'normal'
     and to_char(t.occurred_at at time zone v_timezone, 'YYYY-MM') = p_period;

  if v_used > v_budget.total_amount then
    v_threshold := '100';
  elsif v_used >= ceil(v_budget.total_amount * 0.8) then
    v_threshold := '80';
  else
    return;
  end if;

  if private.claim_notification_event(p_family_id, 'budget:' || p_period || ':' || v_threshold) then
    perform private.enqueue_family_notification(
      p_family_id,
      'budget_alert',
      jsonb_build_object(
        'family_id', p_family_id,
        'period', p_period,
        'level', case when v_threshold = '100' then 'danger' else 'warning' end
      )
    );
  end if;
end;
$$;
