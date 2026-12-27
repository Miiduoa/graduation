import * as FileSystem from 'expo-file-system/legacy';
import { cachePrivateBlob } from '../../services/privateFileCache';

jest.mock('expo-file-system/legacy', () => ({
  cacheDirectory: 'file:///cache/',
  EncodingType: { Base64: 'base64' },
  writeAsStringAsync: jest.fn(),
  deleteAsync: jest.fn(),
}));

beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(FileSystem.writeAsStringAsync).mockResolvedValue(undefined);
  jest.mocked(FileSystem.deleteAsync).mockResolvedValue(undefined);
});

test('removes the candidate URI after a failed private cache write', async () => {
  const failure = new Error('write failed');
  jest.mocked(FileSystem.writeAsStringAsync).mockRejectedValueOnce(failure);
  await expect(cachePrivateBlob(new Blob(['private']), 'media.txt')).rejects.toBe(failure);
  const [uri] = jest.mocked(FileSystem.writeAsStringAsync).mock.calls[0];
  expect(FileSystem.deleteAsync).toHaveBeenCalledWith(uri, { idempotent: true });
});

test('preserves the write error when cleanup also fails', async () => {
  const failure = new Error('write failed');
  jest.mocked(FileSystem.writeAsStringAsync).mockRejectedValueOnce(failure);
  jest.mocked(FileSystem.deleteAsync).mockRejectedValueOnce(new Error('cleanup failed'));
  await expect(cachePrivateBlob(new Blob(['private']), 'media.txt')).rejects.toBe(failure);
  expect(FileSystem.deleteAsync).toHaveBeenCalledTimes(1);
});

test('keeps a successful cache entry until the caller disposes it', async () => {
  const cached = await cachePrivateBlob(new Blob(['private']), 'media.txt');
  expect(FileSystem.deleteAsync).not.toHaveBeenCalled();
  await cached.dispose();
  expect(FileSystem.deleteAsync).toHaveBeenCalledWith(cached.uri, { idempotent: true });
});
