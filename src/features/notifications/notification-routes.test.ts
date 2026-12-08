import { describe, expect, it } from 'vitest';

import type { Notification } from '@/api';

import { notificationHrefForItem, notificationHrefFromPushData } from './notification-routes';

function notice(type: string): Notification {
  return { type } as Notification;
}

describe('notification routes', () => {
  it('opens the family page when a new member joins', () => {
    expect(notificationHrefForItem(notice('member_joined'))).toBe('/family');
    expect(notificationHrefFromPushData({ type: 'member_joined' })).toBe('/family');
  });
});
