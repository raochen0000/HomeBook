-- HomeBook · 全量建库脚本（76 个迁移按序合并）
-- 用法：在自托管实例的 Studio → SQL Editor 整段粘贴执行一次。
-- 全程包在一个事务里，任一步出错整体回滚，便于安全重试。
-- 注意：表无 IF NOT EXISTS，仅供首次建库；重复执行会因对象已存在而报错（属预期）。
-- 本文件由 scripts/build-supabase-bundle.sh 自动生成，请勿手改；改迁移后重跑脚本。

begin;

-- ============================================================
-- >>> migrations/20260617120001_extensions.sql
-- ============================================================
-- 0001 · 扩展与基础 schema
-- ----------------------------------------------------------------------------
-- 说明：
--   * 不依赖 moddatetime 扩展，改用自定义 set_updated_at() 触发器函数（更可移植）。
--   * private schema 存放 RLS 辅助函数（SECURITY DEFINER），不暴露给 Data API。
--   * gen_random_uuid() 为 PG13+ 内置，无需额外扩展。

-- 用于 RLS 辅助函数的私有 schema（PostgREST 不会暴露此 schema）
create schema if not exists private;

-- 仅授予 authenticated 使用权（供 RLS 策略内调用辅助函数），不给 anon
grant usage on schema private to authenticated;

-- updated_at 自动维护函数（全表通用）
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ============================================================
-- >>> migrations/20260617120002_core_tables.sql
-- ============================================================
-- 0002 · 核心表：profiles / families / memberships
-- ----------------------------------------------------------------------------
-- 认证模型修正：用户认证主表为 Supabase Auth 的 auth.users（托管手机号/OTP/session）。
-- 业务字段落在 public.profiles，id 与 auth.users 一对一（ON DELETE CASCADE）。
-- families 与 profiles 互相引用（owner_user_id ↔ current_family_id），故先建表、后补交叉外键。

-- ── FAMILY ──────────────────────────────────────────────────────────────────
create table public.families (
  id            uuid primary key default gen_random_uuid(),
  name          text not null,
  owner_user_id uuid not null,                       -- 外键稍后补加 → profiles(id)
  timezone      text not null,                        -- 账期时区，创建时落定（PRD §2.5）
  member_count  int  not null default 1 check (member_count between 1 and 8),
  status        text not null default 'active' check (status in ('active','dissolved')),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

-- ── PROFILE（改造自 USER，去掉 phone，由 auth.users 持有）──────────────────────
create table public.profiles (
  id                uuid primary key references auth.users(id) on delete cascade,
  nickname          text not null,
  avatar_url        text,
  current_family_id uuid references public.families(id),  -- 当前所属家庭（一人一家）
  last_login_at     timestamptz,                          -- 户主 30 天继任判定用
  status            text not null default 'active' check (status in ('active','deactivated')),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

-- 补加 families → profiles 的交叉外键（此时 profiles 已存在）
alter table public.families
  add constraint families_owner_user_id_fkey
  foreign key (owner_user_id) references public.profiles(id);

-- ── MEMBERSHIP ───────────────────────────────────────────────────────────────
create table public.memberships (
  id         uuid primary key default gen_random_uuid(),
  family_id  uuid not null references public.families(id) on delete cascade,
  user_id    uuid not null references public.profiles(id) on delete cascade,
  role       text not null check (role in ('owner','member')),
  status     text not null default 'active' check (status in ('active','left','removed')),
  joined_at  timestamptz not null default now(),
  left_at    timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (family_id, user_id)
);

-- 一人一家：每用户仅一条 active 成员关系（PRD §2.2）
create unique index memberships_one_active_per_user
  on public.memberships (user_id) where status = 'active';

-- 户主唯一：每家仅一条 active 的 owner（PRD §5）
create unique index memberships_one_owner_per_family
  on public.memberships (family_id) where role = 'owner' and status = 'active';

create index memberships_family_active_idx
  on public.memberships (family_id) where status = 'active';

-- ============================================================
-- >>> migrations/20260617120003_ledger_savings_tables.sql
-- ============================================================
-- 0003 · 账本与储蓄：categories / savings_goals / transactions / savings_entries
-- ----------------------------------------------------------------------------
-- 依赖顺序：categories、savings_goals 先于 transactions；savings_entries 最后
-- （transactions 引用 savings_goals 与 categories；savings_entries 引用两者）。

-- ── CATEGORY ─────────────────────────────────────────────────────────────────
create table public.categories (
  id         uuid primary key default gen_random_uuid(),
  family_id  uuid references public.families(id) on delete cascade,  -- null = 系统预设全局分类
  name       text not null,
  icon       text,                                                    -- SF Symbols 名
  type       text not null check (type in ('expense','income')),
  is_system  boolean not null default false,                          -- 系统预设不可删，仅可隐藏
  status     text not null default 'active' check (status in ('active','archived','hidden')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 同家庭内分类名不重复（active）
create unique index categories_uniq_name_per_family
  on public.categories (family_id, name) where family_id is not null and status = 'active';

-- 系统全局分类名不重复（active）
create unique index categories_uniq_system_name
  on public.categories (name) where family_id is null and status = 'active';

-- ── SAVINGS_GOAL ─────────────────────────────────────────────────────────────
create table public.savings_goals (
  id            uuid primary key default gen_random_uuid(),
  family_id     uuid not null references public.families(id) on delete cascade,
  name          text not null,
  target_amount bigint not null check (target_amount > 0),  -- 单位：分
  deadline      date,                                        -- 可空（无期限）
  cover_url     text,
  note          text,
  saved_amount  bigint not null default 0 check (saved_amount >= 0),
  achieved_at   timestamptz,                                 -- 首次达成时间（庆祝只触发一次）
  status        text not null default 'active' check (status in ('active','deleted')),
  version       int not null default 0,                      -- 乐观锁，解决并发存取（PRD §9.7）
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create index savings_goals_family_active_idx
  on public.savings_goals (family_id) where status = 'active';

-- ── TRANSACTION（模型核心）───────────────────────────────────────────────────
create table public.transactions (
  id               uuid primary key default gen_random_uuid(),
  family_id        uuid not null references public.families(id) on delete cascade,  -- 创建即绑定，不可变
  type             text not null check (type in ('expense','income')),
  amount           bigint not null check (amount > 0),                              -- 单位：分
  category_id      uuid not null references public.categories(id),
  note             text,
  occurred_at      timestamptz not null default now(),                             -- 按家庭时区归月
  recorder_user_id uuid not null references public.profiles(id),
  source           text not null default 'normal'
                     check (source in ('normal','savings_deposit','savings_withdraw')),
  savings_goal_id  uuid references public.savings_goals(id),                        -- 储蓄类流水关联目标
  sync_status      text not null default 'synced' check (sync_status in ('synced','pending')),
  is_deleted       boolean not null default false,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

create index transactions_family_occurred_idx
  on public.transactions (family_id, occurred_at desc) where is_deleted = false;
create index transactions_family_category_idx
  on public.transactions (family_id, category_id);
create index transactions_goal_idx
  on public.transactions (savings_goal_id) where savings_goal_id is not null;

-- ── SAVINGS_ENTRY（存取记录，对应一笔流水 —— 方案 B 资金闭环）────────────────────
create table public.savings_entries (
  id             uuid primary key default gen_random_uuid(),
  goal_id        uuid not null references public.savings_goals(id) on delete cascade,
  direction      text not null check (direction in ('deposit','withdraw')),
  amount         bigint not null check (amount > 0),         -- 单位：分
  note           text,
  transaction_id uuid not null references public.transactions(id),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

create index savings_entries_goal_idx on public.savings_entries (goal_id);

-- ============================================================
-- >>> migrations/20260617120004_budget_tables.sql
-- ============================================================
-- 0004 · 预算：budgets / budget_categories
-- ----------------------------------------------------------------------------

-- ── BUDGET（月度总预算）──────────────────────────────────────────────────────
create table public.budgets (
  id            uuid primary key default gen_random_uuid(),
  family_id     uuid not null references public.families(id) on delete cascade,
  period        text not null check (period ~ '^\d{4}-\d{2}$'),  -- YYYY-MM，按自然月不结转
  total_amount  bigint not null check (total_amount > 0),         -- 单位：分
  alert_enabled boolean not null default true,                    -- 80% 预警开关
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (family_id, period)
);

-- ── BUDGET_CATEGORY（分类预算，可选）─────────────────────────────────────────
create table public.budget_categories (
  id          uuid primary key default gen_random_uuid(),
  budget_id   uuid not null references public.budgets(id) on delete cascade,
  category_id uuid not null references public.categories(id),
  amount      bigint not null check (amount > 0),  -- 单位：分；合计可超总预算（仅警告）
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (budget_id, category_id)
);

-- ============================================================
-- >>> migrations/20260617120005_aux_tables.sql
-- ============================================================
-- 0005 · 辅助表：invitations / succession_requests / notifications / monthly_summaries
-- ----------------------------------------------------------------------------

-- ── INVITATION（邀请码）──────────────────────────────────────────────────────
create table public.invitations (
  id         uuid primary key default gen_random_uuid(),
  family_id  uuid not null references public.families(id) on delete cascade,
  code       text not null unique,
  expires_at timestamptz not null,                       -- 24 小时有效期
  status     text not null default 'valid' check (status in ('valid','revoked','expired')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index invitations_family_idx on public.invitations (family_id);

-- ── SUCCESSION_REQUEST（户主继任申请）────────────────────────────────────────
create table public.succession_requests (
  id                 uuid primary key default gen_random_uuid(),
  family_id          uuid not null references public.families(id) on delete cascade,
  applicant_user_id  uuid not null references public.profiles(id),
  objection_deadline timestamptz not null,               -- 原户主 7 天异议期截止
  status             text not null default 'pending'
                       check (status in ('pending','approved','rejected','cancelled')),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);

-- 同一家庭异议期内仅允许一条 pending 申请（PRD §7.6）
create unique index succession_one_pending_per_family
  on public.succession_requests (family_id) where status = 'pending';

-- ── NOTIFICATION（通知）──────────────────────────────────────────────────────
create table public.notifications (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.profiles(id) on delete cascade,
  type       text not null check (type in
               ('removed','transfer','succession','goal_achieved','budget_alert','monthly_summary')),
  channel    text not null check (channel in ('in_app','push')),
  payload    jsonb,
  read_at    timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index notifications_user_idx on public.notifications (user_id, read_at);

-- ── MONTHLY_SUMMARY（月度总结，生成时快照存储）────────────────────────────────
create table public.monthly_summaries (
  id                 uuid primary key default gen_random_uuid(),
  family_id          uuid not null references public.families(id) on delete cascade,
  period             text not null check (period ~ '^\d{4}-\d{2}$'),  -- YYYY-MM
  total_expense      bigint not null default 0,    -- 单位：分（排除储蓄类流水的消费口径，PRD §11）
  total_income       bigint not null default 0,
  balance            bigint not null default 0,
  max_single_expense jsonb,                         -- 最大单笔快照
  top_category       jsonb,                         -- 支出最高分类快照
  top_recorder       jsonb,                         -- 记账最积极的人快照
  mom_compare        jsonb,                         -- 环比上月快照
  warm_text          text,                          -- 暖心文案（生成时随机落定）
  generated_at       timestamptz not null default now(),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  unique (family_id, period)
);

-- ============================================================
-- >>> migrations/20260617120006_constraints_triggers.sql
-- ============================================================
-- 0006 · 约束触发器：自动建档 / updated_at / 不可变 / 计数上限
-- ----------------------------------------------------------------------------

-- ── auth.users 插入时自动创建 profiles 行 ────────────────────────────────────
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, nickname)
  values (
    new.id,
    coalesce(new.raw_user_meta_data->>'nickname', '用户')
  );
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ── updated_at 自动维护（逐表挂载）───────────────────────────────────────────
create trigger set_updated_at before update on public.profiles
  for each row execute function public.set_updated_at();
create trigger set_updated_at before update on public.families
  for each row execute function public.set_updated_at();
create trigger set_updated_at before update on public.memberships
  for each row execute function public.set_updated_at();
create trigger set_updated_at before update on public.categories
  for each row execute function public.set_updated_at();
create trigger set_updated_at before update on public.transactions
  for each row execute function public.set_updated_at();
create trigger set_updated_at before update on public.savings_goals
  for each row execute function public.set_updated_at();
create trigger set_updated_at before update on public.savings_entries
  for each row execute function public.set_updated_at();
create trigger set_updated_at before update on public.budgets
  for each row execute function public.set_updated_at();
create trigger set_updated_at before update on public.budget_categories
  for each row execute function public.set_updated_at();
create trigger set_updated_at before update on public.invitations
  for each row execute function public.set_updated_at();
create trigger set_updated_at before update on public.succession_requests
  for each row execute function public.set_updated_at();
create trigger set_updated_at before update on public.notifications
  for each row execute function public.set_updated_at();
create trigger set_updated_at before update on public.monthly_summaries
  for each row execute function public.set_updated_at();

-- ── transactions.family_id 创建后不可变（PRD §2.3 防串账）────────────────────
create or replace function public.prevent_family_id_change()
returns trigger
language plpgsql
as $$
begin
  if new.family_id is distinct from old.family_id then
    raise exception 'transactions.family_id 创建后不可变';
  end if;
  return new;
end;
$$;

create trigger transactions_family_id_immutable
  before update on public.transactions
  for each row execute function public.prevent_family_id_change();

-- ── 成员上限 8（PRD §2.2）────────────────────────────────────────────────────
create or replace function public.enforce_member_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'active'
     and (select count(*) from public.memberships
          where family_id = new.family_id and status = 'active') >= 8 then
    raise exception '家庭成员已达上限（8 人）';
  end if;
  return new;
end;
$$;

create trigger memberships_member_limit
  before insert on public.memberships
  for each row execute function public.enforce_member_limit();

-- ── active 储蓄目标上限 5（PRD §9.3）─────────────────────────────────────────
create or replace function public.enforce_goal_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'active'
     and (select count(*) from public.savings_goals
          where family_id = new.family_id and status = 'active') >= 5 then
    raise exception '进行中的储蓄目标已达上限（5 个）';
  end if;
  return new;
end;
$$;

create trigger savings_goals_goal_limit
  before insert on public.savings_goals
  for each row execute function public.enforce_goal_limit();

-- ============================================================
-- >>> migrations/20260617120007_rls_helpers.sql
-- ============================================================
-- 0007 · RLS 辅助函数（SECURITY DEFINER，避免策略递归）
-- ----------------------------------------------------------------------------
-- 这些函数以定义者（postgres）身份运行，绕过 memberships 自身的 RLS，
-- 从而避免「memberships 策略调用查 memberships」的无限递归。
-- 函数内部均以 auth.uid() 判定调用者本人，只回布尔/归属，暴露给 authenticated 无安全风险。
-- 置于 private schema，PostgREST 不会将其暴露为 REST endpoint。

-- 当前用户是否为某家庭的 active 成员
create or replace function private.is_family_member(fid uuid)
returns boolean
language sql
security definer
stable
set search_path = ''
as $$
  select exists (
    select 1 from public.memberships m
    where m.family_id = fid
      and m.user_id = (select auth.uid())
      and m.status = 'active'
  );
$$;

-- 当前用户是否为某家庭的 active 户主
create or replace function private.is_family_owner(fid uuid)
returns boolean
language sql
security definer
stable
set search_path = ''
as $$
  select exists (
    select 1 from public.memberships m
    where m.family_id = fid
      and m.user_id = (select auth.uid())
      and m.role = 'owner'
      and m.status = 'active'
  );
$$;

-- 当前用户是否与目标用户同属一个 active 家庭（用于 profiles 可见性）
create or replace function private.shares_family(other_user uuid)
returns boolean
language sql
security definer
stable
set search_path = ''
as $$
  select exists (
    select 1
    from public.memberships me
    join public.memberships them on them.family_id = me.family_id
    where me.user_id = (select auth.uid())
      and me.status = 'active'
      and them.user_id = other_user
      and them.status = 'active'
  );
$$;

-- 当前用户是否为某储蓄目标所属家庭的成员
create or replace function private.is_member_of_goal(gid uuid)
returns boolean
language sql
security definer
stable
set search_path = ''
as $$
  select exists (
    select 1
    from public.savings_goals g
    join public.memberships m on m.family_id = g.family_id
    where g.id = gid
      and m.user_id = (select auth.uid())
      and m.status = 'active'
  );
$$;

-- 当前用户是否为某预算所属家庭的成员
create or replace function private.is_member_of_budget(bid uuid)
returns boolean
language sql
security definer
stable
set search_path = ''
as $$
  select exists (
    select 1
    from public.budgets b
    join public.memberships m on m.family_id = b.family_id
    where b.id = bid
      and m.user_id = (select auth.uid())
      and m.status = 'active'
  );
$$;

grant execute on function private.is_family_member(uuid)  to authenticated;
grant execute on function private.is_family_owner(uuid)   to authenticated;
grant execute on function private.shares_family(uuid)     to authenticated;
grant execute on function private.is_member_of_goal(uuid) to authenticated;
grant execute on function private.is_member_of_budget(uuid) to authenticated;

-- ============================================================
-- >>> migrations/20260617120008_rls_policies.sql
-- ============================================================
-- 0008 · 行级安全（RLS）策略
-- ----------------------------------------------------------------------------
-- 最佳实践（已对 Supabase 官方文档核实）：
--   ① auth.uid() 一律包 (select auth.uid())，让 PG 按语句缓存，避免逐行调用。
--   ② 所有策略指定 TO authenticated（anon 不授予任何访问）。
--   ③ 每操作（select/insert/update/delete）独立策略。
--   ④ 跨表归属判断走 private.* SECURITY DEFINER 辅助函数，避免递归。
-- 写操作中凡涉及成员/家庭流转、资金闭环者，统一走 0009 的 RPC（SECURITY DEFINER），
-- 故这些表此处只给读策略 + 必要的本人写策略。

-- 表权限：RLS 负责「哪些行」，GRANT 负责「能否访问该表」。anon 不授权。
grant usage on schema public to authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;

-- 启用 RLS（所有 public 表）
alter table public.profiles            enable row level security;
alter table public.families            enable row level security;
alter table public.memberships         enable row level security;
alter table public.categories          enable row level security;
alter table public.transactions        enable row level security;
alter table public.savings_goals       enable row level security;
alter table public.savings_entries     enable row level security;
alter table public.budgets             enable row level security;
alter table public.budget_categories   enable row level security;
alter table public.invitations         enable row level security;
alter table public.succession_requests enable row level security;
alter table public.notifications       enable row level security;
alter table public.monthly_summaries   enable row level security;

-- ── PROFILES ─────────────────────────────────────────────────────────────────
create policy "profiles_select_self_or_family" on public.profiles
  for select to authenticated
  using ((select auth.uid()) = id or private.shares_family(id));

create policy "profiles_update_self" on public.profiles
  for update to authenticated
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);
-- 插入由 auth 触发器 handle_new_user（SECURITY DEFINER）完成，无需 insert 策略。

-- ── FAMILIES ─────────────────────────────────────────────────────────────────
create policy "families_select_member" on public.families
  for select to authenticated
  using (private.is_family_member(id));

create policy "families_update_owner" on public.families
  for update to authenticated
  using (private.is_family_owner(id))
  with check (private.is_family_owner(id));
-- 创建走 create_family RPC；解散等走 RPC。

-- ── MEMBERSHIPS ──────────────────────────────────────────────────────────────
create policy "memberships_select_member" on public.memberships
  for select to authenticated
  using (private.is_family_member(family_id));
-- 入伙/退出/移除/转让均走 RPC（SECURITY DEFINER）。

-- ── CATEGORIES ───────────────────────────────────────────────────────────────
create policy "categories_select" on public.categories
  for select to authenticated
  using (family_id is null or private.is_family_member(family_id));

create policy "categories_insert_family" on public.categories
  for insert to authenticated
  with check (family_id is not null and private.is_family_member(family_id));

create policy "categories_update_family" on public.categories
  for update to authenticated
  using (family_id is not null and private.is_family_member(family_id))
  with check (family_id is not null and private.is_family_member(family_id));
-- 系统分类（family_id is null）对所有人只读；删除走软删除（update status）。

-- ── TRANSACTIONS ─────────────────────────────────────────────────────────────
create policy "transactions_select_member" on public.transactions
  for select to authenticated
  using (private.is_family_member(family_id));

create policy "transactions_insert_member" on public.transactions
  for insert to authenticated
  with check (private.is_family_member(family_id)
              and recorder_user_id = (select auth.uid()));

create policy "transactions_update_member" on public.transactions
  for update to authenticated
  using (private.is_family_member(family_id))
  with check (private.is_family_member(family_id));
-- 删除走软删除（is_deleted = true，经 update）；不开放物理 delete。

-- ── SAVINGS_GOALS ────────────────────────────────────────────────────────────
create policy "savings_goals_select_member" on public.savings_goals
  for select to authenticated
  using (private.is_family_member(family_id));

create policy "savings_goals_insert_member" on public.savings_goals
  for insert to authenticated
  with check (private.is_family_member(family_id));

create policy "savings_goals_update_member" on public.savings_goals
  for update to authenticated
  using (private.is_family_member(family_id))
  with check (private.is_family_member(family_id));
-- 注：存取导致的 saved_amount/version 变更经 savings_deposit/withdraw RPC。

-- ── SAVINGS_ENTRIES（写入仅经 RPC，故只给读策略）───────────────────────────────
create policy "savings_entries_select_member" on public.savings_entries
  for select to authenticated
  using (private.is_member_of_goal(goal_id));

-- ── BUDGETS ──────────────────────────────────────────────────────────────────
create policy "budgets_select_member" on public.budgets
  for select to authenticated
  using (private.is_family_member(family_id));

create policy "budgets_insert_member" on public.budgets
  for insert to authenticated
  with check (private.is_family_member(family_id));

create policy "budgets_update_member" on public.budgets
  for update to authenticated
  using (private.is_family_member(family_id))
  with check (private.is_family_member(family_id));

create policy "budgets_delete_member" on public.budgets
  for delete to authenticated
  using (private.is_family_member(family_id));

-- ── BUDGET_CATEGORIES ────────────────────────────────────────────────────────
create policy "budget_categories_select_member" on public.budget_categories
  for select to authenticated
  using (private.is_member_of_budget(budget_id));

create policy "budget_categories_insert_member" on public.budget_categories
  for insert to authenticated
  with check (private.is_member_of_budget(budget_id));

create policy "budget_categories_update_member" on public.budget_categories
  for update to authenticated
  using (private.is_member_of_budget(budget_id))
  with check (private.is_member_of_budget(budget_id));

create policy "budget_categories_delete_member" on public.budget_categories
  for delete to authenticated
  using (private.is_member_of_budget(budget_id));

-- ── INVITATIONS（创建/撤销走 RPC，仅给读策略）─────────────────────────────────
create policy "invitations_select_member" on public.invitations
  for select to authenticated
  using (private.is_family_member(family_id));

-- ── SUCCESSION_REQUESTS（流转走 RPC，仅给读策略）──────────────────────────────
create policy "succession_select_member" on public.succession_requests
  for select to authenticated
  using (private.is_family_member(family_id));

-- ── NOTIFICATIONS（仅本人可读、可标记已读）────────────────────────────────────
create policy "notifications_select_self" on public.notifications
  for select to authenticated
  using (user_id = (select auth.uid()));

create policy "notifications_update_self" on public.notifications
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- ── MONTHLY_SUMMARIES（生成走 RPC/cron，仅给读策略）───────────────────────────
create policy "monthly_summaries_select_member" on public.monthly_summaries
  for select to authenticated
  using (private.is_family_member(family_id));

-- ============================================================
-- >>> migrations/20260617120009_rpc_functions.sql
-- ============================================================
-- 0009 · RPC 事务函数（保证原子性与完整性）
-- ----------------------------------------------------------------------------
-- 均为 SECURITY DEFINER：绕过 RLS 在服务端完成多表事务，函数体内自行做鉴权与归属校验。
-- 默认 PG 会把 EXECUTE 授予 PUBLIC，故逐个 revoke from public 再 grant authenticated。
-- 本文件实现 M1 所需核心 4 个；其余（leave/remove/transfer/succession 等）后续按流程补。

-- ── create_family：建家庭 + 户主成员 + 置 current_family_id ────────────────────
create or replace function public.create_family(p_name text, p_timezone text)
returns public.families
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid    uuid := (select auth.uid());
  v_family public.families;
begin
  if v_uid is null then
    raise exception '未认证' using errcode = '28000';
  end if;
  -- 一人一家
  if exists (select 1 from public.memberships
             where user_id = v_uid and status = 'active') then
    raise exception '当前用户已属于某个家庭';
  end if;

  insert into public.families (name, owner_user_id, timezone, member_count)
    values (p_name, v_uid, p_timezone, 1)
    returning * into v_family;

  insert into public.memberships (family_id, user_id, role, status)
    values (v_family.id, v_uid, 'owner', 'active');

  update public.profiles set current_family_id = v_family.id where id = v_uid;

  return v_family;
end;
$$;

-- ── join_family_by_code：凭邀请码入伙 ────────────────────────────────────────
create or replace function public.join_family_by_code(p_code text)
returns public.families
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid    uuid := (select auth.uid());
  v_inv    public.invitations;
  v_family public.families;
  v_count  int;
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

  -- 成员上限（同时由 0006 触发器兜底）
  select count(*) into v_count from public.memberships
    where family_id = v_inv.family_id and status = 'active';
  if v_count >= 8 then
    raise exception '家庭成员已达上限（8 人）';
  end if;

  insert into public.memberships (family_id, user_id, role, status)
    values (v_inv.family_id, v_uid, 'member', 'active');

  update public.families set member_count = member_count + 1
    where id = v_inv.family_id
    returning * into v_family;

  update public.profiles set current_family_id = v_inv.family_id where id = v_uid;

  return v_family;
end;
$$;

-- ── savings_deposit：存入（支出类流水 + entry + 更新目标，乐观锁）────────────────
create or replace function public.savings_deposit(
  p_goal_id          uuid,
  p_amount           bigint,
  p_note             text,
  p_expected_version int
)
returns public.savings_goals
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid    uuid := (select auth.uid());
  v_goal   public.savings_goals;
  v_cat_id uuid;
  v_tx_id  uuid;
begin
  if v_uid is null then
    raise exception '未认证' using errcode = '28000';
  end if;
  if p_amount <= 0 then
    raise exception '金额必须大于 0';
  end if;

  select * into v_goal from public.savings_goals
    where id = p_goal_id and status = 'active' for update;
  if not found then
    raise exception '储蓄目标不存在或已删除';
  end if;
  if not private.is_family_member(v_goal.family_id) then
    raise exception '无权操作该家庭数据' using errcode = '42501';
  end if;
  if v_goal.version <> p_expected_version then
    raise exception '版本冲突，请刷新后重试' using errcode = '40001';
  end if;

  select id into v_cat_id from public.categories
    where is_system and family_id is null and name = '储蓄·目标存入' limit 1;

  -- 存入：资金离开可支配池 → expense，source=savings_deposit（排除于消费分析）
  insert into public.transactions
    (family_id, type, amount, category_id, note, recorder_user_id, source, savings_goal_id)
    values (v_goal.family_id, 'expense', p_amount, v_cat_id, p_note, v_uid,
            'savings_deposit', p_goal_id)
    returning id into v_tx_id;

  insert into public.savings_entries (goal_id, direction, amount, note, transaction_id)
    values (p_goal_id, 'deposit', p_amount, p_note, v_tx_id);

  update public.savings_goals
    set saved_amount = saved_amount + p_amount,
        version      = version + 1,
        achieved_at  = case
                         when achieved_at is null
                              and saved_amount + p_amount >= target_amount
                         then now() else achieved_at end
    where id = p_goal_id
    returning * into v_goal;

  return v_goal;
end;
$$;

-- ── savings_withdraw：取出（收入类流水 + entry + 更新目标，乐观锁）──────────────
create or replace function public.savings_withdraw(
  p_goal_id          uuid,
  p_amount           bigint,
  p_note             text,
  p_expected_version int
)
returns public.savings_goals
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid    uuid := (select auth.uid());
  v_goal   public.savings_goals;
  v_cat_id uuid;
  v_tx_id  uuid;
begin
  if v_uid is null then
    raise exception '未认证' using errcode = '28000';
  end if;
  if p_amount <= 0 then
    raise exception '金额必须大于 0';
  end if;

  select * into v_goal from public.savings_goals
    where id = p_goal_id and status = 'active' for update;
  if not found then
    raise exception '储蓄目标不存在或已删除';
  end if;
  if not private.is_family_member(v_goal.family_id) then
    raise exception '无权操作该家庭数据' using errcode = '42501';
  end if;
  if v_goal.version <> p_expected_version then
    raise exception '版本冲突，请刷新后重试' using errcode = '40001';
  end if;
  if v_goal.saved_amount < p_amount then
    raise exception '取出金额超过已存金额';
  end if;

  select id into v_cat_id from public.categories
    where is_system and family_id is null and name = '储蓄·目标取出' limit 1;

  -- 取出：资金回到可支配池 → income，source=savings_withdraw（排除于消费分析）
  insert into public.transactions
    (family_id, type, amount, category_id, note, recorder_user_id, source, savings_goal_id)
    values (v_goal.family_id, 'income', p_amount, v_cat_id, p_note, v_uid,
            'savings_withdraw', p_goal_id)
    returning id into v_tx_id;

  insert into public.savings_entries (goal_id, direction, amount, note, transaction_id)
    values (p_goal_id, 'withdraw', p_amount, p_note, v_tx_id);

  update public.savings_goals
    set saved_amount = saved_amount - p_amount,
        version      = version + 1
    where id = p_goal_id
    returning * into v_goal;

  return v_goal;
end;
$$;

-- 收紧 EXECUTE 授权：撤销 PUBLIC，仅授予 authenticated
revoke execute on function public.create_family(text, text)              from public;
revoke execute on function public.join_family_by_code(text)              from public;
revoke execute on function public.savings_deposit(uuid, bigint, text, int)  from public;
revoke execute on function public.savings_withdraw(uuid, bigint, text, int) from public;

grant execute on function public.create_family(text, text)               to authenticated;
grant execute on function public.join_family_by_code(text)               to authenticated;
grant execute on function public.savings_deposit(uuid, bigint, text, int)   to authenticated;
grant execute on function public.savings_withdraw(uuid, bigint, text, int)  to authenticated;

-- ============================================================
-- >>> migrations/20260617120010_seed_system_categories.sql
-- ============================================================
-- 0010 · 系统预设分类（family_id = null, is_system = true）
-- ----------------------------------------------------------------------------
-- 起步默认集（待产品最终确认）。图标用 SF Symbols 名占位。
-- 储蓄两项为资金闭环 RPC 依赖项（按名称 '储蓄·目标存入' / '储蓄·目标取出' 查找），勿改名。
-- 幂等：on conflict 命中 categories_uniq_system_name 部分唯一索引时跳过。

insert into public.categories (family_id, name, icon, type, is_system, status) values
  -- 支出
  (null, '餐饮',   'fork.knife',                 'expense', true, 'active'),
  (null, '交通',   'car.fill',                   'expense', true, 'active'),
  (null, '购物',   'bag.fill',                   'expense', true, 'active'),
  (null, '居家',   'house.fill',                 'expense', true, 'active'),
  (null, '娱乐',   'gamecontroller.fill',        'expense', true, 'active'),
  (null, '医疗',   'cross.case.fill',            'expense', true, 'active'),
  (null, '教育',   'book.fill',                  'expense', true, 'active'),
  (null, '人情',   'gift.fill',                  'expense', true, 'active'),
  (null, '其他支出', 'ellipsis.circle.fill',      'expense', true, 'active'),
  -- 收入
  (null, '工资',   'dollarsign.circle.fill',     'income',  true, 'active'),
  (null, '奖金',   'star.fill',                  'income',  true, 'active'),
  (null, '理财',   'chart.line.uptrend.xyaxis',  'income',  true, 'active'),
  (null, '其他收入', 'ellipsis.circle.fill',      'income',  true, 'active'),
  -- 储蓄（资金闭环专用，RPC 依赖名称）
  (null, '储蓄·目标存入', 'arrow.down.circle.fill', 'expense', true, 'active'),
  (null, '储蓄·目标取出', 'arrow.up.circle.fill',   'income',  true, 'active')
on conflict do nothing;

-- ============================================================
-- >>> migrations/20260618120011_create_invitation_rpc.sql
-- ============================================================
-- 0011 · create_invitation RPC（户主生成邀请码）
-- ----------------------------------------------------------------------------
-- 对应 PRD §5「流程 3：户主邀请家人加入」：
--   * 仅户主可生成（前置条件 5.2）
--   * 家庭满 8 人则拦截（异常 5.5「家庭人数已满」）
--   * 24h 有效期；不限次数，户主可随时刷新
--   * 打开邀请页复用当前有效码；显式刷新（p_force_new=true）则作废旧码再生成新码（流程图 L「作废旧码 重新生成」）
-- 与 join_family_by_code（0009）配套，闭合邀请→加入链路。

create or replace function public.create_invitation(p_force_new boolean default false)
returns public.invitations
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid      uuid := (select auth.uid());
  v_family   uuid;
  v_code     text;
  v_inv      public.invitations;
  v_attempts int := 0;
begin
  if v_uid is null then
    raise exception '未认证' using errcode = '28000';
  end if;

  -- 仅户主（active owner）可生成
  select family_id into v_family from public.memberships
    where user_id = v_uid and role = 'owner' and status = 'active';
  if v_family is null then
    raise exception '仅户主可生成邀请码' using errcode = '42501';
  end if;

  -- 家庭已满则无需邀请（PRD 异常 5.5）
  if (select member_count from public.families where id = v_family) >= 8 then
    raise exception '家庭成员已达上限（8 人），需先移除成员';
  end if;

  -- 非强制刷新：复用当前未过期的有效码（打开邀请页场景）
  if not p_force_new then
    select * into v_inv from public.invitations
      where family_id = v_family and status = 'valid' and expires_at > now()
      order by expires_at desc limit 1;
    if found then
      return v_inv;
    end if;
  end if;

  -- 刷新或无有效码：作废家庭现有 valid 码，再生成新码
  update public.invitations set status = 'revoked'
    where family_id = v_family and status = 'valid';

  -- 生成 8 位大写十六进制码（取自随机 UUID，仅用核心函数，无 pgcrypto 依赖）；冲突重试
  loop
    v_attempts := v_attempts + 1;
    v_code := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
    begin
      insert into public.invitations (family_id, code, expires_at, status)
        values (v_family, v_code, now() + interval '24 hours', 'valid')
        returning * into v_inv;
      return v_inv;
    exception when unique_violation then
      if v_attempts >= 5 then raise; end if;
    end;
  end loop;
end;
$$;

revoke execute on function public.create_invitation(boolean) from public;
grant execute on function public.create_invitation(boolean) to authenticated;

-- ============================================================
-- >>> migrations/20260619120012_family_lifecycle_rpcs.sql
-- ============================================================
-- 0012 · 家庭生命周期 RPC（PRD 流程 5：转让 / 退出 / 解散）+ 关键通知（流程 13）
-- ----------------------------------------------------------------------------
-- 均 SECURITY DEFINER：绕过 RLS 在服务端完成多表事务，函数内自行鉴权与归属校验。
-- member_count 手动维护（与 0009 一致，无计数触发器）。
-- 这些流转「必须在线」（不进离线队列，TECH §6.5）。

-- ── transfer_ownership：户主把户主身份转让给本家庭某成员 ──────────────────────
create or replace function public.transfer_ownership(p_new_owner uuid)
returns public.families
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid    uuid := (select auth.uid());
  v_family uuid;
  v_fam    public.families;
begin
  if v_uid is null then
    raise exception '未认证' using errcode = '28000';
  end if;
  if p_new_owner = v_uid then
    raise exception '不能转让给自己';
  end if;

  -- 调用者必须是 active 户主
  select family_id into v_family from public.memberships
    where user_id = v_uid and role = 'owner' and status = 'active';
  if v_family is null then
    raise exception '仅户主可转让' using errcode = '42501';
  end if;

  -- 目标必须是同家庭 active 成员
  if not exists (select 1 from public.memberships
                 where family_id = v_family and user_id = p_new_owner and status = 'active') then
    raise exception '目标不是本家庭成员';
  end if;

  -- 先降原户主、再升新户主（避免「户主唯一」部分索引瞬时冲突）
  update public.memberships set role = 'member'
    where family_id = v_family and user_id = v_uid and status = 'active';
  update public.memberships set role = 'owner'
    where family_id = v_family and user_id = p_new_owner and status = 'active';

  update public.families set owner_user_id = p_new_owner
    where id = v_family
    returning * into v_fam;

  -- 通知新户主（流程 13）
  insert into public.notifications (user_id, type, channel, payload)
    values (p_new_owner, 'transfer', 'in_app',
            jsonb_build_object('family_id', v_family, 'family_name', v_fam.name));

  return v_fam;
end;
$$;

-- ── leave_family：普通成员退出（户主须先转让或解散）────────────────────────────
create or replace function public.leave_family()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_mem public.memberships;
begin
  if v_uid is null then
    raise exception '未认证' using errcode = '28000';
  end if;

  select * into v_mem from public.memberships
    where user_id = v_uid and status = 'active';
  if not found then
    raise exception '你当前不在任何家庭';
  end if;
  if v_mem.role = 'owner' then
    raise exception '户主需先转让户主或解散家庭';
  end if;

  update public.memberships set status = 'left', left_at = now()
    where id = v_mem.id;
  update public.families set member_count = greatest(member_count - 1, 0)
    where id = v_mem.family_id;
  update public.profiles set current_family_id = null where id = v_uid;
end;
$$;

-- ── dissolve_family：户主解散家庭（软解散 + 解绑成员 + 通知）────────────────────
-- DATAMODEL §7 要求最终物理清理家庭数据，可异步执行；此处先做软解散（标记 dissolved
-- + 解绑全部成员），解绑后 RLS（is_family_member）对所有人返回 false，数据即不可读。
create or replace function public.dissolve_family()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid    uuid := (select auth.uid());
  v_family uuid;
  v_name   text;
begin
  if v_uid is null then
    raise exception '未认证' using errcode = '28000';
  end if;

  select m.family_id, f.name into v_family, v_name
    from public.memberships m
    join public.families f on f.id = m.family_id
    where m.user_id = v_uid and m.role = 'owner' and m.status = 'active';
  if v_family is null then
    raise exception '仅户主可解散家庭' using errcode = '42501';
  end if;

  -- 通知其他成员（流程 13：家庭已解散，按 removed 兜底 + payload 区分原因）
  insert into public.notifications (user_id, type, channel, payload)
    select m.user_id, 'removed', 'in_app',
           jsonb_build_object('reason', 'dissolved', 'family_name', v_name)
      from public.memberships m
     where m.family_id = v_family and m.status = 'active' and m.user_id <> v_uid;

  -- 解绑全部成员（含户主），并清空各自的 current_family_id
  update public.memberships set status = 'left', left_at = now()
    where family_id = v_family and status = 'active';
  update public.profiles set current_family_id = null
    where current_family_id = v_family;

  -- 作废未用邀请码，标记家庭解散
  update public.invitations set status = 'revoked'
    where family_id = v_family and status = 'valid';
  update public.families set status = 'dissolved', member_count = 0
    where id = v_family;
end;
$$;

-- 收紧 EXECUTE 授权：撤销 PUBLIC，仅授予 authenticated
revoke execute on function public.transfer_ownership(uuid) from public;
revoke execute on function public.leave_family()           from public;
revoke execute on function public.dissolve_family()        from public;

grant execute on function public.transfer_ownership(uuid) to authenticated;
grant execute on function public.leave_family()            to authenticated;
grant execute on function public.dissolve_family()         to authenticated;

-- ============================================================
-- >>> migrations/20260619120013_remove_member_rpc.sql
-- ============================================================
-- 0013 · 户主移除成员 RPC（PRD 流程 6）+ 关键通知（流程 13）
-- ----------------------------------------------------------------------------
-- SECURITY DEFINER：服务端完成多表事务，函数内自鉴权与归属校验。沿用 0012 生命周期 RPC 风格。
-- 移除 = 软删（status=removed）+ 解绑被移除者 current_family_id + 写 removed 通知。
-- 被移除者历史流水保留在家庭（DATAMODEL §3.3）；其新单人家庭由前台首次记账时自动创建
-- （与 leave_family 一致，不在此处建，避免重复逻辑）。

create or replace function public.remove_member(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid    uuid := (select auth.uid());
  v_family uuid;
  v_name   text;
begin
  if v_uid is null then
    raise exception '未认证' using errcode = '28000';
  end if;
  if p_user_id = v_uid then
    raise exception '不能移除自己，请走退出或解散';
  end if;

  -- 调用者必须是 active 户主
  select m.family_id, f.name into v_family, v_name
    from public.memberships m
    join public.families f on f.id = m.family_id
    where m.user_id = v_uid and m.role = 'owner' and m.status = 'active';
  if v_family is null then
    raise exception '仅户主可移除成员' using errcode = '42501';
  end if;

  -- 目标必须是同家庭 active 成员
  if not exists (select 1 from public.memberships
                 where family_id = v_family and user_id = p_user_id and status = 'active') then
    raise exception '目标不是本家庭成员';
  end if;

  -- 软删除该成员、维护计数、解绑其当前家庭
  update public.memberships set status = 'removed', left_at = now()
    where family_id = v_family and user_id = p_user_id and status = 'active';
  update public.families set member_count = greatest(member_count - 1, 0)
    where id = v_family;
  update public.profiles set current_family_id = null where id = p_user_id;

  -- 通知被移除者（流程 13：被移出家庭）
  insert into public.notifications (user_id, type, channel, payload)
    values (p_user_id, 'removed', 'in_app',
            jsonb_build_object('reason', 'removed', 'family_name', v_name));
end;
$$;

-- 收紧 EXECUTE 授权：撤销 PUBLIC，仅授予 authenticated
revoke execute on function public.remove_member(uuid) from public;
grant execute on function public.remove_member(uuid) to authenticated;

-- ============================================================
-- >>> migrations/20260619120014_delete_savings_goal_rpc.sql
-- ============================================================
-- 0014 · 删除储蓄目标 RPC（PRD 流程 7：仅户主可删，已存余额回吐为收入流水）
-- ----------------------------------------------------------------------------
-- 资金守恒（PRD §9.6）：删除时若 saved_amount > 0，按「取出」口径生成一笔收入流水
-- （分类「储蓄·目标取出」，source=savings_withdraw）+ savings_entry，再标记目标 deleted。
-- 复用 0009 savings_withdraw 的记账口径，整体在一个事务内完成。

create or replace function public.delete_savings_goal(p_goal_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid    uuid := (select auth.uid());
  v_goal   public.savings_goals;
  v_cat_id uuid;
  v_tx_id  uuid;
begin
  if v_uid is null then
    raise exception '未认证' using errcode = '28000';
  end if;

  select * into v_goal from public.savings_goals
    where id = p_goal_id and status = 'active' for update;
  if not found then
    raise exception '储蓄目标不存在或已删除';
  end if;

  -- 仅户主可删除（PRD §9.3）
  if not exists (select 1 from public.memberships
                 where family_id = v_goal.family_id and user_id = v_uid
                   and role = 'owner' and status = 'active') then
    raise exception '仅户主可删除储蓄目标' using errcode = '42501';
  end if;

  -- 已存余额回吐为收入流水（资金守恒）
  if v_goal.saved_amount > 0 then
    select id into v_cat_id from public.categories
      where is_system and family_id is null and name = '储蓄·目标取出' limit 1;

    insert into public.transactions
      (family_id, type, amount, category_id, note, recorder_user_id, source, savings_goal_id)
      values (v_goal.family_id, 'income', v_goal.saved_amount, v_cat_id, '删除目标回吐余额',
              v_uid, 'savings_withdraw', p_goal_id)
      returning id into v_tx_id;

    insert into public.savings_entries (goal_id, direction, amount, note, transaction_id)
      values (p_goal_id, 'withdraw', v_goal.saved_amount, '删除目标回吐余额', v_tx_id);
  end if;

  update public.savings_goals
    set status = 'deleted', saved_amount = 0, version = version + 1
    where id = p_goal_id;
end;
$$;

revoke execute on function public.delete_savings_goal(uuid) from public;
grant execute on function public.delete_savings_goal(uuid) to authenticated;

-- ============================================================
-- >>> migrations/20260621120015_join_reactivate_membership.sql
-- ============================================================
-- 0015 · 修复：退出/被移除后用同一邀请码重新加入会撞唯一约束
-- ----------------------------------------------------------------------------
-- memberships 上有全表唯一约束 unique (family_id, user_id)（约束名
-- memberships_family_id_user_id_key），不区分 status。leave_family / remove_member
-- 均为软删除（保留行，status 置 'left' / 'removed'），因此再次加入同一家庭时，
-- 0009 版 join_family_by_code 直接 INSERT 会与历史行冲突，报
-- 「duplicate key value violates unique constraint "memberships_family_id_user_id_key"」。
--
-- 修复：改用 INSERT ... ON CONFLICT (family_id, user_id) DO UPDATE，命中历史行时
-- 复活为 active（重置 role/joined_at，清空 left_at），而非新增行。
-- 仅当当前无 active 行才会走到这里（前置校验保证），故复活后仍满足
-- memberships_one_active_per_user 部分唯一索引。成员上限由前置计数 + 0006
-- BEFORE INSERT 触发器（on-conflict 的 insert 尝试阶段仍会触发）双重兜底。

create or replace function public.join_family_by_code(p_code text)
returns public.families
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid    uuid := (select auth.uid());
  v_inv    public.invitations;
  v_family public.families;
  v_count  int;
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

  -- 成员上限（同时由 0006 触发器兜底）
  select count(*) into v_count from public.memberships
    where family_id = v_inv.family_id and status = 'active';
  if v_count >= 8 then
    raise exception '家庭成员已达上限（8 人）';
  end if;

  -- 复活历史成员行（曾退出/被移除），否则新增；避免与 unique(family_id,user_id) 冲突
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

-- 重新收紧 EXECUTE 授权（create or replace 不改授权，此处幂等重申）
revoke execute on function public.join_family_by_code(text) from public;
grant  execute on function public.join_family_by_code(text) to authenticated;

-- ============================================================
-- >>> migrations/20260622120016_family_hidden_categories.sql
-- ============================================================
-- 0016 · FAMILY_HIDDEN_CATEGORIES（家庭隐藏的系统预设分类 · PRD 流程 11 / MVP §2.4）
-- ----------------------------------------------------------------------------
-- 背景：系统预设分类是全局单行（categories.family_id is null, is_system=true），
-- 不能直接把它 status='hidden'——那会对「所有家庭」生效。此表做按家庭覆盖：
-- 一行 = 「该 family 在记账/预算选择器中隐藏了该系统分类」。
-- 全局分类行保持 active，历史流水仍能解析其名称/图标（显示零回归）。
-- 自定义分类的「删除」仍走软删除 categories.status='archived'，不进此表。

create table public.family_hidden_categories (
  family_id   uuid not null references public.families(id)   on delete cascade,
  category_id uuid not null references public.categories(id) on delete cascade,
  created_at  timestamptz not null default now(),
  primary key (family_id, category_id)
);

comment on table public.family_hidden_categories is
  '家庭对系统预设分类的隐藏覆盖：仅系统分类（categories.family_id is null）可入此表；自定义分类用 categories.status=archived 软删除。';

-- 完整性：只允许隐藏「系统预设分类」，挡住误把自定义分类写进来。
create or replace function private.assert_hideable_category()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.categories
    where id = new.category_id and family_id is null and is_system = true
  ) then
    raise exception '只能隐藏系统预设分类（category_id=% 非系统分类）', new.category_id
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

create trigger family_hidden_categories_system_only
  before insert on public.family_hidden_categories
  for each row execute function private.assert_hideable_category();

-- ── RLS：家庭成员可读/隐藏/取消隐藏本家庭的覆盖行（与停用自定义分类一致，户主门禁在前端）──
alter table public.family_hidden_categories enable row level security;

create policy "fhc_select_member" on public.family_hidden_categories
  for select to authenticated
  using (private.is_family_member(family_id));

create policy "fhc_insert_member" on public.family_hidden_categories
  for insert to authenticated
  with check (private.is_family_member(family_id));

create policy "fhc_delete_member" on public.family_hidden_categories
  for delete to authenticated
  using (private.is_family_member(family_id));

-- ============================================================
-- >>> migrations/20260622120017_preview_family_by_code_rpc.sql
-- ============================================================
-- 0017 · preview_family_by_code RPC（流程 4「加入家庭」预览卡 + 加入影响）
-- ----------------------------------------------------------------------------
-- 对应 PRD §6「流程 4：加入家庭」：满 6 位码 → 先拉家庭预览卡 + 加入影响提示，
-- 用户确认后才调 join_family_by_code（0015）真正加入。本函数为**只读**（stable），
-- 不改邀请码 status、不写任何表，纯校验 + 取预览，避免「预览即副作用」。
--
-- 隐私折中档（PRD §6.4）：户主显昵称+头像；其他成员仅返回头像（堆叠），不含昵称。
-- 跨家庭读取目标家庭信息（调用者尚非其成员）→ security definer 绕 RLS，仅暴露受控字段。
--
-- 前置：families 历史上无 cover_url 列（0002 core_tables 未含；types 里的 cover_url 属
-- savings_goals）。预览卡需展示家庭封面，故此处幂等补列，供本 RPC 与家庭设置页共用。

alter table public.families add column if not exists cover_url text;

-- ── 返回契约（jsonb）─────────────────────────────────────────────────────────
-- { "status": "ok" | "invalid" | "expired" | "full" | "already_member",
--   "impact": "none" | "delete_origin" | "auto_leave" | "blocked_owner",   -- 仅 status=ok
--   "family": {                                                            -- status=ok / already_member
--     "id", "name", "cover_url", "member_count", "max_members",
--     "owner": { "nickname", "avatar_url" },
--     "member_avatars": ["url", ...]                                       -- 最多 8，按入家先后
--   }
-- }
--   impact 语义（PRD §6.3 四分支）：
--     none          调用者无家庭 / 单人无记账     → 直接加入
--     delete_origin 单人家庭且有记账             → ⚠ 加入后原家庭+数据删除，需二次确认
--     auto_leave    多人家庭普通成员             → ⚠ 加入后自动退出当前家庭
--     blocked_owner 多人家庭户主                 → ⛔ 禁用加入，先转让/解散
create or replace function public.preview_family_by_code(p_code text)
returns jsonb
language plpgsql
security definer
stable
set search_path = ''
as $$
declare
  v_uid          uuid := (select auth.uid());
  v_inv          public.invitations;
  v_family       public.families;
  v_owner        public.profiles;
  v_member_count int;
  v_avatars      jsonb;
  v_cur_family   uuid;
  v_cur_role     text;
  v_cur_count    int;
  v_has_tx       boolean;
  v_impact       text;
begin
  if v_uid is null then
    raise exception '未认证' using errcode = '28000';
  end if;

  -- 1) 邀请码校验（只读：过期/作废仅报告，不落库）
  select * into v_inv from public.invitations where code = upper(trim(p_code));
  if not found or v_inv.status = 'revoked' then
    return jsonb_build_object('status', 'invalid');
  end if;
  if v_inv.status = 'expired' or v_inv.expires_at < now() then
    return jsonb_build_object('status', 'expired');
  end if;

  -- 2) 目标家庭 + 户主
  select * into v_family from public.families where id = v_inv.family_id;
  if not found or v_family.status <> 'active' then
    return jsonb_build_object('status', 'invalid');
  end if;
  select * into v_owner from public.profiles where id = v_family.owner_user_id;

  -- 3) 已是该家庭 active 成员？
  if exists (
    select 1 from public.memberships
    where family_id = v_family.id and user_id = v_uid and status = 'active'
  ) then
    return jsonb_build_object(
      'status', 'already_member',
      'family', jsonb_build_object('id', v_family.id, 'name', v_family.name)
    );
  end if;

  -- 4) 成员数 + 头像堆叠（满 8 则拦截）
  select count(*) into v_member_count from public.memberships
    where family_id = v_family.id and status = 'active';
  if v_member_count >= 8 then
    return jsonb_build_object('status', 'full');
  end if;

  select coalesce(jsonb_agg(a.avatar_url), '[]'::jsonb) into v_avatars
  from (
    select p.avatar_url
    from public.memberships m
    join public.profiles p on p.id = m.user_id
    where m.family_id = v_family.id and m.status = 'active'
    order by m.joined_at
    limit 8
  ) a;

  -- 5) 调用者加入影响（PRD §6.3 四分支）
  select current_family_id into v_cur_family from public.profiles where id = v_uid;
  if v_cur_family is null then
    v_impact := 'none';
  else
    select role into v_cur_role from public.memberships
      where user_id = v_uid and status = 'active';
    select count(*) into v_cur_count from public.memberships
      where family_id = v_cur_family and status = 'active';

    if v_cur_role = 'owner' and v_cur_count > 1 then
      v_impact := 'blocked_owner';
    elsif v_cur_count > 1 then
      v_impact := 'auto_leave';
    else
      -- 单人家庭：有任一未删除流水即视为「有记账」
      select exists (
        select 1 from public.transactions
        where family_id = v_cur_family and is_deleted = false
      ) into v_has_tx;
      v_impact := case when v_has_tx then 'delete_origin' else 'none' end;
    end if;
  end if;

  return jsonb_build_object(
    'status', 'ok',
    'impact', v_impact,
    'family', jsonb_build_object(
      'id',            v_family.id,
      'name',          v_family.name,
      'cover_url',     v_family.cover_url,
      'member_count',  v_member_count,
      'max_members',   8,
      'owner', jsonb_build_object(
        'nickname',   v_owner.nickname,
        'avatar_url', v_owner.avatar_url
      ),
      'member_avatars', v_avatars
    )
  );
end;
$$;

revoke execute on function public.preview_family_by_code(text) from public;
grant  execute on function public.preview_family_by_code(text) to authenticated;

-- ============================================================
-- >>> migrations/20260622120018_invitation_code_6char.sql
-- ============================================================
-- 0018 · 邀请码改为 6 位（排除易混 0/O/1/I），对齐 PRD §5.4
-- ----------------------------------------------------------------------------
-- 原 0011/0015 的 create_invitation 生成 8 位十六进制码；PRD 要求 6 位、大写
-- A–Z + 0–9 且排除易混的 0/O/1/I（便于口述 / 手抄 / 3+3 分段展示）。
-- 本迁移只改「生成码」的字符集与长度，其余逻辑（仅户主、满 8 拦截、24h 有效、
-- 复用未过期有效码、强制刷新作废重生）完全保持不变。
--
-- 字母表 = A–Z 去掉 O/I（24）+ 2–9（8）= 32 字符。6 位 → 32^6 ≈ 1.07e9，冲突重试。
-- 注：邀请码非安全敏感（24h 失效 + 防枚举限频另议），random() 足够。

create or replace function public.create_invitation(p_force_new boolean default false)
returns public.invitations
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid      uuid := (select auth.uid());
  v_family   uuid;
  v_alpha    text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';  -- 32 字符，排除 0 O 1 I
  v_code     text;
  v_inv      public.invitations;
  v_attempts int := 0;
  i          int;
begin
  if v_uid is null then
    raise exception '未认证' using errcode = '28000';
  end if;

  -- 仅户主（active owner）可生成
  select family_id into v_family from public.memberships
    where user_id = v_uid and role = 'owner' and status = 'active';
  if v_family is null then
    raise exception '仅户主可生成邀请码' using errcode = '42501';
  end if;

  -- 家庭已满则无需邀请
  if (select member_count from public.families where id = v_family) >= 8 then
    raise exception '家庭成员已达上限（8 人），需先移除成员';
  end if;

  -- 非强制刷新：复用当前未过期的有效码（打开邀请页场景）
  if not p_force_new then
    select * into v_inv from public.invitations
      where family_id = v_family and status = 'valid' and expires_at > now()
      order by expires_at desc limit 1;
    if found then
      return v_inv;
    end if;
  end if;

  -- 刷新或无有效码：作废家庭现有 valid 码，再生成新码
  update public.invitations set status = 'revoked'
    where family_id = v_family and status = 'valid';

  -- 生成 6 位安全字母表码；唯一冲突重试
  loop
    v_attempts := v_attempts + 1;
    v_code := '';
    for i in 1..6 loop
      v_code := v_code || substr(v_alpha, 1 + floor(random() * length(v_alpha))::int, 1);
    end loop;
    begin
      insert into public.invitations (family_id, code, expires_at, status)
        values (v_family, v_code, now() + interval '24 hours', 'valid')
        returning * into v_inv;
      return v_inv;
    exception when unique_violation then
      if v_attempts >= 8 then raise; end if;
    end;
  end loop;
end;
$$;

revoke execute on function public.create_invitation(boolean) from public;
grant execute on function public.create_invitation(boolean) to authenticated;

-- ============================================================
-- >>> migrations/20260622120019_fix_dissolved_family_member_count.sql
-- ============================================================
-- 0019 · 修复：解散家庭时 member_count=0 违反 families_member_count_check
-- ----------------------------------------------------------------------------
-- dissolve_family（0012）末句把家庭置 `status='dissolved', member_count=0`（已无成员），
-- 但 0002 的列级 check 要求 `member_count between 1 and 8`，导致解散整体回滚，报：
--   new row for relation "families" violates check constraint "families_member_count_check"
--
-- 修复：放宽约束——仅「active」家庭受 1–8 约束；已解散家庭允许 0。
-- 解散 RPC 在同一条 UPDATE 同时写 status='dissolved' 与 member_count=0，约束按行最终态校验，故通过。
-- leave_family / remove_member 仅在 ≥2 人时递减（单人户主须走解散/转让），不会触达 0，行为不变。

alter table public.families drop constraint if exists families_member_count_check;

alter table public.families
  add constraint families_member_count_check
  check (status = 'dissolved' or member_count between 1 and 8);

-- ============================================================
-- >>> migrations/20260622120020_storage_policies.sql
-- ============================================================
-- 0020 · Storage 对象权限策略（头像 / 家庭封面）
-- ----------------------------------------------------------------------------
-- 背景：两个 public 桶已在 Studio 手动创建：
--   homebook-user-avatars   用户头像，路径 {用户id}/avatar.ext
--   homebook-family-covers  家庭封面，路径 {家庭id}/cover.ext
-- public 桶的「读」走公开 CDN 端点（/object/public/...），绕过 RLS，无需 select 策略；
-- 但「写 / 删」仍受 storage.objects 的 RLS 管控，故此处只配 insert/update/delete。
--
-- 隔离思路（与 0008 一致）：
--   ① auth.uid() 一律包 (select auth.uid())。
--   ② 一律 TO authenticated（anon 不授权写）。
--   ③ 路径第一层文件夹 = 归属 id —— (storage.foldername(name))[1]。
--   ④ 头像：第一层 = 本人 uid；封面：第一层家庭须由当前用户任户主，复用 private.is_family_owner。
--
-- 注：storage.objects 默认已启用 RLS，此处不重复 alter（需表 owner 权限）。
-- 注：所有策略先 drop if exists 再 create，便于 Studio 重复粘贴执行（幂等）。

-- ── 用户头像：只能写自己 uid 文件夹下的对象 ───────────────────────────────────
drop policy if exists "avatars_insert_own" on storage.objects;
create policy "avatars_insert_own" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'homebook-user-avatars'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "avatars_update_own" on storage.objects;
create policy "avatars_update_own" on storage.objects
  for update to authenticated
  using (
    bucket_id = 'homebook-user-avatars'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  )
  with check (
    bucket_id = 'homebook-user-avatars'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "avatars_delete_own" on storage.objects;
create policy "avatars_delete_own" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'homebook-user-avatars'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

-- ── 家庭封面：仅该家庭户主可写（第一层文件夹 = family_id）──────────────────────
drop policy if exists "covers_insert_owner" on storage.objects;
create policy "covers_insert_owner" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'homebook-family-covers'
    and private.is_family_owner(((storage.foldername(name))[1])::uuid)
  );

drop policy if exists "covers_update_owner" on storage.objects;
create policy "covers_update_owner" on storage.objects
  for update to authenticated
  using (
    bucket_id = 'homebook-family-covers'
    and private.is_family_owner(((storage.foldername(name))[1])::uuid)
  )
  with check (
    bucket_id = 'homebook-family-covers'
    and private.is_family_owner(((storage.foldername(name))[1])::uuid)
  );

drop policy if exists "covers_delete_owner" on storage.objects;
create policy "covers_delete_owner" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'homebook-family-covers'
    and private.is_family_owner(((storage.foldername(name))[1])::uuid)
  );

-- ============================================================
-- >>> migrations/20260624120021_storage_policies_flat_paths.sql
-- ============================================================
-- 0021 · Storage 写权限策略改为「桶根目录 + 文件名归属」（替换 0020 的文件夹方案）
-- ----------------------------------------------------------------------------
-- 背景：本自托管实例的 storage.prefixes 表开了 RLS，却归 supabase_storage_admin 独占、
--   postgres（含 Studio SQL Editor）无权加策略。路径一旦含子文件夹（{id}/avatar.jpg），
--   插入 storage.objects 时其 BEFORE INSERT 触发器会先向 prefixes 写目录前缀行，该步被
--   RLS 拒 → 整笔上传回滚，报 "new row violates row-level security policy"；且这步发生在
--   objects 策略被检查之前，无法用 objects 策略绕过。
-- 对策：上传改落桶根目录（{id}.jpg，见 src/adapters/storage.ts）。根对象 foldername 为空，
--   不触发 prefixes 写入，从根上规避该限制。相应地，本迁移把 objects 的归属判定从
--   「第一层文件夹」(storage.foldername(name))[1] 改为「文件名去扩展名」split_part(name,'.',1)，
--   即归属 id（uuid 不含点，故按首个 '.' 切分即得纯 id）。
-- 注：本迁移只动 storage.objects（postgres 可管），不碰 storage.prefixes，可在 Studio 直接执行。
-- 注：策略名沿用 0020，drop if exists 后 create，幂等替换旧定义（含 upsert 覆盖需要的 update）。

-- ── 用户头像：只能写文件名 = 本人 uid 的根对象 ────────────────────────────────
drop policy if exists "avatars_insert_own" on storage.objects;
create policy "avatars_insert_own" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'homebook-user-avatars'
    and split_part(name, '.', 1) = (select auth.uid())::text
  );

drop policy if exists "avatars_update_own" on storage.objects;
create policy "avatars_update_own" on storage.objects
  for update to authenticated
  using (
    bucket_id = 'homebook-user-avatars'
    and split_part(name, '.', 1) = (select auth.uid())::text
  )
  with check (
    bucket_id = 'homebook-user-avatars'
    and split_part(name, '.', 1) = (select auth.uid())::text
  );

drop policy if exists "avatars_delete_own" on storage.objects;
create policy "avatars_delete_own" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'homebook-user-avatars'
    and split_part(name, '.', 1) = (select auth.uid())::text
  );

-- ── 家庭封面：仅该家庭户主可写（文件名 = family_id）───────────────────────────
drop policy if exists "covers_insert_owner" on storage.objects;
create policy "covers_insert_owner" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'homebook-family-covers'
    and private.is_family_owner((split_part(name, '.', 1))::uuid)
  );

