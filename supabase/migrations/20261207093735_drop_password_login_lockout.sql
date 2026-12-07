-- 移除未启用的邮箱密码登录锁定
-- -----------------------------------------------------------------------------
-- password_verification_attempt 只能由 GoTrue 的 Password Verification Attempt Hook 调用。
-- 该 Hook 仅 Teams / Enterprise 可用，Free 套餐无法挂上，这张表和函数从未参与登录。
-- 登录风控继续使用 Supabase Cloud 自带限流。
-- 不收回 0036 授予 supabase_auth_admin 的 public schema usage，避免影响 Auth 的其它数据库访问。

drop function if exists public.password_verification_attempt(jsonb);

drop table if exists public.password_login_attempts;
