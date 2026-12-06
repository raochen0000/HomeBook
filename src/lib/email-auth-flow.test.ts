import { describe, expect, it } from 'vitest';

import {
  classifyEmailSignInFailure,
  EMAIL_CHANGE_RESEND_SECONDS,
  emailChangeResendCooldown,
  emailSendRetryAfterSeconds,
  isObfuscatedExistingSignUpUser,
  isPasswordPolicyFailure,
} from './email-auth-flow';

describe('email password auth fallback', () => {
  it('does not retry sign-up for an unconfirmed email', () => {
    expect(classifyEmailSignInFailure({ code: 'email_not_confirmed', status: 400 })).toBe('confirm-email');
  });

  it('only retries sign-up for credential-style failures', () => {
    expect(classifyEmailSignInFailure({ code: 'invalid_credentials', status: 400 })).toBe('try-sign-up');
    expect(classifyEmailSignInFailure({ status: 500 })).toBe('stop');
    expect(classifyEmailSignInFailure({ status: 429 })).toBe('rate-limited');
  });

  it('does not treat a transport failure as a new account', () => {
    expect(classifyEmailSignInFailure({ status: 0, name: 'AuthRetryableFetchError' })).toBe('stop');
    expect(classifyEmailSignInFailure({ message: 'Network request failed' })).toBe('stop');
    expect(classifyEmailSignInFailure({ message: 'The request timed out.' })).toBe('stop');
  });

  it('recognizes Supabase obfuscated existing users', () => {
    expect(isObfuscatedExistingSignUpUser({ identities: [] })).toBe(true);
    expect(isObfuscatedExistingSignUpUser({ identities: [{}] })).toBe(false);
  });

  it('treats password-policy rejections as policy failures, not bad credentials', () => {
    expect(
      isPasswordPolicyFailure({
        code: 'weak_password',
        status: 422,
        message: 'Password should be at least 6 characters',
      }),
    ).toBe(true);
    expect(
      isPasswordPolicyFailure({
        message: 'Password is known to be weak and easy to guess, please choose a different one.',
      }),
    ).toBe(true);
    expect(isPasswordPolicyFailure({ code: 'invalid_credentials', message: 'Invalid login credentials' })).toBe(false);
    expect(isPasswordPolicyFailure({ message: 'Network request failed' })).toBe(false);
    expect(isPasswordPolicyFailure(null)).toBe(false);
  });
});

describe('email change resend cooldown', () => {
  const sentAt = '2026-10-24T12:00:00.000Z';
  const sent = Date.parse(sentAt);

  it('allows resend when the last send time is missing or unreadable', () => {
    expect(emailChangeResendCooldown(null)).toBe(0);
    expect(emailChangeResendCooldown('not-a-date')).toBe(0);
  });

  it('counts down from the last send and then allows resend', () => {
    expect(emailChangeResendCooldown(sentAt, sent)).toBe(EMAIL_CHANGE_RESEND_SECONDS);
    expect(emailChangeResendCooldown(sentAt, sent + 10_000)).toBe(EMAIL_CHANGE_RESEND_SECONDS - 10);
    expect(emailChangeResendCooldown(sentAt, sent + EMAIL_CHANGE_RESEND_SECONDS * 1000)).toBe(0);
  });

  it('waits a full interval when the device clock is behind the send time', () => {
    expect(emailChangeResendCooldown(sentAt, sent - 5_000)).toBe(EMAIL_CHANGE_RESEND_SECONDS);
  });
});

describe('email send rate limit', () => {
  it('reads the remaining seconds from the Supabase security message', () => {
    expect(
      emailSendRetryAfterSeconds({
        status: 429,
        code: 'over_email_send_rate_limit',
        message: 'For security purposes, you can only request this after 17 seconds.',
      }),
    ).toBe(17);
    expect(
      emailSendRetryAfterSeconds({
        message: 'For security purposes, you can only request this after 1 second.',
      }),
    ).toBe(1);
  });

  it('uses the local interval when the rate-limit message has no seconds', () => {
    expect(
      emailSendRetryAfterSeconds({
        code: 'over_email_send_rate_limit',
        message: 'For security purposes, you can only request this later.',
      }),
    ).toBe(EMAIL_CHANGE_RESEND_SECONDS);
  });

  it('ignores unrelated auth errors', () => {
    expect(emailSendRetryAfterSeconds({ status: 429, message: 'Email rate limit exceeded' })).toBeNull();
    expect(emailSendRetryAfterSeconds({ message: 'For security purposes, this action is blocked.' })).toBeNull();
    expect(emailSendRetryAfterSeconds(new Error('network'))).toBeNull();
    expect(emailSendRetryAfterSeconds(null)).toBeNull();
  });
});