drop policy if exists "covers_update_owner" on storage.objects;
create policy "covers_update_owner" on storage.objects
  for update to authenticated
  using (
    bucket_id = 'homebook-family-covers'
    and private.is_family_owner((split_part(name, '.', 1))::uuid)
  )
  with check (
    bucket_id = 'homebook-family-covers'
    and private.is_family_owner((split_part(name, '.', 1))::uuid)
  );

drop policy if exists "covers_delete_owner" on storage.objects;
create policy "covers_delete_owner" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'homebook-family-covers'
    and private.is_family_owner((split_part(name, '.', 1))::uuid)
  );

-- ============================================================
-- >>> migrations/20260624120022_storage_policies_owner_based.sql
-- ============================================================
-- 0022 · Storage 读写策略：SELECT 放行 + 写按 owner 列把关
-- ----------------------------------------------------------------------------
-- 背景（实测结论）：
--   1) storage 上传走 upsert：`insert ... on conflict do update ... returning *`。
--      ON CONFLICT 要读冲突行、RETURNING 要把行读回 —— 这两步都要求 objects 上有
--      一条 SELECT 策略。只建 insert/update 的"只写"策略，upsert 会因读不到而被 RLS
--      拒，报 "new row violates row-level security policy"。这是本项目反复踩的真正坑：
--      之前唯一能成的「全开」策略，胜在它顺手建了 SELECT，而非因为它 TO public。
--   2) storage 执行时角色就是 authenticated、JWT 声明也在，但本实例的 auth.uid() 在
--      storage 上下文里取不到 sub（GUC 名不一致），故不依赖 auth.uid()；改用 storage
--      服务端盖在 objects.owner / owner_id 列上的真实 uid（客户端伪造不了）来判归属。
--
-- 设计：
--   · 读：两个 public 桶本就走公开 CDN，这里的 SELECT 策略只为放行 upsert 的读，TO public。
--   · 写：TO public（角色判定无意义，已知是 authenticated），用 owner 列做归属。
--       头像 —— 文件名(去扩展名) = owner；封面 —— owner 须为该家庭 active 户主。
--   · 不开放客户端 DELETE（App 不需要；删除走控制台 service_role）。
--   · 归属 id 取 coalesce(owner::text, owner_id)；文件名取 split_part(name,'.',1)。
--   · 零信任需求请改走 Edge Function + service_role 服务端代传，再把写策略收紧为拒绝。

-- 户主判定：显式传入用户，不依赖 auth.uid()（与 0007 的 is_family_owner 同逻辑、入参不同）
create or replace function private.is_user_family_owner(_user uuid, _family uuid)
returns boolean
language sql
security definer
stable
set search_path = ''
as $$
  select exists (
    select 1 from public.memberships m
    where m.family_id = _family
      and m.user_id = _user
      and m.role = 'owner'
      and m.status = 'active'
  );
$$;
grant execute on function private.is_user_family_owner(uuid, uuid) to public;

-- ── 清理：0020/0021 的旧策略 + 排查期手动建的临时策略（幂等，drop if exists） ──
do $$
declare r record;
begin
  for r in
    select policyname from pg_policies
    where schemaname = 'storage' and tablename = 'objects'
      and ( policyname in (
              'avatars_select','avatars_insert_own','avatars_update_own','avatars_delete_own',
              'covers_select','covers_insert_owner','covers_update_owner','covers_delete_owner',
              'avatars_insert_anon_TEST'
            )
            or policyname like 'full-access-policy%' )   -- UI 建的全开临时策略（带哈希后缀）
  loop
    execute format('drop policy %I on storage.objects', r.policyname);
  end loop;
end $$;

-- ── 用户头像 ─────────────────────────────────────────────────────────────────
-- SELECT：放行 upsert 的读（桶本就公开），TO public
create policy "avatars_select" on storage.objects
  for select to public
  using (bucket_id = 'homebook-user-avatars');

-- INSERT/UPDATE：文件名必须等于上传者本人（owner）
create policy "avatars_insert_own" on storage.objects
  for insert to public
  with check (
    bucket_id = 'homebook-user-avatars'
    and split_part(name, '.', 1) = coalesce(owner::text, owner_id)
  );

create policy "avatars_update_own" on storage.objects
  for update to public
  using (
    bucket_id = 'homebook-user-avatars'
    and split_part(name, '.', 1) = coalesce(owner::text, owner_id)
  )
  with check (
    bucket_id = 'homebook-user-avatars'
    and split_part(name, '.', 1) = coalesce(owner::text, owner_id)
  );

-- ── 家庭封面 ─────────────────────────────────────────────────────────────────
create policy "covers_select" on storage.objects
  for select to public
  using (bucket_id = 'homebook-family-covers');

-- 写：上传者须为该家庭的 active 户主
create policy "covers_insert_owner" on storage.objects
  for insert to public
  with check (
    bucket_id = 'homebook-family-covers'
    and private.is_user_family_owner(
          coalesce(owner::text, owner_id)::uuid,
          (split_part(name, '.', 1))::uuid)
  );

create policy "covers_update_owner" on storage.objects
  for update to public
  using (
    bucket_id = 'homebook-family-covers'
    and private.is_user_family_owner(
          coalesce(owner::text, owner_id)::uuid,
          (split_part(name, '.', 1))::uuid)
  )
  with check (
    bucket_id = 'homebook-family-covers'
    and private.is_user_family_owner(
          coalesce(owner::text, owner_id)::uuid,
          (split_part(name, '.', 1))::uuid)
  );

-- ============================================================
-- >>> migrations/20260627120023_transaction_last_editor.sql
-- ============================================================
-- 记录每笔流水的「最后修改者」，用于首页流水第二行展示修改者头像（仅当被他人修改时）。
-- 数据库端口被防火墙拦截，请在 Supabase Studio → SQL Editor 执行本文件（不要走 psql/CLI）。

alter table public.transactions
  add column if not exists last_editor_user_id uuid references public.profiles(id) on delete set null;

comment on column public.transactions.last_editor_user_id is
  '最后一次 UPDATE 的操作者（auth.uid()）；NULL 表示自创建后未被编辑。';

-- 每次 UPDATE 自动把修改者盖章为当前登录用户（含软删除，但软删行已被列表过滤，无影响）。
create or replace function public.set_transaction_last_editor()
returns trigger
language plpgsql
as $$
begin
  new.last_editor_user_id := auth.uid();
  return new;
end;
$$;

drop trigger if exists trg_transactions_last_editor on public.transactions;
create trigger trg_transactions_last_editor
  before update on public.transactions
  for each row
  execute function public.set_transaction_last_editor();

-- ============================================================
-- >>> migrations/20260703120024_delete_account_rpc.sql
-- ============================================================
-- 0024 · delete_account RPC —— 账号注销（软注销 / 匿名化墓碑 + 断开登录身份）
-- ----------------------------------------------------------------------------
-- 数据库端口被防火墙拦截，请在 Supabase Studio → SQL Editor 执行本文件（不要走 psql/CLI）。
--
-- 语义（产品定稿）：注销后
--   · 家庭流水等共享数据「保留」，原家庭成员仍可见（transactions RLS 按家庭成员判定，与记录人无关）；
--   · 注销者从成员名单「消失」（membership → left）；
--   · 登录身份「永久删除」：手机号/邮箱/密码清空、第三方身份与会话删除、账号封禁 → 无法再登录。
--
-- 为什么不能硬删 auth.users：profiles.id → auth.users ON DELETE CASCADE，而
-- transactions.recorder_user_id → profiles(id) 为 NO ACTION，只要记过账，级联删 profiles 会被
-- 流水外键挡住、整个删除失败。故 profiles 行「永久保留为匿名墓碑」，承载流水外键与展示回退。

-- ── delete_account：本人注销自己的账号 ───────────────────────────────────────
-- SECURITY DEFINER（postgres 属主）：绕过 RLS 完成多表事务，并可直接操作 auth.*。
create or replace function public.delete_account()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid   uuid := (select auth.uid());
  v_mem   public.memberships;
  v_multi boolean;
