import { describe, expect, it } from 'vitest';

import { notificationCenterActions } from './center-actions';

describe('notification center actions', () => {
  it('hides both actions when the list is empty', () => {
    expect(notificationCenterActions([])).toEqual({ showMarkAllRead: false, showClearAll: false });
  });

  it('keeps only clear-all when every visible message is read', () => {
    expect(notificationCenterActions([{ read_at: '2026-12-06T00:00:00Z' }])).toEqual({
      showMarkAllRead: false,
      showClearAll: true,
    });
  });

  it('shows both actions when the list still has an unread message', () => {
    expect(notificationCenterActions([{ read_at: '2026-12-06T00:00:00Z' }, { read_at: null }])).toEqual({
      showMarkAllRead: true,
      showClearAll: true,
    });
  });
});
