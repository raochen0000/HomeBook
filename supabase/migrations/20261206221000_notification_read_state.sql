-- 通知中心保留已读消息：客户端只能把本人的通知标成已读，不能改其它字段，也不能改回未读。
-- 现有行都是未读。迁移 0040 已经删掉当时的已读记录，并移除了 read_at。

alter table public.notifications
  add column if not exists read_at timestamptz;

comment on column public.notifications.read_at is
  '接收者标成已读的时间。空表示未读。';

-- 红点和未读兜底只查未读；通知中心的最新 100 条仍走 notifications_user_created_idx。
create index if not exists notifications_user_unread_idx
  on public.notifications (user_id, created_at desc)
  where channel = 'in_app' and read_at is null;

drop policy if exists "notifications_update_self" on public.notifications;
create policy "notifications_update_self" on public.notifications
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- 表级 UPDATE 会放开推送字段。收回后只允许本人改 read_at。
revoke update on table public.notifications from anon, authenticated;
grant update (read_at) on table public.notifications to authenticated;

create or replace function private.notifications_guard_client_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user in ('authenticated', 'anon') then
    -- updated_at 交给既有的 set_updated_at 触发器，这里不锁定。
    if new.id is distinct from old.id
      or new.user_id is distinct from old.user_id
      or new.type is distinct from old.type
      or new.channel is distinct from old.channel
      or new.payload is distinct from old.payload
      or new.created_at is distinct from old.created_at
      or new.pushed_at is distinct from old.pushed_at
      or new.push_attempts is distinct from old.push_attempts
      or new.push_claim_token is distinct from old.push_claim_token
      or new.push_claimed_at is distinct from old.push_claimed_at
      or new.push_next_attempt_at is distinct from old.push_next_attempt_at
    then
      raise exception 'notifications can only be marked read' using errcode = '42501';
    end if;

    if old.read_at is not null then
      new.read_at := old.read_at;
    elsif new.read_at is not null then
      new.read_at := now();
    end if;
  end if;

  return new;
end;
$$;

revoke all on function private.notifications_guard_client_update() from public;
grant execute on function private.notifications_guard_client_update() to authenticated, service_role;

drop trigger if exists notifications_client_update_guard on public.notifications;
create trigger notifications_client_update_guard
  before update on public.notifications
  for each row
  execute function private.notifications_guard_client_update();