begin
  if v_uid is null then
    raise exception '未认证' using errcode = '28000';
  end if;

  -- 当前 active 成员关系（单人无家庭时可能没有）
  select * into v_mem from public.memberships
    where user_id = v_uid and status = 'active';

  if found then
    if v_mem.role = 'owner' then
      select count(*) > 1 into v_multi from public.memberships
        where family_id = v_mem.family_id and status = 'active';
      if v_multi then
        -- 多人家庭户主不能直接注销：沿用生命周期红线，先转让或解散
        raise exception '你是家庭户主，请先转让户主或解散家庭后再注销'
          using errcode = '42501';
      end if;
      -- 单人家庭户主：顺带解散家庭（作废邀请码 + 标记 dissolved），无第二人会看这些数据
      update public.invitations set status = 'revoked'
        where family_id = v_mem.family_id and status = 'valid';
      update public.families set status = 'dissolved', member_count = 0
        where id = v_mem.family_id;
    else
      -- 多人家庭普通成员：退出即可，流水留在家庭供其他成员查看
      update public.families set member_count = greatest(member_count - 1, 0)
        where id = v_mem.family_id;
    end if;

    update public.memberships set status = 'left', left_at = now()
      where id = v_mem.id;
  end if;

  -- 匿名化 profile 墓碑：保留行（供流水 recorder_user_id 外键与展示回退），清空 PII
  update public.profiles
     set nickname          = '已注销用户',
         avatar_url        = null,
         current_family_id = null,
         status            = 'deactivated',
         updated_at        = now()
   where id = v_uid;

  -- 断开登录身份（definer=postgres 身份直接操作 auth.*）
  delete from auth.identities where user_id = v_uid;   -- 解绑 Apple 等第三方
  delete from auth.sessions   where user_id = v_uid;   -- refresh_tokens 级联，现有登录立即失效
  -- 清空凭据 + 封禁：手机号/邮箱释放可再注册；即使某版本无 banned_until，清空凭据+删身份亦无从登录
  update auth.users
     set phone              = null,
         phone_confirmed_at = null,
         email              = null,
         email_confirmed_at = null,
         encrypted_password = null,
         banned_until       = 'infinity',
         updated_at         = now()
   where id = v_uid;
end;
$$;

-- 收紧 EXECUTE 授权：撤销 PUBLIC，仅授予 authenticated
revoke execute on function public.delete_account() from public;
grant  execute on function public.delete_account() to authenticated;

-- ── 墓碑 profile 可见性 ───────────────────────────────────────────────────────
-- 注销后 membership 变 left，private.shares_family 对旧家人返回 false，原 profiles_select
-- 便读不到墓碑行 → 首页流水记录人一栏会走空。墓碑已完全匿名（nickname='已注销用户'、无头像、
-- 无 PII），故额外放开：任何登录用户可读 status='deactivated' 的 profile，保证流水展示完整。
drop policy if exists "profiles_select_deactivated" on public.profiles;
create policy "profiles_select_deactivated" on public.profiles
  for select to authenticated
  using (status = 'deactivated');

-- ============================================================
-- >>> migrations/20260704120025_feedback.sql
-- ============================================================
-- 0025 · 意见反馈：feedback 表 + submit_feedback RPC + 反馈图片桶存储策略（PRD §18.3.7 / DATAMODEL §5.5）
-- ----------------------------------------------------------------------------
-- 数据库端口被防火墙拦截，请在 Supabase Studio → SQL Editor 执行本文件（不要走 psql/CLI）。
--
-- 语义（产品定稿）：MVP 单向提交——客户端只经 submit_feedback RPC 写入，不读回历史；
-- 运营侧经控制台 service_role 查看跟进。反馈始终关联提交者 user_id（服务端 auth.uid() 落定，
-- 客户端伪造不了）；contact_ok 仅表达「可否被账号回访」，不影响身份关联。

