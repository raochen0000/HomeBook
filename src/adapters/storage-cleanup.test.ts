import { beforeEach, describe, expect, it, vi } from 'vitest';
import { pickAndUploadAvatar, removeTemporaryImage } from './storage';

const mocks = vi.hoisted(() => ({
  deleteFile: vi.fn(),
  save: vi.fn(),
  upload: vi.fn(),
}));

vi.mock('expo-file-system/legacy', () => ({
  cacheDirectory: 'file:///app/cache/',
  deleteAsync: mocks.deleteFile,
}));
vi.mock('expo-image-picker', () => ({
  requestMediaLibraryPermissionsAsync: async () => ({ granted: true }),
  launchImageLibraryAsync: async () => ({
    canceled: false,
    assets: [{ uri: 'file:///app/cache/ImagePicker/picked.jpg' }],
  }),
}));
vi.mock('expo-image-manipulator', () => ({
  SaveFormat: { JPEG: 'jpeg' },
  ImageManipulator: {
    manipulate: () => ({ resize: vi.fn(), renderAsync: async () => ({ saveAsync: mocks.save }) }),
  },
}));
vi.mock('@/lib/supabase', () => ({
  supabase: { storage: { from: () => ({ upload: mocks.upload }) } },
}));

describe('temporary image cleanup', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.deleteFile.mockResolvedValue(undefined);
    mocks.save.mockResolvedValue({ uri: 'file:///app/cache/ImageManipulator/output.jpg', base64: 'YQ==' });
    mocks.upload.mockResolvedValue({ error: new Error('offline') });
  });

  it('removes generated files after a failed upload without changing the upload error', async () => {
    await expect(pickAndUploadAvatar('user-1')).rejects.toThrow('offline');
    expect(mocks.deleteFile).toHaveBeenCalledWith('file:///app/cache/ImageManipulator/output.jpg', {
      idempotent: true,
    });
    expect(mocks.deleteFile).toHaveBeenCalledWith('file:///app/cache/ImagePicker/picked.jpg', {
      idempotent: true,
    });
  });

  it('only deletes files in the known image cache directories', () => {
    removeTemporaryImage('file:///app/cache/ImagePicker/../other.jpg');
    removeTemporaryImage('file:///app/cache/ImagePicker/%2e%2e/other.jpg');
    removeTemporaryImage('file:///photos/original.jpg');
    removeTemporaryImage('file:///app/cache/ImagePicker/photo.jpg');
    expect(mocks.deleteFile).toHaveBeenCalledTimes(1);
    expect(mocks.deleteFile).toHaveBeenCalledWith('file:///app/cache/ImagePicker/photo.jpg', { idempotent: true });
  });
});
