// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));

const configured = { TRONCLASS_PLATFORM_CLOSURE_WORKER_ENABLED: 'true',
  TRONCLASS_PLATFORM_CLOSURE_DATABASE_URL: 'postgresql://synthetic:synthetic@127.0.0.1:5432/synthetic' };
const processState = globalThis as typeof globalThis & { __tronClassPlatformClosureScheduler?: unknown };
afterEach(() => {
  vi.clearAllTimers(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllEnvs();
  delete processState.__tronClassPlatformClosureScheduler;
});

describe('opt-in platform closure scheduler', () => {
  it.each([{},
    { ...configured, TRONCLASS_PLATFORM_CLOSURE_WORKER_ENABLED: 'false' },
    { ...configured, TRONCLASS_PLATFORM_CLOSURE_DATABASE_URL: '' },
  ])('does not start for missing dedicated configuration: %j', async env => {
    vi.resetModules();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'info').mockImplementation(() => {});
    const { startTronClassPlatformClosureScheduler } = await import('./tronClassPlatformClosureScheduler');
    expect(startTronClassPlatformClosureScheduler(env, vi.fn())).toBe(false);
  });

  it('starts from the instrumentation path when process.env.NEXT_RUNTIME is undefined', async () => {
    vi.useFakeTimers(); vi.resetModules();
    vi.stubEnv('NEXT_RUNTIME', undefined);
    vi.stubEnv('TRONCLASS_PLATFORM_CLOSURE_WORKER_ENABLED', configured.TRONCLASS_PLATFORM_CLOSURE_WORKER_ENABLED);
    vi.stubEnv('TRONCLASS_PLATFORM_CLOSURE_DATABASE_URL', configured.TRONCLASS_PLATFORM_CLOSURE_DATABASE_URL);
    expect(process.env.NEXT_RUNTIME).toBeUndefined();
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    const run = vi.fn().mockResolvedValue(undefined);
    const { startTronClassPlatformClosureScheduler } = await import('./tronClassPlatformClosureScheduler');
    expect(startTronClassPlatformClosureScheduler(process.env, run)).toBe(true);
    expect(info).toHaveBeenCalledWith('TronClass platform closure scheduler started');
    await vi.advanceTimersByTimeAsync(0);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('starts even if a leftover NEXT_RUNTIME=edge value is present on env', async () => {
    vi.useFakeTimers(); vi.resetModules();
    vi.spyOn(console, 'info').mockImplementation(() => {});
    const { startTronClassPlatformClosureScheduler } = await import('./tronClassPlatformClosureScheduler');
    expect(startTronClassPlatformClosureScheduler({ ...configured, NEXT_RUNTIME: 'edge' }, vi.fn())).toBe(true);
  });

  it('logs a skip reason when the worker is not enabled', async () => {
    vi.resetModules();
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    const { startTronClassPlatformClosureScheduler } = await import('./tronClassPlatformClosureScheduler');
    expect(startTronClassPlatformClosureScheduler({}, vi.fn())).toBe(false);
    expect(info).toHaveBeenCalledWith('TronClass platform closure scheduler skipped: worker is not configured');
  });

  it('reports enabled but invalid configuration without exposing the dedicated connection string', async () => {
    vi.resetModules();
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { startTronClassPlatformClosureScheduler } = await import('./tronClassPlatformClosureScheduler');
    expect(startTronClassPlatformClosureScheduler({ ...configured,
      TRONCLASS_PLATFORM_CLOSURE_DATABASE_URL: 'https://private-password@private-host/db' }, vi.fn())).toBe(false);
    expect(warning).toHaveBeenCalledExactlyOnceWith('TronClass platform account cleanup configuration is invalid');
  });

  it('stays not-ready when the dedicated URL is a Neon transaction pooler host', async () => {
    vi.resetModules();
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const run = vi.fn();
    const { startTronClassPlatformClosureScheduler, isTronClassPlatformClosureSchedulerReady } =
      await import('./tronClassPlatformClosureScheduler');
    expect(startTronClassPlatformClosureScheduler({ ...configured,
      TRONCLASS_PLATFORM_CLOSURE_DATABASE_URL:
        'postgresql://synthetic:synthetic@ep-cool-123-pooler.ap-southeast-1.aws.neon.tech/neondb' }, run)).toBe(false);
    expect(isTronClassPlatformClosureSchedulerReady()).toBe(false);
    expect(run).not.toHaveBeenCalled();
    expect(warning).toHaveBeenCalledExactlyOnceWith(
      'TronClass platform account cleanup requires a direct database host');
  });

  it('starts once and retries after a generalized failure without logging private exception details', async () => {
    vi.useFakeTimers(); vi.resetModules();
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    const log = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const run = vi.fn().mockRejectedValueOnce(new Error('private-account')).mockResolvedValue(undefined);
    const { startTronClassPlatformClosureScheduler, TRONCLASS_CLOSURE_INTERVAL_MS } = await import('./tronClassPlatformClosureScheduler');
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    expect(startTronClassPlatformClosureScheduler(configured, run)).toBe(true);
    expect(info).toHaveBeenCalledWith('TronClass platform closure scheduler started');
    expect(startTronClassPlatformClosureScheduler(configured, run)).toBe(false);
    expect(info).toHaveBeenCalledWith('TronClass platform closure scheduler skipped: already started');
    expect(run).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(0);
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenNthCalledWith(1, 10_000);
    expect(log).toHaveBeenCalledExactlyOnceWith('TronClass platform account cleanup failed');
    await vi.advanceTimersByTimeAsync(TRONCLASS_CLOSURE_INTERVAL_MS + 2499);
    expect(run).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('never overlaps the same process worker while a batch is still running', async () => {
    vi.useFakeTimers(); vi.resetModules();
    vi.spyOn(Math, 'random').mockReturnValue(0);
    let finish: (() => void) | undefined;
    const run = vi.fn().mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; })).mockResolvedValue(undefined);
    const { startTronClassPlatformClosureScheduler, TRONCLASS_CLOSURE_INTERVAL_MS } = await import('./tronClassPlatformClosureScheduler');
    startTronClassPlatformClosureScheduler(configured, run);
    await vi.advanceTimersByTimeAsync(TRONCLASS_CLOSURE_INTERVAL_MS * 3);
    expect(run).toHaveBeenCalledTimes(1);
    finish!();
    await vi.advanceTimersByTimeAsync(TRONCLASS_CLOSURE_INTERVAL_MS);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('is ready for new platform bindings only after a recent verified batch', async () => {
    vi.useFakeTimers(); vi.resetModules();
    vi.spyOn(Math, 'random').mockReturnValue(0);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const run = vi.fn().mockRejectedValueOnce(new Error('outbox missing')).mockResolvedValue(undefined);
    const {
      startTronClassPlatformClosureScheduler, isTronClassPlatformClosureSchedulerReady,
      TRONCLASS_CLOSURE_INTERVAL_MS, tronClassClosureFreshnessWindowMs,
    } = await import('./tronClassPlatformClosureScheduler');
    expect(isTronClassPlatformClosureSchedulerReady()).toBe(false);
    startTronClassPlatformClosureScheduler(configured, run);
    await vi.advanceTimersByTimeAsync(0);
    expect(run).toHaveBeenCalledTimes(1);
    expect(isTronClassPlatformClosureSchedulerReady()).toBe(false);
    await vi.advanceTimersByTimeAsync(TRONCLASS_CLOSURE_INTERVAL_MS);
    expect(run).toHaveBeenCalledTimes(2);
    expect(isTronClassPlatformClosureSchedulerReady()).toBe(true);
    // Every later batch fails: readiness expires instead of trusting an old success.
    run.mockRejectedValue(new Error('trigger disabled'));
    await vi.advanceTimersByTimeAsync(tronClassClosureFreshnessWindowMs(TRONCLASS_CLOSURE_INTERVAL_MS) + 1);
    expect(isTronClassPlatformClosureSchedulerReady()).toBe(false);
  });

  it('does not count a batch that left closure events for retry as a success', async () => {
    vi.useFakeTimers(); vi.resetModules();
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const run = vi.fn().mockResolvedValueOnce({ claimed: 1, completed: 0, failed: 1, stale: 0 })
      .mockResolvedValue({ claimed: 1, completed: 1, failed: 0, stale: 0 });
    const {
      startTronClassPlatformClosureScheduler, isTronClassPlatformClosureSchedulerReady,
      TRONCLASS_CLOSURE_INTERVAL_MS, tronClassClosureFreshnessWindowMs,
    } = await import('./tronClassPlatformClosureScheduler');
    startTronClassPlatformClosureScheduler(configured, run);
    await vi.advanceTimersByTimeAsync(0);
    expect(run).toHaveBeenCalledTimes(1);
    expect(isTronClassPlatformClosureSchedulerReady()).toBe(false);
    await vi.advanceTimersByTimeAsync(TRONCLASS_CLOSURE_INTERVAL_MS);
    expect(isTronClassPlatformClosureSchedulerReady()).toBe(true);
    // Cleanup that keeps failing lets readiness expire even though each batch returns.
    run.mockResolvedValue({ claimed: 1, completed: 0, failed: 1, stale: 0 });
    await vi.advanceTimersByTimeAsync(tronClassClosureFreshnessWindowMs(TRONCLASS_CLOSURE_INTERVAL_MS) + 1);
    expect(isTronClassPlatformClosureSchedulerReady()).toBe(false);
  });

  it('does not count an empty batch as a success while an earlier failed cleanup is still waiting to retry', async () => {
    vi.useFakeTimers(); vi.resetModules();
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const run = vi.fn().mockResolvedValue({ claimed: 0, completed: 0, failed: 0, stale: 0, retrying: 1 });
    const { startTronClassPlatformClosureScheduler, isTronClassPlatformClosureSchedulerReady, TRONCLASS_CLOSURE_INTERVAL_MS } =
      await import('./tronClassPlatformClosureScheduler');
    startTronClassPlatformClosureScheduler(configured, run);
    await vi.advanceTimersByTimeAsync(TRONCLASS_CLOSURE_INTERVAL_MS * 2);
    expect(run.mock.calls.length).toBeGreaterThan(1);
    expect(isTronClassPlatformClosureSchedulerReady()).toBe(false);
    run.mockResolvedValue({ claimed: 1, completed: 1, failed: 0, stale: 0, retrying: 0 });
    await vi.advanceTimersByTimeAsync(TRONCLASS_CLOSURE_INTERVAL_MS);
    expect(isTronClassPlatformClosureSchedulerReady()).toBe(true);
  });

  it('lets a binding wait briefly for the first batch and is shared across module instances', async () => {
    vi.useFakeTimers(); vi.resetModules();
    vi.spyOn(Math, 'random').mockReturnValue(0.2);
    const run = vi.fn().mockResolvedValue(undefined);
    const scheduler = await import('./tronClassPlatformClosureScheduler');
    scheduler.startTronClassPlatformClosureScheduler(configured, run);
    vi.resetModules();
    const other = await import('./tronClassPlatformClosureScheduler');
    expect(other.startTronClassPlatformClosureScheduler(configured, run)).toBe(false);
    let waited = false;
    const waiting = other.waitForTronClassPlatformClosureFirstBatch().then(() => { waited = true; });
    expect(waited).toBe(false);
    await vi.advanceTimersByTimeAsync(0);
    await waiting;
    expect(other.isTronClassPlatformClosureSchedulerReady()).toBe(true);
  });
});

describe('closure interval and freshness window', () => {
  it('defaults to one hour and scales readiness to twice that interval', async () => {
    vi.resetModules();
    const {
      TRONCLASS_CLOSURE_INTERVAL_MS, TRONCLASS_CLOSURE_INTERVAL_MIN_MS,
      TRONCLASS_CLOSURE_CATCH_UP_TIMEOUT_MS, readTronClassClosureIntervalMs, tronClassClosureFreshnessWindowMs,
    } = await import('./tronClassPlatformClosureScheduler');
    const { TRONCLASS_CLOSURE_CONNECTION_TIMEOUT_MS } = await import('./tronClassPlatformClosureDatabase');
    expect(TRONCLASS_CLOSURE_INTERVAL_MS).toBe(60 * 60_000);
    expect(TRONCLASS_CLOSURE_INTERVAL_MIN_MS).toBe(5 * 60_000 + 1);
    expect(TRONCLASS_CLOSURE_CONNECTION_TIMEOUT_MS).toBe(10_000);
    expect(TRONCLASS_CLOSURE_CONNECTION_TIMEOUT_MS).toBeLessThan(TRONCLASS_CLOSURE_CATCH_UP_TIMEOUT_MS);
    expect(readTronClassClosureIntervalMs({})).toBe(TRONCLASS_CLOSURE_INTERVAL_MS);
    expect(readTronClassClosureIntervalMs({ TRONCLASS_CLOSURE_INTERVAL_MS: '' })).toBe(TRONCLASS_CLOSURE_INTERVAL_MS);
    expect(tronClassClosureFreshnessWindowMs()).toBe(TRONCLASS_CLOSURE_INTERVAL_MS * 2);
    expect(tronClassClosureFreshnessWindowMs(TRONCLASS_CLOSURE_INTERVAL_MS)).toBe(TRONCLASS_CLOSURE_INTERVAL_MS * 2);
    expect(tronClassClosureFreshnessWindowMs(TRONCLASS_CLOSURE_INTERVAL_MIN_MS))
      .toBe(TRONCLASS_CLOSURE_INTERVAL_MIN_MS * 2);
  });

  it.each([
    ['300001', 300_001],
    ['300002', 300_002],
    ['600000', 600_000],
    [' 300001', 300_001],
    ['1', 300_001],
    ['300000', 300_001],
  ])('honors a numeric override and clamps at or below five minutes: %s', async (raw, expected) => {
    vi.resetModules();
    const { readTronClassClosureIntervalMs, tronClassClosureFreshnessWindowMs } =
      await import('./tronClassPlatformClosureScheduler');
    expect(readTronClassClosureIntervalMs({ TRONCLASS_CLOSURE_INTERVAL_MS: raw })).toBe(expected);
    expect(tronClassClosureFreshnessWindowMs(expected)).toBe(expected * 2);
  });

  it.each(['0', '-60000', '60000.5', '1e5', 'hour', '060000', '60000ms'])(
    'ignores a non-integer override and keeps the default: %s',
    async raw => {
      vi.resetModules();
      const { readTronClassClosureIntervalMs, TRONCLASS_CLOSURE_INTERVAL_MS } =
        await import('./tronClassPlatformClosureScheduler');
      expect(readTronClassClosureIntervalMs({ TRONCLASS_CLOSURE_INTERVAL_MS: raw })).toBe(TRONCLASS_CLOSURE_INTERVAL_MS);
    },
  );

  it('uses the overridden interval for later batches and the matching freshness window', async () => {
    vi.useFakeTimers(); vi.resetModules();
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const run = vi.fn().mockResolvedValue(undefined);
    const {
      startTronClassPlatformClosureScheduler, isTronClassPlatformClosureSchedulerReady,
      tronClassClosureFreshnessWindowMs,
    } = await import('./tronClassPlatformClosureScheduler');
    expect(startTronClassPlatformClosureScheduler({ ...configured, TRONCLASS_CLOSURE_INTERVAL_MS: '600000' }, run)).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(run).toHaveBeenCalledTimes(1);
    expect(isTronClassPlatformClosureSchedulerReady()).toBe(true);
    await vi.advanceTimersByTimeAsync(599_999);
    expect(run).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(run).toHaveBeenCalledTimes(2);
    run.mockRejectedValue(new Error('outbox missing'));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await vi.advanceTimersByTimeAsync(tronClassClosureFreshnessWindowMs(600_000) + 1);
    expect(isTronClassPlatformClosureSchedulerReady()).toBe(false);
  });
});

describe('on-demand closure catch-up', () => {
  it('skips a new batch when the last success is still within the short threshold', async () => {
    vi.useFakeTimers(); vi.resetModules();
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const run = vi.fn().mockResolvedValue({ claimed: 0, completed: 0, failed: 0, stale: 0, retrying: 0 });
    const {
      startTronClassPlatformClosureScheduler, ensureTronClassPlatformClosureCatchUp, TRONCLASS_CLOSURE_CATCH_UP_STALE_MS,
    } = await import('./tronClassPlatformClosureScheduler');
    startTronClassPlatformClosureScheduler(configured, run);
    await vi.advanceTimersByTimeAsync(0);
    expect(run).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(TRONCLASS_CLOSURE_CATCH_UP_STALE_MS);
    expect(await ensureTronClassPlatformClosureCatchUp(configured, run)).toBe(true);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('runs one shared catch-up when concurrent connects find a stale success', async () => {
    vi.useFakeTimers(); vi.resetModules();
    vi.spyOn(Math, 'random').mockReturnValue(0);
    let finish: ((value: { claimed: number; completed: number; failed: number; stale: number; retrying: number }) => void) | undefined;
    const run = vi.fn()
      .mockResolvedValueOnce({ claimed: 0, completed: 0, failed: 0, stale: 0, retrying: 0 })
      .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const {
      startTronClassPlatformClosureScheduler, ensureTronClassPlatformClosureCatchUp,
      isTronClassPlatformClosureSchedulerReady, TRONCLASS_CLOSURE_CATCH_UP_STALE_MS,
    } = await import('./tronClassPlatformClosureScheduler');
    startTronClassPlatformClosureScheduler(configured, run);
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(TRONCLASS_CLOSURE_CATCH_UP_STALE_MS + 1);
    const first = ensureTronClassPlatformClosureCatchUp(configured, run);
    const second = ensureTronClassPlatformClosureCatchUp(configured, run);
    expect(run).toHaveBeenCalledTimes(2);
    finish!({ claimed: 1, completed: 1, failed: 0, stale: 0, retrying: 0 });
    await expect(Promise.all([first, second])).resolves.toEqual([true, true]);
    expect(run).toHaveBeenCalledTimes(2);
    expect(isTronClassPlatformClosureSchedulerReady()).toBe(true);
  });

  it('does not open bindings when catch-up still has failed or retrying events', async () => {
    vi.useFakeTimers(); vi.resetModules();
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const run = vi.fn()
      .mockResolvedValueOnce({ claimed: 0, completed: 0, failed: 0, stale: 0, retrying: 0 })
      .mockResolvedValue({ claimed: 0, completed: 0, failed: 0, stale: 0, retrying: 1 });
    const {
      startTronClassPlatformClosureScheduler, ensureTronClassPlatformClosureCatchUp,
      isTronClassPlatformClosureSchedulerReady, TRONCLASS_CLOSURE_CATCH_UP_STALE_MS,
    } = await import('./tronClassPlatformClosureScheduler');
    startTronClassPlatformClosureScheduler(configured, run);
    await vi.advanceTimersByTimeAsync(0);
    expect(isTronClassPlatformClosureSchedulerReady()).toBe(true);
    await vi.advanceTimersByTimeAsync(TRONCLASS_CLOSURE_CATCH_UP_STALE_MS + 1);
    expect(await ensureTronClassPlatformClosureCatchUp(configured, run)).toBe(false);
    expect(run).toHaveBeenCalledTimes(2);
    expect(isTronClassPlatformClosureSchedulerReady()).toBe(true);
  });

  it('fails closed when catch-up exceeds the bounded timeout and keeps the in-flight batch', async () => {
    vi.useFakeTimers(); vi.resetModules();
    vi.spyOn(Math, 'random').mockReturnValue(0);
    let finish: (() => void) | undefined;
    const run = vi.fn().mockImplementation(() => new Promise<void>(resolve => { finish = resolve; }));
    const {
      startTronClassPlatformClosureScheduler, ensureTronClassPlatformClosureCatchUp,
      isTronClassPlatformClosureSchedulerReady, TRONCLASS_CLOSURE_CATCH_UP_TIMEOUT_MS,
    } = await import('./tronClassPlatformClosureScheduler');
    startTronClassPlatformClosureScheduler(configured, run);
    const timedOut = ensureTronClassPlatformClosureCatchUp(configured, run);
    await vi.advanceTimersByTimeAsync(0);
    expect(run).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(TRONCLASS_CLOSURE_CATCH_UP_TIMEOUT_MS);
    await expect(timedOut).resolves.toBe(false);
    expect(isTronClassPlatformClosureSchedulerReady()).toBe(false);
    finish!();
    await vi.advanceTimersByTimeAsync(0);
    expect(isTronClassPlatformClosureSchedulerReady()).toBe(true);
  });

  it('does not start the periodic worker just to catch up, then still lets instrumentation start it once', async () => {
    vi.useFakeTimers(); vi.resetModules();
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const run = vi.fn().mockResolvedValue({ claimed: 0, completed: 0, failed: 0, stale: 0, retrying: 0 });
    const { startTronClassPlatformClosureScheduler, ensureTronClassPlatformClosureCatchUp, TRONCLASS_CLOSURE_INTERVAL_MS } =
      await import('./tronClassPlatformClosureScheduler');
    expect(await ensureTronClassPlatformClosureCatchUp(configured, run)).toBe(true);
    expect(run).toHaveBeenCalledTimes(1);
    expect(startTronClassPlatformClosureScheduler(configured, run)).toBe(true);
    expect(startTronClassPlatformClosureScheduler(configured, run)).toBe(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(run).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(TRONCLASS_CLOSURE_INTERVAL_MS);
    expect(run).toHaveBeenCalledTimes(3);
  });

  it('rejects catch-up without a dedicated worker configuration', async () => {
    vi.resetModules();
    const run = vi.fn();
    const { ensureTronClassPlatformClosureCatchUp } = await import('./tronClassPlatformClosureScheduler');
    expect(await ensureTronClassPlatformClosureCatchUp({ ...configured, TRONCLASS_PLATFORM_CLOSURE_WORKER_ENABLED: 'false' }, run)).toBe(false);
    expect(run).not.toHaveBeenCalled();
  });

  it('does not treat a lock-busy skipped batch as a verified success', async () => {
    vi.useFakeTimers(); vi.resetModules();
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const run = vi.fn().mockResolvedValue({ claimed: 0, completed: 0, failed: 0, stale: 0, retrying: 0, skipped: true });
    const {
      startTronClassPlatformClosureScheduler, ensureTronClassPlatformClosureCatchUp,
      isTronClassPlatformClosureSchedulerReady, TRONCLASS_CLOSURE_CATCH_UP_STALE_MS,
      TRONCLASS_CLOSURE_CATCH_UP_TIMEOUT_MS, TRONCLASS_CLOSURE_PEER_LOCK_WAIT_MS,
    } = await import('./tronClassPlatformClosureScheduler');
    startTronClassPlatformClosureScheduler(configured, run);
    await vi.advanceTimersByTimeAsync(0);
    expect(isTronClassPlatformClosureSchedulerReady()).toBe(false);
    expect(run).toHaveBeenNthCalledWith(1, TRONCLASS_CLOSURE_PEER_LOCK_WAIT_MS);
    await vi.advanceTimersByTimeAsync(TRONCLASS_CLOSURE_CATCH_UP_STALE_MS + 1);
    expect(await ensureTronClassPlatformClosureCatchUp(configured, run)).toBe(false);
    expect(run).toHaveBeenNthCalledWith(2, TRONCLASS_CLOSURE_CATCH_UP_TIMEOUT_MS);
    expect(run).toHaveBeenCalledTimes(2);
    expect(isTronClassPlatformClosureSchedulerReady()).toBe(false);
  });

  it('learns a peer success from an unskipped empty batch so later connects skip catch-up', async () => {
    vi.useFakeTimers(); vi.resetModules();
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const run = vi.fn().mockResolvedValue({ claimed: 0, completed: 0, failed: 0, stale: 0, retrying: 0 });
    const {
      startTronClassPlatformClosureScheduler, ensureTronClassPlatformClosureCatchUp,
      isTronClassPlatformClosureSchedulerReady, TRONCLASS_CLOSURE_CATCH_UP_STALE_MS,
    } = await import('./tronClassPlatformClosureScheduler');
    startTronClassPlatformClosureScheduler(configured, run);
    await vi.advanceTimersByTimeAsync(0);
    expect(isTronClassPlatformClosureSchedulerReady()).toBe(true);
    await vi.advanceTimersByTimeAsync(TRONCLASS_CLOSURE_CATCH_UP_STALE_MS);
    expect(await ensureTronClassPlatformClosureCatchUp(configured, run)).toBe(true);
    expect(run).toHaveBeenCalledTimes(1);
  });
});