-- ── FEEDBACK（意见反馈）──────────────────────────────────────────────────────
create table public.feedback (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles(id) on delete cascade,
  family_id   uuid references public.families(id) on delete set null,   -- 提交时家庭快照，可空
  type        text not null check (type in ('feature','bug','suggestion','other')),
  content     text not null check (char_length(btrim(content)) between 5 and 200),
  image_paths text[] not null default '{}'
                check (coalesce(array_length(image_paths, 1), 0) <= 5),  -- 反馈图片桶内对象路径，≤ 5
  contact_ok  boolean not null default true,
  device      jsonb not null default '{}',                              -- app_version/build/platform/os_version/device_model/brand/timezone
  status      text not null default 'open'
                check (status in ('open','in_progress','resolved','closed')),  -- 运营侧流转态，MVP 客户端不展示
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- 防刷频率查询 + 运营侧按时间浏览
create index feedback_user_created_idx on public.feedback (user_id, created_at desc);
create index feedback_status_created_idx on public.feedback (status, created_at desc);

create trigger set_updated_at before update on public.feedback
  for each row execute function public.set_updated_at();

-- RLS 开启但「不建任何客户端策略」：写入只走下面的 SECURITY DEFINER RPC（属主 postgres 绕过 RLS），
-- 读取只走 service_role（控制台）。故 authenticated 直接 select/insert 一律被拒。
alter table public.feedback enable row level security;

-- ── submit_feedback：本人提交一条反馈（服务端集中校验 + 防刷）───────────────────
-- SECURITY DEFINER（postgres 属主）：绕过 RLS 落库，并从 auth.uid() 取真实提交者与当前家庭。
create or replace function public.submit_feedback(
  p_type        text,
  p_content     text,
  p_image_paths text[]  default '{}',
  p_contact_ok  boolean default true,
  p_device      jsonb   default '{}'
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid     uuid := (select auth.uid());
  v_content text := btrim(coalesce(p_content, ''));
  v_family  uuid;
  v_recent  int;
  v_id      uuid;
begin
  if v_uid is null then
    raise exception '未认证' using errcode = '28000';
  end if;

  -- 字段校验（与表 CHECK 双保险，且给出可读报错）
  if p_type is null or p_type not in ('feature','bug','suggestion','other') then
    raise exception '反馈类型不合法' using errcode = '22023';
  end if;
  if char_length(v_content) < 5 or char_length(v_content) > 200 then
    raise exception '问题描述需 5–200 字' using errcode = '22023';
  end if;
  if coalesce(array_length(p_image_paths, 1), 0) > 5 then
    raise exception '最多上传 5 张图片' using errcode = '22023';
  end if;

  -- 防刷：相邻两条最短间隔 30s
  if exists (
    select 1 from public.feedback
    where user_id = v_uid and created_at > now() - interval '30 seconds'
  ) then
    raise exception '提交过于频繁，请稍后再试' using errcode = '429';
  end if;
  -- 防刷：每人每日 ≤ 20 条
  select count(*) into v_recent from public.feedback
    where user_id = v_uid and created_at > now() - interval '1 day';
  if v_recent >= 20 then
    raise exception '今日反馈已达上限' using errcode = '429';
  end if;

  -- 当前家庭快照（单人无家庭时为 null）
  select current_family_id into v_family from public.profiles where id = v_uid;

  insert into public.feedback (user_id, family_id, type, content, image_paths, contact_ok, device)
  values (v_uid, v_family, p_type, v_content, coalesce(p_image_paths, '{}'), coalesce(p_contact_ok, true), coalesce(p_device, '{}'))
  returning id into v_id;

  return v_id;
end;
$$;

revoke execute on function public.submit_feedback(text, text, text[], boolean, jsonb) from public;
grant  execute on function public.submit_feedback(text, text, text[], boolean, jsonb) to authenticated;

-- ── 反馈图片桶：homebook-feedback-images（public，与 0022 头像/封面同策略范式）──────
-- 建桶（幂等）。设为 public：本实例 storage 上下文取不到 auth.uid()，做不了「仅本人可读」的
-- 私有 RLS（见 0022）；MVP 用「公开桶 + 不可猜随机路径」，URL 公开但不可枚举。真·私有（仅
-- service_role 可读）需后续走 Edge Function 服务端代传，届时把本桶改私有并收紧写策略。
insert into storage.buckets (id, name, public)
values ('homebook-feedback-images', 'homebook-feedback-images', true)
on conflict (id) do nothing;

-- 清理可能的旧策略（幂等）
do $$
declare r record;
begin
  for r in
    select policyname from pg_policies
    where schemaname = 'storage' and tablename = 'objects'
      and policyname in ('feedback_images_select','feedback_images_insert_own')
  loop
    execute format('drop policy %I on storage.objects', r.policyname);
  end loop;
end $$;

-- SELECT：放行上传时的 RETURNING 读（桶本就公开），TO public
create policy "feedback_images_select" on storage.objects
  for select to public
  using (bucket_id = 'homebook-feedback-images');

-- INSERT：文件名须以「上传者本人 uid + 下划线」开头（路径 {userId}_{uuid}.jpg，根目录避开 prefixes RLS）
create policy "feedback_images_insert_own" on storage.objects
  for insert to public
  with check (
    bucket_id = 'homebook-feedback-images'
    and starts_with(name, coalesce(owner::text, owner_id) || '_')
  );

-- ============================================================
-- >>> migrations/20260704120026_notification_preferences.sql
-- ============================================================
-- 0026 · 通知偏好：notification_preferences 表（每用户一行、六列布尔） + 本人 RLS（PRD §18.3.3 / DATAMODEL §5.6）
-- ----------------------------------------------------------------------------
-- 数据库端口被防火墙拦截，请在 Supabase Studio → SQL Editor 执行本文件（不要走 psql/CLI）。
--
-- 语义（产品定稿）：通知设置页的六类分类开关持久化。客户端直读 + upsert（onConflict = user_id），
-- RLS 仅本人可读写；行不存在（老用户 / 从未改过）→ 客户端回落「全开」默认。本表只落用户
-- 「愿不愿收该类系统推送」的意愿——App 内通知中心（流程 13）不受影响、始终可见；系统推送
-- （expo-notifications + APNs）落地后由投递侧读取本表决定是否推送对应分类。

-- ── NOTIFICATION_PREFERENCES（通知偏好）────────────────────────────────────────
create table public.notification_preferences (
  user_id           uuid primary key references public.profiles(id) on delete cascade,
  family_activity   boolean not null default true,   -- 家庭动态（被移出 / 户主变更等，见流程 13 §15）
  budget_alert      boolean not null default true,   -- 预算超支预警
  savings_progress  boolean not null default true,   -- 储蓄目标进展
  monthly_summary   boolean not null default true,   -- 月度总结提醒
  member_change     boolean not null default true,   -- 成员与邀请变动
  account_security  boolean not null default true,   -- 账号安全
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

create trigger set_updated_at before update on public.notification_preferences
  for each row execute function public.set_updated_at();

-- 表权限：0008 的「grant ... on all tables」只覆盖当时已存在的表，本表建于其后，故此处显式补授
-- （GRANT 负责「能否访问该表」，RLS 负责「哪些行」）。无 delete：行随账号级联清理，不给客户端删权。
grant select, insert, update on public.notification_preferences to authenticated;

-- ── RLS：仅本人可读写（select / insert / update；无 delete，随账号级联清理）──────────
alter table public.notification_preferences enable row level security;

create policy "notification_prefs_select_self" on public.notification_preferences
  for select to authenticated
  using (user_id = (select auth.uid()));

create policy "notification_prefs_insert_self" on public.notification_preferences
  for insert to authenticated
  with check (user_id = (select auth.uid()));

create policy "notification_prefs_update_self" on public.notification_preferences
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- ============================================================
-- >>> migrations/20260704120027_device_tokens.sql
-- ============================================================
-- 0027 · 推送设备令牌：device_tokens 表 + register/unregister RPC（PRD §18.3.3 层级二 / DATAMODEL §5.7）
-- ----------------------------------------------------------------------------
-- 数据库端口被防火墙拦截，请在 Supabase Studio → SQL Editor 执行本文件（不要走 psql/CLI）。
--
-- 语义（产品定稿）：每台设备一行（token 主键）的推送令牌，供投递侧按 notification_preferences
-- 决定后向该用户的设备发系统推送。写（注册/注销）只走下面两个 SECURITY DEFINER RPC——避免
-- 「同设备换登录用户时认领他人 token 行」触发 RLS 死角（USING 用旧行 user_id 判定会挡住新用户）。
-- 客户端登录注册、登出/注销注销；投递侧以 service_role 读。令牌获取（getExpoPushTokenAsync / APNs）
-- 依赖付费 Apple Developer，故本表 + RPC 先建、客户端 PUSH_DELIVERY_ENABLED 开关灰度（默认关）。

-- ── DEVICE_TOKENS（推送设备令牌）──────────────────────────────────────────────
create table public.device_tokens (
  token       text primary key,                                              -- Expo push token 或 APNs device token（设备唯一）
  user_id     uuid not null references public.profiles(id) on delete cascade,-- 当前登录者（注销随账号级联）
  platform    text not null check (platform in ('ios','android')),
  provider    text not null default 'expo' check (provider in ('expo','apns')),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index device_tokens_user_idx on public.device_tokens (user_id);

create trigger set_updated_at before update on public.device_tokens
  for each row execute function public.set_updated_at();

-- 表权限：本表建于 0008「grant ... on all tables」之后不被覆盖，仅显式补 SELECT（读策略要用）；
-- 写不授客户端权（走下面 SECURITY DEFINER RPC，以属主 postgres 身份落库）。
grant select on public.device_tokens to authenticated;

-- ── RLS：仅本人可读（便于客户端自查）；写只走 RPC，投递读走 service_role ──────────
alter table public.device_tokens enable row level security;

create policy "device_tokens_select_self" on public.device_tokens
  for select to authenticated
  using (user_id = (select auth.uid()));

-- ── register_device_token：注册/更新本设备令牌（同设备换用户时改挂当前登录者）────────
create or replace function public.register_device_token(
  p_token    text,
  p_platform text,
  p_provider text default 'expo'
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    raise exception '未认证' using errcode = '28000';
  end if;
  if p_token is null or btrim(p_token) = '' then
    raise exception 'token 不能为空' using errcode = '22023';
  end if;
  if p_platform not in ('ios','android') then
    raise exception 'platform 不合法' using errcode = '22023';
  end if;
  if coalesce(p_provider, 'expo') not in ('expo','apns') then
    raise exception 'provider 不合法' using errcode = '22023';
  end if;

  insert into public.device_tokens (token, user_id, platform, provider)
  values (btrim(p_token), v_uid, p_platform, coalesce(p_provider, 'expo'))
  on conflict (token) do update
    set user_id    = excluded.user_id,      -- 同设备换登录用户 → 改挂新用户
        platform   = excluded.platform,
        provider   = excluded.provider,
        updated_at = now();
end;
$$;

revoke execute on function public.register_device_token(text, text, text) from public;
grant  execute on function public.register_device_token(text, text, text) to authenticated;

-- ── unregister_device_token：登出/注销时注销本设备令牌（仅注销本人挂着的行）───────────
create or replace function public.unregister_device_token(p_token text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    raise exception '未认证' using errcode = '28000';
  end if;
  delete from public.device_tokens
    where token = btrim(coalesce(p_token, '')) and user_id = v_uid;
end;
$$;

revoke execute on function public.unregister_device_token(text) from public;
grant  execute on function public.unregister_device_token(text) to authenticated;

-- ============================================================
-- >>> migrations/20260705120028_accounting_preferences.sql
-- ============================================================
-- 0028 · 记账偏好：accounting_preferences 表（每用户一行） + 本人 RLS（PRD §18.3.1 / DATAMODEL §5.8）
-- ----------------------------------------------------------------------------
-- 数据库端口被防火墙拦截，请在 Supabase Studio → SQL Editor 执行本文件（不要走 psql/CLI）。
--
-- 语义（产品定稿）：「我的 → 记账设置」的个人级偏好持久化。客户端直读 + 整行 upsert
-- （onConflict = user_id），RLS 仅本人可读写；行不存在（老用户 / 从未改过）→ 客户端回落默认。
-- 仅影响本人视角（默认记账类型、记一笔后行为、金额隐私、报表卡片显隐 / 排序），不涉及全家共享数据。

-- ── ACCOUNTING_PREFERENCES（记账偏好）──────────────────────────────────────────
create table public.accounting_preferences (
  user_id               uuid primary key references public.profiles(id) on delete cascade,
  default_txn_type      text not null default 'expense'
                          check (default_txn_type in ('expense','income')),  -- 打开记账面板默认选中
  after_record_behavior text not null default 'close'
                          check (after_record_behavior in ('close','continue')),  -- 保存即关 / 继续记下一笔
  amount_privacy        boolean not null default false,   -- 开启后首页 / 报表金额显示 ****（防窥屏）
  report_card_order     text[]  not null default '{}',    -- 报表卡片用户排序（卡 id 序；空 = 用默认序）
  report_card_hidden    text[]  not null default '{}',    -- 报表隐藏卡片 id 集合（概览恒不入此列，见客户端 report-cards 注册表）
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now()
);

create trigger set_updated_at before update on public.accounting_preferences
  for each row execute function public.set_updated_at();

-- 表权限：0008 的「grant ... on all tables」只覆盖当时已存在的表，本表建于其后，故此处显式补授
-- （GRANT 负责「能否访问该表」，RLS 负责「哪些行」）。无 delete：行随账号级联清理，不给客户端删权。
grant select, insert, update on public.accounting_preferences to authenticated;

-- ── RLS：仅本人可读写（select / insert / update；无 delete，随账号级联清理）──────────
alter table public.accounting_preferences enable row level security;

create policy "accounting_prefs_select_self" on public.accounting_preferences
  for select to authenticated
  using (user_id = (select auth.uid()));

create policy "accounting_prefs_insert_self" on public.accounting_preferences
  for insert to authenticated
  with check (user_id = (select auth.uid()));

create policy "accounting_prefs_update_self" on public.accounting_preferences
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- ============================================================
-- >>> migrations/20260705120029_recurring_transactions.sql
-- ============================================================
-- 0029 · 定时收支：recurring_transactions（家庭共享规则）+ recurring_runs（幂等台账）
--        + generate_due_recurring_transactions() 补记 RPC（PRD §18 自定义能力 / DATAMODEL §5.9）
-- ----------------------------------------------------------------------------
-- 数据库端口被防火墙拦截，请在 Supabase Studio → SQL Editor 执行本文件（不要走 psql/CLI）。
--
-- 语义（产品定稿）：用户在「记账设置 → 定时收支」维护「每月 N 号自动记一笔」的规则（如工资、订阅）。
-- 规则家庭共享（口径同流水账本，RLS 复用 private.is_family_member）；生成的流水记入家庭账本，
-- 记账人 = 规则创建者（recorder_user_id）。自动记录采用「客户端触发、服务端幂等生成」：客户端在
-- App 前台调 generate_due_recurring_transactions() 补记缺失的到期流水，recurring_runs 上的
-- unique(rule_id, period_key) 保证多设备 / 多成员并发下同一期只生成一条。

-- ── RECURRING_TRANSACTIONS（定时收支规则）────────────────────────────────────
create table public.recurring_transactions (
  id               uuid primary key default gen_random_uuid(),
  family_id        uuid not null references public.families(id) on delete cascade,
  type             text not null check (type in ('expense','income')),
  amount           bigint not null check (amount > 0),                 -- 单位：分
  category_id      uuid not null references public.categories(id),
  note             text,
  recorder_user_id uuid not null references public.profiles(id),       -- 生成流水的记账人 = 规则创建者
  created_by       uuid not null references public.profiles(id),
  day_of_month     int  not null check (day_of_month between 1 and 28), -- 限 1–28，规避小月 29–31 不存在的边界
  frequency        text not null default 'monthly' check (frequency in ('monthly')), -- 预留列，MVP 仅按月
  start_date       date not null,                                      -- 首个生效月（含）
  end_date         date,                                               -- 可选结束（含）；null = 长期有效
  enabled          boolean not null default true,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

create index recurring_transactions_family_idx
  on public.recurring_transactions (family_id) where enabled;

create trigger set_updated_at before update on public.recurring_transactions
  for each row execute function public.set_updated_at();

-- ── RECURRING_RUNS（幂等台账：每规则每期至多一行）─────────────────────────────
-- 客户端一般不直接写本表——由 generate_due_recurring_transactions() 在服务端写。
-- transaction_id 可空：补记时「先占位 run（抢 unique）成功者才建流水并回填」，避免并发重复建流水。
create table public.recurring_runs (
  id             uuid primary key default gen_random_uuid(),
  rule_id        uuid not null references public.recurring_transactions(id) on delete cascade,
  period_key     text not null,                                        -- 期键，如 '2026-07'
  transaction_id uuid references public.transactions(id),
  created_at     timestamptz not null default now(),
  unique (rule_id, period_key)                                         -- 幂等的关键
);

create index recurring_runs_rule_idx on public.recurring_runs (rule_id);

-- 表权限：本表建于 0008「grant on all tables」之后，显式补授。
-- recurring_transactions 客户端全 CRUD（无物理 delete 限制——规则可真删）；recurring_runs 仅读。
grant select, insert, update, delete on public.recurring_transactions to authenticated;
grant select on public.recurring_runs to authenticated;

-- ── RLS ───────────────────────────────────────────────────────────────────────
alter table public.recurring_transactions enable row level security;
alter table public.recurring_runs        enable row level security;

-- 规则：家庭成员可增删改查本家庭规则（复用 transactions 同款 private.is_family_member）。
create policy "recurring_txn_select_member" on public.recurring_transactions
  for select to authenticated
  using (private.is_family_member(family_id));

create policy "recurring_txn_insert_member" on public.recurring_transactions
  for insert to authenticated
  with check (private.is_family_member(family_id) and created_by = (select auth.uid()));

create policy "recurring_txn_update_member" on public.recurring_transactions
  for update to authenticated
  using (private.is_family_member(family_id))
  with check (private.is_family_member(family_id));

create policy "recurring_txn_delete_member" on public.recurring_transactions
  for delete to authenticated
  using (private.is_family_member(family_id));

-- 台账：经所属规则的家庭归属做只读（写入仅经 RPC，SECURITY DEFINER 绕过 RLS）。
create policy "recurring_runs_select_member" on public.recurring_runs
  for select to authenticated
  using (exists (
    select 1 from public.recurring_transactions r
    where r.id = recurring_runs.rule_id and private.is_family_member(r.family_id)
  ));

-- ── RPC：补记调用者当前家庭到期的定时收支（幂等、原子）────────────────────────
-- SECURITY DEFINER：绕过 transactions_insert 的「recorder_user_id = auth.uid()」限制，
-- 以规则创建者身份代记。返回本次新生成的流水条数。
create or replace function public.generate_due_recurring_transactions()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid    uuid := (select auth.uid());
  v_fid    uuid;
  v_tz     text;
  v_rule   public.recurring_transactions;
  v_month  date;
  v_sched  date;
  v_period text;
  v_run_id uuid;
  v_txn_id uuid;
  v_count  int := 0;
begin
  if v_uid is null then
    raise exception '未认证' using errcode = '28000';
  end if;

  select current_family_id into v_fid from public.profiles where id = v_uid;
  if v_fid is null then
    return 0;
  end if;
  select timezone into v_tz from public.families where id = v_fid;

  for v_rule in
    select * from public.recurring_transactions
    where family_id = v_fid and enabled
  loop
    v_month := date_trunc('month', v_rule.start_date)::date;
    while v_month <= current_date loop
      v_sched := make_date(
        extract(year  from v_month)::int,
        extract(month from v_month)::int,
        v_rule.day_of_month
      );
      if v_sched >= v_rule.start_date
         and v_sched <= current_date
         and (v_rule.end_date is null or v_sched <= v_rule.end_date)
      then
        v_period := to_char(v_month, 'YYYY-MM');
        -- 先抢占 run（unique 为闸）：抢到者才建流水并回填，避免并发重复建。
        insert into public.recurring_runs (rule_id, period_key)
          values (v_rule.id, v_period)
          on conflict (rule_id, period_key) do nothing
          returning id into v_run_id;
        if v_run_id is not null then
          insert into public.transactions
            (family_id, type, amount, category_id, note, occurred_at, recorder_user_id, source)
          values (
            v_rule.family_id, v_rule.type, v_rule.amount, v_rule.category_id, v_rule.note,
            make_timestamptz(
              extract(year  from v_sched)::int,
              extract(month from v_sched)::int,
              v_rule.day_of_month, 12, 0, 0,
              coalesce(v_tz, 'Asia/Shanghai')
            ),
            v_rule.recorder_user_id, 'normal'
          )
          returning id into v_txn_id;
          update public.recurring_runs set transaction_id = v_txn_id where id = v_run_id;
          v_count := v_count + 1;
        end if;
        v_run_id := null;
      end if;
      v_month := (v_month + interval '1 month')::date;
    end loop;
  end loop;

  return v_count;
end;
$$;

-- PG 默认把 EXECUTE 授予 PUBLIC，收紧后仅授 authenticated（同 0009 约定）。
revoke execute on function public.generate_due_recurring_transactions() from public;
grant execute on function public.generate_due_recurring_transactions() to authenticated;

-- ============================================================
-- >>> migrations/20260705120030_accounting_prefs_summary_entry.sql
-- ============================================================
-- 0030 · 记账偏好补列：首页月度总结横幅入口开关（PRD §18.3.1 / DATAMODEL §5.8）
-- ----------------------------------------------------------------------------
-- 数据库端口被防火墙拦截，请在 Supabase Studio → SQL Editor 执行本文件（不要走 psql/CLI）。
--
-- 0028 的 accounting_preferences 已应用，故此处以 ALTER 增列（幂等 if not exists）。
-- 语义：控制首页 Hero 卡下方「上月总结来啦」月度总结入口横幅的显隐；默认开（保持既有行为）。

alter table public.accounting_preferences
  add column if not exists show_monthly_summary_entry boolean not null default true;

-- ============================================================
-- >>> migrations/20260707120028_notification_pushed_at.sql
-- ============================================================
-- 0028 · 通知推送投递支持：notifications 加 pushed_at（供 push-fc 定时轮询标记已推）（PRD §18.3.3 层级二 / 流程 13 §15）
-- ----------------------------------------------------------------------------
-- 数据库端口被防火墙拦截，请在 Supabase Studio → SQL Editor 执行本文件（不要走 psql/CLI）。
--
-- 语义（产品定稿）：push-fc（阿里云 FC 定时轮询，见 services/push-fc/）每 ~1min 拉取
-- channel='in_app' 且 pushed_at is null 的通知，按 notification_preferences 决定后经 Expo Push
-- 发出，随即把这些行标记 pushed_at（含被偏好跳过 / 无令牌的，避免反复处理）。
-- 现有历史通知一次性回填为已推——只推本迁移之后新产生的通知，防首次轮询把旧通知全推一遍。

alter table public.notifications add column if not exists pushed_at timestamptz;

-- 回填：现有行视为已推（pushed_at 刚加为 null，这里全部落定为 now()）
update public.notifications set pushed_at = now() where pushed_at is null;

-- 轮询查询用的部分索引（只索引「待推的 in_app 行」，回填后集合很小、写入开销可忽略）
create index if not exists notifications_push_pending_idx
  on public.notifications (created_at)
  where pushed_at is null and channel = 'in_app';

-- ============================================================
-- >>> migrations/20260722120031_family_avatar_url.sql
-- ============================================================
-- 0031 · 家庭头像与封面分离
--
-- 背景：families.cover_url 一直被当「家庭头像」（方块小图）在用，但按 PRD §3.5
-- 「封面」应是家庭页 hero 背景 + 加入家庭预览卡的大图，两个概念被混用了。
--
-- 方案：cover_url 归位为「家庭封面」（大图）；新增 avatar_url 存「家庭头像」。
-- 存量数据：现有 cover_url 里的图是按头像上传的（方形裁 512），整体搬到 avatar_url，
-- cover_url 清空（封面从未真正存在过，回落品牌蓝渐变 / 预览卡兜底底色）。
--
-- Storage 不需要新策略：0022 的写策略用 split_part(name,'.',1)::uuid 取家庭 id，
-- 新封面路径约定为 {familyId}.cover.jpg —— 首段仍是家庭 id，天然通过校验；
-- 头像沿用旧路径 {familyId}.jpg（存量公开 URL 不失效）。

alter table public.families add column if not exists avatar_url text;

comment on column public.families.avatar_url is '家庭头像（方块小图）公开 URL；封面大图见 cover_url';
comment on column public.families.cover_url is '家庭封面（hero 背景 / 加入预览卡大图）公开 URL；头像见 avatar_url';

-- 存量迁移：把「其实是头像」的 cover_url 搬到 avatar_url，cover_url 清空
update public.families
   set avatar_url = cover_url,
       cover_url  = null
 where cover_url is not null
   and avatar_url is null;

-- ============================================================
-- >>> migrations/20260723120032_family_member_limit_5.sql
-- ============================================================
-- 0032 · 家庭成员上限调整为 5 人
--
-- 与产品限制同步：家庭成员最多 5 人（含户主）。本迁移重写数据库兜底触发器、
-- 邀请/加入 RPC 和加入预览 RPC，避免前端显示 5 但服务端仍允许到 8。

alter table public.families drop constraint if exists families_member_count_check;
alter table public.families
  add constraint families_member_count_check
  check (status = 'dissolved' or member_count between 1 and 5) not valid;

create or replace function public.enforce_member_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count int;
begin
  if new.status = 'active' then
    select count(*) into v_count
      from public.memberships
     where family_id = new.family_id
       and status = 'active'
       and (tg_op = 'INSERT' or id <> new.id);

    if v_count >= 5 then
      raise exception '家庭成员已达上限（5 人）';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists memberships_member_limit on public.memberships;
create trigger memberships_member_limit
  before insert or update of family_id, status on public.memberships
  for each row execute function public.enforce_member_limit();

create or replace function public.join_family_by_code(p_code text)
returns public.families
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid    uuid := (select auth.uid());
  v_inv    public.invitations;
  v_family public.families;
  v_count  int;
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
grant  execute on function public.join_family_by_code(text) to authenticated;

create or replace function public.create_invitation(p_force_new boolean default false)
returns public.invitations
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid      uuid := (select auth.uid());
  v_family   uuid;
  v_alpha    text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_code     text;
  v_inv      public.invitations;
  v_attempts int := 0;
  i          int;
begin
  if v_uid is null then
    raise exception '未认证' using errcode = '28000';
  end if;

  select family_id into v_family from public.memberships
    where user_id = v_uid and role = 'owner' and status = 'active';
  if v_family is null then
    raise exception '仅户主可生成邀请码' using errcode = '42501';
  end if;

  if (select member_count from public.families where id = v_family) >= 5 then
    raise exception '家庭成员已达上限（5 人），需先移除成员';
  end if;

  if not p_force_new then
    select * into v_inv from public.invitations
      where family_id = v_family and status = 'valid' and expires_at > now()
      order by expires_at desc limit 1;
    if found then
      return v_inv;
    end if;
  end if;

  update public.invitations set status = 'revoked'
    where family_id = v_family and status = 'valid';

  loop
    v_attempts := v_attempts + 1;
    v_code := '';
    for i in 1..6 loop
      v_code := v_code || substr(v_alpha, 1 + floor(random() * length(v_alpha))::int, 1);
    end loop;
    begin
      insert into public.invitations (family_id, code, expires_at, status)
        values (v_family, v_code, now() + interval '24 hours', 'valid')
        returning * into v_inv;
      return v_inv;
    exception when unique_violation then
      if v_attempts >= 8 then raise; end if;
    end;
  end loop;
end;
$$;

revoke execute on function public.create_invitation(boolean) from public;
grant execute on function public.create_invitation(boolean) to authenticated;

create or replace function public.preview_family_by_code(p_code text)
returns jsonb
language plpgsql
security definer
stable
set search_path = ''
as $$
declare
  v_uid          uuid := (select auth.uid());
  v_inv          public.invitations;
  v_family       public.families;
  v_owner        public.profiles;
  v_member_count int;
  v_avatars      jsonb;
  v_cur_family   uuid;
  v_cur_role     text;
  v_cur_count    int;
  v_has_tx       boolean;
  v_impact       text;
begin
  if v_uid is null then
    raise exception '未认证' using errcode = '28000';
  end if;

  select * into v_inv from public.invitations where code = upper(trim(p_code));
  if not found or v_inv.status = 'revoked' then
    return jsonb_build_object('status', 'invalid');
  end if;
  if v_inv.status = 'expired' or v_inv.expires_at < now() then
    return jsonb_build_object('status', 'expired');
  end if;

  select * into v_family from public.families where id = v_inv.family_id;
  if not found or v_family.status <> 'active' then
    return jsonb_build_object('status', 'invalid');
  end if;
  select * into v_owner from public.profiles where id = v_family.owner_user_id;

  if exists (
    select 1 from public.memberships
    where family_id = v_family.id and user_id = v_uid and status = 'active'
  ) then
    return jsonb_build_object(
      'status', 'already_member',
      'family', jsonb_build_object('id', v_family.id, 'name', v_family.name)
    );
  end if;

  select count(*) into v_member_count from public.memberships
    where family_id = v_family.id and status = 'active';
  if v_member_count >= 5 then
    return jsonb_build_object('status', 'full');
  end if;

  select coalesce(jsonb_agg(a.avatar_url), '[]'::jsonb) into v_avatars
  from (
    select p.avatar_url
    from public.memberships m
    join public.profiles p on p.id = m.user_id
    where m.family_id = v_family.id and m.status = 'active'
    order by m.joined_at
    limit 5
  ) a;

  select current_family_id into v_cur_family from public.profiles where id = v_uid;
  if v_cur_family is null then
    v_impact := 'none';
  else
    select role into v_cur_role from public.memberships
      where user_id = v_uid and status = 'active';
    select count(*) into v_cur_count from public.memberships
      where family_id = v_cur_family and status = 'active';

    if v_cur_role = 'owner' and v_cur_count > 1 then
      v_impact := 'blocked_owner';
    elsif v_cur_count > 1 then
      v_impact := 'auto_leave';
    else
      select exists (
        select 1 from public.transactions
        where family_id = v_cur_family and is_deleted = false
      ) into v_has_tx;
      v_impact := case when v_has_tx then 'delete_origin' else 'none' end;
    end if;
  end if;

  return jsonb_build_object(
    'status', 'ok',
    'impact', v_impact,
    'family', jsonb_build_object(
      'id',            v_family.id,
      'name',          v_family.name,
      'cover_url',     v_family.cover_url,
      'member_count',  v_member_count,
      'max_members',   5,
      'owner', jsonb_build_object(
        'nickname',   v_owner.nickname,
        'avatar_url', v_owner.avatar_url
      ),
      'member_avatars', v_avatars
    )
  );
end;
$$;

revoke execute on function public.preview_family_by_code(text) from public;
grant  execute on function public.preview_family_by_code(text) to authenticated;

-- ============================================================
-- >>> migrations/20260724120033_family_background_bucket.sql
-- ============================================================
-- 0033 · 家庭背景图独立桶
--
-- homebook-family-covers 历史上同时承载家庭头像与家庭 hero 背景，命名容易混淆。
-- 之后 family.cover_url 对应的背景图统一上传到 homebook-family-background；
-- family.avatar_url 对应的家庭头像暂保留在 homebook-family-covers，以免存量头像 URL 失效。

insert into storage.buckets (id, name, public)
values ('homebook-family-background', 'homebook-family-background', true)
on conflict (id) do update set public = true;

do $$
declare r record;
begin
  for r in
    select policyname from pg_policies
    where schemaname = 'storage' and tablename = 'objects'
      and policyname in (
        'family_background_select',
        'family_background_insert_owner',
        'family_background_update_owner'
      )
  loop
    execute format('drop policy %I on storage.objects', r.policyname);
  end loop;
end $$;

create policy "family_background_select" on storage.objects
  for select to public
  using (bucket_id = 'homebook-family-background');

create policy "family_background_insert_owner" on storage.objects
  for insert to public
  with check (
    bucket_id = 'homebook-family-background'
    and private.is_user_family_owner(
          coalesce(owner::text, owner_id)::uuid,
          (split_part(name, '.', 1))::uuid)
  );

create policy "family_background_update_owner" on storage.objects
  for update to public
  using (
    bucket_id = 'homebook-family-background'
    and private.is_user_family_owner(
          coalesce(owner::text, owner_id)::uuid,
          (split_part(name, '.', 1))::uuid)
  )
  with check (
    bucket_id = 'homebook-family-background'
    and private.is_user_family_owner(
          coalesce(owner::text, owner_id)::uuid,
          (split_part(name, '.', 1))::uuid)
  );

-- ============================================================
-- >>> migrations/20260724120034_family_slogan.sql
-- ============================================================
-- 0034 · 家庭口号 + 邀请预览家庭头像
-- -----------------------------------------------------------------------------
-- 家庭口号是家庭封面上的公共文案，由户主维护；与家庭名称一样需有稳定的长度边界。
-- `not valid` 避免历史家庭名称阻塞迁移，但约束会校验之后的新增/更新值。

alter table public.families
  add column if not exists slogan text not null default '一起记录生活，温暖每一天';

alter table public.families
  drop constraint if exists families_name_length_check,
  add constraint families_name_length_check
    check (char_length(btrim(name)) between 2 and 12) not valid;

alter table public.families
  drop constraint if exists families_slogan_length_check,
  add constraint families_slogan_length_check
    check (char_length(btrim(slogan)) between 2 and 24) not valid;

comment on column public.families.slogan is '家庭口号，展示在家庭封面；户主可改，去首尾空格后 2–24 字符';

-- 加入前预览属于跨家庭受控读取；在既有 SECURITY DEFINER 契约里仅新增家庭公共头像与口号，
-- 不泄露成员昵称、联系方式或账本数据。
create or replace function public.preview_family_by_code(p_code text)
returns jsonb
language plpgsql
security definer
stable
set search_path = ''
as $$
declare
  v_uid          uuid := (select auth.uid());
  v_inv          public.invitations;
  v_family       public.families;
  v_owner        public.profiles;
  v_member_count int;
  v_avatars      jsonb;
  v_cur_family   uuid;
  v_cur_role     text;
  v_cur_count    int;
  v_has_tx       boolean;
  v_impact       text;
begin
  if v_uid is null then
    raise exception '未认证' using errcode = '28000';
  end if;

  select * into v_inv from public.invitations where code = upper(trim(p_code));
  if not found or v_inv.status = 'revoked' then
    return jsonb_build_object('status', 'invalid');
  end if;
  if v_inv.status = 'expired' or v_inv.expires_at < now() then
    return jsonb_build_object('status', 'expired');
  end if;

  select * into v_family from public.families where id = v_inv.family_id;
  if not found or v_family.status <> 'active' then
    return jsonb_build_object('status', 'invalid');
  end if;
  select * into v_owner from public.profiles where id = v_family.owner_user_id;

  if exists (
    select 1 from public.memberships
    where family_id = v_family.id and user_id = v_uid and status = 'active'
  ) then
    return jsonb_build_object(
      'status', 'already_member',
      'family', jsonb_build_object('id', v_family.id, 'name', v_family.name)
    );
  end if;

  select count(*) into v_member_count from public.memberships
    where family_id = v_family.id and status = 'active';
  if v_member_count >= 5 then
    return jsonb_build_object('status', 'full');
  end if;

  select coalesce(jsonb_agg(a.avatar_url), '[]'::jsonb) into v_avatars
  from (
    select p.avatar_url
    from public.memberships m
    join public.profiles p on p.id = m.user_id
    where m.family_id = v_family.id and m.status = 'active'
    order by m.joined_at
    limit 5
  ) a;

  select current_family_id into v_cur_family from public.profiles where id = v_uid;
  if v_cur_family is null then
    v_impact := 'none';
  else
    select role into v_cur_role from public.memberships
      where user_id = v_uid and status = 'active';
    select count(*) into v_cur_count from public.memberships
      where family_id = v_cur_family and status = 'active';

    if v_cur_role = 'owner' and v_cur_count > 1 then
      v_impact := 'blocked_owner';
    elsif v_cur_count > 1 then
      v_impact := 'auto_leave';
    else
      select exists (
        select 1 from public.transactions
        where family_id = v_cur_family and is_deleted = false
      ) into v_has_tx;
      v_impact := case when v_has_tx then 'delete_origin' else 'none' end;
    end if;
  end if;

  return jsonb_build_object(
    'status', 'ok',
    'impact', v_impact,
    'family', jsonb_build_object(
      'id',             v_family.id,
      'name',           v_family.name,
      'slogan',         v_family.slogan,
      'avatar_url',     v_family.avatar_url,
      'cover_url',      v_family.cover_url,
      'member_count',   v_member_count,
      'max_members',    5,
      'owner', jsonb_build_object(
        'nickname',   v_owner.nickname,
        'avatar_url', v_owner.avatar_url
      ),
      'member_avatars', v_avatars
    )
  );
end;
$$;

revoke execute on function public.preview_family_by_code(text) from public;
grant execute on function public.preview_family_by_code(text) to authenticated;

-- ============================================================
-- >>> migrations/20260726120035_verification_delivery_daily_limit.sql
-- ============================================================
-- 0035 · 验证码每日发送上限
-- -----------------------------------------------------------------------------
-- 由 SMS / Email Send Hook 的服务端身份调用。按 auth.users 用户、发送渠道和中国
-- 自然日计数；UPSERT 的条件更新是原子的，因此并发请求也最多只能成功五次。

create table if not exists public.verification_delivery_daily_limits (
  user_id uuid not null references auth.users(id) on delete cascade,
  channel text not null check (channel in ('sms', 'email')),
  sent_on date not null,
  sent_count smallint not null default 0 check (sent_count between 0 and 5),
  primary key (user_id, channel, sent_on)
);

comment on table public.verification_delivery_daily_limits is
  '验证码成功下发前消耗的每日配额；每个用户每天短信、邮箱各最多 5 次。';

alter table public.verification_delivery_daily_limits enable row level security;

-- 返回 true 表示本次已占用一个名额，false 表示当天该渠道已满。只允许 FC 使用的
-- service_role 调用；不要把此 RPC 暴露给客户端，否则可伪造用户 ID 消耗他人额度。
create or replace function public.consume_verification_delivery_quota(
  p_user_id uuid,
  p_channel text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sent_on date := timezone('Asia/Shanghai', now())::date;
  v_consumed boolean;
begin
  if p_user_id is null then
    raise exception 'verification delivery requires a user id' using errcode = '22023';
  end if;

  if p_channel not in ('sms', 'email') then
    raise exception 'unsupported verification delivery channel' using errcode = '22023';
  end if;

  insert into public.verification_delivery_daily_limits (user_id, channel, sent_on, sent_count)
  values (p_user_id, p_channel, v_sent_on, 1)
  on conflict (user_id, channel, sent_on) do update
    set sent_count = public.verification_delivery_daily_limits.sent_count + 1
    where public.verification_delivery_daily_limits.sent_count < 5
  returning true into v_consumed;

  return coalesce(v_consumed, false);
end;
$$;

revoke all on table public.verification_delivery_daily_limits from public, anon, authenticated;
revoke all on function public.consume_verification_delivery_quota(uuid, text) from public, anon, authenticated;
grant execute on function public.consume_verification_delivery_quota(uuid, text) to service_role;

-- ============================================================
-- >>> migrations/20260726120036_password_login_lockout.sql
-- ============================================================
-- 0036 · 邮箱密码登录失败锁定
-- -----------------------------------------------------------------------------
-- GoTrue 在校验出密码是否正确后、签发 session 前调用 password verification hook。
-- 因此计数与拦截都在服务端完成，不能通过直接调用 Auth API 或更换客户端绕过。
-- 连续五次错误即锁定 24 小时；锁定期结束后的下一次尝试会原子地清零并自动恢复。

create table public.password_login_attempts (
  user_id         uuid primary key references auth.users(id) on delete cascade,
  failed_attempts smallint not null default 0 check (failed_attempts between 0 and 5),
  locked_until    timestamptz,
  updated_at      timestamptz not null default now()
);

comment on table public.password_login_attempts is
  '仅由 GoTrue password verification hook 使用的邮箱密码登录失败次数与锁定期限。';

alter table public.password_login_attempts enable row level security;

-- Hook 不使用 SECURITY DEFINER：严格仅授予 GoTrue 实际连接角色表和函数权限。
create policy "password_login_attempts_auth_admin" on public.password_login_attempts
  for all to supabase_auth_admin
  using (true)
  with check (true);

revoke all on table public.password_login_attempts from public, anon, authenticated;
grant select, insert, update, delete on table public.password_login_attempts to supabase_auth_admin;

create or replace function public.password_verification_attempt(event jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_user_id uuid;
  v_valid boolean;
  v_failed_attempts smallint;
  v_locked_until timestamptz;
begin
  v_user_id := (event->>'user_id')::uuid;
  v_valid := coalesce((event->>'valid')::boolean, false);

  -- 先确保该账户有一行，再锁行读取；并发请求不能绕过五次阈值。
  loop
    select failed_attempts, locked_until
      into v_failed_attempts, v_locked_until
      from public.password_login_attempts
     where user_id = v_user_id
       for update;
    exit when found;

    insert into public.password_login_attempts (user_id)
    values (v_user_id)
    on conflict (user_id) do nothing;
  end loop;

  -- 锁定未过期时，无论这次密码是否正确都不允许登录。
  if v_locked_until is not null and v_locked_until > now() then
    return jsonb_build_object(
      'decision', 'reject',
      'message', '密码错误次数过多，账号已锁定，请于 24 小时后再试',
      'should_logout_user', false
    );
  end if;

  -- 到期即在本次请求内清除锁定状态：无需定时任务，下一次登录自然恢复。
  if v_locked_until is not null then
    v_failed_attempts := 0;
    update public.password_login_attempts
       set failed_attempts = 0,
           locked_until = null,
           updated_at = now()
     where user_id = v_user_id;
  end if;

  -- 正确密码清除历史失败记录；同一账号之后重新从零计数。
  if v_valid then
    delete from public.password_login_attempts where user_id = v_user_id;
    return jsonb_build_object('decision', 'continue');
  end if;

  v_failed_attempts := v_failed_attempts + 1;
  if v_failed_attempts >= 5 then
    update public.password_login_attempts
       set failed_attempts = 5,
           locked_until = now() + interval '24 hours',
           updated_at = now()
     where user_id = v_user_id;

    -- 第五次错误本身就拒绝，并阻止 GoTrue 创建会话。
    return jsonb_build_object(
      'decision', 'reject',
      'message', '密码错误次数过多，账号已锁定，请于 24 小时后再试',
      'should_logout_user', false
    );
  end if;

  update public.password_login_attempts
     set failed_attempts = v_failed_attempts,
         updated_at = now()
   where user_id = v_user_id;

  return jsonb_build_object('decision', 'continue');
end;
$$;

grant usage on schema public to supabase_auth_admin;
grant execute on function public.password_verification_attempt(jsonb) to supabase_auth_admin;
revoke execute on function public.password_verification_attempt(jsonb) from public, anon, authenticated;

-- ============================================================
-- >>> migrations/20260803120037_home_dashboard_rpc.sql
-- ============================================================
-- 0037 · 首页概览：完整账期聚合，避免 Hero 依赖首页流水首屏页
-- ----------------------------------------------------------------------------
-- 数据库端口被防火墙拦截，请在 Supabase Studio → SQL Editor 执行本文件（不要走 psql/CLI）。

create or replace function public.get_home_dashboard(p_period text)
returns table (
  family_id uuid,
  is_owner boolean,
  budget_total_amount bigint,
  income_amount bigint,
  expense_amount bigint,
  balance_amount bigint,
  transaction_count bigint,
  budget_used_amount bigint
)
language plpgsql
security invoker
stable
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_family public.families;
  v_start timestamptz;
  v_end timestamptz;
begin
  if v_uid is null then
    raise exception '未认证' using errcode = '28000';
  end if;

  if p_period !~ '^\d{4}-(0[1-9]|1[0-2])$' then
    raise exception '账期格式必须为 YYYY-MM' using errcode = '22007';
  end if;

  select f.*
  into v_family
  from public.families f
  join public.memberships m on m.family_id = f.id
  where m.user_id = v_uid
    and m.status = 'active'
  limit 1;

  if not found then
    return;
  end if;

  v_start := (p_period || '-01 00:00:00')::timestamp at time zone v_family.timezone;
  v_end := ((p_period || '-01')::date + interval '1 month')::timestamp at time zone v_family.timezone;

  return query
  with transaction_totals as (
    select
      coalesce(sum(t.amount) filter (where t.type = 'income'), 0)::bigint as income_amount,
      coalesce(sum(t.amount) filter (where t.type = 'expense'), 0)::bigint as expense_amount,
      count(*)::bigint as transaction_count,
      coalesce(sum(t.amount) filter (where t.type = 'expense' and t.source = 'normal'), 0)::bigint as budget_used_amount
    from public.transactions t
    where t.family_id = v_family.id
      and t.is_deleted = false
      and t.occurred_at >= v_start
      and t.occurred_at < v_end
  )
  select
    v_family.id,
    v_family.owner_user_id = v_uid,
    b.total_amount,
    totals.income_amount,
    totals.expense_amount,
    (totals.income_amount - totals.expense_amount)::bigint,
    totals.transaction_count,
    totals.budget_used_amount
  from transaction_totals totals
  left join public.budgets b
    on b.family_id = v_family.id
   and b.period = p_period;
end;
$$;

revoke all on function public.get_home_dashboard(text) from public;
grant execute on function public.get_home_dashboard(text) to authenticated;

comment on function public.get_home_dashboard(text) is
  '当前活动家庭指定账期的首页 Hero 聚合；预算已用仅统计普通支出。';

-- ============================================================
-- >>> migrations/20260803224919_add_category_color_key.sql
-- ============================================================
-- 自定义分类识别色：保存颜色令牌，由客户端按浅色 / 深色主题解析实际色值。
-- 系统分类继续使用既有的名称映射；历史自定义分类按 id 稳定分配一色，避免升级后仍显示灰色。

alter table public.categories
  add column color_key text;

alter table public.categories
  add constraint categories_color_key_check
  check (
    color_key is null
    or color_key in (
      'food', 'apricot', 'coral', 'shopping', 'rose', 'entertainment',
      'plum', 'lavender', 'periwinkle', 'transit', 'sky', 'education',
      'aqua', 'mint', 'home', 'olive', 'ochre', 'amber',
      'saving', 'sand', 'medical', 'incomeGeneric', 'slate', 'social'
    )
  );

with palette as (
  select array[
    'food', 'apricot', 'coral', 'shopping', 'rose', 'entertainment',
    'plum', 'lavender', 'periwinkle', 'transit', 'sky', 'education',
    'aqua', 'mint', 'home', 'olive', 'ochre', 'amber',
    'saving', 'sand', 'medical', 'incomeGeneric', 'slate', 'social'
  ]::text[] as keys
)
update public.categories as category
set color_key = palette.keys[1 + mod((hashtextextended(category.id::text, 0) & 2147483647), 24)::int]
from palette
where not category.is_system
  and category.color_key is null;

alter table public.categories
  add constraint categories_custom_color_key_required
  check (is_system or color_key is not null);

-- ============================================================
-- >>> migrations/20260819213000_secure_feedback_images.sql
-- ============================================================
-- 0039 · 发布前收紧反馈截图访问控制
-- -----------------------------------------------------------------------------
-- 反馈截图可能包含账单、联系方式或设备信息；公开 bucket 会让持有 URL 的任何人读取对象。
-- 客户端只需上传并把路径交给 submit_feedback，读取仅供运营侧使用 service_role，故不需要
-- 客户端 SELECT 策略，也不应继续使用 public bucket。

do $$
begin
  if not exists (select 1 from storage.buckets where id = 'homebook-feedback-images') then
    raise exception 'storage bucket homebook-feedback-images does not exist';
  end if;
end
$$;

update storage.buckets
set public = false
where id = 'homebook-feedback-images';

drop policy if exists "feedback_images_select" on storage.objects;
drop policy if exists "feedback_images_insert_own" on storage.objects;

-- 上传必须来自已登录用户；owner / owner_id 由 Storage 服务端根据 JWT 填入，客户端不能伪造。
create policy "feedback_images_insert_own" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'homebook-feedback-images'
    and starts_with(name, coalesce(owner::text, owner_id) || '_')
  );

-- ============================================================
-- >>> migrations/20260826120040_notification_delete_after_read.sql
-- ============================================================
-- 0040 · 通知中心第一版：阅读或确认后物理删除，不保留已读记录。
-- 通知中心只读取最新 100 条；删除策略只允许用户删除自己的通知。

-- 清理历史已读记录，并移除不再使用的已读状态字段。
delete from public.notifications where read_at is not null;

-- 第一版没有通知更新场景；移除旧的“标记已读”权限，只保留本人删除权限。
drop policy if exists "notifications_update_self" on public.notifications;

drop index if exists public.notifications_user_idx;
alter table public.notifications drop column if exists read_at;
create index if not exists notifications_user_created_idx
  on public.notifications (user_id, created_at desc);

create policy "notifications_delete_self" on public.notifications
  for delete to authenticated
  using (user_id = (select auth.uid()));

-- ============================================================
-- >>> migrations/20260826120041_notification_producers.sql
-- ============================================================
-- 0041 · 通知生产者：全家事件、预算阈值与月度总结。
-- 说明：通知正文是短暂消息，阅读后会删除；去重键单独保留在 private schema，避免
-- 同一目标、预算阈值或月度总结在后续记账时反复打扰全家。

create table if not exists private.notification_event_keys (
  family_id uuid not null references public.families(id) on delete cascade,
  event_key text not null,
  created_at timestamptz not null default now(),
  primary key (family_id, event_key)
);

revoke all on table private.notification_event_keys from public, anon, authenticated;

-- 原子抢占事件键：true 代表本次首次触发，可创建通知；false 代表已处理过。
create or replace function private.claim_notification_event(p_family_id uuid, p_event_key text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into private.notification_event_keys (family_id, event_key)
  values (p_family_id, p_event_key)
  on conflict do nothing;
  return found;
end;
$$;

-- 同一家庭的所有 active 成员各拥有一条通知，供 App 内通知中心和推送投递分别消费。
create or replace function private.enqueue_family_notification(
  p_family_id uuid,
  p_type text,
  p_payload jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.notifications (user_id, type, channel, payload)
  select m.user_id, p_type, 'in_app', p_payload
    from public.memberships m
   where m.family_id = p_family_id and m.status = 'active';
end;
$$;

revoke all on function private.claim_notification_event(uuid, text) from public, anon, authenticated;
revoke all on function private.enqueue_family_notification(uuid, text, jsonb) from public, anon, authenticated;

-- 预算口径与首页 Hero 一致：仅统计同一家庭账期内、未删除的日常支出。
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
  v_text text;
begin
  -- PL/pgSQL 不允许「整行记录变量 + 另一个变量」共用 INTO；先取预算整行，再取家庭时区。
  select b.*
    into v_budget
    from public.budgets b
   where b.family_id = p_family_id
     and b.period = p_period
     and b.alert_enabled;
  if not found then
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
    v_text := '本月总预算已超支，请留意后续开支';
  elsif v_used >= ceil(v_budget.total_amount * 0.8) then
    v_threshold := '80';
    v_text := '本月总预算已用至 80%，请留意后续开支';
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
        'level', case when v_threshold = '100' then 'danger' else 'warning' end,
        'text', v_text
      )
    );
  end if;
end;
$$;

create or replace function private.enqueue_budget_alert_from_transaction()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_timezone text;
  v_period text;
begin
  if new.is_deleted or new.type <> 'expense' or new.source <> 'normal' then
    return new;
  end if;
  select timezone into v_timezone from public.families where id = new.family_id;
  v_period := to_char(new.occurred_at at time zone coalesce(v_timezone, 'Asia/Shanghai'), 'YYYY-MM');
  perform private.evaluate_budget_alert(new.family_id, v_period);
  return new;
end;
$$;

drop trigger if exists transactions_enqueue_budget_alert on public.transactions;
create trigger transactions_enqueue_budget_alert
  after insert or update of type, amount, occurred_at, source, is_deleted on public.transactions
  for each row execute function private.enqueue_budget_alert_from_transaction();

-- 月中新增或下调预算时，若既有开支已经跨过阈值，同样立即生成一次通知。
create or replace function private.enqueue_budget_alert_from_budget()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.alert_enabled then
    perform private.evaluate_budget_alert(new.family_id, new.period);
  end if;
  return new;
end;
$$;

drop trigger if exists budgets_enqueue_budget_alert on public.budgets;
create trigger budgets_enqueue_budget_alert
  after insert or update of total_amount, alert_enabled on public.budgets
  for each row execute function private.enqueue_budget_alert_from_budget();

-- 目标首次达到目标金额时记录达成时间；同时覆盖“编辑目标金额使其达成”的情况。
create or replace function private.set_savings_goal_achieved_at()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'active'
     and new.achieved_at is null
     and new.saved_amount >= new.target_amount then
    new.achieved_at := now();
  end if;
  return new;
end;
$$;

drop trigger if exists savings_goals_set_achieved_at on public.savings_goals;
create trigger savings_goals_set_achieved_at
  before insert or update of saved_amount, target_amount on public.savings_goals
  for each row execute function private.set_savings_goal_achieved_at();

create or replace function private.enqueue_goal_achieved_notification()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (tg_op = 'INSERT' and new.achieved_at is not null)
     or (tg_op = 'UPDATE' and old.achieved_at is null and new.achieved_at is not null) then
    perform private.enqueue_family_notification(
      new.family_id,
      'goal_achieved',
      jsonb_build_object('family_id', new.family_id, 'goal_id', new.id, 'goal_name', new.name)
    );
  end if;
  return new;
end;
$$;

drop trigger if exists savings_goals_enqueue_achieved_notification on public.savings_goals;
create trigger savings_goals_enqueue_achieved_notification
  after insert or update on public.savings_goals
  for each row execute function private.enqueue_goal_achieved_notification();

-- 户主转让完成后，通知当前家庭的全体 active 成员（含原户主与新户主）。
create or replace function public.transfer_ownership(p_new_owner uuid)
returns public.families
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid    uuid := (select auth.uid());
  v_family uuid;
  v_fam    public.families;
  v_new_owner_name text;
begin
  if v_uid is null then
    raise exception '未认证' using errcode = '28000';
  end if;
  if p_new_owner = v_uid then
    raise exception '不能转让给自己';
  end if;

  select family_id into v_family from public.memberships
    where user_id = v_uid and role = 'owner' and status = 'active';
  if v_family is null then
    raise exception '仅户主可转让' using errcode = '42501';
  end if;
  if not exists (select 1 from public.memberships
                 where family_id = v_family and user_id = p_new_owner and status = 'active') then
    raise exception '目标不是本家庭成员';
  end if;

  update public.memberships set role = 'member'
    where family_id = v_family and user_id = v_uid and status = 'active';
  update public.memberships set role = 'owner'
    where family_id = v_family and user_id = p_new_owner and status = 'active';

  update public.families set owner_user_id = p_new_owner
    where id = v_family
    returning * into v_fam;

  select nickname into v_new_owner_name
    from public.profiles
   where id = p_new_owner;

  perform private.enqueue_family_notification(
    v_family,
    'transfer',
    jsonb_build_object(
      'family_id', v_family,
      'family_name', v_fam.name,
      'new_owner_user_id', p_new_owner,
      'new_owner_name', coalesce(v_new_owner_name, '家庭成员')
    )
  );
  return v_fam;
end;
$$;

-- 由 push-fc 的 service_role 每轮调用；各家庭按自己的账期时区在每月前 7 天只生成一次。
create or replace function public.emit_monthly_summary_notifications()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_family record;
  v_today date;
  v_now_local timestamp;
  v_period text;
  v_created integer := 0;
begin
  for v_family in
    select id, timezone from public.families where status = 'active'
  loop
    v_now_local := now() at time zone v_family.timezone;
    v_today := v_now_local::date;
    if extract(day from v_today) > 7 or v_now_local::time < time '08:00' then
      continue;
    end if;
    v_period := to_char(date_trunc('month', v_today) - interval '1 month', 'YYYY-MM');
    if exists (
      select 1
        from public.transactions t
       where t.family_id = v_family.id
         and t.is_deleted = false
         and to_char(t.occurred_at at time zone v_family.timezone, 'YYYY-MM') = v_period
    ) and private.claim_notification_event(v_family.id, 'monthly_summary:' || v_period) then
      perform private.enqueue_family_notification(
        v_family.id,
        'monthly_summary',
        jsonb_build_object('family_id', v_family.id, 'period', v_period)
      );
      v_created := v_created + 1;
    end if;
  end loop;
  return v_created;
end;
$$;

revoke all on function public.emit_monthly_summary_notifications() from public, anon, authenticated;
grant execute on function public.emit_monthly_summary_notifications() to service_role;

-- 其余 private 函数只能被表触发器或受控 RPC 调用，不能由已登录客户端直接制造全家通知。
revoke all on function private.evaluate_budget_alert(uuid, text) from public, anon, authenticated;
revoke all on function private.enqueue_budget_alert_from_transaction() from public, anon, authenticated;
revoke all on function private.enqueue_budget_alert_from_budget() from public, anon, authenticated;
revoke all on function private.set_savings_goal_achieved_at() from public, anon, authenticated;
revoke all on function private.enqueue_goal_achieved_notification() from public, anon, authenticated;

-- ============================================================
-- >>> migrations/20260826120042_notification_push_retry.sql
-- ============================================================
-- 0042 · 系统推送投递重试状态。
-- pushed_at 只表示 Expo 已接受本次通知；临时失败保留原消息，按 FC 写入的 next_attempt_at 延后重试。

alter table public.notifications
  add column push_attempts smallint not null default 0 check (push_attempts >= 0),
  add column push_next_attempt_at timestamptz;

drop index if exists public.notifications_push_pending_idx;
create index notifications_push_due_idx
  on public.notifications (push_next_attempt_at nulls first, created_at)
  where channel = 'in_app' and pushed_at is null;

-- ============================================================
-- >>> migrations/20260827120043_device_token_locale.sql
-- ============================================================
-- 0043 · 推送令牌携带界面语言，供系统推送按设备语言投递
-- ----------------------------------------------------------------------------
-- 语义：locale 为短码 zh | en，默认 zh（兼容旧行与旧客户端）。
-- 写仍只走 SECURITY DEFINER RPC。增加 p_locale 且带 default，旧三参数调用从 SQL 侧仍合法；
-- 先 drop 三参数函数，避免 PostgREST 命中不含 locale 的旧重载。

alter table public.device_tokens
  add column if not exists locale text not null default 'zh';

alter table public.device_tokens
  drop constraint if exists device_tokens_locale_check;

alter table public.device_tokens
  add constraint device_tokens_locale_check check (locale in ('zh', 'en'));

drop function if exists public.register_device_token(text, text, text);

create or replace function public.register_device_token(
  p_token    text,
  p_platform text,
  p_provider text default 'expo',
  p_locale   text default 'zh'
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_locale text := case when p_locale in ('zh', 'en') then p_locale else 'zh' end;
begin
  if v_uid is null then
    raise exception '未认证' using errcode = '28000';
  end if;
  if p_token is null or btrim(p_token) = '' then
    raise exception 'token 不能为空' using errcode = '22023';
  end if;
  if p_platform not in ('ios','android') then
    raise exception 'platform 不合法' using errcode = '22023';
  end if;
  if coalesce(p_provider, 'expo') not in ('expo','apns') then
    raise exception 'provider 不合法' using errcode = '22023';
  end if;

  insert into public.device_tokens (token, user_id, platform, provider, locale)
  values (btrim(p_token), v_uid, p_platform, coalesce(p_provider, 'expo'), v_locale)
  on conflict (token) do update
    set user_id    = excluded.user_id,
        platform   = excluded.platform,
        provider   = excluded.provider,
        locale     = excluded.locale,
        updated_at = now();
end;
$$;

revoke execute on function public.register_device_token(text, text, text, text) from public;
grant  execute on function public.register_device_token(text, text, text, text) to authenticated;

-- ============================================================
-- >>> migrations/20260831124018_create_legacy_public_storage_buckets.sql
-- ============================================================
-- 0044 · 将历史 Studio 手工创建的公开媒体 bucket 纳入版本化 migration
-- -----------------------------------------------------------------------------
-- 0020/0022 已定义这两个 bucket 的 storage.objects policy，但旧阿里云环境中 bucket
-- 是通过 Studio 手工创建的，导致干净项目重放仓库 migration 后缺少对象存储容器。
-- 路径 A 以仓库为唯一重建来源：此 migration 保证 Cloud 从零重建时能得到一致的公开 bucket。
-- 现有对象 policy 不在这里重建，仍由先前 migration 管理。

insert into storage.buckets (id, name, public)
values
  ('homebook-user-avatars', 'homebook-user-avatars', true),
  ('homebook-family-covers', 'homebook-family-covers', true)
on conflict (id) do update
  set name = excluded.name,
      public = excluded.public;

-- ============================================================
-- >>> migrations/20260901045243_harden_trigger_functions_and_feedback_rate_limit.sql
-- ============================================================
-- 0046 · 收紧内部触发器函数权限，并修复反馈限流异常码
-- -----------------------------------------------------------------------------
-- 这三个 SECURITY DEFINER 函数仅由数据库 trigger 调用，不是客户端 RPC。
-- PostgreSQL 默认向 PUBLIC 授予函数 EXECUTE，须显式撤销，避免被 Data API 调用。
revoke execute on function public.handle_new_user() from public;
revoke execute on function public.enforce_member_limit() from public;
revoke execute on function public.enforce_goal_limit() from public;

-- 旧的非 SECURITY DEFINER trigger 函数同样固定 search_path，消除 role-mutable
-- search_path 风险；函数体中的外部引用均已使用 schema 限定，或为内建函数。
alter function public.set_updated_at() set search_path = '';
alter function public.prevent_family_id_change() set search_path = '';
alter function public.set_transaction_last_editor() set search_path = '';

-- PostgreSQL SQLSTATE 必须是 5 个字符；HTTP 状态码 429 不能直接作为 errcode。
-- 客户端展示原始中文提示，不依赖该 SQLSTATE 映射 HTTP 状态。
create or replace function public.submit_feedback(
  p_type        text,
  p_content     text,
  p_image_paths text[]  default '{}',
  p_contact_ok  boolean default true,
  p_device      jsonb   default '{}'
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid     uuid := (select auth.uid());
  v_content text := btrim(coalesce(p_content, ''));
  v_family  uuid;
  v_recent  int;
  v_id      uuid;
begin
  if v_uid is null then
    raise exception '未认证' using errcode = '28000';
  end if;

  if p_type is null or p_type not in ('feature', 'bug', 'suggestion', 'other') then
    raise exception '反馈类型不合法' using errcode = '22023';
  end if;
  if char_length(v_content) < 5 or char_length(v_content) > 200 then
    raise exception '问题描述需 5–200 字' using errcode = '22023';
  end if;
  if coalesce(array_length(p_image_paths, 1), 0) > 5 then
    raise exception '最多上传 5 张图片' using errcode = '22023';
  end if;

  if exists (
    select 1
    from public.feedback
    where user_id = v_uid
      and created_at > now() - interval '30 seconds'
  ) then
    raise exception '提交过于频繁，请稍后再试' using errcode = 'P0001';
  end if;

  select count(*)
  into v_recent
  from public.feedback
  where user_id = v_uid
    and created_at > now() - interval '1 day';

  if v_recent >= 20 then
    raise exception '今日反馈已达上限' using errcode = 'P0001';
  end if;

  select current_family_id
  into v_family
  from public.profiles
  where id = v_uid;

  insert into public.feedback (
    user_id,
    family_id,
    type,
    content,
    image_paths,
    contact_ok,
    device
  )
  values (
    v_uid,
    v_family,
    p_type,
    v_content,
    coalesce(p_image_paths, '{}'),
    coalesce(p_contact_ok, true),
    coalesce(p_device, '{}')
  )
  returning id into v_id;

  return v_id;
end;
$$;

revoke execute on function public.submit_feedback(text, text, text[], boolean, jsonb) from public;
grant execute on function public.submit_feedback(text, text, text[], boolean, jsonb) to authenticated;

-- ============================================================
-- >>> migrations/20260901045743_grant_family_hidden_categories_data_api_access.sql
-- ============================================================
-- 0047 · 暴露家庭分类隐藏覆盖表所需的最小 Data API 权限
-- -----------------------------------------------------------------------------
-- RLS policy 已将行访问限制为所属家庭成员。Cloud 项目关闭“Automatically
-- expose new tables”后，仍须为实际客户端直连的表单独授予表级权限。
-- upsert 需要 SELECT + INSERT + UPDATE；客户端还支持取消隐藏，因此需要 DELETE。
grant select, insert, update, delete on table public.family_hidden_categories to authenticated;

-- ============================================================
-- >>> migrations/20260902045929_harden_create_invitation_lint.sql
-- ============================================================
-- 0048 · 消除 create_invitation 的 plpgsql lint 警告
-- ----------------------------------------------------------------------------
-- 保持 0032 的邀请语义不变：仅移除由整数 FOR 循环隐式声明的重复变量，
-- 并为静态分析补齐理论上不可达的失败出口。

create or replace function public.create_invitation(p_force_new boolean default false)
returns public.invitations
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid      uuid := (select auth.uid());
  v_family   uuid;
  v_alpha    text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_code     text;
  v_inv      public.invitations;
  v_attempts int := 0;
begin
  if v_uid is null then
    raise exception '未认证' using errcode = '28000';
  end if;

  select family_id into v_family from public.memberships
    where user_id = v_uid and role = 'owner' and status = 'active';
  if v_family is null then
    raise exception '仅户主可生成邀请码' using errcode = '42501';
  end if;

  if (select member_count from public.families where id = v_family) >= 5 then
    raise exception '家庭成员已达上限（5 人），需先移除成员';
  end if;

  if not p_force_new then
    select * into v_inv from public.invitations
      where family_id = v_family and status = 'valid' and expires_at > now()
      order by expires_at desc limit 1;
    if found then
      return v_inv;
    end if;
  end if;

  update public.invitations set status = 'revoked'
    where family_id = v_family and status = 'valid';

  loop
    v_attempts := v_attempts + 1;
    v_code := '';
    for i in 1..6 loop
      v_code := v_code || substr(v_alpha, 1 + floor(random() * length(v_alpha))::int, 1);
    end loop;
    begin
      insert into public.invitations (family_id, code, expires_at, status)
        values (v_family, v_code, now() + interval '24 hours', 'valid')
        returning * into v_inv;
      return v_inv;
    exception when unique_violation then
      if v_attempts >= 8 then
        raise;
      end if;
    end;
  end loop;

  raise exception '邀请码生成失败，请重试' using errcode = 'P0001';
end;
$$;

revoke execute on function public.create_invitation(boolean) from public;
grant execute on function public.create_invitation(boolean) to authenticated;

-- ============================================================
-- >>> migrations/20260903132248_harden_storage_upload_constraints.sql
-- ============================================================
-- 0049 · 收紧 Storage 上传文件类型与体积
-- -----------------------------------------------------------------------------
-- 客户端所有头像、家庭图片与反馈截图均压缩为 JPEG；反馈图已在客户端限制为 2 MB。
-- 在 bucket 层重复约束，避免攻击者绕过客户端以 publishable key 上传任意 MIME 或超大文件。

do $$
declare
  v_bucket_count integer;
begin
  select count(*) into v_bucket_count
  from storage.buckets
  where id in (
    'homebook-user-avatars',
    'homebook-family-covers',
    'homebook-family-background',
    'homebook-feedback-images'
  );

  if v_bucket_count <> 4 then
    raise exception 'expected four HomeBook Storage buckets, found %', v_bucket_count;
  end if;

  update storage.buckets
  set file_size_limit = 2 * 1024 * 1024,
      allowed_mime_types = array['image/jpeg']::text[]
  where id in (
    'homebook-user-avatars',
    'homebook-family-covers',
    'homebook-family-background',
    'homebook-feedback-images'
  );
end;
$$;

-- ============================================================
-- >>> migrations/20260903215006_storage_allow_common_image_mime_types.sql
-- ============================================================
-- Storage · allow the image formats supported by the Cloud configuration
-- ---------------------------------------------------------------------------
-- 0049 establishes a 2 MB limit and a JPEG-only baseline. This migration keeps
-- the repository aligned with the verified Cloud configuration while retaining
-- an explicit allow-list instead of permitting every image/* MIME type.

do $$
declare
  expected_bucket_count constant integer := 4;
  actual_bucket_count integer;
begin
  select count(*)
    into actual_bucket_count
  from storage.buckets
  where id in (
    'homebook-user-avatars',
    'homebook-family-covers',
    'homebook-family-background',
    'homebook-feedback-images'
  );

  if actual_bucket_count <> expected_bucket_count then
    raise exception
      'Expected % HomeBook storage buckets, found %',
      expected_bucket_count,
      actual_bucket_count;
  end if;

  update storage.buckets
  set allowed_mime_types = array[
    'image/jpeg',
    'image/png',
    'image/webp',
    'image/heic',
    'image/heif',
    'image/gif'
  ]::text[]
  where id in (
    'homebook-user-avatars',
    'homebook-family-covers',
    'homebook-family-background',
    'homebook-feedback-images'
  );
end;
$$;

-- ============================================================
-- >>> migrations/20260904133622_add_push_dispatch_claims_and_cron.sql
-- ============================================================
-- 0051 · Supabase Edge Function push dispatcher: claims, settlement, and Cron
-- ---------------------------------------------------------------------------
-- A worker first claims rows with SKIP LOCKED, then calls Expo, then settles
-- only rows still owned by its claim token. This prevents overlapping Cron
-- invocations from delivering the same notification concurrently.

create extension if not exists pg_cron;
create extension if not exists pg_net;

alter table public.notifications
  add column if not exists push_claim_token uuid,
  add column if not exists push_claimed_at timestamptz;

create index if not exists notifications_push_unclaimed_due_idx
  on public.notifications (push_next_attempt_at nulls first, created_at)
  where channel = 'in_app'
    and pushed_at is null
    and push_claimed_at is null;

create index if not exists notifications_push_expired_claim_idx
  on public.notifications (push_claimed_at)
  where channel = 'in_app'
    and pushed_at is null
    and push_claimed_at is not null;

create or replace function public.claim_due_push_notifications(
  p_claim_token uuid,
  p_limit integer default 100
)
returns table (
  id uuid,
  user_id uuid,
  type text,
  payload jsonb,
  push_attempts smallint
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_claim_token is null then
    raise exception 'claim token is required' using errcode = '22023';
  end if;

  return query
  with eligible as (
    select n.id
      from public.notifications n
     where n.channel = 'in_app'
       and n.pushed_at is null
       and (n.push_next_attempt_at is null or n.push_next_attempt_at <= now())
       and (
         n.push_claimed_at is null
         or n.push_claimed_at < now() - interval '10 minutes'
       )
     order by n.push_next_attempt_at nulls first, n.created_at
     limit least(greatest(coalesce(p_limit, 100), 1), 100)
     for update skip locked
  ), claimed as (
    update public.notifications n
       set push_claim_token = p_claim_token,
           push_claimed_at = now()
      from eligible e
     where n.id = e.id
     returning n.id, n.user_id, n.type, n.payload, n.push_attempts
  )
  select c.id, c.user_id, c.type, c.payload, c.push_attempts
    from claimed c;
end;
$$;

revoke all on function public.claim_due_push_notifications(uuid, integer) from public, anon, authenticated;
grant execute on function public.claim_due_push_notifications(uuid, integer) to service_role;

create or replace function public.finalize_push_notifications(
  p_claim_token uuid,
  p_notification_ids uuid[],
  p_outcome text,
  p_next_attempt_at timestamptz default null
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  affected_count integer;
begin
  if p_claim_token is null or coalesce(array_length(p_notification_ids, 1), 0) = 0 then
    raise exception 'claim token and notification ids are required' using errcode = '22023';
  end if;

  if p_outcome not in ('terminal', 'retry') then
    raise exception 'unsupported push outcome: %', p_outcome using errcode = '22023';
  end if;

  if p_outcome = 'retry' and p_next_attempt_at is null then
    raise exception 'retry requires next attempt time' using errcode = '22023';
  end if;

  update public.notifications n
     set pushed_at = case when p_outcome = 'terminal' then now() else n.pushed_at end,
         push_attempts = case
           when p_outcome = 'retry' then least(n.push_attempts + 1, 32767)::smallint
           else n.push_attempts
         end,
         push_next_attempt_at = case when p_outcome = 'retry' then p_next_attempt_at else null end,
         push_claim_token = null,
         push_claimed_at = null
   where n.id = any(p_notification_ids)
     and n.push_claim_token = p_claim_token;

  get diagnostics affected_count = row_count;
  return affected_count;
end;
$$;

revoke all on function public.finalize_push_notifications(uuid, uuid[], text, timestamptz) from public, anon, authenticated;
grant execute on function public.finalize_push_notifications(uuid, uuid[], text, timestamptz) to service_role;

-- The two Vault values are created manually before this migration is applied:
--   homebook_project_url                  = https://<project-ref>.supabase.co
--   homebook_push_dispatch_cron_secret    = same value as Edge Function
--                                          PUSH_DISPATCH_CRON_SECRET
-- Never put either value in this migration or a committed env file.
do $schedule$
declare
  existing_job_id bigint;
begin
  select jobid
    into existing_job_id
    from cron.job
   where jobname = 'homebook-push-dispatch';

  if existing_job_id is not null then
    perform cron.unschedule(existing_job_id);
  end if;

  perform cron.schedule(
    'homebook-push-dispatch',
    '*/10 * * * *',
    $job$
      select net.http_post(
        url := (
          select decrypted_secret
            from vault.decrypted_secrets
           where name = 'homebook_project_url'
        ) || '/functions/v1/push-dispatch',
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'x-homebook-cron-secret', (
            select decrypted_secret
              from vault.decrypted_secrets
             where name = 'homebook_push_dispatch_cron_secret'
          )
        ),
        body := jsonb_build_object('scheduled_at', now()),
        timeout_milliseconds := 15000
      );
    $job$
  );
end;
$schedule$;

-- ============================================================
-- >>> migrations/20260904143756_adjust_push_dispatch_cron_frequency.sql
-- ============================================================
-- 0052 · Increase the push dispatcher cadence from 10 to 2 minutes.
-- Keep the same authenticated pg_net request as 0051. Re-registering by the
-- stable job name avoids reliance on pg_cron version-specific alter APIs.

do $schedule$
declare
  existing_job_id bigint;
begin
  select jobid
    into existing_job_id
    from cron.job
   where jobname = 'homebook-push-dispatch';

  if existing_job_id is null then
    raise exception 'homebook-push-dispatch Cron job is missing';
  end if;

  perform cron.unschedule(existing_job_id);

  perform cron.schedule(
    'homebook-push-dispatch',
    '*/2 * * * *',
    $job$
      select net.http_post(
        url := (
          select decrypted_secret
            from vault.decrypted_secrets
           where name = 'homebook_project_url'
        ) || '/functions/v1/push-dispatch',
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'x-homebook-cron-secret', (
            select decrypted_secret
              from vault.decrypted_secrets
             where name = 'homebook_push_dispatch_cron_secret'
          )
        ),
        body := jsonb_build_object('scheduled_at', now()),
        timeout_milliseconds := 15000
      );
    $job$
  );
end;
$schedule$;

-- ============================================================
-- >>> migrations/20260904144805_grant_push_dispatch_service_role_access.sql
-- ============================================================
-- 0053 · Grant the Edge push dispatcher only the table privileges it needs.
-- ---------------------------------------------------------------------------
-- `service_role` bypasses RLS but still requires explicit table privileges.
-- These grants are server-only: no anon/authenticated privileges are added or
-- changed, and existing RLS policies remain in force for client requests.

grant select on table public.notification_preferences to service_role;
grant select, delete on table public.device_tokens to service_role;

-- ============================================================
-- >>> migrations/20260904150214_reassert_push_dispatch_two_minute_schedule.sql
-- ============================================================
-- 0054 · Reassert the approved two-minute push dispatcher cadence.
-- ---------------------------------------------------------------------------
-- Migration 0052 introduced the two-minute cadence. This follow-up restores
-- it in Cloud after an out-of-band schedule change, so replayed migrations and
-- the live project have the same final state.

do $schedule$
declare
  existing_job_id bigint;
begin
  select jobid
    into existing_job_id
    from cron.job
   where jobname = 'homebook-push-dispatch';

  if existing_job_id is null then
    raise exception 'homebook-push-dispatch Cron job is missing';
  end if;

  perform cron.unschedule(existing_job_id);

  perform cron.schedule(
    'homebook-push-dispatch',
    '*/2 * * * *',
    $job$
      select net.http_post(
        url := (
          select decrypted_secret
            from vault.decrypted_secrets
           where name = 'homebook_project_url'
        ) || '/functions/v1/push-dispatch',
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'x-homebook-cron-secret', (
            select decrypted_secret
              from vault.decrypted_secrets
             where name = 'homebook_push_dispatch_cron_secret'
          )
        ),
        body := jsonb_build_object('scheduled_at', now()),
        timeout_milliseconds := 15000
      );
    $job$
  );
end;
$schedule$;

-- ============================================================
-- >>> migrations/20260905040725_complete_analytics_data_access.sql
-- ============================================================
-- 0046 · 完整统计数据访问：按家庭账期聚合，明细独立分页
-- ----------------------------------------------------------------------------
-- 统计不得依赖客户端已加载流水。所有函数以 auth.uid() 解析当前活动家庭，
-- security invoker 保持底表 RLS 生效；账期边界统一由 families.timezone 推导。

-- 预算、分类报表和分类下钻按家庭 + 分类 + 时间过滤；成员筛选也有独立路径。
-- 现有 family + occurred_at 索引继续服务无筛选的总览，不为低选择性的列堆叠索引。
create index transactions_family_normal_expense_category_occurred_idx
  on public.transactions (family_id, category_id, occurred_at desc)
  where is_deleted = false and type = 'expense' and source = 'normal';

create index transactions_family_recorder_occurred_idx
  on public.transactions (family_id, recorder_user_id, occurred_at desc)
  where is_deleted = false;

create or replace function public.get_monthly_summary(p_period text)
returns table (
  earliest_period text,
  transaction_count bigint,
  income_amount bigint,
  expense_amount bigint,
  consumption_expense_amount bigint,
  previous_income_amount bigint,
  previous_expense_amount bigint,
  max_expense_id uuid,
  max_expense_amount bigint,
  max_expense_category_id uuid,
  max_expense_occurred_at timestamptz,
  top_category_id uuid,
  top_category_amount bigint,
  top_recorder_user_id uuid,
  top_recorder_count bigint
)
language plpgsql
security invoker
stable
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_family public.families;
  v_start timestamptz;
  v_end timestamptz;
  v_prev_start timestamptz;
  v_prev_end timestamptz;
  v_previous_compare_end timestamptz;
  v_day_cap integer;
begin
  if v_uid is null then
    raise exception '未认证' using errcode = '28000';
  end if;
  if p_period !~ '^\d{4}-(0[1-9]|1[0-2])$' then
    raise exception '账期格式必须为 YYYY-MM' using errcode = '22007';
  end if;

  select f.* into v_family
  from public.families f
  join public.memberships m on m.family_id = f.id
  where m.user_id = v_uid and m.status = 'active'
  limit 1;
  if not found then return; end if;

  v_start := (p_period || '-01 00:00:00')::timestamp at time zone v_family.timezone;
  v_end := ((p_period || '-01')::date + interval '1 month')::timestamp at time zone v_family.timezone;
  v_prev_start := ((p_period || '-01')::date - interval '1 month')::timestamp at time zone v_family.timezone;
  v_prev_end := v_start;
  v_day_cap := extract(day from (now() at time zone v_family.timezone))::integer;
  v_previous_compare_end := case
    when p_period = to_char(now() at time zone v_family.timezone, 'YYYY-MM')
      then least(v_prev_end, v_prev_start + v_day_cap * interval '1 day')
    else v_prev_end
  end;

  return query
  with scoped as materialized (
    select t.*
    from public.transactions t
    where t.family_id = v_family.id
      and t.is_deleted = false
      and t.occurred_at >= v_prev_start
      and t.occurred_at < v_end
  ),
  current_period as materialized (
    select * from scoped where occurred_at >= v_start
  ),
  previous_period as materialized (
    select * from scoped where occurred_at < v_previous_compare_end
  ),
  earliest as (
    select to_char(min(t.occurred_at at time zone v_family.timezone), 'YYYY-MM') as period
    from public.transactions t
    where t.family_id = v_family.id and t.is_deleted = false
  ),
  totals as (
    select
      count(*)::bigint as transaction_count,
      coalesce(sum(amount) filter (where type = 'income'), 0)::bigint as income_amount,
      coalesce(sum(amount) filter (where type = 'expense'), 0)::bigint as expense_amount,
      coalesce(sum(amount) filter (where type = 'expense' and source = 'normal'), 0)::bigint as consumption_expense_amount
    from current_period
  ),
  previous_totals as (
    select
      coalesce(sum(amount) filter (where type = 'income'), 0)::bigint as income_amount,
      coalesce(sum(amount) filter (where type = 'expense'), 0)::bigint as expense_amount
    from previous_period
  ),
  max_expense as (
    select id, amount, category_id, occurred_at
    from current_period
    where type = 'expense' and source = 'normal'
    order by amount desc, occurred_at desc, id desc
    limit 1
  ),
  top_category as (
    select category_id, sum(amount)::bigint as amount
    from current_period
    where type = 'expense' and source = 'normal'
    group by category_id
    order by sum(amount) desc, category_id
    limit 1
  ),
  top_recorder as (
    select recorder_user_id, count(*)::bigint as count
    from current_period
    group by recorder_user_id
    order by count(*) desc, recorder_user_id
    limit 1
  )
  select
    earliest.period,
    totals.transaction_count,
    totals.income_amount,
    totals.expense_amount,
    totals.consumption_expense_amount,
    previous_totals.income_amount,
    previous_totals.expense_amount,
    max_expense.id,
    max_expense.amount,
    max_expense.category_id,
    max_expense.occurred_at,
    top_category.category_id,
    top_category.amount,
    top_recorder.recorder_user_id,
    top_recorder.count
  from totals
  cross join previous_totals
  cross join earliest
  left join max_expense on true
  left join top_category on true
  left join top_recorder on true;
end;
$$;

revoke all on function public.get_monthly_summary(text) from public;
grant execute on function public.get_monthly_summary(text) to authenticated;

create or replace function public.get_budget_progress(p_period text)
returns table (used_amount bigint, category_usage jsonb)
language plpgsql
security invoker
stable
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_family public.families;
  v_start timestamptz;
  v_end timestamptz;
begin
  if v_uid is null then raise exception '未认证' using errcode = '28000'; end if;
  if p_period !~ '^\d{4}-(0[1-9]|1[0-2])$' then
    raise exception '账期格式必须为 YYYY-MM' using errcode = '22007';
  end if;

  select f.* into v_family
  from public.families f join public.memberships m on m.family_id = f.id
  where m.user_id = v_uid and m.status = 'active'
  limit 1;
  if not found then return; end if;

  v_start := (p_period || '-01 00:00:00')::timestamp at time zone v_family.timezone;
  v_end := ((p_period || '-01')::date + interval '1 month')::timestamp at time zone v_family.timezone;

  return query
  with expenses as (
    select category_id, amount
    from public.transactions
    where family_id = v_family.id
      and is_deleted = false
      and type = 'expense'
      and source = 'normal'
      and occurred_at >= v_start
      and occurred_at < v_end
  ),
  grouped as (
    select category_id, sum(amount)::bigint as amount
    from expenses
    group by category_id
  )
  select
    coalesce((select sum(amount) from expenses), 0)::bigint,
    coalesce(jsonb_object_agg(category_id, amount), '{}'::jsonb)
  from grouped;
end;
$$;

revoke all on function public.get_budget_progress(text) from public;
grant execute on function public.get_budget_progress(text) to authenticated;

comment on function public.get_monthly_summary(text) is
  '完整账期月度总结；所有边界按当前家庭 timezone 计算。';
comment on function public.get_budget_progress(text) is
  '完整账期预算执行；仅普通支出，按分类分组。';

create or replace function public.get_family_activity()
returns table (
  month_count bigint,
  family_streak integer,
  my_month_count bigint,
  my_streak integer,
  today_count bigint,
  month_member_count bigint,
  latest_transaction_id uuid,
  latest_category_id uuid,
  latest_recorder_user_id uuid,
  latest_amount bigint
)
language plpgsql
security invoker
stable
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_family public.families;
  v_today date;
  v_month_start timestamptz;
  v_month_end timestamptz;
  v_today_start timestamptz;
  v_tomorrow_start timestamptz;
begin
  if v_uid is null then raise exception '未认证' using errcode = '28000'; end if;
  select f.* into v_family
  from public.families f join public.memberships m on m.family_id = f.id
  where m.user_id = v_uid and m.status = 'active'
  limit 1;
  if not found then return; end if;

  v_today := (now() at time zone v_family.timezone)::date;
  v_month_start := date_trunc('month', v_today)::timestamp at time zone v_family.timezone;
  v_month_end := (date_trunc('month', v_today) + interval '1 month')::timestamp at time zone v_family.timezone;
  v_today_start := v_today::timestamp at time zone v_family.timezone;
  v_tomorrow_start := (v_today + 1)::timestamp at time zone v_family.timezone;

  return query
  with all_days as materialized (
    select distinct (t.occurred_at at time zone v_family.timezone)::date as day, t.recorder_user_id
    from public.transactions t
    where t.family_id = v_family.id and t.is_deleted = false and t.occurred_at < v_tomorrow_start
  ),
  date_bounds as (
    select min(day) as first_day from all_days
  ),
  family_streak_calc as (
    select coalesce(
      (select coalesce(min(g.ordinality) filter (where d.day is null) - 1, count(*))::integer
       from date_bounds b
       cross join lateral generate_series(
         case when exists (select 1 from all_days where day = v_today) then v_today else v_today - 1 end,
         b.first_day,
         '-1 day'::interval
       ) with ordinality as g(day, ordinality)
       left join (select distinct day from all_days) d on d.day = g.day),
      0
    ) as value
  ),
  my_streak_calc as (
    select coalesce(
      (select coalesce(min(g.ordinality) filter (where d.day is null) - 1, count(*))::integer
       from (select min(day) as first_day from all_days where recorder_user_id = v_uid) b
       cross join lateral generate_series(
         case when exists (select 1 from all_days where day = v_today and recorder_user_id = v_uid) then v_today else v_today - 1 end,
         b.first_day,
         '-1 day'::interval
       ) with ordinality as g(day, ordinality)
       left join (select distinct day from all_days where recorder_user_id = v_uid) d on d.day = g.day),
      0
    ) as value
  ),
  month_transactions as materialized (
    select * from public.transactions t
    where t.family_id = v_family.id and t.is_deleted = false
      and t.occurred_at >= v_month_start and t.occurred_at < v_month_end
  ),
  latest as (
    select id, category_id, recorder_user_id, amount
    from month_transactions
    order by occurred_at desc, id desc
    limit 1
  )
  select
    (select count(*) from month_transactions)::bigint,
    (select value from family_streak_calc),
    (select count(*) from month_transactions where recorder_user_id = v_uid)::bigint,
    (select value from my_streak_calc),
    (select count(*) from month_transactions where occurred_at >= v_today_start and occurred_at < v_tomorrow_start)::bigint,
    (select count(distinct recorder_user_id) from month_transactions)::bigint,
    latest.id, latest.category_id, latest.recorder_user_id, latest.amount
  from latest
  right join (select 1) singleton on true;
end;
$$;

revoke all on function public.get_family_activity() from public;
grant execute on function public.get_family_activity() to authenticated;
comment on function public.get_family_activity() is
  '家庭当下活动指标；按家庭 timezone 统计完整历史流水。';

create or replace function public.get_report_analytics(
  p_start date,
  p_end date,
  p_previous_start date,
  p_history_start date,
  p_member_ids uuid[] default '{}'::uuid[],
  p_category_ids uuid[] default '{}'::uuid[])
returns jsonb
language plpgsql
security invoker
stable
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_family public.families;
  v_start timestamptz;
  v_end timestamptz;
  v_previous_start timestamptz;
  v_history_start timestamptz;
begin
  if v_uid is null then raise exception '未认证' using errcode = '28000'; end if;
  if p_start >= p_end or p_previous_start >= p_start or p_history_start > p_start then
    raise exception '报表日期范围无效' using errcode = '22007';
  end if;
  select f.* into v_family
  from public.families f join public.memberships m on m.family_id = f.id
  where m.user_id = v_uid and m.status = 'active'
  limit 1;
  if not found then return '{}'::jsonb; end if;

  v_start := p_start::timestamp at time zone v_family.timezone;
  v_end := p_end::timestamp at time zone v_family.timezone;
  v_previous_start := p_previous_start::timestamp at time zone v_family.timezone;
  v_history_start := p_history_start::timestamp at time zone v_family.timezone;

  return (
    with scoped as materialized (
      select t.*
      from public.transactions t
      where t.family_id = v_family.id and t.is_deleted = false
        and t.occurred_at >= v_history_start and t.occurred_at < v_end
        and (cardinality(p_member_ids) = 0 or t.recorder_user_id = any(p_member_ids))
        and (cardinality(p_category_ids) = 0 or t.category_id = any(p_category_ids))
    ),
    current_rows as materialized (
      select * from scoped where occurred_at >= v_start
    ),
    previous_rows as materialized (
      select * from scoped where occurred_at >= v_previous_start and occurred_at < v_start
    ),
    summary as (
      select jsonb_build_object(
        'transactionCount', count(*),
        'incomeAmount', coalesce(sum(amount) filter (where type = 'income'), 0),
        'expenseAmount', coalesce(sum(amount) filter (where type = 'expense'), 0),
        'expenseNormalAmount', coalesce(sum(amount) filter (where type = 'expense' and source = 'normal'), 0)
      ) as value from current_rows
    ),
    expense_categories as (
      select jsonb_agg(jsonb_build_object('categoryId', category_id, 'currentAmount', current_amount, 'previousAmount', previous_amount)
                       order by current_amount desc, previous_amount desc, category_id)
      from (
        select category_id,
          coalesce(sum(amount) filter (where occurred_at >= v_start), 0)::bigint as current_amount,
          coalesce(sum(amount) filter (where occurred_at < v_start), 0)::bigint as previous_amount
        from (select * from current_rows union all select * from previous_rows) x
        where type = 'expense' and source = 'normal'
        group by category_id
      ) grouped
    ),
    income_categories as (
      select jsonb_agg(jsonb_build_object('categoryId', category_id, 'amount', amount) order by amount desc, category_id)
      from (
        select category_id, sum(amount)::bigint as amount
        from current_rows where type = 'income' and source = 'normal'
        group by category_id
      ) grouped
    ),
    members as (
      select jsonb_agg(jsonb_build_object(
        'userId', recorder_user_id, 'count', transaction_count,
        'incomeAmount', income_amount, 'expenseAmount', expense_amount,
        'expenseNormalAmount', expense_normal_amount
      ) order by expense_normal_amount desc, recorder_user_id)
      from (
        select recorder_user_id, count(*)::bigint as transaction_count,
          coalesce(sum(amount) filter (where type = 'income'), 0)::bigint as income_amount,
          coalesce(sum(amount) filter (where type = 'expense'), 0)::bigint as expense_amount,
          coalesce(sum(amount) filter (where type = 'expense' and source = 'normal'), 0)::bigint as expense_normal_amount
        from current_rows group by recorder_user_id
      ) grouped
    ),
    member_categories as (
      select jsonb_agg(jsonb_build_object('userId', recorder_user_id, 'categoryId', category_id, 'amount', amount)
                       order by recorder_user_id, amount desc, category_id)
      from (
        select recorder_user_id, category_id, sum(amount)::bigint as amount
        from current_rows where type = 'expense' and source = 'normal'
        group by recorder_user_id, category_id
      ) grouped
    ),
    top_expenses as (
      select jsonb_agg(jsonb_build_object('id', id, 'categoryId', category_id, 'note', note, 'amount', amount,
                                           'occurredAt', occurred_at) order by amount desc, occurred_at desc, id desc)
      from (
        select id, category_id, note, amount, occurred_at
        from current_rows where type = 'expense' and source = 'normal'
        order by amount desc, occurred_at desc, id desc limit 5
      ) ranked
    ),
    days as (
      select jsonb_agg(jsonb_build_object(
        'date', day, 'incomeAmount', income_amount, 'expenseAmount', expense_amount,
        'incomeNormalAmount', income_normal_amount, 'expenseNormalAmount', expense_normal_amount
      ) order by day)
      from (
        select (occurred_at at time zone v_family.timezone)::date::text as day,
          coalesce(sum(amount) filter (where type = 'income'), 0)::bigint as income_amount,
          coalesce(sum(amount) filter (where type = 'expense'), 0)::bigint as expense_amount,
          coalesce(sum(amount) filter (where type = 'income' and source = 'normal'), 0)::bigint as income_normal_amount,
          coalesce(sum(amount) filter (where type = 'expense' and source = 'normal'), 0)::bigint as expense_normal_amount
        from scoped group by (occurred_at at time zone v_family.timezone)::date
      ) grouped
    )
    select jsonb_build_object(
      'summary', (select value from summary),
      'expenseCategories', coalesce((select * from expense_categories), '[]'::jsonb),
      'incomeCategories', coalesce((select * from income_categories), '[]'::jsonb),
      'members', coalesce((select * from members), '[]'::jsonb),
      'memberCategories', coalesce((select * from member_categories), '[]'::jsonb),
      'topExpenses', coalesce((select * from top_expenses), '[]'::jsonb),
      'days', coalesce((select * from days), '[]'::jsonb)
    )
  );
end;
$$;

revoke all on function public.get_report_analytics(date, date, date, date, uuid[], uuid[]) from public;
grant execute on function public.get_report_analytics(date, date, date, date, uuid[], uuid[]) to authenticated;
comment on function public.get_report_analytics(date, date, date, date, uuid[], uuid[]) is
  '完整报表聚合；仅返回有限分组、Top N 与按日分桶，不传回原始流水全集。';

create or replace function public.get_report_category_detail(
  p_start date,
  p_end date,
  p_history_start date,
  p_category_ids uuid[],
  p_cursor_occurred_at timestamptz default null,
  p_cursor_id uuid default null,
  p_page_size integer default 50)
returns jsonb
language plpgsql
security invoker
stable
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_family public.families;
  v_start timestamptz;
  v_end timestamptz;
  v_history_start timestamptz;
  v_page_size integer := least(greatest(p_page_size, 1), 100);
  v_result jsonb;
begin
  if v_uid is null then raise exception '未认证' using errcode = '28000'; end if;
  if p_start >= p_end or p_history_start > p_start or cardinality(p_category_ids) = 0 then
    raise exception '分类明细参数无效' using errcode = '22007';
  end if;
  select f.* into v_family from public.families f join public.memberships m on m.family_id = f.id
  where m.user_id = v_uid and m.status = 'active' limit 1;
  if not found then return '{}'::jsonb; end if;
  v_start := p_start::timestamp at time zone v_family.timezone;
  v_end := p_end::timestamp at time zone v_family.timezone;
  v_history_start := p_history_start::timestamp at time zone v_family.timezone;

  with current_rows as materialized (
      select * from public.transactions t
      where t.family_id = v_family.id and t.is_deleted = false and t.type = 'expense' and t.source = 'normal'
        and t.category_id = any(p_category_ids) and t.occurred_at >= v_start and t.occurred_at < v_end
    ),
    history_rows as materialized (
      select * from public.transactions t
      where t.family_id = v_family.id and t.is_deleted = false and t.type = 'expense' and t.source = 'normal'
        and t.category_id = any(p_category_ids) and t.occurred_at >= v_history_start and t.occurred_at < v_end
    ),
    page as (
      select id, note, amount, occurred_at from current_rows
      where p_cursor_occurred_at is null or (occurred_at, id) < (p_cursor_occurred_at, p_cursor_id)
      order by occurred_at desc, id desc limit v_page_size
    ),
    note_groups as (
      select jsonb_agg(jsonb_build_object('name', name, 'amount', amount, 'count', count) order by amount desc, count desc, name)
      from (
        select left(coalesce(nullif(btrim(note), ''), '未填写'), 12) as name, sum(amount)::bigint as amount, count(*)::bigint as count
        from current_rows group by left(coalesce(nullif(btrim(note), ''), '未填写'), 12)
        order by sum(amount) desc, count(*) desc, left(coalesce(nullif(btrim(note), ''), '未填写'), 12) limit 5
      ) grouped
    ),
    daily as (
      select jsonb_agg(jsonb_build_object('date', day, 'amount', amount) order by day)
      from (
        select (occurred_at at time zone v_family.timezone)::date::text as day, sum(amount)::bigint as amount
        from history_rows group by (occurred_at at time zone v_family.timezone)::date
      ) grouped
    )
  select jsonb_build_object(
      'count', (select count(*) from current_rows),
      'amount', (select coalesce(sum(amount), 0) from current_rows),
      'notes', coalesce((select * from note_groups), '[]'::jsonb),
      'days', coalesce((select * from daily), '[]'::jsonb),
      'rows', coalesce(
        (
          select jsonb_agg(row_value order by occurred_at desc, id desc)
          from (
            select
              jsonb_build_object('id', id, 'note', note, 'amount', amount, 'occurredAt', occurred_at) as row_value,
              occurred_at,
              id
            from page
          ) page_rows
        ),
        '[]'::jsonb
      )
    )
  into v_result;
  return v_result;
end;
$$;

revoke all on function public.get_report_category_detail(date, date, date, uuid[], timestamptz, uuid, integer) from public;
grant execute on function public.get_report_category_detail(date, date, date, uuid[], timestamptz, uuid, integer) to authenticated;

create or replace function public.search_transactions(
  p_keyword text default '',
  p_keyword_category_ids uuid[] default '{}'::uuid[],
  p_keyword_recorder_ids uuid[] default '{}'::uuid[],
  p_types text[] default '{}'::text[],
  p_category_ids uuid[] default '{}'::uuid[],
  p_recorder_ids uuid[] default '{}'::uuid[],
  p_date_preset text default 'all',
  p_custom_from date default null,
  p_custom_to date default null,
  p_amount_min bigint default null,
  p_amount_max bigint default null,
  p_cursor_occurred_at timestamptz default null,
  p_cursor_id uuid default null,
  p_page_size integer default 50)
returns jsonb
language plpgsql
security invoker
stable
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_family public.families;
  v_today date;
  v_start timestamptz := null;
  v_end timestamptz := null;
  v_page_size integer := least(greatest(p_page_size, 1), 100);
  v_keyword text := btrim(p_keyword);
begin
  if v_uid is null then raise exception '未认证' using errcode = '28000'; end if;
  if p_amount_min is not null and p_amount_max is not null and p_amount_min > p_amount_max then
    raise exception '金额范围无效' using errcode = '22003';
  end if;
  if p_date_preset not in ('all', 'thisMonth', 'lastMonth', 'last7', 'last30', 'thisYear', 'custom') then
    raise exception '日期筛选无效' using errcode = '22007';
  end if;
  select f.* into v_family from public.families f join public.memberships m on m.family_id = f.id
  where m.user_id = v_uid and m.status = 'active' limit 1;
  if not found then return jsonb_build_object('count', 0, 'rows', '[]'::jsonb); end if;
  v_today := (now() at time zone v_family.timezone)::date;
  case p_date_preset
    when 'thisMonth' then
      v_start := date_trunc('month', v_today)::timestamp at time zone v_family.timezone;
      v_end := (date_trunc('month', v_today) + interval '1 month')::timestamp at time zone v_family.timezone;
    when 'lastMonth' then
      v_start := (date_trunc('month', v_today) - interval '1 month')::timestamp at time zone v_family.timezone;
      v_end := date_trunc('month', v_today)::timestamp at time zone v_family.timezone;
    when 'last7' then
      v_start := (v_today - 6)::timestamp at time zone v_family.timezone;
      v_end := (v_today + 1)::timestamp at time zone v_family.timezone;
    when 'last30' then
      v_start := (v_today - 29)::timestamp at time zone v_family.timezone;
      v_end := (v_today + 1)::timestamp at time zone v_family.timezone;
    when 'thisYear' then
      v_start := date_trunc('year', v_today)::timestamp at time zone v_family.timezone;
      v_end := (date_trunc('year', v_today) + interval '1 year')::timestamp at time zone v_family.timezone;
    when 'custom' then
      if p_custom_from is not null then v_start := p_custom_from::timestamp at time zone v_family.timezone; end if;
      if p_custom_to is not null then v_end := (p_custom_to + 1)::timestamp at time zone v_family.timezone; end if;
      if p_custom_from is not null and p_custom_to is not null and p_custom_from > p_custom_to then
        raise exception '日期范围无效' using errcode = '22007';
      end if;
    else null;
  end case;
  return (
    with matched as materialized (
      select t.* from public.transactions t
      where t.family_id = v_family.id and t.is_deleted = false
        and (cardinality(p_types) = 0 or t.type = any(p_types))
        and (cardinality(p_category_ids) = 0 or t.category_id = any(p_category_ids))
        and (cardinality(p_recorder_ids) = 0 or t.recorder_user_id = any(p_recorder_ids))
        and (v_start is null or t.occurred_at >= v_start)
        and (v_end is null or t.occurred_at < v_end)
        and (p_amount_min is null or t.amount >= p_amount_min)
        and (p_amount_max is null or t.amount <= p_amount_max)
        and (
          v_keyword = '' or t.note ilike '%' || v_keyword || '%'
          or t.category_id = any(p_keyword_category_ids) or t.recorder_user_id = any(p_keyword_recorder_ids)
        )
    ),
    page as (
      select id, family_id, type, amount, category_id, recorder_user_id, note, occurred_at, source, updated_at, last_editor_user_id
      from matched
      where p_cursor_occurred_at is null or (occurred_at, id) < (p_cursor_occurred_at, p_cursor_id)
      order by occurred_at desc, id desc limit v_page_size
    )
    select jsonb_build_object(
      'count', (select count(*) from matched),
      'expenseAmount', (select coalesce(sum(amount) filter (where type = 'expense' and source = 'normal'), 0) from matched),
      'incomeAmount', (select coalesce(sum(amount) filter (where type = 'income' and source = 'normal'), 0) from matched),
      'rows', coalesce((select jsonb_agg(jsonb_build_object(
        'id', id, 'familyId', family_id, 'type', type, 'amount', amount, 'categoryId', category_id,
        'recorderUserId', recorder_user_id, 'note', note, 'occurredAt', occurred_at, 'source', source,
        'updatedAt', updated_at, 'lastEditorUserId', last_editor_user_id
      ) order by occurred_at desc, id desc) from page), '[]'::jsonb)
    )
  );
end;
$$;

revoke all on function public.search_transactions(text, uuid[], uuid[], text[], uuid[], uuid[], text, date, date, bigint, bigint, timestamptz, uuid, integer) from public;
grant execute on function public.search_transactions(text, uuid[], uuid[], text[], uuid[], uuid[], text, date, date, bigint, bigint, timestamptz, uuid, integer) to authenticated;

-- ============================================================
-- >>> migrations/20260905091500_family_live_sync.sql
-- ============================================================
-- 家庭在线协作门铃：一张版本号表 + 共享表写触发器 + Realtime publication。
-- 客户端只订这一行（以及本人 notifications），再失效 React Query，不逐表拼缓存。
-- Cloud 关闭了「新表自动暴露」，须显式 GRANT SELECT；写路径仅内部触发器。

create table public.family_data_revisions (
  family_id  uuid primary key references public.families (id) on delete cascade,
  revision   bigint not null default 1 check (revision >= 1),
  updated_at timestamptz not null default now()
);

comment on table public.family_data_revisions is
  '家庭共享数据版本号。共享表写入后 revision + 1，供 Realtime 门铃失效客户端缓存。';

alter table public.family_data_revisions enable row level security;

create policy "family_data_revisions_select_member" on public.family_data_revisions
  for select to authenticated
  using (private.is_family_member(family_id));

grant select on table public.family_data_revisions to authenticated;

create or replace function private.touch_family_revision(p_family_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_family_id is null then
    return;
  end if;
  insert into public.family_data_revisions (family_id, revision, updated_at)
  values (p_family_id, 1, now())
  on conflict (family_id) do update
    set revision = public.family_data_revisions.revision + 1,
        updated_at = now();
end;
$$;

revoke all on function private.touch_family_revision(uuid) from public, anon, authenticated;

create or replace function private.tg_touch_family_revision_from_family_id()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    perform private.touch_family_revision(old.family_id);
    return old;
  end if;
  perform private.touch_family_revision(new.family_id);
  if tg_op = 'UPDATE' and old.family_id is distinct from new.family_id then
    perform private.touch_family_revision(old.family_id);
  end if;
  return new;
end;
$$;

create or replace function private.tg_touch_family_revision_from_family_pk()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    perform private.touch_family_revision(old.id);
    return old;
  end if;
  perform private.touch_family_revision(new.id);
  return new;
end;
$$;

create or replace function private.tg_touch_family_revision_from_budget()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_family uuid;
  v_budget uuid := coalesce(new.budget_id, old.budget_id);
begin
  select family_id into v_family from public.budgets where id = v_budget;
  perform private.touch_family_revision(v_family);
  return coalesce(new, old);
end;
$$;

create or replace function private.tg_touch_family_revision_from_goal()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_family uuid;
  v_goal uuid := coalesce(new.goal_id, old.goal_id);
begin
  select family_id into v_family from public.savings_goals where id = v_goal;
  perform private.touch_family_revision(v_family);
  return coalesce(new, old);
end;
$$;

create or replace function private.tg_touch_family_revision_from_profile()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE'
     and new.nickname is not distinct from old.nickname
     and new.avatar_url is not distinct from old.avatar_url
     and new.current_family_id is not distinct from old.current_family_id then
    return new;
  end if;
  if tg_op = 'DELETE' then
    perform private.touch_family_revision(old.current_family_id);
    return old;
  end if;
  perform private.touch_family_revision(new.current_family_id);
  if tg_op = 'UPDATE' and old.current_family_id is distinct from new.current_family_id then
    perform private.touch_family_revision(old.current_family_id);
  end if;
  return new;
end;
$$;

create or replace function private.tg_touch_family_revision_from_category()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    perform private.touch_family_revision(old.family_id);
    return old;
  end if;
  -- 系统分类 family_id 为空，不敲门铃。
  perform private.touch_family_revision(new.family_id);
  if tg_op = 'UPDATE' and old.family_id is distinct from new.family_id then
    perform private.touch_family_revision(old.family_id);
  end if;
  return new;
end;
$$;

revoke all on function private.tg_touch_family_revision_from_family_id() from public, anon, authenticated;
revoke all on function private.tg_touch_family_revision_from_family_pk() from public, anon, authenticated;
revoke all on function private.tg_touch_family_revision_from_budget() from public, anon, authenticated;
revoke all on function private.tg_touch_family_revision_from_goal() from public, anon, authenticated;
revoke all on function private.tg_touch_family_revision_from_profile() from public, anon, authenticated;
revoke all on function private.tg_touch_family_revision_from_category() from public, anon, authenticated;

create trigger family_data_revisions_on_families
  after insert or update on public.families
  for each row execute function private.tg_touch_family_revision_from_family_pk();

create trigger family_data_revisions_on_memberships
  after insert or update or delete on public.memberships
  for each row execute function private.tg_touch_family_revision_from_family_id();

create trigger family_data_revisions_on_transactions
  after insert or update or delete on public.transactions
  for each row execute function private.tg_touch_family_revision_from_family_id();

create trigger family_data_revisions_on_categories
  after insert or update or delete on public.categories
  for each row execute function private.tg_touch_family_revision_from_category();

create trigger family_data_revisions_on_hidden_categories
  after insert or update or delete on public.family_hidden_categories
  for each row execute function private.tg_touch_family_revision_from_family_id();

create trigger family_data_revisions_on_savings_goals
  after insert or update or delete on public.savings_goals
  for each row execute function private.tg_touch_family_revision_from_family_id();

create trigger family_data_revisions_on_savings_entries
  after insert or update or delete on public.savings_entries
  for each row execute function private.tg_touch_family_revision_from_goal();

create trigger family_data_revisions_on_budgets
  after insert or update or delete on public.budgets
  for each row execute function private.tg_touch_family_revision_from_family_id();

create trigger family_data_revisions_on_budget_categories
  after insert or update or delete on public.budget_categories
  for each row execute function private.tg_touch_family_revision_from_budget();

create trigger family_data_revisions_on_recurring
  after insert or update or delete on public.recurring_transactions
  for each row execute function private.tg_touch_family_revision_from_family_id();

create trigger family_data_revisions_on_profiles
  after update or delete on public.profiles
  for each row execute function private.tg_touch_family_revision_from_profile();

insert into public.family_data_revisions (family_id, revision)
select id, 1 from public.families
on conflict (family_id) do nothing;

-- 通知按 user_id 过滤 Realtime；非主键列的 UPDATE/DELETE 需要完整 replica identity。
alter table public.notifications replica identity full;

do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'family_data_revisions'
  ) then
    execute 'alter publication supabase_realtime add table public.family_data_revisions';
  end if;
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'notifications'
  ) then
    execute 'alter publication supabase_realtime add table public.notifications';
  end if;
end;
$$;

-- ============================================================
-- >>> migrations/20260906130000_require_recent_auth_for_account_deletion.sql
-- ============================================================
-- 0055 · 敏感账号操作：注销前必须使用刚完成重新认证的新 Cloud 会话
-- -----------------------------------------------------------------------------
-- 客户端在注销前以当前密码或 Apple 原生授权重新登录；GoTrue 为该动作创建新 session。
-- 这里直接从已验证 JWT 的 session_id 取 auth.sessions.created_at，而不是接受客户端时间戳。
-- 仅保护 delete_account：邮箱换绑和改密由 Cloud Auth 的 Secure email/password change 分别保护；
-- Apple 解绑仍由 GoTrue 的“至少两个 identity”约束与客户端重新授权共同保护。

create or replace function public.delete_account()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid                uuid := (select auth.uid());
  v_session_id         uuid := nullif((select auth.jwt() ->> 'session_id'), '')::uuid;
  v_session_created_at timestamptz;
  v_mem                public.memberships;
  v_multi              boolean;
begin
  if v_uid is null then
    raise exception '未认证' using errcode = '28000';
  end if;

  select created_at
    into v_session_created_at
    from auth.sessions
   where id = v_session_id
     and user_id = v_uid;

  if v_session_created_at is null or v_session_created_at < now() - interval '10 minutes' then
    raise exception '请重新验证身份后再注销账号' using errcode = '28000';
  end if;

  -- 当前 active 成员关系（单人无家庭时可能没有）
  select * into v_mem from public.memberships
    where user_id = v_uid and status = 'active';

  if found then
    if v_mem.role = 'owner' then
      select count(*) > 1 into v_multi from public.memberships
        where family_id = v_mem.family_id and status = 'active';
      if v_multi then
        raise exception '你是家庭户主，请先转让户主或解散家庭后再注销'
          using errcode = '42501';
      end if;

      update public.invitations set status = 'revoked'
        where family_id = v_mem.family_id and status = 'valid';
      update public.families set status = 'dissolved', member_count = 0
        where id = v_mem.family_id;
    else
      update public.families set member_count = greatest(member_count - 1, 0)
        where id = v_mem.family_id;
    end if;

    update public.memberships set status = 'left', left_at = now()
      where id = v_mem.id;
  end if;

  -- 保留完全匿名的 profile 墓碑，以维持历史流水的外键和展示。
  update public.profiles
     set nickname          = '已注销用户',
         avatar_url        = null,
         current_family_id = null,
         status            = 'deactivated',
         updated_at        = now()
   where id = v_uid;

  delete from auth.identities where user_id = v_uid;
  delete from auth.sessions   where user_id = v_uid;
  update auth.users
     set phone              = null,
         phone_confirmed_at = null,
         email              = null,
         email_confirmed_at = null,
         encrypted_password = null,
         banned_until       = 'infinity',
         updated_at         = now()
   where id = v_uid;
end;
$$;

-- ============================================================
-- >>> migrations/20261024145000_freeze_membership_nickname.sql
-- ============================================================
-- 离开当前家庭时冻结当时的昵称。
-- 自己退出、被户主移出、解散家庭、注销后自动退出，都把 profiles.nickname 抄到 memberships.nickname。
-- 注销仍会把 profile 改成「已注销用户」；家庭账本读的是这里冻结的名称，并在界面加上「（已退出）」。
-- delete_account 必须先把 membership 标为 left，再匿名化 profile。当前函数已是这个顺序，触发器才能抄到原名。

alter table public.memberships add column nickname text;

comment on column public.memberships.nickname is
  '离开当前家庭时冻结的昵称。active 时为空，展示用 profiles.nickname；left/removed 后家庭账本用此名称。';

update public.memberships as membership
   set nickname = profile.nickname
  from public.profiles as profile
 where profile.id = membership.user_id
   and membership.status in ('left', 'removed')
   and profile.nickname is not null
   and btrim(profile.nickname) <> '';

alter table public.memberships
  add constraint memberships_departed_nickname_check
  check (
    status = 'active'
    or (nickname is not null and btrim(nickname) <> '')
  );

create or replace function private.freeze_membership_nickname()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_nickname text;
begin
  if new.status = 'active' then
    new.nickname := null;
    return new;
  end if;

  if tg_op = 'UPDATE'
     and old.status = 'active'
     and new.status in ('left', 'removed') then
    select profile.nickname
      into v_nickname
      from public.profiles as profile
     where profile.id = new.user_id;
    new.nickname := nullif(btrim(coalesce(v_nickname, '')), '');
    if new.nickname is null then
      raise exception '离开家庭时缺少可保留的名称';
    end if;
  end if;

  return new;
end;
$$;

revoke all on function private.freeze_membership_nickname() from public, anon, authenticated;

create trigger memberships_freeze_nickname
  before insert or update of status on public.memberships
  for each row execute function private.freeze_membership_nickname();

-- ============================================================
-- >>> migrations/20261101065802_recurring_daily_yearly_background.sql
-- ============================================================
-- Daily, monthly and yearly recurring entries. All due dates use Asia/Shanghai;
-- the scheduler and the existing authenticated catch-up RPC share one generator.

alter table public.recurring_transactions
  drop constraint recurring_transactions_frequency_check,
  drop constraint recurring_transactions_day_of_month_check,
  add column month_of_year integer,
  add column next_due_date date;

alter table public.recurring_transactions
  add constraint recurring_frequency_check check (frequency in ('daily', 'monthly', 'yearly')),
  add constraint recurring_schedule_check check (
    (frequency = 'daily' and day_of_month = 1 and month_of_year is null)
    or (frequency = 'monthly' and day_of_month between 1 and 28 and month_of_year is null)
    or (frequency = 'yearly' and month_of_year is not null and month_of_year between 1 and 12 and day_of_month between 1 and
      extract(day from (make_date(2000, month_of_year, 1) + interval '1 month - 1 day'))::integer)
  );

-- Returns the first occurrence on or after p_from. 2000 is a leap year, so
-- February 29 remains selectable; in other years the day is clamped to Feb 28.
create or replace function private.recurring_next_date(
  p_frequency text, p_day integer, p_month integer, p_from date
) returns date
language plpgsql immutable
set search_path = ''
as $$
declare
  v_year integer := extract(year from p_from)::integer;
  v_month integer := extract(month from p_from)::integer;
  v_date date;
  v_last_day integer;
begin
  if p_frequency = 'daily' then
    return p_from;
  elsif p_frequency = 'monthly' then
    v_date := make_date(v_year, v_month, p_day);
    if v_date < p_from then
      v_date := (date_trunc('month', p_from) + interval '1 month')::date + (p_day - 1);
    end if;
    return v_date;
  elsif p_frequency = 'yearly' then
    v_last_day := extract(day from (make_date(v_year, p_month, 1) + interval '1 month - 1 day'))::integer;
    v_date := make_date(v_year, p_month, least(p_day, v_last_day));
    if v_date < p_from then
      v_year := v_year + 1;
      v_last_day := extract(day from (make_date(v_year, p_month, 1) + interval '1 month - 1 day'))::integer;
      v_date := make_date(v_year, p_month, least(p_day, v_last_day));
    end if;
    return v_date;
  end if;
  raise exception 'Unsupported recurring frequency' using errcode = '22023';
end;
$$;
revoke all on function private.recurring_next_date(text, integer, integer, date) from public, anon, authenticated;

-- The server establishes start dates so device clocks/timezones cannot start a
-- daily rule early. Existing monthly start dates and their catch-up are retained.
create or replace function private.prepare_recurring_schedule()
returns trigger language plpgsql security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'Asia/Shanghai')::date;
begin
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

update public.recurring_transactions
set next_due_date = private.recurring_next_date(frequency, day_of_month, month_of_year, start_date);
alter table public.recurring_transactions alter column next_due_date set not null;
create trigger prepare_recurring_schedule
  before insert or update on public.recurring_transactions
  for each row execute function private.prepare_recurring_schedule();
create index recurring_transactions_due_idx
  on public.recurring_transactions (next_due_date) where enabled;

-- In addition to legacy month keys, a date key prevents duplicates if a rule's
-- frequency changes after an entry has already been generated on that date.
alter table public.recurring_runs add column scheduled_date date;
update public.recurring_runs r
set scheduled_date = (t.occurred_at at time zone coalesce(f.timezone, 'Asia/Shanghai'))::date
from public.transactions t, public.recurring_transactions rule
join public.families f on f.id = rule.family_id
where r.transaction_id = t.id and r.rule_id = rule.id;
create unique index recurring_runs_rule_date_idx
  on public.recurring_runs (rule_id, scheduled_date) where scheduled_date is not null;

-- p_family_id is supplied only by the authenticated wrapper, or null by the
-- private cron job. p_now is injectable for deterministic database tests.
create or replace function private.generate_due_recurring_transactions(
  p_family_id uuid, p_now timestamptz
) returns integer
language plpgsql security definer
set search_path = ''
as $$
declare
  v_cutoff date := ((p_now at time zone 'Asia/Shanghai') - interval '6 hours')::date;
  v_rule public.recurring_transactions;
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
    select * from public.recurring_transactions
    where enabled and next_due_date <= v_cutoff
      and (end_date is null or next_due_date <= end_date)
      and (p_family_id is null or family_id = p_family_id)
    order by next_due_date, id
    limit 1000
    for update skip locked
  loop
    v_count_before := v_count;
    v_processed_before := v_processed;
    begin
      v_due := v_rule.next_due_date;
      while v_due <= v_cutoff and (v_rule.end_date is null or v_due <= v_rule.end_date)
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
            (v_due::timestamp + interval '6 hours') at time zone 'Asia/Shanghai',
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

-- Retain the public RPC for installed clients and the current-family catch-up.
create or replace function public.generate_due_recurring_transactions()
returns integer language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_family_id uuid;
begin
  if v_uid is null then
    raise exception '未认证' using errcode = '28000';
  end if;
  select current_family_id into v_family_id from public.profiles where id = v_uid;
  if v_family_id is null then return 0; end if;
  if not private.is_family_member(v_family_id) then
    raise exception '无权访问该家庭' using errcode = '42501';
  end if;
  return private.generate_due_recurring_transactions(v_family_id, now());
end;
$$;
revoke execute on function public.generate_due_recurring_transactions() from public, anon;
grant execute on function public.generate_due_recurring_transactions() to authenticated;

-- One bounded batch per minute; the cutoff prevents today's entry before 06:00.
-- Repeated runs also catch up after an outage without relying on an open app.
select cron.schedule('homebook-recurring-generate', '* * * * *',
  'select private.generate_due_recurring_transactions(null, now())');

-- ============================================================
-- >>> migrations/20261101120441_hierarchical_categories.sql
-- ============================================================
-- Family-specific category hierarchy. Existing category IDs remain valid for
-- old transactions, recurring rules and older clients.
-- Defer existing category references so family deletion can remove categories,
-- transactions, budgets, recurring rules and savings in any cascade order,
-- while still rejecting deletes that would leave dangling records at commit.
alter table public.transactions alter constraint transactions_category_id_fkey deferrable initially deferred;
alter table public.transactions alter constraint transactions_savings_goal_id_fkey deferrable initially deferred;
alter table public.budget_categories alter constraint budget_categories_category_id_fkey deferrable initially deferred;
alter table public.recurring_transactions alter constraint recurring_transactions_category_id_fkey deferrable initially deferred;
alter table public.recurring_runs alter constraint recurring_runs_transaction_id_fkey deferrable initially deferred;
alter table public.savings_entries alter constraint savings_entries_transaction_id_fkey deferrable initially deferred;

create table public.family_category_layout (
  family_id uuid not null references public.families(id) on delete cascade,
  category_id uuid not null references public.categories(id) on delete cascade,
  parent_category_id uuid,
  is_group boolean not null default false,
  legacy_entry boolean not null default false,
  created_at timestamptz not null default now(),
  primary key (family_id, category_id),
  foreign key (family_id, parent_category_id)
    references public.family_category_layout (family_id, category_id) on delete cascade,
  check ((is_group and parent_category_id is null) or (not is_group and parent_category_id is not null)),
  check (not legacy_entry or is_group),
  check (category_id is distinct from parent_category_id)
);

create index family_category_layout_parent_idx
  on public.family_category_layout (family_id, parent_category_id)
  where parent_category_id is not null;

alter table public.family_category_layout enable row level security;
grant select, insert, update, delete on public.family_category_layout to authenticated;
create policy family_category_layout_select on public.family_category_layout
  for select to authenticated using (private.is_family_member(family_id));
create policy family_category_layout_insert on public.family_category_layout
  for insert to authenticated with check (private.is_family_member(family_id));
create policy family_category_layout_update on public.family_category_layout
  for update to authenticated using (private.is_family_member(family_id))
  with check (private.is_family_member(family_id));
create policy family_category_layout_delete on public.family_category_layout
  for delete to authenticated using (private.is_family_member(family_id));

-- Serialize changes within a family before enforcing sibling name uniqueness.
drop index public.categories_uniq_name_per_family;

create or replace function private.lock_category_family()
returns trigger language plpgsql set search_path = '' as $$
declare v_family uuid;
begin
  if tg_op = 'DELETE' then v_family := old.family_id; else v_family := new.family_id; end if;
  if v_family is not null then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_family::text, 831726));
  end if;
  return coalesce(new, old);
end;
$$;

create trigger categories_lock_family before insert or update on public.categories
  for each row execute function private.lock_category_family();
create trigger family_category_layout_lock_family before insert or update or delete on public.family_category_layout
  for each row execute function private.lock_category_family();

create or replace function private.check_category_sibling_names()
returns trigger language plpgsql set search_path = '' as $$
declare
  v_family uuid;
  v_category uuid;
begin
  if tg_op = 'DELETE' then v_family := old.family_id; else v_family := new.family_id; end if;
  if v_family is null then return null; end if;
  if tg_table_name = 'categories' then
    if tg_op = 'UPDATE' and (new.name, new.status) is not distinct from (old.name, old.status) then
      return null;
    end if;
    v_category := new.id;
  else
    if tg_op = 'UPDATE' and new.parent_category_id is not distinct from old.parent_category_id then
      return null;
    end if;
    -- Promoting an existing root to a group does not change its sibling set.
    if tg_op = 'INSERT' and new.is_group then return null; end if;
    if tg_op = 'DELETE' then v_category := old.category_id; else v_category := new.category_id; end if;
  end if;
  if exists (
    select 1
    from public.categories a
    join public.categories b on a.id < b.id and a.name = b.name and a.type = b.type
    left join public.family_category_layout la on la.family_id = v_family and la.category_id = a.id
    left join public.family_category_layout lb on lb.family_id = v_family and lb.category_id = b.id
    where (a.id = v_category or b.id = v_category)
      and (a.family_id is null or a.family_id = v_family)
      and (b.family_id is null or b.family_id = v_family)
      and a.status = 'active' and b.status = 'active'
      and la.parent_category_id is not distinct from lb.parent_category_id
  ) then
    raise exception '同一层级已有同名分类' using errcode = '23505';
  end if;
  return null;
end;
$$;

create constraint trigger category_sibling_names
  after insert or update on public.categories deferrable initially deferred
  for each row execute function private.check_category_sibling_names();
create constraint trigger category_layout_sibling_names
  after insert or update or delete on public.family_category_layout deferrable initially deferred
  for each row execute function private.check_category_sibling_names();

create or replace function private.validate_category_layout()
returns trigger language plpgsql set search_path = '' as $$
declare
  v_category public.categories;
  v_parent public.categories;
  v_old_parent uuid;
  v_has_history boolean;
begin
  if tg_op = 'DELETE' then
    -- Family deletion cascades through this table; never block that cleanup.
    if not exists (select 1 from public.families where id = old.family_id) then return old; end if;
    if old.is_group then raise exception '一级分类不能直接移除，请停用或隐藏'; end if;
    v_old_parent := old.parent_category_id;
    if exists (select 1 from public.budget_categories bc join public.budgets b on b.id = bc.budget_id
               where b.family_id = old.family_id and bc.category_id = v_old_parent)
       and not private.is_family_owner(old.family_id) then
      raise exception '涉及分类预算，请由户主调整分类';
    end if;
    return old;
  end if;

  if tg_op = 'UPDATE' and (new.family_id, new.category_id, new.is_group, new.legacy_entry)
     is distinct from (old.family_id, old.category_id, old.is_group, old.legacy_entry) then
    raise exception '分类层级标识不可修改';
  end if;

  select * into v_category from public.categories where id = new.category_id;
  if not found or (v_category.family_id is not null and v_category.family_id <> new.family_id)
     or v_category.status <> 'active' or v_category.name like '储蓄·%' then
    raise exception '分类不属于当前家庭或不可用';
  end if;

  if new.is_group then
    if not new.legacy_entry and (exists (select 1 from public.transactions t where t.family_id = new.family_id and t.category_id = new.category_id)
       or exists (select 1 from public.budget_categories bc join public.budgets b on b.id = bc.budget_id
                  where b.family_id = new.family_id and bc.category_id = new.category_id)) then
      raise exception '已有流水或预算的分类必须保留未细分入口';
    end if;
    if exists (select 1 from public.budget_categories bc join public.budgets b on b.id = bc.budget_id
               where b.family_id = new.family_id and bc.category_id = new.category_id)
       and not private.is_family_owner(new.family_id) then
      raise exception '已有分类预算，请由户主确认细分';
    end if;
    return new;
  end if;

  select c.* into v_parent
  from public.categories c join public.family_category_layout l
    on l.family_id = new.family_id and l.category_id = c.id and l.is_group
  where c.id = new.parent_category_id and c.status = 'active';
  if not found or v_parent.type <> v_category.type then
    raise exception '上级分类不可用或收支类型不一致';
  end if;
  if exists (select 1 from public.budget_categories bc join public.budgets b on b.id = bc.budget_id
             join public.families f on f.id = b.family_id
             where b.family_id = new.family_id and bc.category_id = new.category_id
               and b.period >= to_char(now() at time zone f.timezone, 'YYYY-MM')) then
    raise exception '该分类已有预算，请户主先调整预算后再归组';
  end if;

  if tg_op = 'UPDATE' then v_old_parent := old.parent_category_id; end if;
  select exists (select 1 from public.transactions t
                 where t.family_id = new.family_id and t.category_id = new.category_id and not t.is_deleted)
    into v_has_history;
  if v_has_history and not private.is_family_owner(new.family_id)
     and exists (select 1 from public.budget_categories bc join public.budgets b on b.id = bc.budget_id
                 where b.family_id = new.family_id
                   and bc.category_id in (new.parent_category_id, v_old_parent)) then
    raise exception '归组将影响预算，请由户主确认';
  end if;
  return new;
end;
$$;

create trigger validate_category_layout before insert or update or delete on public.family_category_layout
  for each row execute function private.validate_category_layout();

-- Family-scoped triggers can fire while the family itself is being deleted.
-- Do not recreate its revision row after the parent row has disappeared.
create or replace function private.touch_family_revision(p_family_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_family_id is null or not exists (select 1 from public.families where id = p_family_id) then return; end if;
  insert into public.family_data_revisions (family_id, revision, updated_at)
    values (p_family_id, 1, now())
    on conflict (family_id) do update
      set revision = public.family_data_revisions.revision + 1, updated_at = now();
end;
$$;
revoke all on function private.touch_family_revision(uuid) from public, anon, authenticated;

create trigger family_data_revisions_on_category_layout
  after insert or update or delete on public.family_category_layout
  for each row execute function private.tg_touch_family_revision_from_family_id();

-- Enforce the existing owner-only archive/hide contract at the database boundary.
create or replace function private.guard_category_owner_actions()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    if new.family_id is null or new.is_system then raise exception '不能创建系统分类'; end if;
  else
    if (new.id, new.family_id, new.is_system, new.type) is distinct from (old.id, old.family_id, old.is_system, old.type) then
      raise exception '分类归属和类型不可修改';
    end if;
    if new.status is distinct from old.status and not private.is_family_owner(old.family_id) then
      raise exception '仅户主可停用分类' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;
create trigger categories_guard_owner before insert or update on public.categories
  for each row when (current_user = 'authenticated') execute function private.guard_category_owner_actions();

drop policy fhc_insert_member on public.family_hidden_categories;
drop policy fhc_delete_member on public.family_hidden_categories;
create policy fhc_insert_owner on public.family_hidden_categories for insert to authenticated
  with check (private.is_family_owner(family_id));
create policy fhc_delete_owner on public.family_hidden_categories for delete to authenticated
  using (private.is_family_owner(family_id));
create or replace function private.protect_fallback_categories()
returns trigger language plpgsql set search_path = '' as $$
begin
  if exists (select 1 from public.categories where id = new.category_id and name in ('其他支出', '其他收入')) then
    raise exception '兜底分类不可隐藏';
  end if;
  return new;
end;
$$;
create trigger protect_fallback_categories before insert on public.family_hidden_categories
  for each row execute function private.protect_fallback_categories();

drop policy budgets_insert_member on public.budgets;
drop policy budgets_update_member on public.budgets;
drop policy budgets_delete_member on public.budgets;
create policy budgets_insert_owner on public.budgets for insert to authenticated
  with check (private.is_family_owner(family_id));
create policy budgets_update_owner on public.budgets for update to authenticated
  using (private.is_family_owner(family_id)) with check (private.is_family_owner(family_id));
create policy budgets_delete_owner on public.budgets for delete to authenticated
  using (private.is_family_owner(family_id));
drop policy budget_categories_insert_member on public.budget_categories;
drop policy budget_categories_update_member on public.budget_categories;
drop policy budget_categories_delete_member on public.budget_categories;
create policy budget_categories_insert_owner on public.budget_categories for insert to authenticated
  with check (exists (select 1 from public.budgets b where b.id = budget_id and private.is_family_owner(b.family_id)));
create policy budget_categories_update_owner on public.budget_categories for update to authenticated
  using (exists (select 1 from public.budgets b where b.id = budget_id and private.is_family_owner(b.family_id)))
  with check (exists (select 1 from public.budgets b where b.id = budget_id and private.is_family_owner(b.family_id)));
create policy budget_categories_delete_owner on public.budget_categories for delete to authenticated
  using (exists (select 1 from public.budgets b where b.id = budget_id and private.is_family_owner(b.family_id)));

-- Group and child creation are atomic, so duplicate sibling names are checked
-- after the new child has acquired its parent rather than against root items.
create or replace function public.create_hierarchical_category(
  p_family_id uuid, p_name text, p_icon text, p_type text, p_color_key text,
  p_parent_category_id uuid default null, p_is_group boolean default false
) returns public.categories language plpgsql security invoker set search_path = '' as $$
declare v_category public.categories;
begin
  if not private.is_family_member(p_family_id) then raise exception '无家庭权限' using errcode = '42501'; end if;
  if p_is_group and p_parent_category_id is not null then raise exception '最多支持两级分类'; end if;
  if btrim(p_name) = '' or char_length(btrim(p_name)) > 6 or p_type not in ('expense', 'income') then
    raise exception '分类名称或类型无效';
  end if;
  insert into public.categories (family_id, name, icon, type, color_key, is_system, status)
    values (p_family_id, btrim(p_name), p_icon, p_type, p_color_key, false, 'active')
    returning * into v_category;
  if p_is_group or p_parent_category_id is not null then
    insert into public.family_category_layout (family_id, category_id, parent_category_id, is_group, legacy_entry)
      values (p_family_id, v_category.id, p_parent_category_id, p_is_group, false);
  end if;
  return v_category;
end;
$$;
revoke all on function public.create_hierarchical_category(uuid, text, text, text, text, uuid, boolean) from public, anon;
grant execute on function public.create_hierarchical_category(uuid, text, text, text, text, uuid, boolean) to authenticated;

-- Existing category budget writes used several HTTP requests. The new RPC is
-- atomic, and legacy clients are stopped before they can partially replace a
-- family budget once that family uses the hierarchy.
create or replace function private.guard_hierarchical_budget_write()
returns trigger language plpgsql set search_path = '' as $$
declare v_family uuid;
begin
  if tg_table_name = 'budgets' then
    if tg_op = 'DELETE' then v_family := old.family_id; else v_family := new.family_id; end if;
  else
    select b.family_id into v_family from public.budgets b where b.id = coalesce(new.budget_id, old.budget_id);
  end if;
  if current_user = 'authenticated' and exists (
    select 1 from public.family_category_layout l where l.family_id = v_family
  ) then
    raise exception '此家庭已启用分类层级，请升级后再修改预算';
  end if;
  return coalesce(new, old);
end;
$$;
create trigger guard_hierarchical_budgets before insert or update or delete on public.budgets
  for each row execute function private.guard_hierarchical_budget_write();
create trigger guard_hierarchical_budget_categories before insert or update or delete on public.budget_categories
  for each row execute function private.guard_hierarchical_budget_write();

create or replace function public.save_family_budget(
  p_family_id uuid, p_period text, p_total_amount bigint, p_alert_enabled boolean, p_categories jsonb
) returns void language plpgsql security definer set search_path = '' as $$
declare v_budget_id uuid;
begin
  if (select auth.uid()) is null or not private.is_family_owner(p_family_id) then
    raise exception '仅户主可设置预算' using errcode = '42501';
  end if;
  if p_period !~ '^\d{4}-(0[1-9]|1[0-2])$' or p_total_amount <= 0
     or jsonb_typeof(p_categories) <> 'array' then raise exception '预算参数无效'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_family_id::text, 831726));
  perform 1 from public.families where id = p_family_id for update;
  if exists (
    select 1 from jsonb_to_recordset(p_categories) as item(category_id uuid, amount bigint)
    left join public.categories c on c.id = item.category_id
    left join public.family_category_layout l on l.family_id = p_family_id and l.category_id = c.id
    where c.id is null or (c.family_id is not null and c.family_id <> p_family_id)
      or c.type <> 'expense' or c.status <> 'active' or c.name like '储蓄·%'
      or item.amount is null or item.amount <= 0 or l.parent_category_id is not null
  ) then raise exception '预算只能设置给有效的一级支出分类'; end if;
  insert into public.budgets (family_id, period, total_amount, alert_enabled)
    values (p_family_id, p_period, p_total_amount, p_alert_enabled)
    on conflict (family_id, period) do update
      set total_amount = excluded.total_amount, alert_enabled = excluded.alert_enabled
    returning id into v_budget_id;
  delete from public.budget_categories where budget_id = v_budget_id;
  insert into public.budget_categories (budget_id, category_id, amount)
    select v_budget_id, category_id, amount
    from jsonb_to_recordset(p_categories) as item(category_id uuid, amount bigint);
end;
$$;
revoke all on function public.save_family_budget(uuid, text, bigint, boolean, jsonb) from public, anon;
grant execute on function public.save_family_budget(uuid, text, bigint, boolean, jsonb) to authenticated;

create or replace function public.get_category_move_impact(
  p_family_id uuid, p_category_id uuid, p_parent_id uuid, p_period text
) returns jsonb language plpgsql security invoker stable set search_path = '' as $$
declare
  v_family public.families;
  v_source uuid;
  v_target uuid := coalesce(p_parent_id, p_category_id);
  v_start timestamptz;
  v_end timestamptz;
  v_category_used bigint;
  v_source_used bigint;
  v_target_used bigint;
  v_source_budget bigint;
  v_target_budget bigint;
  v_has_own_budget boolean;
  v_has_affected_budget boolean;
begin
  if not private.is_family_member(p_family_id) then raise exception '无家庭权限' using errcode = '42501'; end if;
  if p_period !~ '^\d{4}-(0[1-9]|1[0-2])$' then raise exception '账期格式无效'; end if;
  select * into v_family from public.families where id = p_family_id;
  if not exists (select 1 from public.categories where id = p_category_id and (family_id is null or family_id = p_family_id)) then
    raise exception '分类不属于当前家庭';
  end if;
  if p_parent_id is not null and not exists (
    select 1 from public.family_category_layout where family_id = p_family_id and category_id = p_parent_id and is_group
  ) then raise exception '一级分类不存在'; end if;
  select coalesce((select parent_category_id from public.family_category_layout
                   where family_id = p_family_id and category_id = p_category_id), p_category_id) into v_source;
  v_start := (p_period || '-01 00:00:00')::timestamp at time zone v_family.timezone;
  v_end := ((p_period || '-01')::date + interval '1 month')::timestamp at time zone v_family.timezone;
  select coalesce(sum(t.amount) filter (where t.category_id = p_category_id), 0),
         coalesce(sum(t.amount) filter (where coalesce(l.parent_category_id, t.category_id) = v_source), 0),
         coalesce(sum(t.amount) filter (where coalesce(l.parent_category_id, t.category_id) = v_target), 0)
    into v_category_used, v_source_used, v_target_used
  from public.transactions t
  left join public.family_category_layout l on l.family_id = t.family_id and l.category_id = t.category_id
  where t.family_id = p_family_id and not t.is_deleted and t.type = 'expense' and t.source = 'normal'
    and t.occurred_at >= v_start and t.occurred_at < v_end;
  select max(bc.amount) filter (where bc.category_id = v_source),
         max(bc.amount) filter (where bc.category_id = v_target)
    into v_source_budget, v_target_budget
  from public.budgets b join public.budget_categories bc on bc.budget_id = b.id
  where b.family_id = p_family_id and b.period = p_period;
  select exists (select 1 from public.budget_categories bc join public.budgets b on b.id = bc.budget_id
                 join public.families f on f.id = b.family_id
                 where b.family_id = p_family_id and bc.category_id = p_category_id
                   and b.period >= to_char(now() at time zone f.timezone, 'YYYY-MM'))
    into v_has_own_budget;
  select exists (select 1 from public.budget_categories bc join public.budgets b on b.id = bc.budget_id
                 where b.family_id = p_family_id and bc.category_id in (v_source, v_target))
    into v_has_affected_budget;
  return jsonb_build_object('sourceId', v_source, 'targetId', v_target, 'categoryUsed', v_category_used,
    'sourceUsed', v_source_used, 'targetUsed', v_target_used, 'sourceBudget', v_source_budget,
    'targetBudget', v_target_budget, 'hasOwnBudget', v_has_own_budget, 'hasAffectedBudget', v_has_affected_budget);
end;
$$;
revoke all on function public.get_category_move_impact(uuid, uuid, uuid, text) from public, anon;
grant execute on function public.get_category_move_impact(uuid, uuid, uuid, text) to authenticated;

-- Recalculate complete family-period aggregates using the current hierarchy.
create or replace function public.get_monthly_summary(p_period text)
returns table (
  earliest_period text,
  transaction_count bigint,
  income_amount bigint,
  expense_amount bigint,
  consumption_expense_amount bigint,
  previous_income_amount bigint,
  previous_expense_amount bigint,
  max_expense_id uuid,
  max_expense_amount bigint,
  max_expense_category_id uuid,
  max_expense_occurred_at timestamptz,
  top_category_id uuid,
  top_category_amount bigint,
  top_recorder_user_id uuid,
  top_recorder_count bigint
)
language plpgsql
security invoker
stable
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_family public.families;
  v_start timestamptz;
  v_end timestamptz;
  v_prev_start timestamptz;
  v_prev_end timestamptz;
  v_previous_compare_end timestamptz;
  v_day_cap integer;
begin
  if v_uid is null then
    raise exception '未认证' using errcode = '28000';
  end if;
  if p_period !~ '^\d{4}-(0[1-9]|1[0-2])$' then
    raise exception '账期格式必须为 YYYY-MM' using errcode = '22007';
  end if;

  select f.* into v_family
  from public.families f
  join public.memberships m on m.family_id = f.id
  where m.user_id = v_uid and m.status = 'active'
  limit 1;
  if not found then return; end if;

  v_start := (p_period || '-01 00:00:00')::timestamp at time zone v_family.timezone;
  v_end := ((p_period || '-01')::date + interval '1 month')::timestamp at time zone v_family.timezone;
  v_prev_start := ((p_period || '-01')::date - interval '1 month')::timestamp at time zone v_family.timezone;
  v_prev_end := v_start;
  v_day_cap := extract(day from (now() at time zone v_family.timezone))::integer;
  v_previous_compare_end := case
    when p_period = to_char(now() at time zone v_family.timezone, 'YYYY-MM')
      then least(v_prev_end, v_prev_start + v_day_cap * interval '1 day')
    else v_prev_end
  end;

  return query
  with scoped as materialized (
    select t.*
    from public.transactions t
    where t.family_id = v_family.id
      and t.is_deleted = false
      and t.occurred_at >= v_prev_start
      and t.occurred_at < v_end
  ),
  current_period as materialized (
    select * from scoped where occurred_at >= v_start
  ),
  previous_period as materialized (
    select * from scoped where occurred_at < v_previous_compare_end
  ),
  earliest as (
    select to_char(min(t.occurred_at at time zone v_family.timezone), 'YYYY-MM') as period
    from public.transactions t
    where t.family_id = v_family.id and t.is_deleted = false
  ),
  totals as (
    select
      count(*)::bigint as transaction_count,
      coalesce(sum(amount) filter (where type = 'income'), 0)::bigint as income_amount,
      coalesce(sum(amount) filter (where type = 'expense'), 0)::bigint as expense_amount,
      coalesce(sum(amount) filter (where type = 'expense' and source = 'normal'), 0)::bigint as consumption_expense_amount
    from current_period
  ),
  previous_totals as (
    select
      coalesce(sum(amount) filter (where type = 'income'), 0)::bigint as income_amount,
      coalesce(sum(amount) filter (where type = 'expense'), 0)::bigint as expense_amount
    from previous_period
  ),
  max_expense as (
    select id, amount, category_id, occurred_at
    from current_period
    where type = 'expense' and source = 'normal'
    order by amount desc, occurred_at desc, id desc
    limit 1
  ),
  top_category as (
    select coalesce(l.parent_category_id, c.category_id) as category_id, sum(c.amount)::bigint as amount
    from current_period c
    left join public.family_category_layout l on l.family_id = v_family.id and l.category_id = c.category_id
    where c.type = 'expense' and c.source = 'normal'
    group by coalesce(l.parent_category_id, c.category_id)
    order by sum(c.amount) desc, category_id
    limit 1
  ),
  top_recorder as (
    select recorder_user_id, count(*)::bigint as count
    from current_period
    group by recorder_user_id
    order by count(*) desc, recorder_user_id
    limit 1
  )
  select
    earliest.period,
    totals.transaction_count,
    totals.income_amount,
    totals.expense_amount,
    totals.consumption_expense_amount,
    previous_totals.income_amount,
    previous_totals.expense_amount,
    max_expense.id,
    max_expense.amount,
    max_expense.category_id,
    max_expense.occurred_at,
    top_category.category_id,
    top_category.amount,
    top_recorder.recorder_user_id,
    top_recorder.count
  from totals
  cross join previous_totals
  cross join earliest
  left join max_expense on true
  left join top_category on true
  left join top_recorder on true;
end;
$$;


create or replace function public.get_budget_progress(p_period text)
returns table (used_amount bigint, category_usage jsonb)
language plpgsql
security invoker
stable
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_family public.families;
  v_start timestamptz;
  v_end timestamptz;
begin
  if v_uid is null then raise exception '未认证' using errcode = '28000'; end if;
  if p_period !~ '^\d{4}-(0[1-9]|1[0-2])$' then
    raise exception '账期格式必须为 YYYY-MM' using errcode = '22007';
  end if;

  select f.* into v_family
  from public.families f join public.memberships m on m.family_id = f.id
  where m.user_id = v_uid and m.status = 'active'
  limit 1;
  if not found then return; end if;

  v_start := (p_period || '-01 00:00:00')::timestamp at time zone v_family.timezone;
  v_end := ((p_period || '-01')::date + interval '1 month')::timestamp at time zone v_family.timezone;

  return query
  with expenses as (
    select coalesce(l.parent_category_id, t.category_id) as category_id, t.amount
    from public.transactions t
    left join public.family_category_layout l on l.family_id = t.family_id and l.category_id = t.category_id
    where t.family_id = v_family.id
      and not t.is_deleted
      and t.type = 'expense'
      and t.source = 'normal'
      and t.occurred_at >= v_start
      and t.occurred_at < v_end
  ),
  grouped as (
    select category_id, sum(amount)::bigint as amount
    from expenses
    group by category_id
  )
  select
    coalesce((select sum(amount) from expenses), 0)::bigint,
    coalesce(jsonb_object_agg(category_id, amount), '{}'::jsonb)
  from grouped;
end;
$$;


create or replace function public.get_report_analytics(
  p_start date,
  p_end date,
  p_previous_start date,
  p_history_start date,
  p_member_ids uuid[] default '{}'::uuid[],
  p_category_ids uuid[] default '{}'::uuid[])
returns jsonb
language plpgsql
security invoker
stable
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_family public.families;
  v_start timestamptz;
  v_end timestamptz;
  v_previous_start timestamptz;
  v_history_start timestamptz;
begin
  if v_uid is null then raise exception '未认证' using errcode = '28000'; end if;
  if p_start >= p_end or p_previous_start >= p_start or p_history_start > p_start then
    raise exception '报表日期范围无效' using errcode = '22007';
  end if;
  select f.* into v_family
  from public.families f join public.memberships m on m.family_id = f.id
  where m.user_id = v_uid and m.status = 'active'
  limit 1;
  if not found then return '{}'::jsonb; end if;

  v_start := p_start::timestamp at time zone v_family.timezone;
  v_end := p_end::timestamp at time zone v_family.timezone;
  v_previous_start := p_previous_start::timestamp at time zone v_family.timezone;
  v_history_start := p_history_start::timestamp at time zone v_family.timezone;

  return (
    with scoped as materialized (
      select t.*, coalesce(l.parent_category_id, t.category_id) as group_category_id
      from public.transactions t
      left join public.family_category_layout l on l.family_id = t.family_id and l.category_id = t.category_id
      where t.family_id = v_family.id and t.is_deleted = false
        and t.occurred_at >= v_history_start and t.occurred_at < v_end
        and (cardinality(p_member_ids) = 0 or t.recorder_user_id = any(p_member_ids))
        and (cardinality(p_category_ids) = 0 or t.category_id = any(p_category_ids))
    ),
    current_rows as materialized (
      select * from scoped where occurred_at >= v_start
    ),
    previous_rows as materialized (
      select * from scoped where occurred_at >= v_previous_start and occurred_at < v_start
    ),
    summary as (
      select jsonb_build_object(
        'transactionCount', count(*),
        'incomeAmount', coalesce(sum(amount) filter (where type = 'income'), 0),
        'expenseAmount', coalesce(sum(amount) filter (where type = 'expense'), 0),
        'expenseNormalAmount', coalesce(sum(amount) filter (where type = 'expense' and source = 'normal'), 0)
      ) as value from current_rows
    ),
    expense_categories as (
      select jsonb_agg(jsonb_build_object('categoryId', category_id, 'currentAmount', current_amount, 'previousAmount', previous_amount)
                       order by current_amount desc, previous_amount desc, category_id)
      from (
        select group_category_id as category_id,
          coalesce(sum(amount) filter (where occurred_at >= v_start), 0)::bigint as current_amount,
          coalesce(sum(amount) filter (where occurred_at < v_start), 0)::bigint as previous_amount
        from (select * from current_rows union all select * from previous_rows) x
        where type = 'expense' and source = 'normal'
        group by group_category_id
      ) grouped
    ),
    income_categories as (
      select jsonb_agg(jsonb_build_object('categoryId', category_id, 'amount', amount) order by amount desc, category_id)
      from (
        select group_category_id as category_id, sum(amount)::bigint as amount
        from current_rows where type = 'income' and source = 'normal'
        group by group_category_id
      ) grouped
    ),
    expense_children as (
      select jsonb_agg(jsonb_build_object('parentId', group_category_id, 'categoryId', category_id,
                         'currentAmount', current_amount, 'previousAmount', previous_amount)
                       order by current_amount desc, category_id)
      from (
        select group_category_id, category_id,
          coalesce(sum(amount) filter (where occurred_at >= v_start), 0)::bigint as current_amount,
          coalesce(sum(amount) filter (where occurred_at < v_start), 0)::bigint as previous_amount
        from (select * from current_rows union all select * from previous_rows) x
        where type = 'expense' and source = 'normal'
        group by group_category_id, category_id
      ) grouped
    ),
    income_children as (
      select jsonb_agg(jsonb_build_object('parentId', group_category_id, 'categoryId', category_id, 'amount', amount)
                       order by amount desc, category_id)
      from (
        select group_category_id, category_id, sum(amount)::bigint as amount
        from current_rows where type = 'income' and source = 'normal'
        group by group_category_id, category_id
      ) grouped
    ),
    members as (
      select jsonb_agg(jsonb_build_object(
        'userId', recorder_user_id, 'count', transaction_count,
        'incomeAmount', income_amount, 'expenseAmount', expense_amount,
        'expenseNormalAmount', expense_normal_amount
      ) order by expense_normal_amount desc, recorder_user_id)
      from (
        select recorder_user_id, count(*)::bigint as transaction_count,
          coalesce(sum(amount) filter (where type = 'income'), 0)::bigint as income_amount,
          coalesce(sum(amount) filter (where type = 'expense'), 0)::bigint as expense_amount,
          coalesce(sum(amount) filter (where type = 'expense' and source = 'normal'), 0)::bigint as expense_normal_amount
        from current_rows group by recorder_user_id
      ) grouped
    ),
    member_categories as (
      select jsonb_agg(jsonb_build_object('userId', recorder_user_id, 'categoryId', category_id, 'amount', amount)
                       order by recorder_user_id, amount desc, category_id)
      from (
        select recorder_user_id, group_category_id as category_id, sum(amount)::bigint as amount
        from current_rows where type = 'expense' and source = 'normal'
        group by recorder_user_id, group_category_id
      ) grouped
    ),
    top_expenses as (
      select jsonb_agg(jsonb_build_object('id', id, 'categoryId', category_id, 'note', note, 'amount', amount,
                                           'occurredAt', occurred_at) order by amount desc, occurred_at desc, id desc)
      from (
        select id, category_id, note, amount, occurred_at
        from current_rows where type = 'expense' and source = 'normal'
        order by amount desc, occurred_at desc, id desc limit 5
      ) ranked
    ),
    days as (
      select jsonb_agg(jsonb_build_object(
        'date', day, 'incomeAmount', income_amount, 'expenseAmount', expense_amount,
        'incomeNormalAmount', income_normal_amount, 'expenseNormalAmount', expense_normal_amount
      ) order by day)
      from (
        select (occurred_at at time zone v_family.timezone)::date::text as day,
          coalesce(sum(amount) filter (where type = 'income'), 0)::bigint as income_amount,
          coalesce(sum(amount) filter (where type = 'expense'), 0)::bigint as expense_amount,
          coalesce(sum(amount) filter (where type = 'income' and source = 'normal'), 0)::bigint as income_normal_amount,
          coalesce(sum(amount) filter (where type = 'expense' and source = 'normal'), 0)::bigint as expense_normal_amount
        from scoped group by (occurred_at at time zone v_family.timezone)::date
      ) grouped
    )
    select jsonb_build_object(
      'summary', (select value from summary),
      'expenseCategories', coalesce((select * from expense_categories), '[]'::jsonb),
      'incomeCategories', coalesce((select * from income_categories), '[]'::jsonb),
      'expenseCategoryChildren', coalesce((select * from expense_children), '[]'::jsonb),
      'incomeCategoryChildren', coalesce((select * from income_children), '[]'::jsonb),
      'members', coalesce((select * from members), '[]'::jsonb),
      'memberCategories', coalesce((select * from member_categories), '[]'::jsonb),
      'topExpenses', coalesce((select * from top_expenses), '[]'::jsonb),
      'days', coalesce((select * from days), '[]'::jsonb)
    )
  );
end;
$$;


create or replace function public.get_report_category_detail_v2(
  p_start date,
  p_end date,
  p_history_start date,
  p_category_ids uuid[],
  p_member_ids uuid[],
  p_type text,
  p_cursor_occurred_at timestamptz default null,
  p_cursor_id uuid default null,
  p_page_size integer default 50)
returns jsonb
language plpgsql
security invoker
stable
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_family public.families;
  v_start timestamptz;
  v_end timestamptz;
  v_history_start timestamptz;
  v_page_size integer := least(greatest(p_page_size, 1), 100);
  v_result jsonb;
begin
  if v_uid is null then raise exception '未认证' using errcode = '28000'; end if;
  if p_start >= p_end or p_history_start > p_start or cardinality(p_category_ids) = 0
     or p_type not in ('expense', 'income') then
    raise exception '分类明细参数无效' using errcode = '22007';
  end if;
  select f.* into v_family from public.families f join public.memberships m on m.family_id = f.id
  where m.user_id = v_uid and m.status = 'active' limit 1;
  if not found then return '{}'::jsonb; end if;
  v_start := p_start::timestamp at time zone v_family.timezone;
  v_end := p_end::timestamp at time zone v_family.timezone;
  v_history_start := p_history_start::timestamp at time zone v_family.timezone;

  with current_rows as materialized (
      select * from public.transactions t
      where t.family_id = v_family.id and t.is_deleted = false and t.type = p_type and t.source = 'normal'
        and (cardinality(p_member_ids) = 0 or t.recorder_user_id = any(p_member_ids))
        and t.category_id = any(p_category_ids) and t.occurred_at >= v_start and t.occurred_at < v_end
    ),
    history_rows as materialized (
      select * from public.transactions t
      where t.family_id = v_family.id and t.is_deleted = false and t.type = p_type and t.source = 'normal'
        and (cardinality(p_member_ids) = 0 or t.recorder_user_id = any(p_member_ids))
        and t.category_id = any(p_category_ids) and t.occurred_at >= v_history_start and t.occurred_at < v_end
    ),
    page as (
      select id, note, amount, occurred_at from current_rows
      where p_cursor_occurred_at is null or (occurred_at, id) < (p_cursor_occurred_at, p_cursor_id)
      order by occurred_at desc, id desc limit v_page_size
    ),
    note_groups as (
      select jsonb_agg(jsonb_build_object('name', name, 'amount', amount, 'count', count) order by amount desc, count desc, name)
      from (
        select left(coalesce(nullif(btrim(note), ''), '未填写'), 12) as name, sum(amount)::bigint as amount, count(*)::bigint as count
        from current_rows group by left(coalesce(nullif(btrim(note), ''), '未填写'), 12)
        order by sum(amount) desc, count(*) desc, left(coalesce(nullif(btrim(note), ''), '未填写'), 12) limit 5
      ) grouped
    ),
    daily as (
      select jsonb_agg(jsonb_build_object('date', day, 'amount', amount) order by day)
      from (
        select (occurred_at at time zone v_family.timezone)::date::text as day, sum(amount)::bigint as amount
        from history_rows group by (occurred_at at time zone v_family.timezone)::date
      ) grouped
    )
  select jsonb_build_object(
      'count', (select count(*) from current_rows),
      'amount', (select coalesce(sum(amount), 0) from current_rows),
      'notes', coalesce((select * from note_groups), '[]'::jsonb),
      'days', coalesce((select * from daily), '[]'::jsonb),
      'rows', coalesce(
        (
          select jsonb_agg(row_value order by occurred_at desc, id desc)
          from (
            select
              jsonb_build_object('id', id, 'note', note, 'amount', amount, 'occurredAt', occurred_at) as row_value,
              occurred_at,
              id
            from page
          ) page_rows
        ),
        '[]'::jsonb
      )
    )
  into v_result;
  return v_result;
end;
$$;


revoke all on function public.get_report_category_detail_v2(date, date, date, uuid[], uuid[], text, timestamptz, uuid, integer) from public, anon;
grant execute on function public.get_report_category_detail_v2(date, date, date, uuid[], uuid[], text, timestamptz, uuid, integer) to authenticated;

-- ============================================================
-- >>> migrations/20261103050132_recurring_custom_time.sql
-- ============================================================
-- Preserve existing schedules at 06:00 Beijing and allow minute precision.
alter table public.recurring_transactions
  add column scheduled_minute integer not null default 360
    check (scheduled_minute between 0 and 1439),
  drop constraint recurring_schedule_check;
alter table public.recurring_transactions
  add constraint recurring_schedule_check check (
    (frequency = 'daily' and day_of_month = 1 and month_of_year is null)
    or (frequency = 'monthly' and day_of_month between 1 and 31 and month_of_year is null)
    or (frequency = 'yearly' and month_of_year is not null and month_of_year between 1 and 12 and day_of_month between 1 and
      extract(day from (make_date(2000, month_of_year, 1) + interval '1 month - 1 day'))::integer)
  );

create or replace function private.recurring_next_date(
  p_frequency text, p_day integer, p_month integer, p_from date
) returns date
language plpgsql immutable
set search_path = ''
as $$
declare
  v_year integer := extract(year from p_from)::integer;
  v_month integer := extract(month from p_from)::integer;
  v_date date;
  v_last_day integer;
begin
  if p_frequency = 'daily' then
    return p_from;
  elsif p_frequency = 'monthly' then
    v_last_day := extract(day from (make_date(v_year, v_month, 1) + interval '1 month - 1 day'))::integer;
    v_date := make_date(v_year, v_month, least(p_day, v_last_day));
    if v_date < p_from then
      v_date := (date_trunc('month', p_from) + interval '1 month')::date;
      v_last_day := extract(day from (v_date + interval '1 month - 1 day'))::integer;
      v_date := v_date + (least(p_day, v_last_day) - 1);
    end if;
    return v_date;
  elsif p_frequency = 'yearly' then
    v_last_day := extract(day from (make_date(v_year, p_month, 1) + interval '1 month - 1 day'))::integer;
    v_date := make_date(v_year, p_month, least(p_day, v_last_day));
    if v_date < p_from then
      v_year := v_year + 1;
      v_last_day := extract(day from (make_date(v_year, p_month, 1) + interval '1 month - 1 day'))::integer;
      v_date := make_date(v_year, p_month, least(p_day, v_last_day));
    end if;
    return v_date;
  end if;
  raise exception 'Unsupported recurring frequency' using errcode = '22023';
end;
$$;
revoke all on function private.recurring_next_date(text, integer, integer, date) from public, anon, authenticated;

create or replace function private.generate_due_recurring_transactions(
  p_family_id uuid, p_now timestamptz
) returns integer
language plpgsql security definer
set search_path = ''
as $$
declare
  v_local_now timestamp := p_now at time zone 'Asia/Shanghai';
  v_today date := v_local_now::date;
  v_minute integer := extract(hour from v_local_now)::integer * 60 + extract(minute from v_local_now)::integer;
  v_rule public.recurring_transactions;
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
    select * from public.recurring_transactions
    where enabled and (next_due_date < v_today
      or (next_due_date = v_today and scheduled_minute <= v_minute))
      and (end_date is null or next_due_date <= end_date)
      and (p_family_id is null or family_id = p_family_id)
    order by next_due_date, scheduled_minute, id
    limit 1000
    for update skip locked
  loop
    v_count_before := v_count;
    v_processed_before := v_processed;
    begin
      v_due := v_rule.next_due_date;
      while (v_due < v_today or (v_due = v_today and v_rule.scheduled_minute <= v_minute))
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
            (v_due::timestamp + v_rule.scheduled_minute * interval '1 minute') at time zone 'Asia/Shanghai',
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

-- ============================================================
-- >>> migrations/20261109132927_remove_category_name_length_limit.sql
-- ============================================================
-- Remove the category name length limit while retaining existing authorization.
create or replace function public.create_hierarchical_category(
  p_family_id uuid, p_name text, p_icon text, p_type text, p_color_key text,
  p_parent_category_id uuid default null, p_is_group boolean default false
) returns public.categories language plpgsql security invoker set search_path = '' as $$
declare v_category public.categories;
begin
  if not private.is_family_member(p_family_id) then raise exception '无家庭权限' using errcode = '42501'; end if;
  if p_is_group and p_parent_category_id is not null then raise exception '最多支持两级分类'; end if;
  if btrim(p_name) = '' or p_type not in ('expense', 'income') then
    raise exception '分类名称或类型无效';
  end if;
  insert into public.categories (family_id, name, icon, type, color_key, is_system, status)
    values (p_family_id, btrim(p_name), p_icon, p_type, p_color_key, false, 'active')
    returning * into v_category;
  if p_is_group or p_parent_category_id is not null then
    insert into public.family_category_layout (family_id, category_id, parent_category_id, is_group, legacy_entry)
      values (p_family_id, v_category.id, p_parent_category_id, p_is_group, false);
  end if;
  return v_category;
end;
$$;

-- ============================================================
-- >>> migrations/20261111123444_preserve_recurring_origin.sql
-- ============================================================
-- Keep the origin on the transaction even when its recurring rule is deleted.
alter table public.transactions add column is_recurring boolean not null default false;

-- Recording provenance is not a user edit and must not replace edit metadata.
create function private.preserve_transaction_edit_metadata() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.is_recurring is distinct from old.is_recurring
    and (to_jsonb(new) - array['is_recurring', 'updated_at', 'last_editor_user_id'])
      = (to_jsonb(old) - array['is_recurring', 'updated_at', 'last_editor_user_id']) then
    new.updated_at := old.updated_at;
    new.last_editor_user_id := old.last_editor_user_id;
  end if;
  return new;
end;
$$;
revoke all on function private.preserve_transaction_edit_metadata() from public, anon, authenticated;
create trigger zzz_preserve_transaction_edit_metadata before update on public.transactions
for each row execute function private.preserve_transaction_edit_metadata();

update public.transactions t set is_recurring = true
where exists (select 1 from public.recurring_runs r where r.transaction_id = t.id);

create function private.mark_recurring_transaction() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.transaction_id is not null then
    update public.transactions set is_recurring = true where id = new.transaction_id;
  end if;
  return new;
end;
$$;
revoke all on function private.mark_recurring_transaction() from public, anon, authenticated;

create trigger mark_recurring_transaction
after insert or update of transaction_id on public.recurring_runs
for each row execute function private.mark_recurring_transaction();

-- ============================================================
-- >>> migrations/20261114102112_monthly_summary_story.sql
-- ============================================================
-- Additive endpoint: the existing monthly summary remains available to older clients.
create or replace function public.get_monthly_summary_story(p_period text)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_family public.families;
  v_start timestamptz;
  v_end timestamptz;
  v_prev_start timestamptz;
  v_prev_end timestamptz;
  v_previous_compare_end timestamptz;
  v_day_cap integer;
begin
  if (select auth.uid()) is null then
    raise exception '未认证' using errcode = '28000';
  end if;
  if p_period is null or p_period !~ '^\d{4}-(0[1-9]|1[0-2])$' then
    raise exception '账期格式必须为 YYYY-MM' using errcode = '22007';
  end if;
  select f.* into v_family
  from public.families f
  join public.memberships m on m.family_id = f.id
  where m.user_id = (select auth.uid()) and m.status = 'active'
  limit 1;
  if not found then return null; end if;

  v_start := (p_period || '-01 00:00:00')::timestamp at time zone v_family.timezone;
  v_end := ((p_period || '-01')::date + interval '1 month')::timestamp at time zone v_family.timezone;
  v_prev_start := ((p_period || '-01')::date - interval '1 month')::timestamp at time zone v_family.timezone;
  v_prev_end := v_start;
  v_day_cap := extract(day from (now() at time zone v_family.timezone))::integer;
  v_previous_compare_end := case
    when p_period = to_char(now() at time zone v_family.timezone, 'YYYY-MM')
      then least(v_prev_end, (((p_period || '-01')::date - interval '1 month' + v_day_cap * interval '1 day')::timestamp at time zone v_family.timezone))
    else v_prev_end
  end;

  return (
    with scoped as materialized (
      select t.id, t.amount, t.type, t.source, t.category_id, t.recorder_user_id, t.occurred_at,
             coalesce(l.parent_category_id, t.category_id) as group_category_id
      from public.transactions t
      left join public.family_category_layout l on l.family_id = t.family_id and l.category_id = t.category_id
      where t.family_id = v_family.id and not t.is_deleted
        and t.occurred_at >= v_prev_start and t.occurred_at < v_end
    ),
    current_rows as materialized (select * from scoped where occurred_at >= v_start),
    previous_rows as materialized (select * from scoped where occurred_at < v_previous_compare_end),
    categories as (
      select group_category_id as category_id,
        sum(amount) filter (where occurred_at >= v_start)::bigint as current_amount,
        sum(amount) filter (where occurred_at < v_start)::bigint as previous_amount
      from (select * from current_rows union all select * from previous_rows) r
      where type = 'expense' and source = 'normal'
      group by group_category_id
    ),
    ranked_categories as (
      select * from categories where coalesce(current_amount, 0) > 0
      order by current_amount desc, category_id limit 3
    ),
    growth as (
      select * from categories where coalesce(current_amount, 0) > coalesce(previous_amount, 0)
      order by coalesce(current_amount, 0) - coalesce(previous_amount, 0) desc, category_id limit 1
    ),
    expenses as (
      select * from current_rows where type = 'expense' and source = 'normal'
      order by amount desc, occurred_at desc, id desc limit 3
    )
    select jsonb_build_object(
      'previousCount', (select count(*) from previous_rows),
      'participantCount', (select count(distinct recorder_user_id) from current_rows),
      'categories', coalesce((select jsonb_agg(jsonb_build_object(
        'categoryId', category_id, 'amount', current_amount, 'previousAmount', coalesce(previous_amount, 0)
      ) order by current_amount desc, category_id) from ranked_categories), '[]'::jsonb),
      'growth', (select jsonb_build_object('categoryId', category_id, 'amount', current_amount,
        'previousAmount', coalesce(previous_amount, 0)) from growth),
      'expenses', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'categoryId', category_id,
        'amount', amount, 'occurredAt', occurred_at) order by amount desc, occurred_at desc, id desc)
        from expenses), '[]'::jsonb)
    )
  );
