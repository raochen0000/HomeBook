import { expect, it, vi } from 'vitest';

import { registerDeviceToken } from './device-tokens';

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock('@/lib/supabase', () => ({ supabase: { rpc } }));
vi.mock('@react-native-async-storage/async-storage', () => ({ default: {} }));

it('registers both supported push providers as iOS devices', async () => {
  rpc.mockResolvedValue({ error: null });

  await registerDeviceToken('expo-token');
  await registerDeviceToken('apns-token', 'apns');

  expect(rpc).toHaveBeenNthCalledWith(1, 'register_device_token', {
    p_token: 'expo-token',
    p_platform: 'ios',
    p_provider: 'expo',
    p_locale: 'zh',
  });
  expect(rpc).toHaveBeenNthCalledWith(2, 'register_device_token', {
    p_token: 'apns-token',
    p_platform: 'ios',
    p_provider: 'apns',
    p_locale: 'zh',
  });
});
