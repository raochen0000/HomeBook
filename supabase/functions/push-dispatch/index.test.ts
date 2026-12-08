import { budgetAlertBody, describe, notificationUrl, retryDelaySeconds, timingSafeEqual } from './index.ts';

function assertEqual<T>(actual: T, expected: T): void {
  if (actual !== expected) {
    throw new Error(`Expected ${String(expected)}, received ${String(actual)}`);
  }
}

Deno.test('push-dispatch uses bounded exponential retry delays', () => {
  assertEqual(retryDelaySeconds(0), 60);
  assertEqual(retryDelaySeconds(1), 120);
  assertEqual(retryDelaySeconds(6), 3600);
  assertEqual(retryDelaySeconds(20), 3600);
});

Deno.test('push-dispatch only creates summary deep links for valid periods', () => {
  assertEqual(notificationUrl('monthly_summary', { period: '2026-09' }), '/summary?period=2026-09');
  assertEqual(notificationUrl('monthly_summary', { period: '2026-13' }), '/summary');
  assertEqual(notificationUrl('transfer', {}), '/family');
  assertEqual(notificationUrl('member_joined', {}), '/family');
});

Deno.test('push-dispatch keeps notification copy aligned with the existing transfer behavior', () => {
  const copy = describe(
    {
      id: 'notification-id',
      userId: 'new-owner-id',
      type: 'transfer',
      payload: {
        family_name: 'Home',
        new_owner_user_id: 'new-owner-id',
      },
      pushAttempts: 0,
    },
    'en',
  );

  assertEqual(copy.title, 'Owner changed');
  assertEqual(copy.body, 'You are now the owner of 「Home」');
});

Deno.test('push-dispatch describes a new member in both languages', () => {
  const named = {
    id: 'notification-id',
    userId: 'owner-id',
    type: 'member_joined' as const,
    payload: { family_name: '张家', member_name: '小陈' },
    pushAttempts: 0,
  };
  const unnamed = {
    ...named,
    payload: { family_name: 'Home' },
  };

  assertEqual(describe(named, 'zh').title, '新成员加入');
  assertEqual(describe(named, 'zh').body, '「小陈」刚刚加入了我们的小家庭');
  assertEqual(describe(unnamed, 'en').title, 'New member');
  assertEqual(describe(unnamed, 'en').body, 'A family member just joined our little family');
});

Deno.test('push-dispatch uses the same budget level for both languages', () => {
  assertEqual(budgetAlertBody('warning', false), '本月总预算已用至 80%，请留意后续开支');
  assertEqual(budgetAlertBody('warning', true), 'This month’s budget has reached 80%. Watch upcoming spending.');
  assertEqual(budgetAlertBody('danger', false), '本月总预算已超支，请留意后续开支');
  assertEqual(budgetAlertBody('danger', true), 'This month’s budget is over. Watch upcoming spending.');
  assertEqual(budgetAlertBody(undefined, false), '本月预算需要关注');
  assertEqual(budgetAlertBody(undefined, true), 'This month’s budget needs attention');
});

Deno.test('push-dispatch rejects a different Cron secret', () => {
  assertEqual(timingSafeEqual('same', 'same'), true);
  assertEqual(timingSafeEqual('different', 'same'), false);
  assertEqual(timingSafeEqual('short', 'longer'), false);
});