end;
$$;

revoke all on function public.get_monthly_summary_story(text) from public, anon;
grant execute on function public.get_monthly_summary_story(text) to authenticated;

-- ============================================================
-- >>> migrations/20261118123637_report_expense_ranking_summary.sql
-- ============================================================
create or replace function public.get_report_expense_ranking_summary(
  p_family_id uuid,
  p_start date,
  p_end date,
  p_member_ids uuid[] default '{}'::uuid[],
  p_category_ids uuid[] default '{}'::uuid[]
) returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with scoped as materialized (
    select t.id, t.category_id, t.note, t.amount, t.occurred_at
    from public.families f
    join public.transactions t on t.family_id = f.id
    where f.id = p_family_id
      and p_start < p_end
      and t.is_deleted = false
      and t.type = 'expense'
      and t.source = 'normal'
      and t.occurred_at >= (p_start::timestamp at time zone f.timezone)
      and t.occurred_at < (p_end::timestamp at time zone f.timezone)
      and (cardinality(p_member_ids) = 0 or t.recorder_user_id = any(p_member_ids))
      and (cardinality(p_category_ids) = 0 or t.category_id = any(p_category_ids))
  ), top_expenses as materialized (
    select * from scoped
    order by amount desc, occurred_at desc, id desc
    limit 10
  ), remaining_groups as (
    select s.category_id, count(*) as count, sum(s.amount) as amount
    from scoped s
    where not exists (select 1 from top_expenses e where e.id = s.id)
    group by s.category_id
    having count(*) >= 2
    order by amount desc, s.category_id
    limit 3
  )
  select jsonb_build_object(
    'totalCount', (select count(*) from scoped),
    'totalAmount', (select coalesce(sum(amount), 0) from scoped),
    'top', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', id, 'categoryId', category_id, 'note', note, 'amount', amount, 'occurredAt', occurred_at
      ) order by amount desc, occurred_at desc, id desc)
      from top_expenses
    ), '[]'::jsonb),
    'groups', coalesce((
      select jsonb_agg(jsonb_build_object('categoryId', category_id, 'count', count, 'amount', amount)
        order by amount desc, category_id)
      from remaining_groups
    ), '[]'::jsonb)
  );
