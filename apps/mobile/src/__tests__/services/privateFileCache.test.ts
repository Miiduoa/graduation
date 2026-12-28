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

test('does not write or delete a file when already cancelled', async () => {
  const controller = new AbortController();
  controller.abort();
  await expect(cachePrivateBlob(new Blob(['private']), 'media.txt', controller.signal))
    .rejects.toMatchObject({ name: 'AbortError' });
  expect(FileSystem.writeAsStringAsync).not.toHaveBeenCalled();
  expect(FileSystem.deleteAsync).not.toHaveBeenCalled();
});

test('removes a file if cancellation occurs during the native write', async () => {
  const controller = new AbortController();
  jest.mocked(FileSystem.writeAsStringAsync).mockImplementationOnce(async () => {
    controller.abort();
  });
  await expect(cachePrivateBlob(new Blob(['private']), 'media.txt', controller.signal))
    .rejects.toMatchObject({ name: 'AbortError' });
  const [uri] = jest.mocked(FileSystem.writeAsStringAsync).mock.calls[0];
  expect(FileSystem.deleteAsync).toHaveBeenCalledTimes(1);
  expect(FileSystem.deleteAsync).toHaveBeenCalledWith(uri, { idempotent: true });
});


test('cancels encoding even when native abort never emits an event', async () => {
  const original = global.FileReader;
  const controller = new AbortController();
  const reader = { onload: null, onerror: null, onabort: null,
    readAsDataURL: jest.fn(), abort: jest.fn() };
  global.FileReader = jest.fn(() => reader) as unknown as typeof FileReader;
  try {
    const pending = cachePrivateBlob(new Blob(['private']), 'media.txt', controller.signal);
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(reader.abort).toHaveBeenCalledTimes(1);
    expect(reader.onload).toBeNull();
    expect(reader.onerror).toBeNull();
    expect(reader.onabort).toBeNull();
    expect(FileSystem.writeAsStringAsync).not.toHaveBeenCalled();
  } finally { global.FileReader = original; }
});

test.each([
  null,
  'not-a-data-url',
  'data:text/plain,private',
  'data:text/plain;base64,',
  'data:text/plain;base64,!!!!!!!!!!==',
  'data:text/plain;base64,cHJpdmF0',
  'data:text/plain;base64,cHJpdmF0ZWFh',
  'data:text/plain;base64,cHJp=mF0ZQ==',
  'data:text/plain;base64,cHJpdmF0ZXE=',
  'data:text/plain;base64,cHJpdmF0ZR==',
  'data:text/plain;base64,cHJpdmF0ZQ',
])('rejects invalid native data URL %s before writing', async (result) => {
  const original = global.FileReader;
  const reader = { result, onload: null as (() => void) | null, onerror: null, onabort: null,
    readAsDataURL: () => reader.onload?.(), abort: jest.fn() };
  global.FileReader = jest.fn(() => reader) as unknown as typeof FileReader;
  try {
    await expect(cachePrivateBlob(new Blob(['private']), 'media.txt')).rejects.toThrow('無法讀取檔案');
    expect(FileSystem.writeAsStringAsync).not.toHaveBeenCalled();
    expect(FileSystem.deleteAsync).not.toHaveBeenCalled();
    expect(reader.onload).toBeNull();
  } finally { global.FileReader = original; }
});

test('allows an explicitly empty data URL for an empty blob', async () => {
  const original = global.FileReader;
  const reader = { result: 'data:;base64,', onload: null as (() => void) | null, onerror: null, onabort: null,
    readAsDataURL: () => reader.onload?.(), abort: jest.fn() };
  global.FileReader = jest.fn(() => reader) as unknown as typeof FileReader;
  try {
    const cached = await cachePrivateBlob(new Blob([]), 'empty.txt');
    expect(FileSystem.writeAsStringAsync).toHaveBeenCalledWith(cached.uri, '', { encoding: 'base64' });
    await cached.dispose();
  } finally { global.FileReader = original; }
});

// Same-length data with nonzero unused pad bits must not reach native storage.
test.each([
  { data: 'a', encoded: 'YQ==', valid: true },
  { data: 'a', encoded: 'YR==', valid: false },
  { data: 'ab', encoded: 'YWI=', valid: true },
  { data: 'ab', encoded: 'YWJ=', valid: false },
])('checks canonical padding for $encoded', async ({ data, encoded, valid }) => {
  const original = global.FileReader;
  const reader = { result: `data:text/plain;base64,${encoded}`, onload: null as (() => void) | null,
    onerror: null, onabort: null, readAsDataURL: () => reader.onload?.(), abort: jest.fn() };
  global.FileReader = jest.fn(() => reader) as unknown as typeof FileReader;
  try {
    const pending = cachePrivateBlob(new Blob([data]), 'media.txt');
    if (!valid) {
      await expect(pending).rejects.toThrow('無法讀取檔案');
      expect(FileSystem.writeAsStringAsync).not.toHaveBeenCalled();
      expect(FileSystem.deleteAsync).not.toHaveBeenCalled();
      return;
    }
    const cached = await pending;
    expect(FileSystem.writeAsStringAsync).toHaveBeenCalledWith(cached.uri, encoded, { encoding: 'base64' });
    await cached.dispose();
    expect(FileSystem.deleteAsync).toHaveBeenCalledWith(cached.uri, { idempotent: true });
  } finally { global.FileReader = original; }
});
