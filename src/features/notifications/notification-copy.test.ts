import { describe, expect, it } from 'vitest';

import { budgetAlertBodyKey, memberJoinedName } from './notification-copy';

describe('budget alert copy', () => {
  it('uses the localized 80% message for a warning', () => {
    expect(budgetAlertBodyKey('warning')).toBe('notifications.budgetNear');
  });

  it('uses the localized over-budget message for a danger alert', () => {
    expect(budgetAlertBodyKey('danger')).toBe('notifications.budgetOver');
  });

  it('falls back to the generic message when the level is missing', () => {
    expect(budgetAlertBodyKey(undefined)).toBe('notifications.budgetBody');
  });
});

describe('member joined name', () => {
  it('keeps a real nickname', () => {
    expect(memberJoinedName('  小陈  ')).toBe('小陈');
  });

  it('drops a blank nickname so the copy can use the generic member label', () => {
    expect(memberJoinedName('   ')).toBeNull();
    expect(memberJoinedName(null)).toBeNull();
  });
});