$$;

revoke all on function public.get_report_expense_ranking_summary(uuid, date, date, uuid[], uuid[])
  from public, anon;
grant execute on function public.get_report_expense_ranking_summary(uuid, date, date, uuid[], uuid[])
  to authenticated;

-- ============================================================
-- >>> migrations/20261119070249_family_currency.sql
-- ============================================================
-- One shared currency per household. Existing households keep the previous CNY display.
alter table public.families
  add column currency_code text not null default 'CNY'
  check (currency_code in ('CNY', 'USD', 'GBP', 'EUR', 'CAD', 'AUD', 'NZD', 'SGD', 'HKD', 'TWD', 'MYR'));

-- Keep the old two-argument RPC for installed clients. The new RPC sets the
-- creator's device currency in the same transaction as family creation.
create function public.create_family_with_currency(p_name text, p_timezone text, p_currency_code text)
returns public.families
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_family public.families;
begin
  v_family := public.create_family(p_name, p_timezone);
  update public.families set currency_code = p_currency_code
    where id = v_family.id returning * into v_family;
  if not found then
    raise exception 'Unable to set household currency' using errcode = '42501';
  end if;
  return v_family;
end;
$$;
revoke all on function public.create_family_with_currency(text, text, text) from public, anon;
grant execute on function public.create_family_with_currency(text, text, text) to authenticated;

