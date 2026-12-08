-- 新成员加入后，通知当时已在家的每位成员。
-- 入队发生在成员变为 active 之前，因此加入者本人不在接收范围内。
-- 加入失败与这些通知同一事务回滚。系统推送归 member_change，由 push-dispatch 投递。

do $$
declare
  v_name text;
begin
  select con.conname
    into v_name
    from pg_constraint con
    join pg_class rel on rel.oid = con.conrelid
    join pg_namespace nsp on nsp.oid = rel.relnamespace
   where nsp.nspname = 'public'
     and rel.relname = 'notifications'
     and con.contype = 'c'
     and pg_get_constraintdef(con.oid) like '%goal_achieved%';

  if v_name is not null then
    execute format('alter table public.notifications drop constraint %I', v_name);
  end if;
end $$;

alter table public.notifications
  add constraint notifications_type_check
  check (type in (
    'removed',
    'transfer',
    'succession',
    'goal_achieved',
    'budget_alert',
    'monthly_summary',
    'member_joined'
  ));

create or replace function public.join_family_by_code(p_code text)
returns public.families
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid         uuid := (select auth.uid());
  v_inv         public.invitations;
  v_family      public.families;
  v_count       int;
  v_member_name text;
  v_family_name text;
begin
  if v_uid is null then
    raise exception '未认证' using errcode = '28000';
  end if;
  if exists (select 1 from public.memberships
             where user_id = v_uid and status = 'active') then
    raise exception '当前用户已属于某个家庭';
  end if;

  select * into v_inv from public.invitations
    where code = p_code and status = 'valid' for update;
  if not found then
    raise exception '邀请码无效';
  end if;
  if v_inv.expires_at < now() then
    update public.invitations set status = 'expired' where id = v_inv.id;
    raise exception '邀请码已过期';
  end if;

  select count(*) into v_count from public.memberships
    where family_id = v_inv.family_id and status = 'active';
  if v_count >= 5 then
    raise exception '家庭成员已达上限（5 人）';
  end if;

  select nullif(btrim(nickname), '')
    into v_member_name
    from public.profiles
   where id = v_uid;
  select name
    into v_family_name
    from public.families
   where id = v_inv.family_id;

  perform private.enqueue_family_notification(
    v_inv.family_id,
    'member_joined',
    jsonb_strip_nulls(jsonb_build_object(
      'family_id', v_inv.family_id,
      'family_name', v_family_name,
      'member_user_id', v_uid,
      'member_name', v_member_name
    ))
  );

  insert into public.memberships (family_id, user_id, role, status, joined_at, left_at)
    values (v_inv.family_id, v_uid, 'member', 'active', now(), null)
  on conflict (family_id, user_id) do update
    set role      = 'member',
        status    = 'active',
        joined_at = now(),
        left_at   = null;

  update public.families set member_count = member_count + 1
    where id = v_inv.family_id
    returning * into v_family;

  update public.profiles set current_family_id = v_inv.family_id where id = v_uid;

  return v_family;
end;
$$;

revoke execute on function public.join_family_by_code(text) from public;
grant execute on function public.join_family_by_code(text) to authenticated;
