// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllEnvs(); });
const configured = { FILE_STORAGE_BACKEND: 'supabase', SUPABASE_URL: 'https://project.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'test', SUPABASE_STORAGE_BUCKET: 'private' };
it.each([
  {},
  { ...configured, FILE_STORAGE_BACKEND: 'off' },
  ...['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_STORAGE_BUCKET'].map((key) => ({ ...configured, [key]: '' })),
])('does not start for incomplete file storage settings', async (env) => {
  vi.resetModules();
  const info = vi.spyOn(console, 'info').mockImplementation(() => {});
  const { startPrivateFileCleanupScheduler } = await import('./privateFileCleanupScheduler');
  expect(startPrivateFileCleanupScheduler(env, vi.fn())).toBe(false);
  expect(info).toHaveBeenCalledWith('Private file cleanup scheduler skipped: file storage is not configured');
});
it('starts once, jitters, and continues after generalized failure logging', async () => {
  vi.useFakeTimers(); vi.resetModules();
  vi.spyOn(Math, 'random').mockReturnValue(0.5);
  const log = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const info = vi.spyOn(console, 'info').mockImplementation(() => {});
  const run = vi.fn().mockRejectedValueOnce(new Error('sensitive details')).mockResolvedValue(undefined);
  const { startPrivateFileCleanupScheduler, CLEANUP_INTERVAL_MS } = await import('./privateFileCleanupScheduler');
  expect(startPrivateFileCleanupScheduler(configured, run)).toBe(true);
  expect(info).toHaveBeenCalledWith('Private file cleanup scheduler started');
  expect(startPrivateFileCleanupScheduler(configured, run)).toBe(false);
  expect(info).toHaveBeenCalledWith('Private file cleanup scheduler skipped: already started');
  await vi.advanceTimersByTimeAsync(CLEANUP_INTERVAL_MS);
  expect(run).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(30_000);
  expect(run).toHaveBeenCalledTimes(1);
  expect(log).toHaveBeenCalledWith('Private file cleanup failed');
  await vi.advanceTimersByTimeAsync(CLEANUP_INTERVAL_MS + 30_000);
  expect(run).toHaveBeenCalledTimes(2);
  vi.clearAllTimers();
});
it('starts from the instrumentation path when process.env.NEXT_RUNTIME is undefined', async () => {
  vi.useFakeTimers(); vi.resetModules();
  vi.stubEnv('NEXT_RUNTIME', undefined);
  vi.stubEnv('FILE_STORAGE_BACKEND', configured.FILE_STORAGE_BACKEND);
  vi.stubEnv('SUPABASE_URL', configured.SUPABASE_URL);
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', configured.SUPABASE_SERVICE_ROLE_KEY);
  vi.stubEnv('SUPABASE_STORAGE_BUCKET', configured.SUPABASE_STORAGE_BUCKET);
  expect(process.env.NEXT_RUNTIME).toBeUndefined();
  const info = vi.spyOn(console, 'info').mockImplementation(() => {});
  const run = vi.fn().mockResolvedValue(undefined);
  const { startPrivateFileCleanupScheduler } = await import('./privateFileCleanupScheduler');
  expect(startPrivateFileCleanupScheduler(process.env, run)).toBe(true);
  expect(info).toHaveBeenCalledWith('Private file cleanup scheduler started');
});
it('starts even if a leftover NEXT_RUNTIME=edge value is present on env', async () => {
  vi.useFakeTimers(); vi.resetModules();
  vi.spyOn(console, 'info').mockImplementation(() => {});
  const { startPrivateFileCleanupScheduler } = await import('./privateFileCleanupScheduler');
  expect(startPrivateFileCleanupScheduler({ ...configured, NEXT_RUNTIME: 'edge' }, vi.fn())).toBe(true);
});