-- A monetary draft carries the currency that the user saw. Locking the family
-- row makes the comparison atomic with a concurrent currency update. Requests
-- without a header remain compatible only with legacy CNY households.
create function private.guard_family_currency()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_family_id uuid;
  v_current text;
  v_expected text;
begin
  -- Background jobs and administrative migrations have no user session.
  if (select auth.uid()) is null then return new; end if;

  if tg_table_name = 'budget_categories' then
    select family_id into v_family_id from public.budgets where id = new.budget_id;
  elsif tg_table_name = 'savings_entries' then
    select family_id into v_family_id from public.savings_goals where id = new.goal_id;
  else
    v_family_id := new.family_id;
  end if;

  select currency_code into v_current from public.families
    where id = v_family_id for share;
  if v_current is null then
    raise exception 'Household currency is unavailable' using errcode = '23503';
  end if;
  v_expected := coalesce(nullif(current_setting('request.headers', true), ''), '{}')::jsonb
    ->> 'x-homebook-currency';
  if v_expected is distinct from v_current and not (v_expected is null and v_current = 'CNY') then
    raise exception 'HOUSEHOLD_CURRENCY_CHANGED' using errcode = '40001';
  end if;
  return new;
end;
$$;
revoke all on function private.guard_family_currency() from public, anon, authenticated;

create trigger guard_currency_transactions
  before insert or update of amount on public.transactions
  for each row execute function private.guard_family_currency();
create trigger guard_currency_budgets
  before insert or update of total_amount on public.budgets
  for each row execute function private.guard_family_currency();
create trigger guard_currency_budget_categories
  before insert or update of amount on public.budget_categories
  for each row execute function private.guard_family_currency();
create trigger guard_currency_savings_goals
  before insert or update of target_amount, saved_amount on public.savings_goals
  for each row execute function private.guard_family_currency();
create trigger guard_currency_savings_entries
  before insert or update of amount on public.savings_entries
  for each row execute function private.guard_family_currency();
create trigger guard_currency_recurring
  before insert or update of amount on public.recurring_transactions
  for each row execute function private.guard_family_currency();

-- ============================================================
-- >>> migrations/20261120120000_family_recurring_timezone.sql
-- ============================================================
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

-- ============================================================
-- >>> migrations/20261125144524_family_income_goals_and_types.sql
-- ============================================================
-- Household income targets and explicit, family-specific income category types.
-- Targets are effective from a calendar month or apply to a single calendar year.
create table public.family_income_targets (
  family_id uuid not null references public.families(id) on delete cascade,
  period_type text not null check (period_type in ('month', 'year')),
  period_start date not null,
  continues boolean not null default false,
  amount bigint not null check (amount >= 0 and amount <= 9007199254740991),
  revision integer not null default 1 check (revision > 0),
  updated_at timestamptz not null default now(),
  primary key (family_id, period_type, period_start),
  check (extract(day from period_start) = 1),
  check (period_type <> 'year' or (extract(month from period_start) = 1 and not continues))
);

alter table public.family_income_targets enable row level security;
create policy family_income_targets_select on public.family_income_targets for select to authenticated
  using (private.is_family_member(family_id));
create policy family_income_targets_insert on public.family_income_targets for insert to authenticated
  with check (private.is_family_member(family_id));
create policy family_income_targets_update on public.family_income_targets for update to authenticated
  using (private.is_family_member(family_id)) with check (private.is_family_member(family_id));
grant select, insert, update on public.family_income_targets to authenticated;

create table public.family_income_category_types (
  family_id uuid not null references public.families(id) on delete cascade,
  category_id uuid not null references public.categories(id) on delete cascade,
  income_type text not null check (income_type in ('active', 'passive', 'unclassified')),
  updated_at timestamptz not null default now(),
  primary key (family_id, category_id)
);
alter table public.family_income_category_types enable row level security;
create policy family_income_category_types_select on public.family_income_category_types for select to authenticated
  using (private.is_family_member(family_id));
create policy family_income_category_types_insert on public.family_income_category_types for insert to authenticated
  with check (private.is_family_member(family_id) and exists (
    select 1 from public.categories c where c.id = family_income_category_types.category_id and c.type = 'income'
      and (c.family_id is null or c.family_id = family_income_category_types.family_id) and c.name <> '储蓄·目标取出'
  ));
create policy family_income_category_types_update on public.family_income_category_types for update to authenticated
  using (private.is_family_member(family_id)) with check (private.is_family_member(family_id) and exists (
    select 1 from public.categories c where c.id = family_income_category_types.category_id and c.type = 'income'
      and (c.family_id is null or c.family_id = family_income_category_types.family_id) and c.name <> '储蓄·目标取出'
  ));
grant select, insert, update on public.family_income_category_types to authenticated;

create trigger family_revision_income_targets after insert or update or delete on public.family_income_targets
  for each row execute function private.tg_touch_family_revision_from_family_id();
create trigger family_revision_income_category_types after insert or update or delete on public.family_income_category_types
  for each row execute function private.tg_touch_family_revision_from_family_id();

-- Compare the effective record, including a value inherited from an earlier month.
create function public.save_family_income_target(
  p_family_id uuid, p_period_type text, p_period_start date, p_amount bigint,
  p_expected_start date, p_expected_revision integer, p_continues boolean
) returns public.family_income_targets language plpgsql security invoker set search_path = '' as $$
declare
  v_current public.family_income_targets;
  v_result public.family_income_targets;
begin
  if not private.is_family_member(p_family_id) then raise exception '无家庭权限' using errcode = '42501'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_family_id::text || ':income-target', 0));
  select * into v_current from public.family_income_targets
    where family_id = p_family_id and period_type = p_period_type
      and ((p_period_type = 'month' and period_start <= p_period_start and (continues or period_start = p_period_start))
        or (p_period_type = 'year' and period_start = p_period_start))
    order by period_start desc limit 1;
  if v_current.period_start is distinct from p_expected_start or v_current.revision is distinct from p_expected_revision then
    raise exception '收入目标已更新，请刷新后重试' using errcode = '40001';
  end if;
  insert into public.family_income_targets (family_id, period_type, period_start, amount, continues)
    values (p_family_id, p_period_type, p_period_start, p_amount, p_continues)
    on conflict (family_id, period_type, period_start) do update
      set amount = excluded.amount, continues = excluded.continues, revision = public.family_income_targets.revision + 1, updated_at = now()
    returning * into v_result;
  return v_result;
