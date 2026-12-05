// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.clearAllTimers();
  vi.useRealTimers();
});

it('starts real schedulers from the Node instrumentation path when NEXT_RUNTIME is unset', async () => {
  vi.stubEnv('NEXT_RUNTIME', undefined);
  expect(process.env.NEXT_RUNTIME).toBeUndefined();
  const info = vi.spyOn(console, 'info').mockImplementation(() => {});
  const { startNodeSchedulers } = await import('./instrumentation-node');
  await startNodeSchedulers();
  expect(info.mock.calls).toEqual(expect.arrayContaining([
    ['Private file cleanup scheduler skipped: file storage is not configured'],
    ['TronClass platform closure scheduler skipped: worker is not configured'],
    ['TronClass retention scheduler skipped: retention is not enabled'],
  ]));
});
