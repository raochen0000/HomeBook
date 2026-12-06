/**
 * 邮箱密码登录的服务端失败分类。
 *
 * Supabase 使用 `email_not_confirmed` 区分「已注册但尚未确认邮箱」，此时不可回退到
 * signUp。其余凭据类 400/401 才可能是新邮箱，允许走“登录即注册”的兼容流程。
 */
export type EmailSignInFailure = {
  code?: string;
  status?: number;
  name?: string;
  message?: string;
};

export type EmailSignInNextStep = 'confirm-email' | 'rate-limited' | 'stop' | 'try-sign-up';

/** 请求没有到达可判断凭据的那一步：断网、超时或 Supabase 的可重试 fetch 失败。 */
export function isAuthTransportFailure(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const failure = error as { status?: unknown; name?: unknown; message?: unknown };
  const message = typeof failure.message === 'string' ? failure.message.toLowerCase() : '';
  return (
    failure.status === 0 ||
    failure.name === 'AuthRetryableFetchError' ||
    message.includes('network request failed') ||
    message.includes('failed to fetch') ||
    message.includes('network error') ||
    message.includes('internet connection appears to be offline') ||
    message.includes('timed out') ||
    message.includes('timeout')
  );
}

export function classifyEmailSignInFailure(error: EmailSignInFailure): EmailSignInNextStep {
  if (error.code === 'email_not_confirmed') return 'confirm-email';
  if (error.status === 429) return 'rate-limited';
  if (isAuthTransportFailure(error)) return 'stop';
  if (error.status && ![400, 401].includes(error.status)) return 'stop';
  return 'try-sign-up';
}

/**
 * 服务端拒绝的是密码规则（长度、已泄露等），不是「这组凭据不对」。
 * 登录页必须把它和凭据错误显示成同一句，避免把策略原文透出。
 */
const PASSWORD_POLICY_MESSAGE =
  /password should be at least \d+|password is known to be weak|weak and easy to guess|password is too short|signup requires a valid password/i;

export function isPasswordPolicyFailure(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const failure = error as { code?: unknown; message?: unknown };
  if (failure.code === 'weak_password') return true;
  return typeof failure.message === 'string' && PASSWORD_POLICY_MESSAGE.test(failure.message);
}

/**
 * 开启邮箱确认时，对已存在账号调用 signUp 会返回防枚举的伪用户，且没有 identity。
 * 新建的邮箱账号则会带有 email identity；不要把前者再提示为“注册成功”。
 */
export function isObfuscatedExistingSignUpUser(user: { identities?: unknown[] } | null): boolean {
  return !user?.identities?.length;
}

/** 绑定 / 更换邮箱的验证码位数，与 Cloud Email OTP Length 一致。 */
export const EMAIL_CHANGE_CODE_LENGTH = 6;

/** 同一地址重新发送邮件的最短间隔，与找回密码、注册确认邮件一致。 */
export const EMAIL_CHANGE_RESEND_SECONDS = 60;

const EMAIL_SEND_RATE_LIMIT_MESSAGE = /only request this after (\d+) seconds?/i;

/**
 * Supabase 邮件发送频率限制还要等待的秒数。
 * 文案形如 “For security purposes, you can only request this after 17 seconds.”
 * 不是这类错误时返回 null；确认是频率限制但解析不到秒数时，用本地默认间隔。
 */
export function emailSendRetryAfterSeconds(error: unknown): number | null {
  if (!error || typeof error !== 'object') return null;
  const rateLimit = error as { code?: unknown; message?: unknown };
  const message = typeof rateLimit.message === 'string' ? rateLimit.message : '';
  const matched = message.match(EMAIL_SEND_RATE_LIMIT_MESSAGE);
  const isEmailSendRateLimit = rateLimit.code === 'over_email_send_rate_limit' || matched !== null;
  if (!isEmailSendRateLimit) return null;
  const seconds = matched ? Number(matched[1]) : EMAIL_CHANGE_RESEND_SECONDS;
  if (!Number.isSafeInteger(seconds) || seconds <= 0) return EMAIL_CHANGE_RESEND_SECONDS;
  return seconds;
}

/**
 * 距离可以再次发送还要等的秒数。
 * 没有发送时间或时间无法解析时返回 0；时钟超前时按完整间隔计算，避免立刻连发。
 */
export function emailChangeResendCooldown(sentAt: string | null | undefined, now = Date.now()): number {
  if (!sentAt) return 0;
  const sent = Date.parse(sentAt);
  if (!Number.isFinite(sent)) return 0;
  const elapsed = Math.floor((now - sent) / 1000);
  if (elapsed < 0) return EMAIL_CHANGE_RESEND_SECONDS;
  return Math.max(0, EMAIL_CHANGE_RESEND_SECONDS - elapsed);
}