end;
$$;
revoke all on function public.save_family_income_target(uuid, text, date, bigint, date, integer, boolean) from public, anon;
grant execute on function public.save_family_income_target(uuid, text, date, bigint, date, integer, boolean) to authenticated;

-- Keep category details and the family-specific classification in one transaction.
create function public.save_income_category(
  p_family_id uuid, p_category_id uuid, p_name text, p_icon text, p_color_key text,
  p_parent_category_id uuid, p_is_group boolean, p_income_type text
) returns public.categories language plpgsql security invoker set search_path = '' as $$
declare v_category public.categories;
begin
  if not private.is_family_member(p_family_id) then raise exception '无家庭权限' using errcode = '42501'; end if;
  if p_income_type not in ('active', 'passive', 'unclassified') then raise exception '收入类型无效'; end if;
  if p_category_id is null then
    select * into v_category from public.create_hierarchical_category(
      p_family_id, p_name, p_icon, 'income', p_color_key, p_parent_category_id, p_is_group
    );
  else
    update public.categories set name = btrim(p_name), icon = p_icon
      where id = p_category_id and family_id = p_family_id and type = 'income' and not is_system
      returning * into v_category;
    if not found then raise exception '分类不可编辑' using errcode = '42501'; end if;
  end if;
  insert into public.family_income_category_types (family_id, category_id, income_type)
    values (p_family_id, v_category.id, p_income_type)
    on conflict (family_id, category_id) do update set income_type = excluded.income_type, updated_at = now();
  return v_category;
end;
$$;
revoke all on function public.save_income_category(uuid, uuid, text, text, text, uuid, boolean, text) from public, anon;
grant execute on function public.save_income_category(uuid, uuid, text, text, text, uuid, boolean, text) to authenticated;

-- ============================================================
-- >>> migrations/20261206150000_overview_savings_net.sql
-- ============================================================
-- 概览收入不含目标取出；概览支出 = 日常消费 + 本期存入 − 本期取出。
-- 结余仍等于收入减支出，与资金进出后的家庭结余一致。
-- 预算已用、消费分类继续只统计 source = normal。

create or replace function public.get_home_dashboard(p_period text)
returns table (
  family_id uuid,
  is_owner boolean,
  budget_total_amount bigint,
  income_amount bigint,
  expense_amount bigint,
  balance_amount bigint,
  transaction_count bigint,
  budget_used_amount bigint
)
language plpgsql
security invoker
stable
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_family public.families;
  v_start timestamptz;
  v_end timestamptz;
begin
  if v_uid is null then
    raise exception '未认证' using errcode = '28000';
  end if;

  if p_period !~ '^\d{4}-(0[1-9]|1[0-2])$' then
    raise exception '账期格式必须为 YYYY-MM' using errcode = '22007';
  end if;

  select f.*
  into v_family
  from public.families f
  join public.memberships m on m.family_id = f.id
  where m.user_id = v_uid
    and m.status = 'active'
  limit 1;

  if not found then
    return;
  end if;

  v_start := (p_period || '-01 00:00:00')::timestamp at time zone v_family.timezone;
  v_end := ((p_period || '-01')::date + interval '1 month')::timestamp at time zone v_family.timezone;

  return query
  with transaction_totals as (
    select
      coalesce(sum(t.amount) filter (where t.type = 'income' and t.source = 'normal'), 0)::bigint as income_amount,
      (
        coalesce(sum(t.amount) filter (where t.type = 'expense' and t.source = 'normal'), 0)
        + coalesce(sum(t.amount) filter (where t.type = 'expense' and t.source = 'savings_deposit'), 0)
        - coalesce(sum(t.amount) filter (where t.type = 'income' and t.source = 'savings_withdraw'), 0)
      )::bigint as expense_amount,
      count(*)::bigint as transaction_count,
      coalesce(sum(t.amount) filter (where t.type = 'expense' and t.source = 'normal'), 0)::bigint as budget_used_amount
    from public.transactions t
    where t.family_id = v_family.id
      and t.is_deleted = false
      and t.occurred_at >= v_start
      and t.occurred_at < v_end
  )
  select
    v_family.id,
    v_family.owner_user_id = v_uid,
    b.total_amount,
    totals.income_amount,
    totals.expense_amount,
    (totals.income_amount - totals.expense_amount)::bigint,
    totals.transaction_count,
    totals.budget_used_amount
  from transaction_totals totals
  left join public.budgets b
    on b.family_id = v_family.id
   and b.period = p_period;
end;
$$;

comment on function public.get_home_dashboard(text) is
  '当前活动家庭指定账期的首页概览。收入不含目标取出，支出含存入减取出的净额；预算已用仅统计普通支出。';

create or replace function public.get_monthly_summary(p_period text)
returns table (
  earliest_period text,
  transaction_count bigint,
  income_amount bigint,
  expense_amount bigint,
  consumption_expense_amount bigint,
  previous_income_amount bigint,
  previous_expense_amount bigint,
  max_expense_id uuid,
  max_expense_amount bigint,
  max_expense_category_id uuid,
  max_expense_occurred_at timestamptz,
  top_category_id uuid,
  top_category_amount bigint,
  top_recorder_user_id uuid,
  top_recorder_count bigint
)
language plpgsql
security invoker
stable
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_family public.families;
  v_start timestamptz;
  v_end timestamptz;
  v_prev_start timestamptz;
  v_prev_end timestamptz;
  v_previous_compare_end timestamptz;
  v_day_cap integer;
begin
  if v_uid is null then
    raise exception '未认证' using errcode = '28000';
  end if;
  if p_period !~ '^\d{4}-(0[1-9]|1[0-2])$' then
    raise exception '账期格式必须为 YYYY-MM' using errcode = '22007';
  end if;

  select f.* into v_family
  from public.families f
  join public.memberships m on m.family_id = f.id
  where m.user_id = v_uid and m.status = 'active'
  limit 1;
  if not found then return; end if;

  v_start := (p_period || '-01 00:00:00')::timestamp at time zone v_family.timezone;
  v_end := ((p_period || '-01')::date + interval '1 month')::timestamp at time zone v_family.timezone;
  v_prev_start := ((p_period || '-01')::date - interval '1 month')::timestamp at time zone v_family.timezone;
  v_prev_end := v_start;
  v_day_cap := extract(day from (now() at time zone v_family.timezone))::integer;
  v_previous_compare_end := case
    when p_period = to_char(now() at time zone v_family.timezone, 'YYYY-MM')
      then least(v_prev_end, v_prev_start + v_day_cap * interval '1 day')
    else v_prev_end
  end;

  return query
  with scoped as materialized (
    select t.*
    from public.transactions t
    where t.family_id = v_family.id
      and t.is_deleted = false
      and t.occurred_at >= v_prev_start
      and t.occurred_at < v_end
  ),
  current_period as materialized (
    select * from scoped where occurred_at >= v_start
  ),
  previous_period as materialized (
    select * from scoped where occurred_at < v_previous_compare_end
  ),
  earliest as (
    select to_char(min(t.occurred_at at time zone v_family.timezone), 'YYYY-MM') as period
    from public.transactions t
    where t.family_id = v_family.id and t.is_deleted = false
  ),
  totals as (
    select
      count(*)::bigint as transaction_count,
      coalesce(sum(amount) filter (where type = 'income' and source = 'normal'), 0)::bigint as income_amount,
      (
        coalesce(sum(amount) filter (where type = 'expense' and source = 'normal'), 0)
        + coalesce(sum(amount) filter (where type = 'expense' and source = 'savings_deposit'), 0)
        - coalesce(sum(amount) filter (where type = 'income' and source = 'savings_withdraw'), 0)
      )::bigint as expense_amount,
      coalesce(sum(amount) filter (where type = 'expense' and source = 'normal'), 0)::bigint as consumption_expense_amount
    from current_period
  ),
  previous_totals as (
    select
      coalesce(sum(amount) filter (where type = 'income' and source = 'normal'), 0)::bigint as income_amount,
      (
        coalesce(sum(amount) filter (where type = 'expense' and source = 'normal'), 0)
        + coalesce(sum(amount) filter (where type = 'expense' and source = 'savings_deposit'), 0)
        - coalesce(sum(amount) filter (where type = 'income' and source = 'savings_withdraw'), 0)
      )::bigint as expense_amount
    from previous_period
  ),
  max_expense as (
    select id, amount, category_id, occurred_at
    from current_period
    where type = 'expense' and source = 'normal'
    order by amount desc, occurred_at desc, id desc
    limit 1
  ),
  top_category as (
    select coalesce(l.parent_category_id, c.category_id) as category_id, sum(c.amount)::bigint as amount
    from current_period c
    left join public.family_category_layout l on l.family_id = v_family.id and l.category_id = c.category_id
    where c.type = 'expense' and c.source = 'normal'
    group by coalesce(l.parent_category_id, c.category_id)
    order by sum(c.amount) desc, category_id
    limit 1
  ),
  top_recorder as (
    select recorder_user_id, count(*)::bigint as count
    from current_period
    group by recorder_user_id
    order by count(*) desc, recorder_user_id
    limit 1
  )
  select
    earliest.period,
    totals.transaction_count,
    totals.income_amount,
    totals.expense_amount,
    totals.consumption_expense_amount,
    previous_totals.income_amount,
    previous_totals.expense_amount,
    max_expense.id,
    max_expense.amount,
    max_expense.category_id,
    max_expense.occurred_at,
    top_category.category_id,
    top_category.amount,
    top_recorder.recorder_user_id,
    top_recorder.count
  from totals
  cross join previous_totals
  cross join earliest
  left join max_expense on true
  left join top_category on true
  left join top_recorder on true;
end;
$$;

comment on function public.get_monthly_summary(text) is
  '月度总结概览。收入不含目标取出，支出含存入减取出的净额；消费分类与最大单笔仍只统计普通支出。';

-- ============================================================
-- >>> migrations/20261206170000_category_family_colors.sql
-- ============================================================
-- 分类颜色收成家族色：支出一级使用 8 个拉开距离的颜色，二级继承一级，收入共用 incomeGeneric。
-- 旧的 24 个令牌仍允许写入，已发布客户端不会因为约束变窄而无法保存；客户端读取时会折叠。
-- 已有自定义分类在这里一次性改写成所属一级的颜色。

alter table public.categories drop constraint if exists categories_color_key_check;

alter table public.categories
  add constraint categories_color_key_check
  check (
    color_key is null
    or color_key in (
      'food', 'apricot', 'coral', 'shopping', 'rose', 'entertainment',
      'plum', 'lavender', 'periwinkle', 'transit', 'sky', 'education',
      'aqua', 'mint', 'home', 'olive', 'ochre', 'amber',
      'saving', 'sand', 'medical', 'incomeGeneric', 'slate', 'social',
      'other'
    )
  );

-- 先改支出一级，再让二级复制父级。收入不论层级都共用一色。
update public.categories as category
set color_key = case category.color_key
  when 'apricot' then 'food'
  when 'amber' then 'food'
  when 'coral' then 'food'
  when 'rose' then 'shopping'
  when 'plum' then 'entertainment'
  when 'lavender' then 'entertainment'
  when 'periwinkle' then 'medical'
  when 'slate' then 'transit'
  when 'sky' then 'education'
  when 'aqua' then 'education'
  when 'mint' then 'home'
  when 'olive' then 'home'
  when 'ochre' then 'saving'
  when 'sand' then 'saving'
  when 'incomeGeneric' then 'home'
  else category.color_key
end
where not category.is_system
  and category.type = 'expense'
  and not exists (
    select 1
    from public.family_category_layout as layout
    where layout.category_id = category.id
      and layout.parent_category_id is not null
  );

update public.categories
set color_key = 'incomeGeneric'
where not is_system
  and type = 'income'
  and color_key is distinct from 'incomeGeneric';

update public.categories as child
set color_key = case
  when parent.is_system and parent.name = '餐饮' then 'food'
  when parent.is_system and parent.name = '交通' then 'transit'
  when parent.is_system and parent.name = '购物' then 'shopping'
  when parent.is_system and parent.name = '居家' then 'home'
  when parent.is_system and parent.name = '娱乐' then 'entertainment'
  when parent.is_system and parent.name = '医疗' then 'medical'
  when parent.is_system and parent.name = '教育' then 'education'
  when parent.is_system and parent.name = '人情' then 'social'
  when parent.is_system and parent.name = '其他支出' then 'other'
  when parent.name in ('储蓄·目标存入', '储蓄·目标取出') then 'saving'
  when parent.type = 'income' then 'incomeGeneric'
  else coalesce(parent.color_key, 'food')
end
from public.family_category_layout as layout
join public.categories as parent on parent.id = layout.parent_category_id
where child.id = layout.category_id
  and layout.parent_category_id is not null
  and not child.is_system
  and (parent.is_system or parent.color_key is not null);

-- ============================================================
-- >>> migrations/20261206221000_notification_read_state.sql
-- ============================================================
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

-- ============================================================
-- >>> migrations/20261206230000_budget_continues.sql
-- ============================================================
-- 月预算默认从生效月起沿用。已用仍按当月流水现算，剩余不滚入下月。
-- 已有记录视为从该月起沿用，直到同一家庭更晚的一条预算。

alter table public.budgets
  add column continues boolean not null default true,
  add column revision integer not null default 1 check (revision > 0);

comment on column public.budgets.continues is
  'true：从 period 起每个月沿用，直到更晚的预算。false：只作用于 period 当月。';
comment on column public.budgets.revision is
  '该预算行的保存版本，供并发保存比对。';
comment on column public.budgets.period is
  '生效月 YYYY-MM。是否向后沿用由 continues 决定，不是每月各存一条。';

create function private.effective_budget_id(p_family_id uuid, p_period text)
returns uuid
language sql
stable
security invoker
set search_path = ''
as $$
  select b.id
  from public.budgets b
  where b.family_id = p_family_id
    and b.period <= p_period
    and (b.continues or b.period = p_period)
  order by b.period desc
  limit 1
$$;

revoke all on function private.effective_budget_id(uuid, text) from public, anon;
grant execute on function private.effective_budget_id(uuid, text) to authenticated;

-- 分类出现在本月生效的预算上，或出现在本月之后的任意预算上。
-- 中间的「仅本月」不会截断更早的沿用额度。
create function private.category_has_current_or_future_budget(p_family_id uuid, p_category_id uuid)
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select exists (
    select 1
    from public.families f
    where f.id = p_family_id
      and (
        exists (
          select 1
          from public.budget_categories bc
          where bc.budget_id = private.effective_budget_id(
            p_family_id, to_char(now() at time zone f.timezone, 'YYYY-MM'))
            and bc.category_id = p_category_id
        )
        or exists (
          select 1
          from public.budgets b
          join public.budget_categories bc on bc.budget_id = b.id
          where b.family_id = p_family_id
            and bc.category_id = p_category_id
            and b.period > to_char(now() at time zone f.timezone, 'YYYY-MM')
        )
      )
  )
$$;

revoke all on function private.category_has_current_or_future_budget(uuid, uuid) from public, anon;
grant execute on function private.category_has_current_or_future_budget(uuid, uuid) to authenticated;

create or replace function private.validate_category_layout()
returns trigger language plpgsql set search_path = '' as $$
declare
  v_category public.categories;
  v_parent public.categories;
  v_old_parent uuid;
  v_has_history boolean;
begin
  if tg_op = 'DELETE' then
    if not exists (select 1 from public.families where id = old.family_id) then return old; end if;
    if old.is_group then raise exception '一级分类不能直接移除，请停用或隐藏'; end if;
    v_old_parent := old.parent_category_id;
    if exists (select 1 from public.budget_categories bc join public.budgets b on b.id = bc.budget_id
               where b.family_id = old.family_id and bc.category_id = v_old_parent)
       and not private.is_family_owner(old.family_id) then
      raise exception '涉及分类预算，请由户主调整分类';
    end if;
    return old;
  end if;

  if tg_op = 'UPDATE' and (new.family_id, new.category_id, new.is_group, new.legacy_entry)
     is distinct from (old.family_id, old.category_id, old.is_group, old.legacy_entry) then
    raise exception '分类层级标识不可修改';
  end if;

  select * into v_category from public.categories where id = new.category_id;
  if not found or (v_category.family_id is not null and v_category.family_id <> new.family_id)
     or v_category.status <> 'active' or v_category.name like '储蓄·%' then
    raise exception '分类不属于当前家庭或不可用';
  end if;

  if new.is_group then
    if not new.legacy_entry and (exists (select 1 from public.transactions t where t.family_id = new.family_id and t.category_id = new.category_id)
       or exists (select 1 from public.budget_categories bc join public.budgets b on b.id = bc.budget_id
                  where b.family_id = new.family_id and bc.category_id = new.category_id)) then
      raise exception '已有流水或预算的分类必须保留未细分入口';
    end if;
    if exists (select 1 from public.budget_categories bc join public.budgets b on b.id = bc.budget_id
               where b.family_id = new.family_id and bc.category_id = new.category_id)
       and not private.is_family_owner(new.family_id) then
      raise exception '已有分类预算，请由户主确认细分';
    end if;
    return new;
  end if;

  select c.* into v_parent
  from public.categories c join public.family_category_layout l
    on l.family_id = new.family_id and l.category_id = c.id and l.is_group
  where c.id = new.parent_category_id and c.status = 'active';
  if not found or v_parent.type <> v_category.type then
    raise exception '上级分类不可用或收支类型不一致';
  end if;
  if private.category_has_current_or_future_budget(new.family_id, new.category_id) then
    raise exception '该分类已有预算，请户主先调整预算后再归组';
  end if;

  if tg_op = 'UPDATE' then v_old_parent := old.parent_category_id; end if;
  select exists (select 1 from public.transactions t
                 where t.family_id = new.family_id and t.category_id = new.category_id and not t.is_deleted)
    into v_has_history;
  if v_has_history and not private.is_family_owner(new.family_id)
     and exists (select 1 from public.budget_categories bc join public.budgets b on b.id = bc.budget_id
                 where b.family_id = new.family_id
                   and bc.category_id in (new.parent_category_id, v_old_parent)) then
    raise exception '归组将影响预算，请由户主确认';
  end if;
  return new;
end;
$$;

create or replace function public.get_category_move_impact(
  p_family_id uuid, p_category_id uuid, p_parent_id uuid, p_period text
) returns jsonb language plpgsql security invoker stable set search_path = '' as $$
declare
  v_family public.families;
  v_source uuid;
  v_target uuid := coalesce(p_parent_id, p_category_id);
  v_start timestamptz;
  v_end timestamptz;
  v_category_used bigint;
  v_source_used bigint;
  v_target_used bigint;
  v_source_budget bigint;
  v_target_budget bigint;
  v_has_own_budget boolean;
  v_has_affected_budget boolean;
  v_budget_id uuid;
begin
  if not private.is_family_member(p_family_id) then raise exception '无家庭权限' using errcode = '42501'; end if;
  if p_period !~ '^\d{4}-(0[1-9]|1[0-2])$' then raise exception '账期格式无效'; end if;
  select * into v_family from public.families where id = p_family_id;
  if not exists (select 1 from public.categories where id = p_category_id and (family_id is null or family_id = p_family_id)) then
    raise exception '分类不属于当前家庭';
  end if;
  if p_parent_id is not null and not exists (
    select 1 from public.family_category_layout where family_id = p_family_id and category_id = p_parent_id and is_group
  ) then raise exception '一级分类不存在'; end if;
  select coalesce((select parent_category_id from public.family_category_layout
                   where family_id = p_family_id and category_id = p_category_id), p_category_id) into v_source;
  v_start := (p_period || '-01 00:00:00')::timestamp at time zone v_family.timezone;
  v_end := ((p_period || '-01')::date + interval '1 month')::timestamp at time zone v_family.timezone;
  select coalesce(sum(t.amount) filter (where t.category_id = p_category_id), 0),
         coalesce(sum(t.amount) filter (where coalesce(l.parent_category_id, t.category_id) = v_source), 0),
         coalesce(sum(t.amount) filter (where coalesce(l.parent_category_id, t.category_id) = v_target), 0)
    into v_category_used, v_source_used, v_target_used
  from public.transactions t
  left join public.family_category_layout l on l.family_id = t.family_id and l.category_id = t.category_id
  where t.family_id = p_family_id and not t.is_deleted and t.type = 'expense' and t.source = 'normal'
    and t.occurred_at >= v_start and t.occurred_at < v_end;
  v_budget_id := private.effective_budget_id(p_family_id, p_period);
  select max(bc.amount) filter (where bc.category_id = v_source),
         max(bc.amount) filter (where bc.category_id = v_target)
    into v_source_budget, v_target_budget
  from public.budget_categories bc
  where bc.budget_id = v_budget_id;
  select private.category_has_current_or_future_budget(p_family_id, p_category_id) into v_has_own_budget;
  select exists (select 1 from public.budget_categories bc join public.budgets b on b.id = bc.budget_id
                 where b.family_id = p_family_id and bc.category_id in (v_source, v_target))
    into v_has_affected_budget;
  return jsonb_build_object('sourceId', v_source, 'targetId', v_target, 'categoryUsed', v_category_used,
    'sourceUsed', v_source_used, 'targetUsed', v_target_used, 'sourceBudget', v_source_budget,
    'targetBudget', v_target_budget, 'hasOwnBudget', v_has_own_budget, 'hasAffectedBudget', v_has_affected_budget);
end;
$$;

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
  v_text text;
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
    v_text := '本月总预算已超支，请留意后续开支';
  elsif v_used >= ceil(v_budget.total_amount * 0.8) then
    v_threshold := '80';
    v_text := '本月总预算已用至 80%，请留意后续开支';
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
        'level', case when v_threshold = '100' then 'danger' else 'warning' end,
        'text', v_text
      )
    );
  end if;
end;
$$;

create or replace function public.get_home_dashboard(p_period text)
returns table (
  family_id uuid,
  is_owner boolean,
  budget_total_amount bigint,
  income_amount bigint,
  expense_amount bigint,
  balance_amount bigint,
  transaction_count bigint,
  budget_used_amount bigint
)
language plpgsql
security invoker
stable
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_family public.families;
  v_start timestamptz;
  v_end timestamptz;
begin
  if v_uid is null then
    raise exception '未认证' using errcode = '28000';
  end if;

  if p_period !~ '^\d{4}-(0[1-9]|1[0-2])$' then
    raise exception '账期格式必须为 YYYY-MM' using errcode = '22007';
  end if;

  select f.*
  into v_family
  from public.families f
  join public.memberships m on m.family_id = f.id
  where m.user_id = v_uid
    and m.status = 'active'
  limit 1;

  if not found then
    return;
  end if;

  v_start := (p_period || '-01 00:00:00')::timestamp at time zone v_family.timezone;
  v_end := ((p_period || '-01')::date + interval '1 month')::timestamp at time zone v_family.timezone;

  return query
  with transaction_totals as (
    select
      coalesce(sum(t.amount) filter (where t.type = 'income' and t.source = 'normal'), 0)::bigint as income_amount,
      (
        coalesce(sum(t.amount) filter (where t.type = 'expense' and t.source = 'normal'), 0)
        + coalesce(sum(t.amount) filter (where t.type = 'expense' and t.source = 'savings_deposit'), 0)
        - coalesce(sum(t.amount) filter (where t.type = 'income' and t.source = 'savings_withdraw'), 0)
      )::bigint as expense_amount,
      count(*)::bigint as transaction_count,
      coalesce(sum(t.amount) filter (where t.type = 'expense' and t.source = 'normal'), 0)::bigint as budget_used_amount
    from public.transactions t
    where t.family_id = v_family.id
      and t.is_deleted = false
      and t.occurred_at >= v_start
      and t.occurred_at < v_end
  )
  select
    v_family.id,
    v_family.owner_user_id = v_uid,
    b.total_amount,
    totals.income_amount,
    totals.expense_amount,
    (totals.income_amount - totals.expense_amount)::bigint,
    totals.transaction_count,
    totals.budget_used_amount
  from transaction_totals totals
  left join public.budgets b
    on b.id = private.effective_budget_id(v_family.id, p_period);
end;
$$;

comment on function public.get_home_dashboard(text) is
  '当前活动家庭指定账期的首页概览。预算总额取该月生效的额度；预算已用仅统计普通支出。';

drop function public.save_family_budget(uuid, text, bigint, boolean, jsonb);

create function public.save_family_budget(
  p_family_id uuid,
  p_period text,
  p_total_amount bigint,
  p_alert_enabled boolean,
  p_categories jsonb,
  p_continues boolean default null,
  p_expected_period text default null,
  p_expected_revision integer default null
) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_budget_id uuid;
  v_effective_id uuid;
  v_effective_period text;
  v_effective_revision integer;
  v_existing public.budgets;
  v_anchor text;
  v_copy_id uuid;
  v_write_continues boolean;
begin
  if (select auth.uid()) is null or not private.is_family_owner(p_family_id) then
    raise exception '仅户主可设置预算' using errcode = '42501';
  end if;
  if p_period !~ '^\d{4}-(0[1-9]|1[0-2])$' or p_total_amount <= 0
     or jsonb_typeof(p_categories) <> 'array' then raise exception '预算参数无效'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_family_id::text, 831726));
  perform 1 from public.families where id = p_family_id for update;
  if exists (
    select 1 from jsonb_to_recordset(p_categories) as item(category_id uuid, amount bigint)
    left join public.categories c on c.id = item.category_id
    left join public.family_category_layout l on l.family_id = p_family_id and l.category_id = c.id
    where c.id is null or (c.family_id is not null and c.family_id <> p_family_id)
      or c.type <> 'expense' or c.status <> 'active' or c.name like '储蓄·%'
      or item.amount is null or item.amount <= 0 or l.parent_category_id is not null
  ) then raise exception '预算只能设置给有效的一级支出分类'; end if;

  v_effective_id := private.effective_budget_id(p_family_id, p_period);
  if v_effective_id is null then
    v_effective_period := null;
    v_effective_revision := null;
  else
    select b.period, b.revision into v_effective_period, v_effective_revision
    from public.budgets b where b.id = v_effective_id;
  end if;
  if p_expected_revision is not null then
    if p_expected_revision = 0 then
      if v_effective_id is not null then
        raise exception '预算已更新，请刷新后重试' using errcode = '40001';
      end if;
    elsif v_effective_period is distinct from p_expected_period
       or v_effective_revision is distinct from p_expected_revision then
      raise exception '预算已更新，请刷新后重试' using errcode = '40001';
    end if;
  end if;

  -- 旧客户端不传 p_continues：只改这一月的金额，不删除以后的月份，也不改变沿用标记。
  if p_continues is null then
    select b.continues into v_write_continues
    from public.budgets b
    where b.family_id = p_family_id and b.period = p_period;
    if not found then
      v_write_continues := true;
    end if;
  else
    v_write_continues := p_continues;
    -- 把“仅本月”写到原本向后沿用的同一行之前，先把旧额度锚到后面第一个空月。
    if not p_continues then
    select * into v_existing from public.budgets
      where family_id = p_family_id and period = p_period;
    if found and v_existing.continues then
      select to_char(pg_catalog.min(series.month_start), 'YYYY-MM') into v_anchor
      from pg_catalog.generate_series(
        ((p_period || '-01')::date + interval '1 month')::timestamp,
        coalesce(
          (
            select (later.period || '-01')::date - interval '1 month'
            from public.budgets later
            where later.family_id = p_family_id and later.period > p_period and later.continues
            order by later.period
            limit 1
          ),
          (p_period || '-01')::date + interval '120 months'
        )::timestamp,
        interval '1 month'
      ) as series(month_start)
      where not exists (
        select 1 from public.budgets taken
        where taken.family_id = p_family_id and taken.period = to_char(series.month_start, 'YYYY-MM')
      );
      if v_anchor is not null then
        insert into public.budgets (family_id, period, total_amount, alert_enabled, continues)
          values (p_family_id, v_anchor, v_existing.total_amount, v_existing.alert_enabled, true)
          returning id into v_copy_id;
        insert into public.budget_categories (budget_id, category_id, amount)
          select v_copy_id, category_id, amount
          from public.budget_categories where budget_id = v_existing.id;
      end if;
    end if;
    else
      delete from public.budgets where family_id = p_family_id and period > p_period;
    end if;
  end if;

  insert into public.budgets (family_id, period, total_amount, alert_enabled, continues)
    values (p_family_id, p_period, p_total_amount, p_alert_enabled, v_write_continues)
    on conflict (family_id, period) do update
      set total_amount = excluded.total_amount,
          alert_enabled = excluded.alert_enabled,
          continues = excluded.continues,
          revision = public.budgets.revision + 1
    returning id into v_budget_id;
  delete from public.budget_categories where budget_id = v_budget_id;
  insert into public.budget_categories (budget_id, category_id, amount)
    select v_budget_id, category_id, amount
    from jsonb_to_recordset(p_categories) as item(category_id uuid, amount bigint);
end;
$$;

revoke all on function public.save_family_budget(uuid, text, bigint, boolean, jsonb, boolean, text, integer) from public, anon;
grant execute on function public.save_family_budget(uuid, text, bigint, boolean, jsonb, boolean, text, integer) to authenticated;

-- ============================================================
-- >>> migrations/20261206231500_budget_alert_level_only.sql
-- ============================================================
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

-- ============================================================
-- >>> migrations/20261207093735_drop_password_login_lockout.sql
-- ============================================================
-- 移除未启用的邮箱密码登录锁定
-- -----------------------------------------------------------------------------
-- password_verification_attempt 只能由 GoTrue 的 Password Verification Attempt Hook 调用。
-- 该 Hook 仅 Teams / Enterprise 可用，Free 套餐无法挂上，这张表和函数从未参与登录。
-- 登录风控继续使用 Supabase Cloud 自带限流。
-- 不收回 0036 授予 supabase_auth_admin 的 public schema usage，避免影响 Auth 的其它数据库访问。

drop function if exists public.password_verification_attempt(jsonb);

drop table if exists public.password_login_attempts;

-- ============================================================
-- >>> migrations/20261207195000_category_custom_colors.sql
-- ============================================================
-- 支出一级可以保存预设色，也可以保存取色器给出的 #RRGGBB。
-- 已有令牌保持不变，客户端按新色板解析；这里只放宽约束，不改历史行。

alter table public.categories drop constraint if exists categories_color_key_check;

alter table public.categories
  add constraint categories_color_key_check
  check (
    color_key is null
    or color_key ~ '^#[0-9A-Fa-f]{6}$'
    or color_key in (
      'food', 'apricot', 'coral', 'shopping', 'rose', 'entertainment',
      'plum', 'lavender', 'periwinkle', 'transit', 'sky', 'education',
      'aqua', 'mint', 'home', 'olive', 'ochre', 'amber',
      'saving', 'sand', 'medical', 'incomeGeneric', 'slate', 'social',
      'other', 'cyan'
    )
  );

-- ============================================================
-- >>> migrations/20261208125500_report_category_detail_sort.sql
-- ============================================================
-- 分类明细流水可按时间或金额降序分页。金额相同时再按发生时间、流水 ID 降序。
-- 新参数放在末尾并带默认值，原有按位置调用仍按时间排序。

drop function public.get_report_category_detail_v2(date, date, date, uuid[], uuid[], text, timestamptz, uuid, integer);

create function public.get_report_category_detail_v2(
  p_start date,
  p_end date,
  p_history_start date,
  p_category_ids uuid[],
  p_member_ids uuid[],
  p_type text,
  p_cursor_occurred_at timestamptz default null,
  p_cursor_id uuid default null,
  p_page_size integer default 50,
  p_sort text default 'time',
  p_cursor_amount bigint default null)
returns jsonb
language plpgsql
security invoker
stable
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_family public.families;
  v_start timestamptz;
  v_end timestamptz;
  v_history_start timestamptz;
  v_page_size integer := least(greatest(p_page_size, 1), 100);
  v_result jsonb;
begin
  if v_uid is null then raise exception '未认证' using errcode = '28000'; end if;
  if p_start >= p_end or p_history_start > p_start or cardinality(p_category_ids) = 0
     or p_type not in ('expense', 'income') or p_sort not in ('time', 'amount')
     or (
       p_sort = 'amount' and (
         (p_cursor_amount is null) <> (p_cursor_occurred_at is null)
         or (p_cursor_occurred_at is null) <> (p_cursor_id is null)
       )
     ) then
    raise exception '分类明细参数无效' using errcode = '22007';
  end if;
  select f.* into v_family from public.families f join public.memberships m on m.family_id = f.id
  where m.user_id = v_uid and m.status = 'active' limit 1;
  if not found then return '{}'::jsonb; end if;
  v_start := p_start::timestamp at time zone v_family.timezone;
  v_end := p_end::timestamp at time zone v_family.timezone;
  v_history_start := p_history_start::timestamp at time zone v_family.timezone;

  with current_rows as materialized (
      select * from public.transactions t
      where t.family_id = v_family.id and t.is_deleted = false and t.type = p_type and t.source = 'normal'
        and (cardinality(p_member_ids) = 0 or t.recorder_user_id = any(p_member_ids))
        and t.category_id = any(p_category_ids) and t.occurred_at >= v_start and t.occurred_at < v_end
    ),
    history_rows as materialized (
      select * from public.transactions t
      where t.family_id = v_family.id and t.is_deleted = false and t.type = p_type and t.source = 'normal'
        and (cardinality(p_member_ids) = 0 or t.recorder_user_id = any(p_member_ids))
        and t.category_id = any(p_category_ids) and t.occurred_at >= v_history_start and t.occurred_at < v_end
    ),
    page as (
      select id, note, amount, occurred_at from current_rows
      where case
        when p_sort = 'amount' then
          p_cursor_amount is null
          or (amount, occurred_at, id) < (p_cursor_amount, p_cursor_occurred_at, p_cursor_id)
        else
          p_cursor_occurred_at is null
          or (occurred_at, id) < (p_cursor_occurred_at, p_cursor_id)
      end
      order by
        case when p_sort = 'amount' then amount end desc,
        occurred_at desc,
        id desc
      limit v_page_size
    ),
    note_groups as (
      select jsonb_agg(jsonb_build_object('name', name, 'amount', amount, 'count', count) order by amount desc, count desc, name)
      from (
        select left(coalesce(nullif(btrim(note), ''), '未填写'), 12) as name, sum(amount)::bigint as amount, count(*)::bigint as count
        from current_rows group by left(coalesce(nullif(btrim(note), ''), '未填写'), 12)
        order by sum(amount) desc, count(*) desc, left(coalesce(nullif(btrim(note), ''), '未填写'), 12) limit 5
      ) grouped
    ),
    daily as (
      select jsonb_agg(jsonb_build_object('date', day, 'amount', amount) order by day)
      from (
        select (occurred_at at time zone v_family.timezone)::date::text as day, sum(amount)::bigint as amount
        from history_rows group by (occurred_at at time zone v_family.timezone)::date
      ) grouped
    )
  select jsonb_build_object(
      'count', (select count(*) from current_rows),
      'amount', (select coalesce(sum(amount), 0) from current_rows),
      'notes', coalesce((select * from note_groups), '[]'::jsonb),
      'days', coalesce((select * from daily), '[]'::jsonb),
      'rows', coalesce(
        (
          select jsonb_agg(
            row_value order by
              case when p_sort = 'amount' then amount end desc,
              occurred_at desc,
              id desc
          )
          from (
            select
              jsonb_build_object('id', id, 'note', note, 'amount', amount, 'occurredAt', occurred_at) as row_value,
              amount,
              occurred_at,
              id
            from page
          ) page_rows
        ),
        '[]'::jsonb
      )
    )
  into v_result;
  return v_result;
end;
$$;

revoke all on function public.get_report_category_detail_v2(date, date, date, uuid[], uuid[], text, timestamptz, uuid, integer, text, bigint) from public, anon;
grant execute on function public.get_report_category_detail_v2(date, date, date, uuid[], uuid[], text, timestamptz, uuid, integer, text, bigint) to authenticated;

commit;
