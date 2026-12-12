// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  isTronClassRetentionSchedulerReady, startTronClassRetentionScheduler,
  TRONCLASS_RETENTION_INTERVAL_MS, waitForTronClassRetentionFirstSweep,
} from './tronClassRetentionScheduler';
import { createTronClassRetentionWorker, type TronClassRetentionStore } from './tronClassRetention';
import { CAMPUS_LOGIN_HANDOFF_COLLECTION } from './campusLoginHandoff';

vi.mock('server-only', () => ({}));
beforeEach(() => vi.stubGlobal('__tronClassRetentionScheduler', undefined));
afterEach(() => {
  vi.clearAllTimers(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs();
});

const configured = { NODE_ENV: process.env.NODE_ENV, TRONCLASS_RETENTION_ENABLED: 'true' };
const successful = { scanned: 0, deleted: 0, skipped: false };

it.each([
  {}, { NEXT_RUNTIME: 'nodejs' },
  { ...configured, TRONCLASS_RETENTION_ENABLED: 'false' },
  { ...configured, TRONCLASS_RETENTION_ENABLED: 'TRUE' },
])('does not schedule without explicit supported configuration: %j', async env => {
  const info = vi.spyOn(console, 'info').mockImplementation(() => {});
  const run = vi.fn().mockResolvedValue(successful);
  expect(startTronClassRetentionScheduler({ NODE_ENV: process.env.NODE_ENV, ...env }, run)).toBe(false);
  await waitForTronClassRetentionFirstSweep();
  expect(run).not.toHaveBeenCalled();
  expect(isTronClassRetentionSchedulerReady()).toBe(false);
  expect(info).toHaveBeenCalledWith('TronClass retention scheduler skipped: retention is not enabled');
});

it('starts the first sweep asynchronously and schedules later sweeps with jitter after completion', async () => {
  vi.useFakeTimers();
  vi.spyOn(Math, 'random').mockReturnValue(0.5);
  const info = vi.spyOn(console, 'info').mockImplementation(() => {});
  let complete!: (result: typeof successful) => void;
  const slow = new Promise<typeof successful>(resolve => { complete = resolve; });
  const run = vi.fn().mockReturnValueOnce(slow).mockResolvedValue(successful);
  expect(startTronClassRetentionScheduler(configured, run)).toBe(true);
  expect(info).toHaveBeenCalledWith('TronClass retention scheduler started');
  expect(startTronClassRetentionScheduler(configured, run)).toBe(false);
  expect(info).toHaveBeenCalledWith('TronClass retention scheduler skipped: already started');
  expect(run).not.toHaveBeenCalled();
  await Promise.resolve();
  expect(run).toHaveBeenCalledTimes(1);
  expect(isTronClassRetentionSchedulerReady()).toBe(false);
  await vi.advanceTimersByTimeAsync(TRONCLASS_RETENTION_INTERVAL_MS * 3);
  expect(run).toHaveBeenCalledTimes(1);

  const waiting = waitForTronClassRetentionFirstSweep();
  complete(successful);
  await waiting;
  expect(isTronClassRetentionSchedulerReady()).toBe(true);
  expect(info).toHaveBeenCalledWith('TronClass retention batch completed', { scanned: 0, deleted: 0, retained: 0 });
  expect(vi.getTimerCount()).toBe(1);
  await vi.advanceTimersByTimeAsync(TRONCLASS_RETENTION_INTERVAL_MS + 29_999);
  expect(run).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(run).toHaveBeenCalledTimes(2);
});

it('starts from the instrumentation path when process.env.NEXT_RUNTIME is undefined', async () => {
  vi.useFakeTimers();
  vi.stubEnv('NEXT_RUNTIME', undefined);
  vi.stubEnv('TRONCLASS_RETENTION_ENABLED', 'true');
  expect(process.env.NEXT_RUNTIME).toBeUndefined();
  const info = vi.spyOn(console, 'info').mockImplementation(() => {});
  const run = vi.fn().mockResolvedValue(successful);
  expect(startTronClassRetentionScheduler(process.env, run)).toBe(true);
  expect(info).toHaveBeenCalledWith('TronClass retention scheduler started');
  await waitForTronClassRetentionFirstSweep();
  expect(run).toHaveBeenCalledTimes(1);
  expect(isTronClassRetentionSchedulerReady()).toBe(true);
});

it('requires the actual handoff collection batch before readiness and reports only safe aggregate counts', async () => {
  vi.useFakeTimers();
  vi.spyOn(Math, 'random').mockReturnValue(0);
  const info = vi.spyOn(console, 'info').mockImplementation(() => {});
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  let handoffsAvailable = false;
  const visited: string[] = [];
  const db = {
    collection(path: string) {
      const query = {
        where: () => query, orderBy: () => query, limit: () => query,
        async get() {
          visited.push(path);
          if (path === CAMPUS_LOGIN_HANDOFF_COLLECTION && !handoffsAvailable)
            throw new Error('synthetic private source/session values');
          return { docs: [] };
        },
      };
      return query;
    },
  } as unknown as TronClassRetentionStore;
  startTronClassRetentionScheduler(configured, createTronClassRetentionWorker({ db }));
  await waitForTronClassRetentionFirstSweep();
  expect(visited).toContain(CAMPUS_LOGIN_HANDOFF_COLLECTION);
  expect(isTronClassRetentionSchedulerReady()).toBe(false);
  expect(warn.mock.calls).toEqual([['TronClass retention failed']]);
  expect(info.mock.calls).not.toContainEqual(['TronClass retention batch completed', expect.anything()]);

  handoffsAvailable = true;
  await vi.advanceTimersByTimeAsync(TRONCLASS_RETENTION_INTERVAL_MS);
  expect(isTronClassRetentionSchedulerReady()).toBe(true);
  expect(info).toHaveBeenCalledWith('TronClass retention batch completed', { scanned: 0, deleted: 0, retained: 0 });
});

it('starts even if a leftover NEXT_RUNTIME=edge value is present on env', async () => {
  vi.useFakeTimers();
  vi.spyOn(console, 'info').mockImplementation(() => {});
  const run = vi.fn().mockResolvedValue(successful);
  expect(startTronClassRetentionScheduler({ ...configured, NEXT_RUNTIME: 'edge' }, run)).toBe(true);
});

it('bounds the initial wait even when the first sweep is still running', async () => {
  vi.useFakeTimers();
  const run = vi.fn(() => new Promise<typeof successful>(() => {}));
  startTronClassRetentionScheduler(configured, run);
  const completedWait = vi.fn();
  const waiting = waitForTronClassRetentionFirstSweep().then(completedWait);
  await vi.advanceTimersByTimeAsync(2_999);
  expect(completedWait).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  await waiting;
  expect(run).toHaveBeenCalledOnce();
  expect(isTronClassRetentionSchedulerReady()).toBe(false);
});

it('requires a complete sweep and expires readiness while later sweeps fail', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(0);
  vi.spyOn(Math, 'random').mockReturnValue(0);
  const log = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const failure = new Error('synthetic provider failure');
  const run = vi.fn().mockRejectedValue(failure)
    .mockRejectedValueOnce(failure)
    .mockResolvedValueOnce({ ...successful, skipped: true })
    .mockResolvedValueOnce(successful);
  startTronClassRetentionScheduler(configured, run);
  await waitForTronClassRetentionFirstSweep();
  expect(log.mock.calls).toEqual([['TronClass retention failed']]);
  expect(isTronClassRetentionSchedulerReady()).toBe(false);
  await vi.advanceTimersByTimeAsync(TRONCLASS_RETENTION_INTERVAL_MS);
  expect(isTronClassRetentionSchedulerReady()).toBe(false);
  await vi.advanceTimersByTimeAsync(TRONCLASS_RETENTION_INTERVAL_MS);
  expect(isTronClassRetentionSchedulerReady()).toBe(true);
  await vi.advanceTimersByTimeAsync(30 * 60_000);
  expect(isTronClassRetentionSchedulerReady()).toBe(true);
  await vi.advanceTimersByTimeAsync(1);
  expect(isTronClassRetentionSchedulerReady()).toBe(false);
  run.mockResolvedValueOnce(successful);
  await vi.advanceTimersByTimeAsync(TRONCLASS_RETENTION_INTERVAL_MS);
  expect(isTronClassRetentionSchedulerReady()).toBe(true);
});
