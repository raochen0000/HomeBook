import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  deleteNotifications,
  fetchAllNotifications,
  fetchUnreadNotifications,
  markNotificationsRead,
} from './notifications';

const { from } = vi.hoisted(() => ({ from: vi.fn() }));
vi.mock('@/lib/supabase', () => ({ supabase: { from } }));

function query() {
  const builder = {
    select: vi.fn(() => builder),
    update: vi.fn(() => builder),
    delete: vi.fn(() => builder),
    eq: vi.fn(() => builder),
    in: vi.fn(() => builder),
    is: vi.fn(() => builder),
    order: vi.fn(() => builder),
    limit: vi.fn(() => builder),
    then: (resolve: (value: { data: []; error: null }) => unknown) => resolve({ data: [], error: null }),
  };
  from.mockReturnValue(builder);
  return builder;
}

afterEach(() => vi.clearAllMocks());

describe('notification queries', () => {
  it('loads the latest messages without dropping ones already read', async () => {
    const builder = query();
    await fetchAllNotifications();
    expect(from).toHaveBeenCalledWith('notifications');
    expect(builder.eq).toHaveBeenCalledWith('channel', 'in_app');
    expect(builder.is).not.toHaveBeenCalled();
    expect(builder.order).toHaveBeenCalledWith('created_at', { ascending: false });
    expect(builder.limit).toHaveBeenCalledWith(100);
  });

  it('uses only unread messages for the badge and removal gate', async () => {
    const builder = query();
    await fetchUnreadNotifications();
    expect(builder.is).toHaveBeenCalledWith('read_at', null);
    expect(builder.limit).toHaveBeenCalledWith(100);
  });

  it('marks the given unread messages without deleting them', async () => {
    const builder = query();
    await markNotificationsRead(['a', 'b']);
    expect(builder.update).toHaveBeenCalledWith({ read_at: expect.any(String) });
    expect(builder.in).toHaveBeenCalledWith('id', ['a', 'b']);
    expect(builder.eq).toHaveBeenCalledWith('channel', 'in_app');
    expect(builder.is).toHaveBeenCalledWith('read_at', null);
    expect(builder.delete).not.toHaveBeenCalled();
  });

  it('does not send an update when there is nothing to mark', async () => {
    await markNotificationsRead([]);
    expect(from).not.toHaveBeenCalled();
  });

  it('clears only the ids currently shown', async () => {
    const builder = query();
    await deleteNotifications(['a', 'b']);
    expect(builder.delete).toHaveBeenCalled();
    expect(builder.in).toHaveBeenCalledWith('id', ['a', 'b']);
    expect(builder.eq).toHaveBeenCalledWith('channel', 'in_app');
  });
});
